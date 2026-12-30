---
sidebar_label: "HybridFlow: A Flexible and Efficient RLHF Framework"
sidebar_position: 7
---

# HybridFlow: A Flexible and Efficient RLHF Framework

发表于 [EuroSys '25](https://doi.org/10.1145/3689031.3696075)（[arXiv:2409.19256](https://arxiv.org/abs/2409.19256)，开源实现为 [verl](https://github.com/volcengine/verl)）。

作者：Guangming Sheng¹、Chi Zhang²、Zilingfeng Ye²、Xibin Wu²、Wang Zhang²、Ru Zhang²、Yanghua Peng²、Haibin Lin²、Chuan Wu¹（¹香港大学，²ByteDance）

## 动机和挑战

RLHF 数据流由 actor、critic、reference 与 reward 等多个 LLM 节点组成，每个节点内部都是分布式训练或生成程序，节点间则涉及跨并行组的多对多张量通信。传统 RL 框架采用单控制器（Single-Controller）统一调度计算与通信，在 LLM 分布式执行中会产生高昂的控制下发开销；现有 RLHF 系统转而采用多控制器（Multi-Controller）范式，却将分布式计算与跨模型通信强耦合，导致算法改动与设备放置僵化。此外，actor 在训练与生成两阶段具有截然不同的并行偏好，切换阶段的权重重分片（resharding）往往带来显著的显存冗余与跨卡通信延迟。

## 整体架构

![HybridFlow 整体架构](photo/architecture.png)

如图所示，HybridFlow 将单控制器与多控制器结合为混合编程模型，在高层保持算法编排的灵活性，在底层保留分布式引擎的执行效率。用户以单控制器脚本定义 RLHF 数据流、模型配置与设备配置，底层则由封装了 Megatron-LM、FSDP、vLLM 等后端的 `ParallelWorker` 以多控制器方式执行各节点内部的分布式计算。`Resource Pool` 负责管理物理 GPU 集群，配合自动设备映射（Auto Mapping）决定各模型的共置或分离放置方案，使 PPO、ReMax、Safe-RLHF 等不同算法都能以少量代码灵活切换并行与部署形态。

## 混合编程模型与分层 API

HybridFlow 通过分层 API 将节点内计算与节点间数据依赖彻底解耦。在多控制器层，`ParallelWorker` 统一封装各模型的分布式初始化与单步计算接口，屏蔽底层训练与推理框架差异；在单控制器层，系统以 `@register` 装饰器为模型方法绑定 `Transfer Protocol`，每个传输协议由 `collect` 与 `dispatch` 两个原语组成，负责在任意并行切分之间自动收集并分发数据。借助内置的 `3D_PROTO`、`DP_COMPUTE_PROTO` 等协议，算法逻辑与并行策略、设备放置解耦，用户只需编写接近单机伪代码的控制流即可驱动大规模分布式 RLHF 训练。

## 3D-HybridEngine 与零冗余重分片

![3D-HybridEngine 单轮迭代工作流](photo/hybrid-engine.png)

如图所示，为解决共置部署下 actor 在训练与生成阶段的最优并行策略冲突，HybridFlow 设计了 `3D-HybridEngine`，允许同一组 GPU 在两阶段采用不同的 3D 并行切分（通常生成阶段采用更大的 DP 与更小的 TP/PP 以提升吞吐）。每一轮迭代中，引擎先在训练与生成并行组间通过 All-Gather 聚合并重排 actor 权重，随后按生成组加载提示词并行推理、在组内同步生成的完整序列，最后直接按训练切分丢弃多余分片进入反向更新，避免了额外的副本驻留。

![HybridFlow 零冗余模型重分片与 Micro-DP 分组优化](photo/resharding.png)

如图所示，若训练与生成阶段沿用朴素的并行分组方式，All-Gather 会先在每张卡上拼出完整权重再丢弃无用分片，造成严重的显存冗余与通信浪费。`3D-HybridEngine` 引入 Micro-DP 分组方法，重新编排生成阶段各 rank 的 TP 归属，使每个 Micro-DP 组内的 GPU 仅需交换彼此生成所需的权重分片，实现真正的零冗余权重重分片并将重分片通信开销降至最低。在此基础上，自动设备映射器在共置与独立放置空间中搜索各模型最优的 GPU 分配与并行配置，使 HybridFlow 在多种模型规模与 RLHF 算法上取得 $1.53\times$ 至 $20.57\times$ 的端到端吞吐提升。
