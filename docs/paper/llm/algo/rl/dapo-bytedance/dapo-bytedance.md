---
sidebar_label: "DAPO: An Open-Source LLM Reinforcement Learning System at Scale"
sidebar_position: 1
---

# DAPO: An Open-Source LLM Reinforcement Learning System at Scale

arXiv 预印本（[arXiv:2503.14476](https://arxiv.org/abs/2503.14476)，基于 [verl](https://github.com/volcengine/verl) 开源实现）。

作者：Qiying Yu¹²⁴、Zheng Zhang¹、Ruofei Zhu¹、Yufeng Yuan¹、Xiaochen Zuo¹、Yu Yue¹、Weinan Dai¹²⁴、Tiantian Fan¹、Gaohong Liu¹、Juncai Liu¹、Lingjun Liu¹、Xin Liu¹、Haibin Lin¹、Zhiqi Lin¹、Bole Ma¹、Guangming Sheng¹³、Yuxuan Tong¹²⁴、Chi Zhang¹、Hao Zhou²⁴、Mingxuan Wang¹⁴ 等（¹ByteDance Seed，²清华大学智能产业研究院，³香港大学，⁴SIA-Lab）

## 动机和挑战

![DAPO 在 Qwen2.5-32B 基座上的 AIME 2024 准确率曲线](photo/dapo-aime.png)

大规模强化学习已成为激发大模型长思维链推理能力的核心范式，但 OpenAI o1 与 DeepSeek-R1 等前沿报告省略了大量关键算法与工程细节，直接按标准 GRPO 复现极易遭遇熵坍塌（entropy collapse）、梯度噪声与长度失控，难以复现高分。如图所示，DAPO（Decoupled Clip and Dynamic sAmpling Policy Optimization）围绕长推理 RL 的系统性痛点提出四项关键改进，并基于 verl 开源完整训练代码与精选数据集，仅用一半训练步数即在 Qwen2.5-32B 基座上将 AIME 2024 成绩提升至 **50 分**，超越 DeepSeek-R1-Zero-Qwen-32B（47 分）。

## 整体目标与 Clip-Higher

在长思维链推理任务中，模型分布会显著偏离初始参考策略，因此 DAPO 首先移除 KL 惩罚项以释放推理探索空间，并采用规则可验证奖励。针对标准 GRPO 中对称裁剪区间 $[1-\epsilon, 1+\epsilon]$（默认 $\epsilon=0.2$）严重压制低概率探索 token 上升空间、导致策略熵过早坍塌的问题，DAPO 提出 **Clip-Higher**，将上下裁剪阈值解耦为 $\epsilon_{\text{low}}$ 与更高的 $\epsilon_{\text{high}}$（如 $\epsilon_{\text{low}}=0.2$、$\epsilon_{\text{high}}=0.28$）：

$$
\mathcal{J}_{\text{DAPO}}(\theta) = \mathbb{E}_{(q,a)\sim\mathcal{D},\,\{o_i\}_{i=1}^G \sim \pi_{\theta_{\text{old}}}(\cdot \mid q)} \left[ \frac{1}{\sum_{i=1}^{G} |o_i|} \sum_{i=1}^{G} \sum_{t=1}^{|o_i|} \min\!\left(r_{i,t}(\theta)\hat{A}_{i,t},\; \operatorname{clip}\!\left(r_{i,t}(\theta), 1-\epsilon_{\text{low}}, 1+\epsilon_{\text{high}}\right)\hat{A}_{i,t}\right) \right]
$$

放宽上界使低概率的反思、回溯等探索性 token 得以更快获得概率提升，从而在长周期训练中维持健康的策略熵，同时保持较紧的下界 $\epsilon_{\text{low}}$ 防止高概率 token 被过度抑制。

## 动态采样（Dynamic Sampling）

在 GRPO 的组内相对优势估计中，随着模型能力提升，越来越多题目在同一组 $G$ 次采样中全部答对（accuracy $= 1$）或全部答错（accuracy $= 0$）。此时组内奖励方差为零、优势 $\hat{A}_{i,t}=0$，对应样本无法提供任何策略梯度，导致批次内有效梯度样本数不断萎缩、梯度方差飙升。DAPO 施加动态采样约束

$$
0 < \left|\left\{ o_i \mid \operatorname{is\_equivalent}(a, o_i) \right\}\right| < G
$$

在生成阶段持续过采样并过滤掉全对或全错的提示词，直至填满有效训练批次。由于同步 RL 的生成耗时通常由长尾序列主导，这一策略不仅未显著拉长单步时间，反而加快了有效样本效率与收敛速度。

## Token 级损失与超长奖励塑形

![Token 级策略梯度损失对生成熵与平均响应长度的稳定作用](photo/token-level-loss.png)

原始 GRPO 先在单条样本内部按 token 取平均、再对组内样本等权求平均（sample-level loss），使得长推理轨迹中的每个 token 权重被稀释——既削弱了模型从高质量长推理中学习的能力，又无法有效惩罚超长样本里的乱码与重复循环。如图所示，DAPO 改为按组内全部 token 总数归一化的 **Token-Level Policy Gradient Loss**（见上式 $\frac{1}{\sum_{i=1}^G |o_i|}$），使每个 token 无论身处长短回复均获得均等梯度贡献，显著抑制了熵爆炸与病态拉长。

对于触及最大生成长度 $L_{\max}$ 而被截断的样本，直接赋予负奖励会误伤正确但偏长的推理过程，引入严重奖励噪声。DAPO 一方面采用 Overlong Filtering 屏蔽被截断样本的损失，另一方面设计区间平滑惩罚（Soft Overlong Punishment）：

$$
R_{\text{length}}(y) = \begin{cases} 0, & |y| \le L_{\max} - L_{\text{cache}} \\ \dfrac{(L_{\max} - L_{\text{cache}}) - |y|}{L_{\text{cache}}}, & L_{\max} - L_{\text{cache}} < |y| \le L_{\max} \\ -1, & |y| > L_{\max} \end{cases}
$$

在缓冲区 $[L_{\max}-L_{\text{cache}}, L_{\max}]$ 内按超长程度线性施加惩罚并叠加至正确性奖励，温和引导模型收敛至合理推理长度，显著提升长推理 RL 的训练稳定性。
