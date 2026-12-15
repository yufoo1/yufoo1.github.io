---
sidebar_label: "On the Design of Qwen3.8-Next Architecture: Evaluation, Efficiency, and Training Stability"
sidebar_position: 9
---

# On the Design of Qwen3.8-Next Architecture: Evaluation, Efficiency, and Training Stability

arXiv 技术报告（[arXiv:2608.30320](https://arxiv.org/abs/2608.30320)）。

作者：Qwen Team（阿里巴巴）

## 整体架构与设计原则

![Qwen3.8-Flash-Next 整体架构：每四层交替堆叠三层 GDN 与一层 QSA，所有子层通过四分支 Gated Residual 读写，并在第 2 层接入主机预取的 N-gram Embedding](photo/architecture.png)

如图所示，Qwen3.8-Flash-Next 是面向 Qwen4 世代的新一代稀疏 MoE 架构预览，主干总参数 125B、每 token 激活 6B，并额外挂载 51B 位于主机内存的 N-gram 嵌入表；它在 14 项预训练评测中以约 1/3 激活参数、1/3 训练 token 和约 1/9 训练 FLOPs 匹敌上代 397B-A17B 模型。全文将每一项架构改动置于“损失与下游评测、训练/prefill/decode 三阶段效率、最优超参与训练稳定性”三个维度下联合权衡，并揭示了训练损失与下游准确率并非总同步演进（例如扩大 N-gram 词表使损失单调下降但下游指标饱和，动态残差门控损失仅降 0.002 却带来近 2 分的基准跃升）。核心升级涵盖注意力、残差流、嵌入记忆与优化器四个模块。

## GDN 混合注意力与 Qwen Sparse Attention（QSA）

![Qwen Sparse Attention（QSA）结构总览：左侧压缩轻量索引器以微块粒度生成稀疏掩码，右侧驱动稀疏核心注意力](photo/qsa-overview.png)

token 混合采用每 4 层包含 3 层 Gated DeltaNet（GDN）与 1 层全局注意力的层间混合布局：GDN 维护固定大小状态矩阵以线性开销压缩历史，配合有界 sigmoid 输出门控与零中心 RMSNorm，并基于 TileLang 编写融合算子库 FlashQLA，相较 FLA Triton 实现 2–3× 前向与约 2× 反向加速；全局层保留部分旋转位置编码（Partial RoPE）以防止后训练出现无限生成问题。

在 256K 序列的继续预训练阶段，所有主干与 MTP 全局注意力层进一步替换为如图所示的 Qwen Sparse Attention（QSA），以降低常规 $O(n^2)$ 索引器在超长上下文下的开销。QSA 索引器采用 4 个 query 头与 1 个共享 key 头的 Multi-Query Attention（MQA），先将 key 按 $r=4$ token 的非重叠微块做平均池化再施加起始位置 $p_b = b \cdot r$ 的 Partial RoPE，避免混合不同旋转相位，并将索引器复杂度降至 $O(n^2/r)$：

$$
\mathbf{k}_b = \mathrm{RMSNorm}\!\left(\mathrm{AvgPool}(\mathbf{k}_{p_b:p_b+r-1})\right), \quad I_{ib} = \sum_{h=1}^{H} \mathrm{ReLU}\!\left(\langle \mathbf{q}_i^h, \bar{\mathbf{k}}_b \rangle\right) \quad (p_b + r - 1 \le i)
$$

该式在块因果约束下汇总多头 ReLU 相似度并为每个 query 选取前 $K_B = \lceil K/r \rceil$（$K=2048$ 即 512 块）个微块，展开后拼接末尾未满块 token 送入核心稀疏注意力。训练先经 2B token 的稠密蒸馏阶段（用主干注意力概率在块内 max-pooling 后的分布通过 KL 散度初始化索引器），再做约 200B token 的端到端稀疏联合训练；MTP 在多步投机解码中直接复用 QSA 索引。由于层内微块压缩不依赖跨层注意力相似度，在混合架构上显著优于跨层共享的 IndexShare，在 1M 上下文核函数级相对稠密 GQA 实现 7.6× prefill 加速与 4.9× decode 加速。

## 门控残差（Gated Residual，GR）

![Gated Residual 四分支跨层信息路径分解：单条分支专门保留浅层特征并长程直达深层 softmax 注意力层，其余三条聚焦局部传播](photo/gr-paths.png)

为突破单流 Pre-Norm 的信息衰减与带宽瓶颈，架构将残差流扩展为 $n_r = 4$ 条并行分支 $\mathbf{R} \in \mathbb{R}^{n_r \times d}$。消融发现残差读粒度远比写粒度关键，且一旦读操作足够精细，Hyper-Connections（HC）和 mHC 中的 $n_r \times n_r$ 分支混合矩阵 $\mathbf{H}_{\text{res}}$ 收益微弱。因此 Gated Residual（GR）彻底省去 $\mathbf{H}_{\text{res}}$，将按分支独立归一化的组 RMSNorm 与低秩逐元素自门控（GatedNorm）合并为单一读算子，并以每分支标量门控写回：

$$
\mathbf{G} = \mathrm{unvec}\!\left(\sigma\!\left(\mathbf{W}_u\,\mathrm{SiLU}\!\left(\frac{1}{n_r}\mathbf{W}_d\,\mathrm{vec}(\tilde{\mathbf{R}})\right)\right)\right), \quad \mathbf{x} = \frac{1}{n_r}\sum_{i=1}^{n_r} \mathbf{G}_i \odot \tilde{\mathbf{R}}_i, \quad \mathbf{R}'_i = \mathbf{R}_i + s_i \mathbf{y}
$$

该式使 GR 直接取代子层前置 Norm，在消除整张残差状态读取带宽的同时移除潜在不稳定源，并在精度上与 Full Attention Residuals（Full AttnRes）持平且优于 Block AttnRes。如图所示，因无分支间混合，跨层贡献可精确分解：四条分支自发分化出 1 条长程通路（长期保存第 0 层 GDN 与 MLP 输出并输送至深层全局注意力层）与 3 条局部分支。推理期利用各处门控对激活幅值的天然有界约束，将残差分支以 FP8 存储并将读写各自融合为单核，使额外内存搬运减半且几乎无损（而跳过低门控分支的稀疏读写虽在预训练无损却会在后训练显著退化，故未采用）。

## N-gram Embedding 外部记忆

主干之外仅在第 2 层引入单层多头哈希 N-gram 嵌入表，通过上下文门控注入残差流。消融表明将相同预算分散到多层并无一致增益，单层即可达到最优，且放在第 2 层刚好利用第 1 层计算时间掩盖主机内存的异步预取延迟。固定总参数预算下以 N-gram 替换 MoE 专家仅在 25% 占比处呈现损失低谷而下游基准并未优于纯 MoE，说明二者承担不同容量角色；因此架构保持 MoE 骨干不变，以额外主机存储独立扩展 N-gram 词表至基础词表的 50× 乃至 200×（中文评测随规模持续受益）。

## Muon 优化器、超参缩放与稳定性压力测试

矩阵线性映射参数全面采用 Muon 优化器（Nesterov 动量 $\mu=0.95$、8 步 Polar Express 极小极大最优 Newton-Schulz 正交化、形状无关缩放 $\gamma(A,B)=0.2\sqrt{\max(A,B)}$），而词表嵌入、输出头、MoE 路由器、N-gram 表、输出门控及长宽比悬殊的 GR 低秩投影继续留用 AdamW。针对 Megatron-LM 中融合存储的 `qkv`、GDN 输入投影与 SwiGLU `fc1`，正交化前先按注意力头或门/上投影拆分为独立子矩阵，防止跨算子混叠奇异方向。工程上设计 Canzona 调度层，按估算正交化 FLOPs 对 DP 节点做静态负载均衡，通过微组异步 All-to-All 在 TP 间重构完整矩阵，并将拆分后每层约百个小算子的优化器步整体捕获为 CUDA Graph 消除启动开销。联合新架构与 Muon 重新拟合的超参缩放律预测了更高的最优 batch size 与学习率，取消早期 batch size warmup 节省 18.8% 优化步且终态更优；在 4× 最优恒定学习率压力测试下，GR 中的逐元素门控提供了决定性稳定裕度，使全量训练无需 `qk-clip` 或 `SwiGLU-clip` 即全程零 loss spike 收敛。
