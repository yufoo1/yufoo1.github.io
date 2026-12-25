---
sidebar_label: "π1: Action-native pre-training for long-horizon reasoning and dexterous control"
sidebar_position: 1
---

# π1: Action-native pre-training for long-horizon reasoning and dexterous control

技术报告（2026，[PDF](https://www.pi.website/download/pi1.pdf) / [官方博客](https://www.pi.website/blog/pi1)）。

作者：Physical Intelligence（Physical Intelligence）

## 动作原生预训练与整体架构

现有 Vision-Language-Action（VLA）模型大多从现成视觉语言模型微调而来，视觉表征偏向图文语义描述，缺少接触动力学与精细操作先验。$\pi_1$ 提出**动作原生（Action-Native）预训练**：直接从纯语言基座 **Qwen3-8B** 出发，配合从零训练的视觉编码器，在互联网图文、第一人称人类视频与机器人轨迹的混合语料上联合预训练感知、具身推理与动作生成，统一表示为：

$$
(l', a', I') = \pi\!\left((l, s, I)_{1:N}\right)
$$

其中输入交错包含语言指令 $l$、本体状态 $s$ 与多视角图像/视频 $I$，模型同步产出中间文本推理 $l'$、连续动作块 $a' \in \mathbb{R}^{T \times d}$ 与未来视频潜变量 $I'$。整体采用 Mixture-of-Transformers 架构，由 **8B VLM 主干**、**动作与视频生成专家**及 **Value 专家**三部分构成；两个专家拥有独立权重并共享主干 KV Cache，训练中通过 Knowledge Insulation 隔断专家梯度回传，防止破坏语言与推理主干。

## 机器人导向视觉编码与滑窗视觉记忆

从零训练的 ViT-g/16（NaViT 变分辨率打包）在常规图文对比与描述目标之外，显式加入了三类机器人感知监督：动作 $\ell_1$ 与动作对比损失、物体边界框/关键点定位，以及深度/法向量/分割掩码的稠密预测。视觉记忆采用滑动窗口注意力，每步仅关注当前多视角画面及 1 Hz 采样下的前 5 帧历史，推理时滚动淘汰最旧帧，使单步显存与计算开销与任务总时长无关。

## 联合流匹配专家与分位数优势条件化

生成专家在同一前向中以 Conditional Flow Matching 联合建模连续动作块与冻结视频 VAE 编码的未来视频潜变量，借助非对称注意力掩码让噪声视频特征关注动作嵌入、而动作不依赖未来视频，从而**推理期完全省去视频生成开销**。两类目标采用解耦噪声调度（动作沿用 $\beta$ 分布，视频偏重高噪声以迫使模型学习场景动力学），并引入共享时间原点的多视角 mRoPE 与视频自流辅助损失。

为从次优演示与自主 rollout 中持续变强，Value 专家与策略共用主干，以分布时序差分（TD）损失联合学习 $V^{\pi_{\text{ref}}}$ 与 $Q^{\pi_{\text{ref}}}$，将动作最优性编码为连续分位数 $q \in [0, 1]$ 输入条件——推理时令 $q \to 1$ 即可提取近最优策略。

## 多层级异步具身推理与长程记忆

面对数分钟级复杂物理任务，$\pi_1$ 将决策拆解为**长期文本记忆**（维护待办/已完成子任务清单及关键物体状态）、**任务级规划**（每 1–2 秒运行一次）与**运动级推理**（每 ~250 ms 运行一次，直接规划夹爪开合与借力翻转等微操），并在推理期按不同频率异步并发执行、最大化共享主干计算。在开放世界未见环境评测中，$\pi_1$ 的 50% 进度物理任务时域达到 **6 分 53 秒**，约为前代 $\pi_{0.7}$（39 秒）的 **10.6×**。
