---
sidebar_label: "Laminar: A Scalable Asynchronous RL Post-Training Framework"
sidebar_position: 10
---

# Laminar: A Scalable Asynchronous RL Post-Training Framework

arXiv 预印本（[arXiv:2510.12633](https://arxiv.org/abs/2510.12633)）。

作者：Guangming Sheng¹、Yuxuan Tong²、Borui Wan¹、Wang Zhang²、Chaobo Jia²、Xibin Wu²、Yuqi Wu²、Xiang Li²、Chi Zhang²、Yanghua Peng²、Haibin Lin²、Xin Liu²、Chuan Wu¹（¹香港大学，²ByteDance Seed）

## 动机和挑战

在长推理与多轮交互的 RL 后训练中，生成阶段耗时可占总训练时间的 83.1%，P99 输出长度可达中位数的十倍以上。现有异步 RL 框架虽通过分离部署与 $k$ 步有界陈旧度流水线缓解等待，却仍依赖 actor 与全部 rollout 副本之间的全局权重同步，形成了僵化的锁步更新节奏：若 $k$ 过小（如单步流水），长尾生成仍会拖垮整体吞吐；若放大 $k$，又会引入过高的策略陈旧度损伤收敛。Laminar 指出，打破这一耦合的关键在于**轨迹级异步（trajectory-level asynchrony）**——每条轨迹独立生成、独立消费，各 rollout 副本无需全局对齐即可按需拉取最新权重，同时在不打断推理的前提下消除副本内部残余的长尾气泡。

## 整体架构

![Laminar 完全解耦的轨迹级异步 RL 架构](photo/laminar-architecture.png)

如图所示，Laminar 构建了由 Trainer Workers、Data Module、Rollout Module 与 CPU Relay Workers 组成的完全解耦架构。Rollout 副本从 Prompt Pool 拉取任务持续解码，未结束的长尾轨迹暂存于 Partial Response Pool，完成后经 Writer 写入 Experience Buffer 供 Trainer 按需采样。由于数据流与参数流完全分离，Trainer、Rollout 与 Relay 各自的故障被严格隔离：rollout 节点宕机仅丢弃少量未完成轨迹而不中断训练，Trainer 故障则从最近 checkpoint 恢复期间 rollout 仍可继续产出数据。

## 基于 Relay Workers 的异步权重同步

![基于 CPU Relay Workers 的分级异步权重同步流程](photo/relay-sync.png)

如图所示，为避免直接从训练 GPU 向海量 rollout 广播权重而挤占宝贵的训练算力或落入存储序列化瓶颈（32B 模型单 4 GB 分片序列化与 TCP 传输即需数十秒），Laminar 在每台推理机的 CPU 侧部署独立的 Relay Worker 组成分布式参数服务。每次更新后，Trainer 仅需通过 RDMA 将新权重分片异步发往一台 Master Relay 的主机内存即可立刻继续下一轮训练；Master Relay 在 CPU 侧完成分片拼接与面向推理并行的重分片（resharding），再沿容错流水线经 RDMA 广播至所有从 Relay 节点。各 Rollout 副本完成手头批次后，随时通过本地 PCIe 共享内存从同机 Relay 零阻塞拉取最新参数；当某台推理机故障时，调度器可在 1 秒内以 $O(1)$ 复杂度重构广播链。

## 动态 Repack 机制消除长尾气泡

![Laminar 动态 Repack 合并同版本长尾轨迹示意图](photo/repack-workflow.png)

如图所示，即便各 rollout 副本独立更新权重，单个副本在生成末尾仅剩少量长尾序列时仍会出现显存与算力空转。Laminar 的 Rollout Manager 持续监控各副本的 KV Cache 占用 $C_{\text{used}}$ 与活跃轨迹数 $N_{\text{reqs}}$，将处于下降期且满足

$$
C_{\text{used}} < \min(C_{\max},\, C_{\text{prev}}) \;\land\; N_{\text{reqs}} < B
$$

的欠载副本纳入候选集合，其中 $C_{\max}$ 为 KV Cache 容量阈值，$B$ 为由 Roofline 模型确定的解码阶段由访存受限转为计算受限的 batch size 上界。调度器在持有相同权重版本的副本组内运行 Best-Fit 装箱算法，优先将占用最小的源副本上的在途长尾轨迹迁移合并到最紧凑的目标副本，从而立刻释放源副本拉取最新权重开启新批次。在 1024 GPU 集群评测中，Laminar 相比现有 SOTA 异步与同步 RL 系统实现了最高 $5.48\times$ 的训练吞吐提升并缩短模型收敛时间。
