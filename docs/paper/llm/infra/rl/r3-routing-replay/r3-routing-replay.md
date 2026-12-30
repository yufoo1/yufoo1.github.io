---
sidebar_label: "Stabilizing MoE Reinforcement Learning by Aligning Training and Inference Routers"
sidebar_position: 12
---

# Stabilizing MoE Reinforcement Learning by Aligning Training and Inference Routers

arXiv 预印本（[arXiv:2510.11370](https://arxiv.org/abs/2510.11370)）。

作者：Wenhan Ma¹²、Hailin Zhang²、Liang Zhao²、Yifan Song¹²、Yudong Wang¹²、Zhifang Sui¹、Fuli Luo²（¹北京大学，²Xiaomi）

## 动机和挑战

![MoE 路由器将微小浮点噪声放大为显著策略偏移的机制示意](photo/router-amplification.png)

现代 LLM RL 框架通常分离推理引擎（如 SGLang）与训练引擎（如 Megatron-LM），即便二者加载完全相同的权重，算子融合、批处理形状与低精度算术差异仍会带来浮点级扰动。如图所示，稠密模型对微小数值扰动连续不敏感，而 MoE 模型的 Top-$K$ 离散路由天然具有不连续性：当第 $K$ 与第 $K+1$ 个专家的打分接近时，极小的浮点噪声便足以翻转激活专家，并逐层放大为巨大的输出概率偏移。论文在 Qwen3-30B-A3B 上使用 SGLang 与 Megatron 对比分析发现，每层约有 **10%** 的路由器选择不同专家，高达 **94%** 的 token 在至少一层发生路由分歧（平均每 token 约 6 个路由器不一致），导致极端概率偏移 token 的占比比稠密模型（Qwen3-8B）高出一个数量级，最终在长周期 RL 中触发灾难性训练坍塌。

## Rollout Routing Replay（R3）核心机制

![Rollout Routing Replay（R3）工作流程及其对训推概率对齐与验证曲线的改善](photo/r3-overview.png)

如图所示，R3 不依赖事后启发式过滤离群 token（如重要性采样截断或丢弃），而是直接从源头对齐推理与训练的专家路由。在典型 RL 的 Rollout、Recompute（计算旧策略 logprob）与 Update 三个前向阶段中，R3 不同于仅对齐后两者的 Recompute Routing Replay（R2），而是将推理引擎在 rollout 阶段为每个 token 记录的二值路由掩码 $I_{\text{infer}} = \operatorname{TopKMask}(s_{\text{infer}}, K)$ 一并传回训练引擎，并在训练的两个前向阶段精确重放。

重放时，训练引擎保留自身的路由器打分 $s_{\text{train}} = x_{\text{train}} W_r$ 参与 Softmax 与梯度反传，但用推理掩码 $I_{\text{infer}}$ 固定参与计算的专家集合：

$$
g_{\text{replay}, i} = \frac{I_{\text{infer}, i} \exp(s_{\text{train}, i})}{\sum_{j=1}^{M} I_{\text{infer}, j} \exp(s_{\text{train}, j})}, \qquad y_{\text{replay}} = \sum_{i=1}^{M} g_{\text{replay}, i} E_i(x_{\text{train}})
$$

其中 $M$ 为专家总数，$E_i(\cdot)$ 为第 $i$ 个专家网络。该设计一举两得：既强制训推前向激活完全一致的专家组合，显著压低训推策略 KL 散度与极端偏移 token 比例，又保证反向梯度精准更新真实生成该 token 的专家，避免向未参与采样的专家注入梯度噪声。

## 多轮前缀路由缓存与系统开销

在多轮对话与工具调用场景中，推理引擎普遍采用 KV Cache 前缀缓存（Prefix Caching）跳过公共历史前缀的重复 prefill。由于相同前缀 token 的 MoE 路由决策同样保持不变，R3 将推理路由掩码 $I_{\text{infer}}$ 与 KV Cache 绑定缓存，多轮交互时无需重算历史路由即可直接复用。同时，R3 与 GRPO、GSPO、TIS 等策略优化算法及低精度推理正交，可叠加使用（也已原生集成至 slime 与 Miles 框架）。系统开销方面，路由掩码绝大部分时间驻留在主机内存、仅在对应序列进入训练时按需搬运至 GPU；在 Qwen3-30B-A3B（batch size 256、32K 上下文）的端到端实测中，R3 仅增加 **3.45%** 的时间开销，每节点额外占用约 2.5 GB（推理侧）与 1.5 GB（训练侧）CPU 内存，以极低代价稳定了数学与软件工程（SWE）等多场景下的 MoE RL 训练。
