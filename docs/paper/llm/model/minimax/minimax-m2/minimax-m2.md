---
sidebar_label: "The MiniMax-M2 Series: Mini Activations Unleashing Max Real-World Intelligence"
sidebar_position: 3
---

# The MiniMax-M2 Series: Mini Activations Unleashing Max Real-World Intelligence

arXiv 技术报告（[arXiv:2605.26494](https://arxiv.org/abs/2605.26494)）。

作者：MiniMax Team（MiniMax）

## 极小激活预训练架构与设计取舍

MiniMax-M2 系列围绕“极小激活参数释放极致真实世界智能”展开设计：旗舰骨干为 62 层解码器 MoE Transformer，总参数 229.9B、每 token 仅激活 9.8B，隐藏维度 3,072，词表 200,064，经 29.2T tokens 预训练并原生支持 192K 上下文。MoE 层采用 256 个细粒度专家与 top-8 路由，以独立打分的 sigmoid 门控替代零和竞争的 softmax，并引入可学习专家偏置项隐式调节负载均衡，大幅降低对辅助损失的依赖。

在注意力选择上，M2 主动放弃了 MiniMax-01 的混合 Lightning Attention 路线，并在系统测试多种混合 Sliding Window Attention（SWA）方案后确认其在 32K 以上长程检索、多跳推理与复杂智能体任务中存在明显退化，最终全层回归 48 query 头 / 8 KV 头的纯全注意力 GQA 搭配 RoPE。此外，预训练阶段挂载单个 Multi-Token Prediction（MTP，$K=1$）头，并在退火续训阶段通过复制主干权重平滑扩展至 3 个 MTP 模块（$K=3$），先冻结主干微调 MTP 再联合训练，避免随机初始化破坏主干表征，同时为推理期多步投机解码提供草稿路径。

## Forge 智能体原生强化学习系统

![Forge 强化学习系统架构：Agent 侧（兼容黑盒与白盒）、Middleware 中间件层（Gateway Server 与 Data Pool）与 Engines 计算层三层解耦](photo/forge-rl.png)

M2 到 M2.5、M2.7 的能力跃升主要来自高可信、可验证的智能体数据管线（覆盖软件工程 Docker 沙盒、全栈应用开发、终端与办公协作，强调执行反馈与产物对齐奖励）以及如图所示的 Forge 智能体原生 RL 系统。Forge 在模型生成接口处划清策略与环境边界，将 Agent 侧、中间件层（Gateway Server 统一路由补全请求、Data Pool 异步汇聚轨迹）与 Rollout/Train 计算引擎彻底解耦，从而同时兼容暴露上下文管理逻辑的**白盒智能体**与仅经 API 交互的**黑盒智能体**（已验证数百种脚手架与数千种工具格式），后端沿用 CISPO 算法更新策略。

![前缀树合并（Prefix Tree Merging）：将批内共享长前缀的多条多轮补全合并为单棵前缀树，前向仅计算一次公共前缀并在计算损失前无损还原](photo/prefix-tree-merging.png)

面向长程智能体轨迹耗时跨度从数秒到数小时、多轮前缀高度重复的痛点，Forge 引入三项核心系统优化：一是 **Windowed FIFO 调度**，训练端仅在锚定最老未完成任务的滑动窗口（如 $W = 0.3N$）内按完成先后贪心取样，窗内消除队头阻塞、跨窗维持严格 FIFO 顺序，防止早期批次被短易样本垄断导致分布偏移；二是如图所示的 **Prefix Tree Merging**，将同组多轮轨迹中共享的长上下文合并为单棵前缀树，前向仅计算一次公共前缀再分叉处理独立响应，数学上与独立样本训练严格等价却可实现最高 40× 训练加速与显存节省；三是推理端结合与策略通过 top-$K$ KL 散度同步共训的 MTP 投机解码、异构 Prefill-Decode 分离调度以及分布式全局 L3 KV Cache 池，最大化多轮 rollout 吞吐。

## 交错思考与 M2.7 早期自演化闭环

![无思考、扩展思考与交错思考（Interleaved Thinking）对比：M2 在每轮工具调用前后持续保留完整推理状态形成 Plan-Act-Reflect 循环](photo/interleaved-thinking.png)

如图所示，M2 将**交错思考（Interleaved Thinking）**确立为一等智能体建模范式，在单条轨迹中交替产出推理与动作 $\tau = (r_1, a_1, o_1, \dots, r_T, a_T, o_T)$，关键在于跨轮持久化保留历史思考块：

$$
\mathcal{H}_{t+1} = \mathcal{H}_t \oplus [\mathrm{assistant}(r_t, a_t)] \oplus [\mathrm{tool}(o_t)]
$$

该机制使每轮推理都能承接既有假设与中间结论，构成持续的 Plan–Act–Reflect 自纠错循环，而非像无状态推理那样每轮丢弃历史思考被迫重复推导。在此基础上，M2.7 迈出**早期自演化（Self-Evolution）**的一步：围绕“人类定方向、模型做构建”原则搭建 Model Iteration System，让模型在自身零人工代码生成的 Agent Harness 中自主分析运行日志、诊断训练指标异常、修改代码与配置，承担 RL 团队日常 30%–50% 的迭代工作量，并能对内部编程脚手架执行百轮全自主优化实现 30% 评测增益。
