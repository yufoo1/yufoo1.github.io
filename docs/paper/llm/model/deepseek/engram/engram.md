---
sidebar_label: "Conditional Memory via Scalable Lookup: A New Axis of Sparsity for Large Language Models"
sidebar_position: 9
---

# Conditional Memory via Scalable Lookup: A New Axis of Sparsity for Large Language Models

arXiv 预印本（[arXiv:2601.07372](https://arxiv.org/abs/2601.07372)）。

作者：Xin Cheng, Rui Tian, Wangding Zeng, Damai Dai 等（北京大学、DeepSeek-AI）

## 动机和挑战

语言建模同时包含需要深层动态计算的组合推理与高度局部静态的知识检索两类子任务。现有稀疏架构依赖 Mixture-of-Experts（MoE）提供条件计算（conditional computation），但标准 Transformer 缺乏原生的知识查表原语，迫使模型消耗多层浅层注意力与前馈网络在运行时反复重构命名实体和固定搭配等静态模式，挤占了本可用于高阶推理的序列深度。为此，本文提出与条件计算正交的第二条稀疏轴——条件记忆（conditional memory），并通过现代化改进的 $N$-gram 查表模块 Engram 实现常数时间 $O(1)$ 知识检索。

## Engram 模块架构

![Engram 模块整体架构：通过多头哈希检索静态 N-gram 记忆并与隐藏状态进行上下文门控融合](photo/engram-architecture.png)

如图所示，Engram 仅插入到骨干网络的特定层中，通过“稀疏检索—上下文门控融合”两阶段将静态模式存储与动态计算结构性解耦，同时保留原有词表输入与输出层不变。

检索阶段首先对词表做规范化投影（NFKC 规范化与小写合并等）形成满射压缩 $\mathcal{P}: V \to V'$，在 128K 词表上可将有效词表规模压缩 23% 以提升语义密度，并提取位置 $t$ 的后缀 $N$-gram $g_{t,n} = (x'_{t-n+1}, \dots, x'_t)$。为避免直接参数化组合空间并缓解哈希冲突，模块为每阶 $N$-gram 配置 $K$ 个独立哈希头，利用轻量乘法异或哈希 $\varphi_{n,k}$ 查表并拼接得到记忆向量 $\mathbf{e}_t \in \mathbb{R}^{d_{\text{mem}}}$：

$$
z_{t,n,k} = \varphi_{n,k}(g_{t,n}), \quad \mathbf{e}_t = \Big\|_{n=2}^{N}\Big\|_{k=1}^{K} \mathbf{E}_{n,k}[z_{t,n,k}]
$$

该式通过确定性多头哈希将局部上下文以 $O(1)$ 复杂度映射到静态记忆表，其中每张表规模 $M_{n,k}$ 取素数。

融合阶段针对静态嵌入缺乏语境适应性及潜在哈希冲突或多义噪声的问题，以当前层隐藏状态 $\mathbf{h}_t$ 作为动态 Query，将 $\mathbf{e}_t$ 分别线性投影为 Key $\mathbf{k}_t = \mathbf{W}_K \mathbf{e}_t$ 与 Value $\mathbf{v}_t = \mathbf{W}_V \mathbf{e}_t$，经 RMSNorm 归一化后计算上下文门控 $\alpha_t$ 并叠加深度可分离因果卷积：

$$
\alpha_t = \sigma\!\left(\frac{\mathrm{RMSNorm}(\mathbf{h}_t)^\top \mathrm{RMSNorm}(\mathbf{k}_t)}{\sqrt{d}}\right), \quad \mathbf{Y} = \mathrm{SiLU}\!\left(\mathrm{Conv1D}(\mathrm{RMSNorm}(\tilde{\mathbf{V}}))\right) + \tilde{\mathbf{V}}
$$

该式在检索记忆与当前语境冲突时将门控 $\alpha_t$ 压低以抑制噪声，再通过核宽 4、膨胀率等于最大 $N$-gram 阶数的短因果卷积扩展感受野并引入非线性，最终以残差形式注入主干。在集成到 Manifold-Constrained Hyper-Connections（mHC，$M=4$）等多分支架构时，各分支共享同一稀疏嵌入表与 $\mathbf{W}_V$，仅保留分支独立的 $\mathbf{W}_K^{(m)}$，使投影可融合为单次稠密 FP8 矩阵乘。

## 系统实现与存算解耦

![Engram 的训练与推理系统实现：训练期跨 GPU 分片与 All2All 通信，推理期主机内存卸载与异步预取](photo/engram-system.png)

如图所示，与 MoE 依赖运行时隐藏状态动态路由不同，Engram 的寻址完全由输入 token ID 确定性决定，天然实现参数存储与计算解耦。训练期将海量嵌入表按模型并行分片到各 GPU，通过 All-to-All 原语在前向拉取激活行、在反向分发梯度，使总记忆容量随加速器数量线性扩展。推理期将嵌入表卸载至主机内存，利用前向开始前即已知晓的查表索引经 PCIe 异步预取，并与前置 Transformer 层的片上计算流水重叠；实验表明将 100B 参数记忆表卸载至主机内存的端到端延迟开销低于 3%。此外，由于自然语言 $N$-gram 服从齐夫分布，高频条目可进一步驻留 GPU HBM 或主机 DRAM、长尾条目置于 NVMe SSD，构成多级缓存层次。

## 稀疏分配缩放律与等效加深机制

![稀疏容量在 MoE 与 Engram 间的 U 型分配缩放律及无限记忆区间的幂律扩展曲线](photo/engram-scaling.png)

如图所示，本文在总参数与每 token 激活参数均严格匹配的约束下提出稀疏分配问题（Sparsity Allocation），以 $\rho \in [0, 1]$ 表示非激活参数预算 $P_{\text{sparse}} = P_{\text{tot}} - P_{\text{act}}$ 中分配给 MoE 路由专家的比例：

$$
P_{\text{MoE}}^{(\text{sparse})} = \rho P_{\text{sparse}}, \quad P_{\text{Engram}} = (1 - \rho) P_{\text{sparse}}
$$

该式刻画了条件计算与条件记忆之间的容量权衡，验证损失随 $\rho$ 呈现跨计算预算稳定的 U 型曲线，最优分配集中在 $\rho \approx 75\%\text{--}80\%$（即将约 20%–25% 的稀疏预算分配给 Engram），显著优于纯 MoE（$\rho = 1$）；在固定骨干并放开记忆预算的“无限记忆”区间内，增大槽位数使验证损失呈严格对数线性下降且扩展效率明显高于简单平均的 OverEncoding。按此规律构建的 Engram-27B 在同参同算力下不仅提升了知识问答表现，在通用推理、代码、数学以及长上下文检索上获得了更大收益；LogitLens 与 Centered Kernel Alignment（CKA）机理分析表明，Engram 通过在浅层接管静态实体与局部模式重构，使浅层表征等效于纯 MoE 的更深层网络，从而释放后续层深用于复杂推理并腾出注意力容量服务全局上下文。
