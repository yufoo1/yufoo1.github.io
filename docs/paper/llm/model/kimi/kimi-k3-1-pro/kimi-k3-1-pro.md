---
sidebar_label: "Kimi K3.1 Pro: Advancing Open Intelligence"
sidebar_position: 8
---

# Kimi K3.1 Pro: Advancing Open Intelligence

来源：[官方博客](https://www.kimi.ai/blog/kimi-k3-1-pro)（2026，模型卡见 [Hugging Face](https://huggingface.co/moonshotai/Kimi-K3.1-Pro)）。

作者：Kimi Team（月之暗面）

## 架构增量升级与长上下文稀疏化

Kimi K3.1 Pro 是 K3.1 系列首个开源原生多模态智能体模型，延续 Kimi K3 的 2.8T 总参数、104B 激活参数与 93 层主干规格（1 层稠密层 + Latent MoE 潜空间维度 3584、896 路由专家 top-16 加 2 共享专家、SiTU-GLU 激活、401M 参数 MoonViT-V2 视觉编码器与 MXFP4 权重 / MXFP8 激活量化感知训练），原生支持 1M 上下文窗口，并同步推出 2–3× 吞吐的 Kimi K3.1 Pro Highspeed。架构层面的核心增量在于将 Kimi K3 中全部 24 层全注意力 Gated MLA 替换为 **Gated DeepSeek Sparse Attention（Gated DSA）**，形成 **69 层 KDA + 24 层 Gated DSA** 的线性与稀疏混合注意力布局（DSA 索引器配置 32 头、头维度 128、每 token 选取 Top-K = 2048），显著提升超长上下文下的推理效率。

## 全栈大规模联合强化学习与事实纠偏

在 Kimi K3 基座之上，K3.1 Pro 大幅扩展了横跨数百个下游领域的联合强化学习算力。为保证每份新增 RL 算力都转化为稳定可预测的能力收益，团队对 RL 训练框架、长上下文推理、训练效率、沙盒基础设施、rollout 调度与共享环境质量校验平台进行了全栈协同优化。收益集中体现在四个方向：一是长程自主工程调试（如在数百轮任务与独立评审中主动探测物理仿真器动力学并修复 36 处底层力臂计算错误）；二是 3D 参数化建模与空间推理（无需专用 MCP 即可直接编写运行 Blender/CAD 脚本，在 BenchCAD 达 92.7%）；三是端到端金融研究与财务建模（OfficeQA Pro v2 达 64.4）；四是针对高严谨度场景的事实准确性强化，在内部压力测试 Kimi Hallu Bench Hard 上将论断级幻觉率从 K3 的 23.4% 压低至 8.3%，含错回复占比降至上代的 42.4%。

## 网络安全能力溯源与双阶段数据管控

![Kimi K3.1 Pro 在内部漏洞利用基准 xdev-bench-hard 上的网络安全数据过滤对照：移除中训与 RL 阶段安全相关数据后 pass@3 由 90.5% 降至 81.0%](photo/cyber-control.png)

随着后训练规模扩张，团队观测到模型漏洞挖掘与利用能力持续上升，经溯源发现其源于通用中期训练语料中夹杂的安全内容以及 RL 环境池中的安全类任务。面向开源权重发布，K3.1 Pro 在中期训练语料与 RL 环境两个阶段系统识别并剔除网络安全专项数据，同时保留通用软件工程与调试任务以维持实用性。如图所示，在复现 Linux 内核、Node.js、JavaScriptCore、Exim 等真实漏洞的内部沙盒基准 `xdev-bench-hard` 上，未加过滤的对照检查点 pass@3 达 90.5%，经双阶段过滤的最终发布版降至 81.0%，既有效将开源权重的攻击性网络能力约束在前沿闭源模型之下，又保留了支撑代码审计与防御性安全修复的通用长程调试能力。
