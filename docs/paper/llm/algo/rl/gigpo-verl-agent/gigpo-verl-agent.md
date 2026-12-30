---
sidebar_label: "Group-in-Group Policy Optimization for LLM Agent Training"
sidebar_position: 3
---

# Group-in-Group Policy Optimization for LLM Agent Training

arXiv 预印本（[arXiv:2505.10978](https://arxiv.org/abs/2505.10978)，开源实现为 [verl-agent](https://github.com/langfengQ/verl-agent)）。

作者：Lang Feng¹、Zhenghai Xue¹、Tingcong Liu¹、Bo An¹²（¹新加坡南洋理工大学，²Skywork AI）

## 动机和挑战

GRPO 等无 critic 的组相对强化学习算法在单轮数学推理任务中取得了显著成功，但在多轮、长程且奖励稀疏延迟的 LLM Agent 环境中面临严峻的信用分配（credit assignment）难题。标准 GRPO 只能将整条多轮轨迹视作整体计算单一的回合级相对优势，无法区分同一轨迹中哪一步决策真正促成成功、哪一步是无效试错；而若模仿树搜索在每个中间状态额外发起多分支 rollout 来估计单步优势，则会带来难以承受的推理算力与环境交互开销。GiGPO（Group-in-Group Policy Optimization）在不引入额外 critic 模型、也不增加任何额外 rollout 的前提下，实现了兼顾全局轨迹质量与单步精细归因的双层相对优势估计。

## 双层组内相对优势（GiGPO）

![GiGPO 回合级与锚点状态步级双层组相对优势估计框架](photo/gigpo-overview.png)

如图所示，GiGPO 对同一任务与相同初始环境并行采样一组 $N$ 条多轮轨迹 $\{\tau_1, \dots, \tau_N\}$，随后在无需额外交互的前提下执行回合级（Episode-Level）与步级（Step-Level）两层分组计算。回合级沿用组内相对归一化，衡量每条完整轨迹的宏观表现 $A^E(\tau_i)$（长程环境下可将归一化因子 $F_{\text{norm}}$ 设为 1 退化为无偏的 Leave-One-Out 估计以提升稳定性）。

步级的核心创新是**锚点状态分组（Anchor State Grouping）**：由于同一任务的多条轨迹从相同初始状态出发，大量环境状态会在跨轨迹乃至单轨迹的不同时间步反复出现。GiGPO 通过轻量哈希表将所有轨迹中相同的环境状态 $\tilde{s} \in \mathcal{U}$ 离线聚类为锚点状态组，并为每一步动作关联折扣回报 $R_t^{(i)} = \sum_{k=t}^{T} \gamma^{k-t} r_k^{(i)}$ 以刻画该动作的长期影响：

$$
G^S(\tilde{s}) = \left\{ \left(a_t^{(i)},\, R_t^{(i)}\right) \;\middle|\; s_t^{(i)} = \tilde{s},\; 1 \le i \le N,\; 1 \le t \le T \right\}, \qquad A^S\!\left(a_t^{(i)}\right) = \frac{R_t^{(i)} - \operatorname{mean}\!\left(\{R_t^{(j)}\}_{G^S(\tilde{s})}\right)}{F_{\text{norm}}\!\left(\{R_t^{(j)}\}_{G^S(\tilde{s})}\right)}
$$

通过比较从同一锚点状态出发的不同动作的长期折扣回报，GiGPO 即使在稀疏终局奖励下也能清晰排序单步优劣（例如先走错再折返的动作会因折扣系数 $\gamma$ 获得低于直接选对动作的优势）。最终，系统将两层优势线性融合为

$$
A\!\left(a_t^{(i)}\right) = A^E(\tau_i) + \omega \cdot A^S\!\left(a_t^{(i)}\right)
$$

代入裁剪策略梯度目标完成更新，在 ALFWorld 与 WebShop 上相比 GRPO 分别取得超过 **12%** 与 **9%** 的性能提升，同时保持与 GRPO 相同的显存占用与 rollout 开销。

## 开源多轮 Agent 框架：verl-agent

![verl-agent 与 RAGEN/Search-R1 多轮训练架构对比](photo/verl-agent-arch.png)

如图所示，随论文开源的 `verl-agent` 基于 verl 扩展而来，专为长程多轮 LLM/VLM Agent RL 设计。相比 RAGEN 或 Search-R1 在每一步都无脑拼接完整多轮历史、导致上下文迅速膨胀与显存受限的做法，`verl-agent` 采用**按步解耦的多轮 rollout 范式（step-wise multi-turn paradigm）**：系统引入可定制的 Memory 模块，允许开发者按任务灵活拼装每一步输入上下文（如保留关键事件、摘要或外部知识），并在更新阶段按独立步骤分别重算概率与反传梯度。框架同时提供支持并行组采样的 Gym 风格环境接口，内置 Search、ALFWorld、WebShop、Sokoban 等多类文本与多模态环境，并原生兼容 GiGPO、GRPO、PPO、DAPO、RLOO 等多种 RL 算法。
