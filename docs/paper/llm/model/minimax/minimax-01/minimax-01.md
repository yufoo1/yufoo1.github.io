---
sidebar_label: "MiniMax-01: Scaling Foundation Models with Lightning Attention"
sidebar_position: 1
---

# MiniMax-01: Scaling Foundation Models with Lightning Attention

arXiv 技术报告（[arXiv:2501.08313](https://arxiv.org/abs/2501.08313)）。

作者：MiniMax Team（MiniMax）

## 整体混合架构与规模设计

![MiniMax-Text-01 整体混合架构：每 7 层 Lightning Attention 搭配 1 层 Softmax Attention，特征混合采用 32 专家 top-2 MoE 与 DeepNorm](photo/architecture.png)

标准 Transformer 的二次复杂度使上下文窗口难以在可控成本下突破百万级。MiniMax-01 系列（包含文本模型 MiniMax-Text-01 与基于 512B 图文 token 续训的视觉语言模型 MiniMax-VL-01）首次将线性注意力扩展至商业级四千亿参数规模。总参数量基于“单机 8 卡 640GB 显存 8-bit 量化可服务超 1M 上下文”的实用约束反推确定：模型共 80 层、隐藏维度 6144、总参数 456B、每 token 激活 45.9B，训练期原生支持 1M 上下文，推理期可外推至 4M tokens。

如图所示，模型采用 TransNormer 线性注意力块与标准 Transformer 块的 7:1 交替混合结构——每 7 层 Lightning Attention 后接 1 层采用 8 组 Grouped Query Attention（GQA）与半维度 RoPE 的 Softmax Attention，既借线性注意力压缩长序列计算与缓存开销，又依靠周期性全局 softmax 层弥补纯线性注意力的精确检索短板。缩放律实验表明，同算力预算下 7:1 混合结构的损失最优，兼具最高下游表现。特征混合层采用 32 专家 top-2 MoE 搭配 DeepNorm，并在 GShard 辅助负载均衡损失之上引入 Global Router，在分派 token 前跨 Expert Parallel（EP）组执行一次 `AllGather` 同步全局专家负载，在同等容量因子下显著降低 token drop 率。

## Lightning Attention 分块线性计算

线性注意力借由右乘核技巧将注意力改写为 $\mathbf{O} = \mathrm{Norm}(\mathbf{Q}(\mathbf{K}^\top \mathbf{V}))$，把复杂度从 $O(n^2 d)$ 降至 $O(n d^2)$，但因果建模需要串行前缀和（`cumsum`）导致实际硬件效率低下。Lightning Attention 以 I/O 感知的分块策略绕开 `cumsum`，将序列沿行切分为大小为 $B$ 的块，在片上 SRAM 中把注意力拆解为**块内左乘**与**块间右乘**两部分，并将总复杂度稳定在 $O(n d^2 + n B d)$：

$$
\mathbf{O}_t = \underbrace{\big[(\mathbf{Q}_t \mathbf{K}_t^\top) \odot \mathbf{M}\big]\mathbf{V}_t}_{\text{块内左乘 } \mathbf{O}_{\text{intra}}} + \underbrace{\mathbf{Q}_t\,\mathbf{KV}_{t-1}}_{\text{块间右乘 } \mathbf{O}_{\text{inter}}}, \quad \mathbf{KV}_t = \mathbf{KV}_{t-1} + \mathbf{K}_t^\top \mathbf{V}_t
$$

该式在每个块内用小尺寸矩阵乘并行处理因果遮罩，块间仅维护 $d \times d$ 大小的递归状态 $\mathbf{KV}_t$，在推理阶段实现与序列长度无关的 $O(d^2)$ 常数步长开销；结合定制推理 CUDA 核函数，模型在 NVIDIA H20 上实现超 75% 的端到端 MFU。

## 分布式并行与百万上下文系统优化

![LASP 与 LASP+ 序列并行对比：LASP+ 以本地前缀和加跨 rank AllGather 消除串行 send-recv 依赖](photo/lasp-plus.png)

面向四千亿 MoE 与百万级长序列，框架围绕 MoE 通信和长上下文并行进行了三项重构：一是**解耦 MoE 并行与 EP-ETP 重叠**，引入独立的 Expert Tensor Parallel（ETP）与 Expert Data Parallel（EDP）通信组，将 MoE 并行策略与非 MoE 部分完全解耦，并将 token 切分为多组使 `All-to-All`、`AllGather`/`ReduceScatter` 与专家计算流水重叠，将纯 MoE 通信开销压低 50%；二是**面向 data-packing 的 Varlen Ring Attention**，在 softmax 层直接对拼接后的变长多样本序列应用环形注意力并按样本偏移区分因果/非因果掩码，消除常规 Context Parallel（CP）要求单样本长度对齐 $2 \times \text{CP}$ 带来的填充浪费；三是如图所示的 **LASP+ 序列并行**，原始 Linear Attention Sequence Parallelism（LASP）在 CP 节点间串行传递 `send-recv` 中间状态 $\mathbf{KV}$，而 LASP+ 让各节点并行完成块内计算与本地前缀和 $\mathbf{KV}_L$，再经一次跨节点 `AllGather` 拼装出全局前缀和 $\mathbf{KV}_G$ 并并行完成块间计算，彻底消除跨卡串行依赖。
