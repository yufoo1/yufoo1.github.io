---
sidebar_label: "MiniMax-M1: Scaling Test-Time Compute Efficiently with Lightning Attention"
sidebar_position: 2
---

# MiniMax-M1: Scaling Test-Time Compute Efficiently with Lightning Attention

arXiv 技术报告（[arXiv:2506.13585](https://arxiv.org/abs/2506.13585)）。

作者：MiniMax Team（MiniMax）

## 架构定位与测试时计算效率

MiniMax-M1 是首个开源的大规模混合注意力推理模型，基于 456B 总参数、45.9B 激活参数的 MiniMax-Text-01（7:1 Lightning Attention 与 Softmax Attention 混合 MoE）构建，原生支持 1M 输入上下文与最高 80K 思考输出预算（发布 40K 与 80K 两个版本）。随着推理链拉长，标准 softmax 注意力的二次开销迅速主导推理与 RL rollout 成本，而 Lightning Attention 使 MiniMax-M1 在生成 64K token 时计算量不足 DeepSeek-R1 的 50%，在 100K token 处仅为约 25%。训练先在 7.5T 推理密集语料（STEM、代码、书籍与推理占比提至 70%）上经四阶段平滑续训至 1M 上下文（避免浅层与深层衰减率差异引发梯度爆炸），再经长 CoT 冷启动 SFT，最后开展覆盖数学、41 类 SynLogic 逻辑合成题、竞赛编程、容器化软件工程沙盒与通用任务的混合 RL；依托架构效率与新算法，完整 RL 仅用 512 张 H800 耗时三周（约 53.47 万美元租金）即完成。

## CISPO：面向长推理的权重裁剪强化学习

![GRPO、DAPO 与 CISPO 在 AIME 2024 上的训练曲线对比：CISPO 以一半训练步数达到 DAPO 同等水平](photo/cispo-comparison.png)

在混合架构上直接应用 PPO/GRPO 时，诸如 `Wait`、`However`、`Recheck` 等决定推理路径分叉的反思 token 初始概率极低，在首轮更新后往往产生极大重要性采样比 $r_{i,t}(\theta)$，被标准 trust-region 裁剪直接置零梯度，在每批 16 轮 off-policy 更新下即便放宽 DAPO 上界仍导致长 CoT 难以涌现。为此，本文提出 Clipped IS-weight Policy Optimization（CISPO），放弃裁剪 token 更新量，转而直接对停止梯度后的重要性采样权重本身进行裁剪，保留全部 token 的梯度贡献：

$$
\mathcal{J}_{\text{CISPO}}(\theta) = \mathbb{E}_{(q,a)\sim\mathcal{D}, \{o_i\}_{i=1}^G \sim \pi_{\theta_{\text{old}}}}\!\left[\frac{1}{\sum_{i=1}^G |o_i|}\sum_{i=1}^G\sum_{t=1}^{|o_i|} \mathrm{sg}\!\left(\hat{r}_{i,t}(\theta)\right)\hat{A}_{i,t}\log\pi_\theta(o_{i,t}\mid q, o_{i,<t})\right]
$$

$$
\hat{r}_{i,t}(\theta) = \mathrm{clip}\!\left(r_{i,t}(\theta),\, 1 - \epsilon_{\text{low}}^{\text{IS}},\, 1 + \epsilon_{\text{high}}^{\text{IS}}\right)
$$

该目标沿用 GRPO 组相对优势 $\hat{A}_{i,t}$ 与 token 级损失（不设 KL 惩罚，实践中不限制下界而仅调 $\epsilon_{\text{high}}^{\text{IS}}$），在抑制离策略方差的同时确保关键低概率反思 token 持续获得梯度更新。如图所示，在 Qwen2.5-32B-base 受控实验上，CISPO 显著超越 GRPO 与 DAPO，仅用 50% 步数即达到 DAPO 相当精度。

## 混合注意力大规模 RL 稳定性与奖励去偏

![训练模式与推理模式 token 概率相关性对比：将 LM 输出头提升至 FP32 后皮尔逊相关系数由 0.9873 提升至 0.9971](photo/precision-mismatch.png)

在混合线性注意力上扩展大规模 RL 面临三项独特工程挑战：第一，**训推精度失配**，如图所示，初期 rollout 推理核与训练核计算的 token 概率相关系数仅约 0.987，直接阻断奖励增长；逐层排查定位到 LM 输出头存在大幅值激活，将 LM 输出头精度提升至 FP32 后相关系数跃升并稳定在 0.997 以上，彻底打通奖励上升通道。第二，**优化器超参敏感**，M1 训练梯度跨度从 $10^{-18}$ 至 $10^{-5}$（多数低于 $10^{-14}$），默认 AdamW 参数会导致不收敛，调整为 $\beta_1=0.9, \beta_2=0.95, \epsilon=10^{-15}$ 后恢复稳定。第三，**重复生成早停与奖励长度去偏**，针对复杂样本诱发的病态循环，当连续 3,000 个 token 概率均高于 0.99 时自动截断 rollout；在无规则验证的通用任务上，针对生成式奖励模型（GenRM）易偏好冗长 CoT 的长度偏置，系统在 RL 过程中持续在线监测并对偏置样本周期性校准，同时用从 40K 到 80K 的阶段式长度扩展释放测试时计算增益。
