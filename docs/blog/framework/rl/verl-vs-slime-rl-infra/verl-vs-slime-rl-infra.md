---
sidebar_label: "大模型 RL 基础设施演进：verl 与 slime / Miles 架构对照及工程选型"
sidebar_position: 1
---

# 大模型 RL 基础设施演进：verl 与 slime / Miles 架构对照及工程选型

本文串联仓库中已收录的 14 篇大模型 RL 系统与算法笔记，沿**整体框架 → 异步调度与长尾治理 → 权重同步传输 → MoE 训推一致与低精度 → 上层算法与多轮工具调用**五条主线，系统对照当前最主流的两大开源路线——`verl`（HybridFlow 系）与 `slime / Miles`（SGLang 原生全异步系），给出面向不同模型规模与业务形态的工程选型参考。

## 四层演进图谱：为什么 RL Infra 会迅速分化

2024–2026 年，大模型后训练从短回复 RLHF 转向数万 token 长思维链推理、多轮沙箱工具交互与万亿级稀疏 MoE，使得 RL 系统瓶颈发生结构性转移：生成阶段耗时占比攀升至 **80% 以上**，P99 长尾序列长度超过中位数十倍；与此同时，分离部署下 TB 级权重的高频分发与异构训推引擎间的数值偏移（尤其是 MoE 专家路由分歧）成为决定集群能否跑稳、跑满的生死线。

![大模型 RL 基础设施四层技术图谱](photo/rl-infra-landscape.png)

如图所示，这一演进在系统栈的四个层次上各自沉淀出了代表性工作，也直接塑造了今天 `verl` 与 `slime / Miles` 两条迥异但互补的工程哲学。

## 整体框架对照：verl vs. slime / Miles 与 GLM-5 生产栈

![verl 与 slime / Miles 端到端数据流与训推对齐路径对照](photo/verl-vs-slime-arch.png)

如图所示，两大体系的根本分歧在于**“优先优化共置编程灵活性，还是优先优化超大 MoE 分离全异步生产闭环”**：

- **`verl`（[HybridFlow](../../../../paper/llm/infra/rl/hybridflow-bytedance/hybridflow-bytedance.md)）**：以单控制器编排全局 RLHF 数据流、多控制器 `ParallelWorker` 执行各节点内部分布式计算，通过 `@register` 绑定 `Transfer Protocol` 解耦算法逻辑与并行策略。在共置部署下，其核心武器是 `3D-HybridEngine` 与 Micro-DP 零冗余重分片，让同一组 GPU 在训练与推理间以最小通信开销切换最优 3D 并行切分。由于抽象清晰、同时兼容 FSDP / Megatron 与 vLLM / SGLang，它迅速成为算法社区事实上的实验底座（如 [DAPO](../../../../paper/llm/algo/rl/dapo-bytedance/dapo-bytedance.md)、[ReTool](../../../../paper/llm/algo/rl/retool-bytedance/retool-bytedance.md)、[GiGPO / verl-agent](../../../../paper/llm/algo/rl/gigpo-verl-agent/gigpo-verl-agent.md) 均直接构建其上）。
- **`slime` 与演进版 [Miles v0.1](../../../../paper/llm/infra/rl/miles-radixark/miles-radixark.md)**：深度绑定 SGLang 推理集群与 Megatron-LM / FSDP 训练后端，围绕“组件可验证、可定制、面向超大 MoE 全异步生产”设计。推理侧由 SGLang Router 提供 Session/DP-rank 亲和路由以保前缀 KV Cache，并默认以**样本粒度（sample granularity）**即时补位避免整组等慢轨；中间层插入 **TITO（Token-In-Token-Out）会话网关**，透传精确 token ID、采样 logprob 与 MoE 路由专家编号，配合 `straw` 持久化队列解耦大规模轨迹缓冲；扩展方式上不强迫修改内核，而是通过 `--custom-generate-function-path`、`--custom-rm-path`、`--custom-tis-function-path` 等函数路径钩子注入多轮工具与自定义奖励。
- **[GLM-5（§3.6 生产落地）](../../../../paper/llm/model/glm/glm-5/glm-5.md)**：直接验证了 `slime` 体系在 744B-A40B 超大 MoE 上的工业可行性——训推物理分离 + PD 分离 + FP8/MTP 推理加速 + 一致性哈希固定 DP 节点复用前缀 KV + TITO 网关防重分词错位，支撑超千路并发与万级软件工程/终端沙箱交互；在 [Miles v0.1](../../../../paper/llm/infra/rl/miles-radixark/miles-radixark.md) 的 64 卡 GB300 复现中，GLM-5.2 744B 在 64K 上下文下的中位单步耗时压至 263 秒、训推 KL 稳定在 0.0369。

## 异步调度与长尾治理：从同步融合到轨迹级异步

无论底层采用哪套框架，只要进入长推理或多轮 Agent 阶段，消除长尾气泡都是第一吞吐杠杆。仓库中的五篇系统工作恰好构成一条清晰的演进谱系：

| 系统 | 部署与同步范式 | 长尾与气泡核心解法 | 代价与适用边界 |
| --- | --- | --- | --- |
| [RLHFuse](../../../../paper/llm/infra/rl/rlhfuse-pku/rlhfuse-pku.md)（NSDI '25） | 同步共置 | 尾部样本连同 KV 聚拢迁移提前释放推理卡做前向；Actor/Critic 双向交错填 PP 气泡 | 零策略陈旧度；受限于共置异构卡能力 |
| [StreamRL](../../../../paper/llm/infra/rl/streamrl-pku/streamrl-pku.md) | 分离流式（同步 / 1-step 异步） | 单样本即流式送训打破整批屏障；离线长度排序器隔离最慢 20% 长尾至小批专用实例；动态扩缩 SGS | 适合单轮长推理与跨机房异构卡部署 |
| [AReaL](../../../../paper/llm/infra/rl/areal-ant/areal-ant.md)（NeurIPS '25） | 完全异步分离 | 新权重到达即**中断在途长轨**、重算 KV 后用新策略续写；陈旧度上界 $\eta$ 背压 + 解耦 PPO | 吞吐提速最高 $2.77\times$；需承受中断 prefill 与跨版本拼接 |
| [Laminar](../../../../paper/llm/infra/rl/laminar-bytedance/laminar-bytedance.md) | **轨迹级完全异步** | 打破全局权重同步锁步，各副本独立拉新权重；同版本欠载副本用 Best-Fit **Repack** 动态合并长尾 | 千卡提速最高 $5.48\times$；长尾不再卡死全局或丢弃进度 |
| [Heddle](../../../../paper/llm/infra/rl/heddle-pku/heddle-pku.md) | 多轮 Agentic 专用编排 | 工具调用间隙异步预测剩余长度 + 保留前缀 KV 抢占；**异构模型并行**（长轨高 TP 降延迟、短轨低 TP 保吞吐） | 针对多轮交互中“工具耗时 + 长度动态分化”痛点，吞吐提升最高 $2.5\times$ |

从演进趋势看，单轮长推理中 `AReaL` 与 `Laminar` 已经证明：**把同步粒度从 Batch 拆到 Trajectory，并显式约束陈旧度或靠 Repack 挤出长尾空闲**，能把生成集群利用率拉近理论上限；而进入多轮工具调用后，单步请求路由会彻底丢失轨迹上下文，必须引入类似 `Heddle`（或 `Miles` 亲和路由 + 样本补位）的**轨迹感知调度**。

## 权重同步传输层：打通千卡弹性与跨机房的最后一公里

当训练与推理走向物理分离并接入弹性 Spot 实例或跨数据中心集群，TB 级权重同步本身就会反客为主（如 Kimi K2 1T 做一次全量 NCCL 广播耗时接近一分钟）。四类方案按弹性与规模递进：

1. **共置本地换手**：`verl` 的 `3D-HybridEngine`（Micro-DP All-Gather）与 `Miles` 共置模式下的 `CUDA IPC`，免去跨机网络搬运，适合千卡以内中小规模同构集群。
2. **分桶多路径适配（[Miles v0.1](../../../../paper/llm/infra/rl/miles-radixark/miles-radixark.md)）**：按 512 MB 分桶完成 TP 聚合与格式转换（MoE 路由专家单走第二遍 expert pass），按网络拓扑灵活切换 NCCL Broadcast、点对点 RDMA 或无共享高速网时的 Disk-Delta。
3. **CPU Relay 异步参数层（[Laminar](../../../../paper/llm/infra/rl/laminar-bytedance/laminar-bytedance.md)）**：Trainer 经 RDMA 将分片异步推至单台 Master Relay 的 CPU 内存后立刻继续下一轮训练，由 CPU 侧完成重分片并沿容错流水线广播至各推理机 Relay；推理机通过本地 PCIe 共享内存按需拉取，单机故障可在 1 秒内以 $O(1)$ 重构链路。
4. **无落盘引用存储与流水线复制（[TensorHub](../../../../paper/llm/infra/rl/tensorhub-bytedance/tensorhub-bytedance.md)，SOSP '26）**：提出 **Reference-Oriented Storage（ROS）**——中心 Reference Server 不存权重本体，只追踪哪些推理 GPU 显存持有某版本张量引用；新节点拉取时采用**边收层张量、边成新数据源**的流水线复制树，跨数据中心仅让单种子跨城拉取一次。在独立、弹性扩缩容与跨机房三类场景下，GPU 总停顿时间分别骤降最高 **$6.7\times$、$4.8\times$ 与 $19\times$**，彻底摆脱静态 NCCL 通信组对 Spot 抢占的脆弱性。

## MoE 训推一致与低精度闭环：从“事后修补”到“源头对齐”

在大规模 MoE RL 中，SGLang/vLLM 与 Megatron/FSDP 在算子融合、batch 形状与低精度舍入上的浮点级差异，会被 MoE 路由器的 Top-$K$ 离散截断急剧放大（[R3](../../../../paper/llm/infra/rl/r3-routing-replay/r3-routing-replay.md) 实测 Qwen3-30B-A3B 高达 **94%** 的 token 在至少一层发生专家切换），最终导致训推 logprob 漂移与训练坍塌。目前工业界已形成由结构层、目标层到算子层的**四层联防体系**（对应 `slime` 官方 `policy-mismatch` / `low-precision` 与 `Miles` 生产实践）：

- **结构层消除错位（TITO + R3）**：多轮场景强制用 **TITO** 传递精确 token ID 杜绝文本重分词分歧；MoE 场景开启 **[R3](../../../../paper/llm/infra/rl/r3-routing-replay/r3-routing-replay.md)**（`--use-rollout-routing-replay`），由推理引擎返回每个 token 的路由掩码并在训练前向精确重放（保留训练侧路由器打分参与梯度反传），仅增加 **3.45%** 端到端耗时即根治路由分歧坍塌。更巧妙的是，**[ReLibra](../../../../paper/llm/infra/rl/relibra-pku/relibra-pku.md)** 直接把 R3 捕获的精确路由日志“化害为利”——在训练开始前预知每个微批次的专家热点，通过批间跨节点重排与批内共享缓冲区动态副本复制，把 MoE RL 训练吞吐反向拉高最高 **1.6×**。
- **目标层修正残余偏移（TIS / Clip-or-Pop / IcePop）**：针对异构后端仍残余的采样概率比 $r = \exp(\log\pi_{\text{train}} - \log\pi_{\text{rollout}})$，`slime / Miles` 与 `GLM-5` 提供 **Truncated Importance Sampling（TIS）**（默认将 $r$ 截断至 $[0, 2]$ 压制离群权重）以及 **Clip-or-Pop / IcePop**（直接将越界离群 token 的梯度掩码清零），防止极端比率把梯度炸飞。
- **低精度同量化契约**：在 `slime / Miles` 的 `low-precision` 配方中，FP8 blockwise（$128\times 128$）、MXFP8（$1\times 32$）与 NVFP4（$1\times 16$）均遵循严格约束——要么训推前向采用完全一致的量化逻辑（NVFP4 强制全链路同量化，反向可选反量化回 BF16），要么采用“BF16 训练 + FP8 推理”的兼容过渡模式，严禁两端随意混配不同量化协议。
- **算子层逐位对齐（True-On-Policy Alignment）**：对数值极其敏感的基准验证或高风险长周期任务，`Miles` 进一步提供开关级 **True-On-Policy** 模式——两端锁定同一 FlashAttention-3 核、启用批不变（batch-invariant）GEMM 与确定性 NCCL 归约，并让推理端对成品序列补做一次 prefill 重打分，以一定吞吐换取训推 logprob 差值严格归零。

## 上层算法演进与工程选型清单

基础设施稳定之后，算法侧的三项代表性工作分别补齐了长思维链、实时代码工具与长程多轮 Agent 的关键短板：

- **长思维链稳定扩增（[DAPO](../../../../paper/llm/algo/rl/dapo-bytedance/dapo-bytedance.md)）**：在 GRPO 上去 KL 惩罚，并组合 **Clip-Higher**（解耦 $\epsilon_{\text{high}}$ 防止熵坍塌）、**Dynamic Sampling**（过滤全对/全错无效组）、**Token-Level Loss**（消除长短回复权重失衡）与 **Overlong Reward Shaping**（屏蔽截断噪声 + 缓冲区间线性惩罚），已成为当前 RLVR 训练的默认基线配方。
- **实时工具交织推理（[ReTool](../../../../paper/llm/algo/rl/retool-bytedance/retool-bytedance.md)）**：通过冷启动 SFT + 极简二值结果奖励 PPO，在 rollout 中实时暂停执行异步代码沙箱并严格掩码 `<interpreter>` 反馈损失、复用前序 KV Cache，使模型自发涌现报错自纠正与战略性调用代码能力。
- **长程多轮步级归因（[GiGPO / verl-agent](../../../../paper/llm/algo/rl/gigpo-verl-agent/gigpo-verl-agent.md)）**：针对多轮稀疏奖励下 GRPO 仅有回合级粗粒度信号的痛点，用零额外 rollout 的**锚点状态分组**构造步级相对优势，与回合级优势线性融合；配套 `verl-agent` 用按步解耦的可定制 Memory 替代无脑拼接完整历史，控制长程显存膨胀（若多轮分支共享前缀严重，还可结合 [Tree-MSA](../../../../paper/llm/infra/rl/tree-msa-minimax/tree-msa-minimax.md) 消除分支前缀重算）。

| 业务场景与团队条件 | 推荐技术栈与组合方案 | 核心原因 |
| --- | --- | --- |
| **算法探索 / 科研复现 / 中小规模稠密模型（≤72B）** | **`verl` + DAPO / ReTool / verl-agent**（FSDP + vLLM/SGLang 共置） | 单控制器改算法最快，3D-HybridEngine 共置免运维分离集群，社区配方最全 |
| **百亿–万亿级超大 MoE + 长程多轮 Agentic RL** | **`slime / Miles` + SGLang Router + TITO + R3 + FP8/TIS**（Megatron 5D 并行分离全异步） | 原生闭环解决 MoE 路由分歧、多轮重分词错位与低精度训推漂移，经 GLM-5/5.2 生产验证 |
| **千卡弹性 Spot / 跨机房异构算力扩展** | 在上述任一框架上叠加 **Laminar（Relay + Repack）/ TensorHub（ROS）+ Heddle 轨迹编排** | 彻底打破全局权重锁步与静态 NCCL 通信组脆性，榨干异构卡与多轮沙箱间隙利用率 |
