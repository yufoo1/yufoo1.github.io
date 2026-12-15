---
sidebar_position: 4
---

# MiniMax Sparse Attention

arXiv 预印本（[arXiv:2606.13392](https://arxiv.org/abs/2606.13392)）。

作者：Xunhao Lai, Weiqi Xu, Yufeng Yang, Pengyu Zhao 等（MiniMax、北京大学、NVIDIA）

## 动机和整体架构

![MiniMax Sparse Attention（MSA）双分支结构总览：左侧索引分支按 GQA 组做块级最大池化打分并选出 top-k 块，右侧主分支仅对选中块计算精确稀疏注意力](photo/msa-overview.png)

长程智能体工作流与仓库级代码推理要求模型处理数十万至百万级上下文，而标准 softmax 注意力的二次复杂度构成严重瓶颈。MiniMax Sparse Attention（MSA，亦为开源多模态模型 MiniMax-M3 的核心注意力机制）遵循极简主义原则，直接在 Grouped Query Attention（GQA）上构建双分支块稀疏注意力，无需改变现有主流硬件与软件栈假设。如图所示，设输入隐藏状态 $\mathbf{X} \in \mathbb{R}^{N \times d_{\text{model}}}$，GQA 包含 $H_q$ 个 query 头与 $H_{kv}$ 个共享 KV 头（每组 $G = H_q / H_{kv}$ 个 query 头）。

索引分支（Index Branch）仅向标准 GQA 额外引入两个轻量线性投影矩阵，为每个 GQA 组分配 1 个索引 query 头并跨组共享 1 个索引 key 头，对可见 token 打分后按块大小 $B_k$（部署取 $B_k=128$）做因果最大池化并独立为每组选取 top-$k$（取 $k=16$）个 KV 块：

$$
S_{i,j}^{\text{idx},(r)} = \frac{\mathbf{Q}_{i}^{\text{idx},(r)} (\mathbf{K}_{j}^{\text{idx}})^\top}{\sqrt{d_{\text{idx}}}}, \quad M_{i,b}^{\text{idx},(r)} = \max_{j \in \mathcal{B}_b,\, j \le i} S_{i,j}^{\text{idx},(r)}, \quad \mathcal{I}_i^{(r)} = \mathrm{TopK}_b\!\left(M_{i,\cdot}^{\text{idx},(r)},\, k\right)
$$

该式在保持块级规则访存的同时赋予不同 GQA 组独立的稀疏检索能力，并强制保留包含当前位置 $i$ 的局部块以防邻域丢失。主分支（Main Branch）随后仅在各组选出的 $\mathcal{I}_i^{(r)}$ 可见 token（上限 $k B_k = 2048$）上执行标准缩放点积 softmax 注意力，将主路径每 token 复杂度由 $O(N)$ 压至常数 $O(k B_k)$：

$$
F_{\text{MSA}}(N) = H_{kv} d_{\text{idx}} N^2 + 4 H_q d_h N k B_k
$$

该式将总注意力计算量拆分为极轻的索引项与线性增长的主分支项，在 $k B_k \ll N$ 且 $H_{kv} d_{\text{idx}} \ll H_q d_h$ 时相对稠密 GQA 形成巨大算力优势。

## 索引分支训练与稳定机制

由于 top-$k$ 选择不可微，语言建模损失无法直接更新索引投影矩阵 $\mathbf{W}_q^{\text{idx}}, \mathbf{W}_k^{\text{idx}}$。MSA 引入辅助 KL 对齐损失，在选中块展开的 token 集合 $\mathcal{I}_{i,\text{tok}}^{(r)}$ 上将组内各主分支头平均后的注意力概率分布 $P^{(r)}$ 作为教师信号监督索引分布 $P^{\text{idx},(r)}$：

$$
\mathcal{L}_{\text{KL}} = \frac{1}{N H_{kv}} \sum_{i=1}^{N} \sum_{r=1}^{H_{kv}} D_{\text{KL}}\!\left(\mathrm{stopgrad}(P_{i,\cdot}^{(r)}) \,\|\, P_{i,\cdot}^{\text{idx},(r)}\right)
$$

该式使索引分支学会追踪主分支的真实注意力质量分布，从而保证稀疏路由具备语义对齐性。围绕 $\mathcal{L}_{\text{KL}}$，训练配备三项关键稳定机制：一是梯度截断（Gradient Detach），对输入 $\mathbf{X}$ 施加 `stopgrad`（即 $\mathbf{Q}^{\text{idx}} = \mathrm{stopgrad}(\mathbf{X})\mathbf{W}_q^{\text{idx}}$），使辅助损失只更新索引投影而不干扰骨干表征；二是两阶段索引器预热（Indexer Warmup），初期以全注意力运行主分支并用 $\mathcal{L}_{\text{KL}}$ 预热索引头后再切入稀疏模式，既适用于从零稀疏预训练（MSA-PT），也支持将既有稠密 GQA 检查点近无损转换为稀疏模型（MSA-CPT）；三是训练与推理始终强制保留局部块，避免早期随机路由丢弃紧邻上下文。

## GPU 算子协同设计与实测效率

![MSA 与稠密 GQA 在 1M 上下文下的单 token 理论 FLOPs、prefill 延迟与 decode 延迟对比](photo/msa-efficiency.png)

为把理论稀疏度转化为真实端到端加速，MSA 针对算法特征协同设计了三类 GPU 核函数。第一，**无指数（exp-free）小 $k$ TopK 核**：利用 softmax 保序性直接对原始块分排序并跳过 max/exp/sum 计算；面向 $B_k=128, k=16$ 的小 $k$ 区间，warp 内 32 条线程按步长流式扫描并在共享内存维护各通道无 bank conflict 的 $k$ 元小顶堆，最后经 $k$ 轮 shuffle 归并，较 `torch.topk` 提速达 4.3×–5.1×。第二，**KV 外循环（KV-outer）稀疏注意力核**：常规 Q 外循环的算术强度仅为 $\mathrm{FLOPs}/\mathrm{IO} \approx G$，而按 KV 块作外循环并反向聚合选中该块的 query 可将算术强度提升至 $\approx \frac{2}{3} B_k \gg G$；同时，核函数将选中同一 KV 块的 $\lceil 128/G \rceil$ 个 query 位置拼接为 $128 \times 128$ Tensor Core MMA，并通过预调度分块切分热点块（如 attention sink 所在的起始块），预先分配无原子写冲突的中间缓冲槽位，再用两阶段前向加 Programmatic Dependent Launch 合并各块局部输出与 LSE。第三，**稀疏 KL 反向融合与负载均衡**：在前向直接顺带写出主分支与索引分支的 LSE，完全省去独立的 KL 前向核，并在反向采用持久化网格动态切分变长负载。如图所示，在 109B 原生多模态 MoE 模型（64 query 头、4 KV 头、$d_h=128$）的 1M 上下文评测下，MSA 在质量与稠密 GQA 持平的同时将每 token 注意力 FLOPs 降低 28.4×，并在 H800 上实现 14.2× prefill 加速与 7.6× decode 加速。
