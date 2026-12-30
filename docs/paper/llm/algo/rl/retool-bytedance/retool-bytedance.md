---
sidebar_label: "ReTool: Reinforcement Learning for Strategic Tool Use in LLMs"
sidebar_position: 2
---

# ReTool: Reinforcement Learning for Strategic Tool Use in LLMs

arXiv 预印本（[arXiv:2504.11536](https://arxiv.org/abs/2504.11536)）。

作者：Jiazhan Feng、Shijue Huang、Xingwei Qu、Ge Zhang、Yujia Qin、Baoquan Zhong、Chengquan Jiang、Jinxin Chi、Wanjun Zhong（ByteDance Seed）

## 动机和挑战

以 DeepSeek-R1 为代表的纯文本推理模型虽然在自然语言思维链上表现出色，但在高精度数值计算、复杂方程求解与几何推导等结构化子任务上仍容易出现算术幻觉与冗长试错。代码解释器（Code Interpreter，CI）天然擅长精确计算，但传统工具集成推理大多依赖人工标注轨迹做监督微调（SFT）或启发式 prompt 引导，难以让模型自主学会“何时调用、如何纠错以及何时回归文本推导”。ReTool 提出基于结果奖励的强化学习范式，在推理 rollout 内部动态交织实时代码执行，驱动模型自发涌现高效的战略性工具使用能力。

## 整体框架与冷启动构建

![纯文本 RL 训练与 ReTool 交织代码执行 RL 训练流程对比](photo/retool-sandbox.png)

如图所示，ReTool 包含两阶段流程：首先通过合成数据流水线完成工具集成推理冷启动（Cold-Start SFT），随后在 verl 框架下接入异步代码沙箱开展多轮交织执行 RL。在冷启动阶段，团队从公开数学数据集（如 Open-Thoughts）筛选并自动将纯文本推理中的密集计算步骤改写为可执行代码与解释器输出，经格式与结果双重校验后微调基座模型，使其在进入 RL 前即具备基本的 `<code>...</code>` 语法与解释器交互格式，避免初期盲目探索带来的低效冷启动。

## 交织代码执行的 RL 算法与奖励设计

在 RL 阶段，ReTool 基于 PPO（并将 KL 系数设为 $0$ 以鼓励策略探索）优化包含外部解释器交互的混合轨迹 $[t_1 \oplus c_1 \oplus f_1 \oplus \dots \oplus o]$：

$$
\mathcal{J}_{\text{PPO}}(\theta) = \mathbb{E}_{(q,a)\sim\mathcal{D},\, o_{\le t}\sim\pi_{\theta_{\text{old}}}(\cdot \mid q)} \left[ \min\!\left( \frac{\pi_\theta(o_t \mid q, o_{<t}; \mathcal{CI})}{\pi_{\theta_{\text{old}}}(o_t \mid q, o_{<t}; \mathcal{CI})} \hat{A}_t,\; \operatorname{clip}\!\left(\frac{\pi_\theta(o_t \mid q, o_{<t}; \mathcal{CI})}{\pi_{\theta_{\text{old}}}(o_t \mid q, o_{<t}; \mathcal{CI})}, 1-\epsilon, 1+\epsilon\right)\hat{A}_t \right) \right]
$$

其中 $\mathcal{CI}$ 表示外部代码解释器环境。Rollout 过程中，模型生成文本推理并在检测到终止标签 `</code>` 时暂停解码，异步沙箱解析并执行代码，再将运行结果或完整报错信息包裹于 `<interpreter>...</interpreter>` 中拼回上下文继续生成，直至输出最终答案。奖励函数完全采用极简的二值规则结果奖励（答对为 $+1$，否则为 $-1$），刻意不设代码可执行率等中间过程奖励以杜绝 reward hacking，仅靠最终正确性驱动模型自主探索最优工具调用时机、算法选型与报错自纠正（code self-correction）。

## 面向工具交互的系统优化

为保证多轮沙箱交互下的训练稳定性与高吞吐，ReTool 在 verl 中引入三项关键工程设计：其一是 **Interpreter Feedback Mask**，在策略梯度与损失计算中严格掩码 `<interpreter>...</interpreter>` 内的外部反馈 token，防止环境输出扰乱策略分布；其二是 **KV Cache Reuse**，每次触发 `</code>` 暂停执行时完整缓存前序文本与代码的 KV Cache，待沙箱返回后仅增量 prefill 解释器反馈片段，显著降低多轮生成的显存与计算开销；其三是分布式**异步代码沙箱池**，多个沙箱 worker 按自身负载并发拉取代码执行任务，避免慢请求阻塞 rollout 流水线。在 Qwen2.5-32B-Instruct 上，ReTool 仅用 400 步即在 AIME 2024 取得 **67.0%** 准确率（大幅超越纯文本 RL 1080 步的 40.0%），并在扩展配置下达到 **72.5%**。
