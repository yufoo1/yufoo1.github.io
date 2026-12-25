---
sidebar_label: "Sleep-Time Training: From Deployment Experience to Persistent Agent Improvement"
sidebar_position: 1
---

# Sleep-Time Training: From Deployment Experience to Persistent Agent Improvement

arXiv 预印本（[arXiv:2611.39784](https://arxiv.org/abs/2611.39784)）。

作者：Runze Liu, Haoran He, Wang You, Chen Hu, Daxin Jiang, Ling Pan 等（香港科技大学、中国科学院自动化研究所、中国科学技术大学、阶跃星辰）

## 动机：从被动记忆到主动权重巩固

个人智能体在跨天多会话中持续接收用户纠偏、隐式偏好与工具失败反馈，但部署后其策略权重通常完全冻结。现有改进路线均偏被动：Test-Time Scaling 在线增加推理算力、拉高用户等待延迟且收益无法留存；外部记忆或技能库仅把历史经验留在 prompt 之外，受制于检索召回与上下文窗口。

受人类“日间编码、夜间睡眠巩固”的启发，本文提出 **Sleep-Time Training（STT）**：在不增加任何在线推理成本的前提下，利用两次会话间的空闲时段（如夜间），将当日交互轨迹直接内化为持久化的策略权重更新 $\theta_{d+1} = \mathcal{U}(\theta_d, \mathcal{H}_d; B_d)$，使智能体在次日即便提示词不再明示偏好也能主动做好。

## 两阶段睡眠训练框架

![Sleep-Time Training（STT）整体框架：日间采集真实交互轨迹，夜间经阶段一纠错演示 SFT 与阶段二迭代单步修复 GRPO 完成策略权重更新](photo/stt-overview.png)

真实部署轨迹充满级联工具错误且成功率极低，直接跑结果导向 RL 会因缺乏正样本信号而崩溃。如图所示，STT 用两阶段流程把嘈杂轨迹转化为稠密、可靠的监督信号：

- **阶段一：环境验证的纠错演示 SFT**。辅助模型依据公开任务描述与工具定义诊断原始轨迹错误，重写修正后的动作序列并**在重置环境中真实重放执行**（绝不伪造工具观测）。仅通过公开任务校验与结构合法性检查的轨迹才会进入 $\mathcal{D}_{\text{SFT}}$，仅对助手 token 计算标准交叉熵损失，快速将弱策略的动作先验拉回可执行轨道。
- **阶段二：迭代单步修复与组相对 RL（GRPO）**。冻结当前策略 $\pi_{\text{old}}$ 采样轨迹后，辅助模型按时间顺序定位**最早出错的单个动作** $t^\star$，仅基于 $t^\star$ 之前的可见历史给出单个替换动作 $\tilde{a}_{t^\star}$，随即重置环境重放前缀、执行该替换步，并让智能体自己续写完剩余轨迹：

$$
\tilde{\tau} = \mathrm{Replay}(a_{<t^\star}) \oplus \tilde{a}_{t^\star} \oplus \mathrm{Continue}_{\pi_{\text{old}}}(\tilde{h}_{t^\star+1})
$$

该局部修复循环直至轨迹通过审查，最终把原始轨迹与修好后的轨迹组成对照对 $(\tau, \tilde{\tau})$，由独立评分器给出二值结果奖励，并用带截断的重要性采样 GRPO 目标优化策略。这种设计既为 RL 提供了高密度离策略正负对比，又让智能体自身 rollout 留在闭环内，避免退化为对辅助模型的机械行为克隆。

## 跨天持续适应评测（STT-Bench）

为隔离评估跨天留存、隐式偏好内化与未见工作流迁移，作者基于 256 个真实 MCP 服务文档构建了四天期有状态基准 **STT-Bench**（20 个基础任务族 + 20 个留出泛化族），并设置 L0–L3 四档逐渐撤去偏好提示的评测难度。在 Qwen3.5-4B/9B 与 Qwen3-30B-A3B 上，STT 均大幅超越外部记忆（ReasoningBank / MemEvolve）与在线 RL 基线，且收益在连续睡眠周期中稳定保持并迁移至未见任务族。
