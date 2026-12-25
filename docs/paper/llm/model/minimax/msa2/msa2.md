---
sidebar_label: "MiniMax Sparse Attention 2: Hardware-Efficient Long-Context Modeling at Frontier Scale"
sidebar_position: 5
---

# MiniMax Sparse Attention 2: Hardware-Efficient Long-Context Modeling at Frontier Scale

arXiv 预印本（[arXiv:2612.07395](https://arxiv.org/abs/2612.07395)）。

作者：Xunhao Lai, Vito Zhang, Yufeng Yang, Pengyu Zhao 等（MiniMax、北京大学、浙江大学、清华大学）

## 动机与整体架构

![MSA2 整体架构：左侧为 2 层前瞻索引器，中间为 Softmax Pool 键压缩与无指数最大池化块打分，右侧为共享 KV MQA 主分支](photo/msa2-overview.png)

稀疏注意力虽能压低理论 FLOPs，但真实端到端速度受限于现代 GPU 的三道硬件墙：矩阵单元算术强度、低精度下特殊函数单元（SFU）的指数运算瓶颈，以及超长上下文下索引计算与 KV 访存的调度开销。MiniMax Sparse Attention 2（MSA2，全层部署于 MiniMax-M4）沿用“轻量索引分支选块 + 主分支精确稀疏注意力”框架，并围绕上述三点重构了两个分支。

如图所示，MSA2 通过共享 KV MQA、无指数多头索引器、4× Softmax Pool 键压缩与 2 层前瞻四项协同设计，在相对 MiniMax-M3 将单层单 token KV Cache 压缩 **4×** 的同时，使 FP8 prefill 与 decode 稀疏注意力吞吐较 MSA 分别提升 **4.48×** 与 **8.00×**。

## 主分支：共享 KV MQA 与无旋转 Value

在 MSA（GQA 组大小 $G=16$）下，单 token 的查询头数不足以填满矩阵单元，被迫采用 KV-outer 核并维持 128-token 粗粒度块。MSA2 主分支改用 **128 查询头共享 1 个 256 维缓存向量** $\boldsymbol{c}_j = [\boldsymbol{c}_j^R;\, \boldsymbol{c}_j^N]$ 的共享 KV Multi-Query Attention（MQA），大幅拉高算术强度、摊薄 softmax 指数开销，得以回归 Q-outer 内核并将块粒度细化 8× 至 $B=16$（选 $k=128$ 块，总预算保持 2,048 tokens）。为避免 FP8 量化下逆旋转引入数值误差，RoPE 仅作用于前 $d_R=64$ 维，值向量只取后 192 维无旋转子空间：

$$
\boldsymbol{k}_j = [\boldsymbol{R}_j \boldsymbol{c}_j^R;\, \boldsymbol{c}_j^N] \in \mathbb{R}^{256}, \qquad \boldsymbol{v}_j = \boldsymbol{c}_j^N \in \mathbb{R}^{192}
$$

该设计在不增加 KV 容量且无需逆旋转的前提下，保证了低精度缓存的数值稳定，且 8-bit 16-token 块恰好对齐 4 KiB SSD 页。

## 索引分支：无指数打分与 Softmax Pool 键压缩

![MSA2 的 Softmax Pool 窗口键压缩（C=4）与窗口级 KL 蒸馏训练机制](photo/softmax-pool.png)

索引分支配备 16 个查询头与 1 个 128 维共享键头，摒弃需要 SFU 的归一化与非线性激活，直接用低精度矩阵乘与跨头/跨窗口最大归约完成块打分；训练时以跨头共享对数归一化因子稳定多头 KL 对齐。

如图所示，为进一步压低长序列下的索引缓存与扫描开销，**Softmax Pool** 将每 $C=4$ 个连续索引键划为窗口 $\mathcal{W}_g$，用每层可学习探针查询 $\hat{\boldsymbol{q}}$ 加权融合为单个压缩键：

$$
\bar{\boldsymbol{k}}_g^I = \sum_{j \in \mathcal{W}_g} w_j \boldsymbol{k}_j^I, \qquad w_j = \mathrm{softmax}_{j \in \mathcal{W}_g}\!\left(\frac{\langle \hat{\boldsymbol{q}},\, \boldsymbol{k}_j^I \rangle}{\sqrt{d_I}}\right)
$$

相比均匀平均池化会稀释显著键峰值，Softmax Pool 在将索引缓存和计算量压缩 **4×** 的同时保留窗口内的显著检索信号，并可在训练中途平滑切换恢复长上下文精度。

## 2 层前瞻调度与 MagiSparse 上下文并行

![启用 2 层前瞻索引器前后的卸载 KV 解码时间线对比：将索引打分与主机 KV 搬运完全隐藏在前置层计算之下](photo/lookahead-timeline.png)

如图所示，若索引器依赖当前层输入，索引打分与卸载 KV 块读取会直接堵在解码关键路径上。MSA2 让第 $n$ 层索引器读取前两层注意力之后、MoE 之前的截断残差流 $\boldsymbol{x}_n^I = \mathrm{RMSNorm}_n(\mathrm{stopgrad}(\boldsymbol{x}'_{n-2}))$，留出两个 MoE 块与一个注意力块的调度窗口，将索引计算与 KV 异步预取彻底移出关键路径，使解码期全量 KV 卸载成为可能。

训练侧配套设计了上下文并行系统 **MagiSparse**：无填充均衡切分因果负载，并按稀疏掩码仅交换被选中的 KV 块，经节点级分层通信聚合与计算重叠，在 512K 预训练批次上将每层总 KV 通信量削减 68.7%、剩余跨节点流量再降 77.2%。
