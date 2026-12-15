---
sidebar_label: "Qwen4-Max: Your New Teammate Has Arrived"
sidebar_position: 10
---

# Qwen4-Max: Your New Teammate Has Arrived

来源：[官方博客](https://qwen.ai/blog?id=qwen4-max)（2026，开源系列见 [GitHub](https://github.com/QwenLM/Qwen4)）。

作者：Qwen Team（阿里巴巴）

## 模型规模与 Qwen4 统一架构

![Qwen4-Max 整体架构：由三层 GDN 与一层 QSA 交替构成，辅以四分支 Gated Residual 与第 2 层 N-gram Embedding](photo/architecture.png)

如图所示，Qwen4-Max 将在 Qwen3.8-Flash-Next 上验证的新一代 Qwen4 架构完整扩展至旗舰规模：主干总参数 2.4T、每 token 激活 71B（较 Qwen3.8-Max 的 95B 降低约 25%），并额外挂载 328B N-gram Embedding 参数，具备原生视觉理解与 1M 上下文窗口（同源开源小尺寸系列如 Qwen4-35B-A3B 亦沿用相同架构与训练配方）。主干通过三层 Gated DeltaNet（GDN）与一层 Qwen Sparse Attention（QSA）交替组合兼顾线性历史压缩与微块级稀疏检索，每子层借助四分支 Gated Residual（GR）动态门控读写以强化跨层信息流，并在第 2 层注入 N-gram 查表记忆。得益于架构与优化器联合稳定性设计，2.4T 规模预训练全程平稳收敛且未出现 loss spike；在内部 Knowledge、Code、QA 与 STEM 评测中，Qwen4-Max-Base 以少 25% 的激活参数将每字节比特数（bits per byte，BPB）较 Qwen3.8-Max-Base 进一步降低约 5%–13%。

## Token 效率与任务成本优化

![Qwen4-Max 与 Qwen3.8-Max 在 Work360 和 Terminal-Bench 4.0 上不同思考档位的得分与 token 消耗对比](photo/token-efficiency.png)

如图所示，Qwen4-Max 在多档推理强度（Low / High / Xhigh）间形成清晰梯度，在更少交互轮次和更精简的单轮思考长度下实现全面超越。在面向跨行业复杂协作的 Work360（覆盖 26 个一级领域、182 个二级子域和 721 个三级专业方向）评测中，Xhigh 与 High 档位的 token 用量较 Qwen3.8-Max 分别下降约 24% 与 35%，结合缓存输入降价使单任务平均成本由 4.43 美元降至 1.67 美元（降幅 62%）；在 Terminal-Bench 4.0 上两档 token 用量则分别减少约 48% 与 49%。

## 长程智能体、Live Delivery 与科学闭环

面向全天候自主协作，Qwen4-Max 围绕模型、智能体框架（harness）与产品形态进行 Model-Harness-Product Co-Design，并推出支持持续阶段性交付与实时人工纠偏的 Live Delivery 机制（同步开源 `Qwen-Live-Delivery-Plugin`），让用户无需等到超长任务终点即可审查中间版本并动态调整方向。在实际生产与科研场景中，模型展现出三类代表性闭环能力：一是工业与专业工具链执行，涵盖 Blender 3D 建模、Unity/Unreal/Godot 引擎游戏闭环调试、汽车产线虚拟调试与加工刀路验证，以及金融研报双链路溯源、IPO 法律尽调与重症多模态病历综合决策；二是自举式云资源调度，结合阿里自研求解器 MindOpt 自主建模并迭代优化自身训练与推理依赖的标注调度、在线 GPU 分配与离线 CPU 重调度算法；三是干湿实验闭环科学发现，可在自动化化学平台连续 48 小时完成从百万分子筛选、理论计算到湿实验合成验证的新型数据中心冷却剂研发，以及面向阿尔茨海默病 NLRP3 靶点的多轮分子对接与相对结合自由能（RBFE）优化。安全治理方面，模型在软件工程训练中叠加代码功能与安全双验证，并在网络安全与 CBRN 后训练中按防御与攻击用途分级过滤数据。
