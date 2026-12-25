---
sidebar_label: "Tree-MSA: Eliminating Prefix Recomputation in Production-Scale Agent RL with MiniMax Sparse Attention"
sidebar_position: 6
---

# Tree-MSA: Eliminating Prefix Recomputation in Production-Scale Agent RL with MiniMax Sparse Attention

arXiv 预印本（[arXiv:2612.16864](https://arxiv.org/abs/2612.16864)）。

作者：Zihang Ma, Yudong Pan, Da Chen, Xunhao Lai, Yunan Huang 等（MiniMax、清华大学、中国科学院大学）

## 动机与分支前缀问题

在多轮智能体强化学习（Agent RL）中，理想情况下后一轮调用严格包含前一轮上下文，可直接做全前缀合并。但真实系统中，文本 API 重分词（re-tokenization）、上下文裁剪压缩以及失败重试改写，会频繁导致不同轮次从共同前缀处分叉。这部分跨分支共享前缀占真实训练 token 的 **25%–83%**，若按独立序列训练会造成巨额重复计算；而一旦将多条轨迹压成前缀树展平进微批，又会破坏上下文并行（CP）与块稀疏注意力核函数假设的连续因果结构。

**Tree-MSA** 将前缀树共享训练系统化地扩展到 MiniMax Sparse Attention（MSA / MSA2），集成于 Forge 框架，在 192K 上下文的 MiniMax-M3.1 上实现 **1.31×**（单步最高 1.77×）训练提速，在 512K–1M 上下文的 MiniMax-M4 生产后训练中实现 **1.4×–2.5×** 单步提速。

## 块对齐前缀树与容量感知打包

![重枝优先（Heavy-first）容量感知打包对比插入顺序打包：优先将主干与深层分叉同组打包，显著降低公共祖先复制开销](photo/capacity-packing.png)

构建前缀树时，仅在输入 token、预测目标与图像输入全部一致处共享前缀，并将共享边界截断对齐到 MSA 的 KV 块边界，确保每条路径维持与独立训练完全一致的块划分、选块结果与 RoPE 逻辑位置。前向结束后通过位置映射收集各次调用的损失，反向自动将所有分支梯度无损汇聚到公共前缀节点，数学上与独立序列训练严格等价。

如图所示，为避免超大树撑爆微批显存，Tree-MSA 按固定行容量 $M$ 将大树切分为若干自包含单元。相比按插入顺序切分容易重复复制长主干，系统采用**重枝优先（Heavy-first）**贪心打包，优先把最长主干及其深层分叉归入同一单元，仅将贴近根部的短分叉拆出，从而把公共祖先复制量降到最低。

## 树感知上下文并行、通信重叠与核函数掩码

![Tree-MSA 前向与反向中索引分支与主分支的计算—通信流水重叠调度](photo/comm-overlap.png)

前缀树展平后，相同 token 数量的切分块其可见祖先长度（索引器扫描量）差异极大。Tree-MSA 依据路径区间掩码提前计算扫描负载，在维持各 GPU token 数相等的前提下做**扫描均衡切分**（缩短索引器耗时约 40%）；跨节点传输时按节点聚合公共历史需求，避免同一祖先被节点内多卡重复拉取（纯通信耗时降低 45%–58%）。

如图所示，由于路径掩码在 TopK 选块前就确定了每张卡的可见历史，前向将索引键交换重叠进主分支投影、将主 KV 预取重叠进索引打分与选块；反向同样在双分支重计算、注意力反传与梯度归约之间交错掩盖通信，并全程使用不占算力单元的单边传输。在算子层，树可见性被预编译为可跨层复用的瓦片列表与紧凑位图掩码，直接驱动既有稀疏注意力前后向核函数执行，共享前缀在 KV 显存中只存一份。
