---
sidebar_label: "AReaL: A Large-Scale Asynchronous Reinforcement Learning System for Language Reasoning"
sidebar_position: 9
---

# AReaL: A Large-Scale Asynchronous Reinforcement Learning System for Language Reasoning

发表于 [NeurIPS '25](https://arxiv.org/abs/2505.24298)（开源实现为 [inclusionAI/AReaL](https://github.com/inclusionAI/AReaL)）。

作者：Wei Fu¹²、Jiaxuan Gao¹、Xujie Shen²、Chen Zhu²、Zhiyu Mei¹²、Chuyi He²、Shusheng Xu¹²、Guo Wei²、Jun Mei²、Jiashu Wang³、Tongkai Yang²、Binhang Yuan³、Yi Wu¹（¹清华大学、²蚂蚁集团、³香港科技大学）

## 动机和挑战

面向长思维链推理模型（Large Reasoning Models，LRM）的 RL 训练需要并发生成数千条长达数万 token 的轨迹，同步 RL 系统在每轮更新前必须等待批次内最长的序列解码完毕，导致大量推理 GPU 长期空转。同时，共置同步系统将推理分摊到全部 GPU 上，拉低了单卡解码 batch size，使生成退化为显存带宽受限阶段，跨卡扩展效率极差。若改用完全异步架构解耦生成与训练，系统又会面临两类新的算法难题：一是训练批次混入来自旧策略的陈旧（stale）样本，破坏收敛稳定性；二是长轨迹在中途遭遇权重更新后，单条序列由多个不同版本的策略分段拼成，违背标准 PPO 单一行为策略的假设。

## 整体架构

![AReaL 全异步强化学习系统架构](photo/areal-architecture.png)

如图所示，AReaL 将生成与训练物理隔离到独立的 GPU 集群，围绕 Interruptible Rollout Worker、Rollout Controller、Reward Service、Replay Buffer、Trainer Worker 与 Parameter Service 构建全异步流水线。Rollout Worker 基于 SGLang 持续解码新请求，完成的轨迹经 Reward Service 打分后写入 Replay Buffer（每条样本仅消费一次以保证新鲜度）；Trainer Worker 基于 Megatron-Core 凑满全局批次即立即更新参数并写入 Parameter Service，随即由 Rollout Controller 向推理侧下发中断与权重刷新信号，使两侧算力持续满载而不必互等。

## 可中断生成与陈旧度控制

![AReaL 可中断生成执行时间线](photo/interruptible-gen.png)

如图所示，当新策略权重就绪时，Rollout Controller 向所有推理节点广播 `update_weights` 中断信号。正在解码的长尾序列会立即暂停，丢弃旧权重计算的 KV Cache 并加载最新参数，随后通过一次快速 prefill 用新权重重算已有前缀的 KV Cache 并继续生成，直至结束或下一次更新。这样既避免了整批等待长尾，也让未完成的超长序列及时切换至更新的策略继续探索。

为防止异步生成跑得过快而堆叠过度陈旧的轨迹，AReaL 引入最大允许陈旧度超参数 $\eta$ 进行吞吐背压控制。设当前策略版本为 $i$、全局训练批大小为 $B$、已提交或生成的轨迹总数为 $N_r$，Rollout Controller 仅在满足以下约束时派发新请求：

$$
\left\lfloor \frac{N_r - 1}{B} \right\rfloor \le i + \eta
$$

其中 $\eta = 0$ 时退化为严格同步 RL；同时 Replay Buffer 优先消费较早生成的样本，使异步加速与样本新鲜度在系统层实现显式权衡。

## 解耦 PPO 目标函数

为处理跨版本陈旧样本以及可中断生成带来的单轨迹多版本拼接，AReaL 采用解耦 PPO（Decoupled PPO）目标，将负责采样的行为策略 $\pi_{\text{behav}}$ 与充当信赖域中心的近端策略 $\pi_{\text{prox}}$ 分离：

$$
J(\theta) = \mathbb{E}_{q \sim \mathcal{D},\, a_t \sim \pi_{\text{behav}}} \left[ \sum_{t=1}^{H} \frac{\pi_{\text{prox}}(a_t \mid s_t)}{\pi_{\text{behav}}(a_t \mid s_t)} \min \left( u_t^{\text{prox}}(\theta)\hat{A}_t,\; \operatorname{clip}\!\left(u_t^{\text{prox}}(\theta), 1-\epsilon, 1+\epsilon\right)\hat{A}_t \right) \right]
$$

其中 $u_t^{\text{prox}}(\theta) = \pi_\theta(a_t \mid s_t) / \pi_{\text{prox}}(a_t \mid s_t)$ 为相对近端策略的概率比，$\pi_{\text{prox}}$ 直接取当前训练步更新前的模型参数（到达训练批次时重算 token 概率，避免维护昂贵的 EMA 副本）。该形式既将策略更新约束在高质量最新策略的信赖域内，又在数学上等价涵盖由多段策略拼接而成的被中断轨迹；在数学与代码推理任务上，AReaL 相比同卡数同步基线取得最高 $2.77\times$ 的训练加速并保持或超越原有精度。
