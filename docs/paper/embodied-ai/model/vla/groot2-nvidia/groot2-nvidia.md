---
sidebar_label: "GR00T 2: Scaling Robot Foundation Models for Generalization, Dexterity, and Adaptation"
sidebar_position: 2
---

# GR00T 2: Scaling Robot Foundation Models for Generalization, Dexterity, and Adaptation

技术报告（2026，[白皮书 PDF](https://research.nvidia.com/labs/gear/gr00t-2/assets/gr00t2_whitepaper.pdf) / [项目页](https://research.nvidia.com/labs/gear/gr00t-2/)）。

作者：NVIDIA GEAR Team（NVIDIA）

## 世界动作模型（WAM）整体架构

![GR00T 2 世界动作模型总览：联合多视角视频、语言与本体状态预测未来画面与动作，支撑跨本体迁移、实机 RL、智能体控制与人形全身控制](photo/groot2-overview.png)

通用机器人不仅需要学会如何动作，还需要理解动作将如何改变物理世界。如图所示，**GR00T 2** 是基于 **Cosmos-Predict2.5-2B** 视频扩散 Transformer 构建的新一代世界动作模型（World-Action Model，WAM），以单个 2B 检查点统一覆盖平行夹爪、灵巧手与人形机器人，并在 40.2 万小时人类第一视角视频（Human-1M）、1 万小时手持 UMI 数据与 2.35 万小时机器人遥操混合数据上预训练。

每个控制步输入 0.8 秒（5 fps、最多 4 视角）历史视频、本体状态与自然语言指令：冻结的 Wan 2.1 视频 VAE 对各视角做时间 4×、空间 8× 压缩，冻结的 Cosmos-Reason1 通过交叉注意力注入语言目标，本体状态与噪声动作块经本体专属 MLP 映射进同一序列。在 Transformer 内部，动作 token 可直接关注正在生成的未来视频帧，借由 Flow Matching 联合去噪未来视频潜变量与动作块（部署时视频仅需 1–2 步、动作 2–4 步去噪）。

## 跨本体迁移（X-Adapt）与实时轻量版 Lightning

联合预测“世界演化 + 动作”涌现出显著的跨本体泛化能力（X-Adapt）：对于目标机器人从未遥操过的新任务，只要在人类视频或手持/可穿戴设备（UMI / DexUMI）中见过，模型就能想象该任务在目标机器人上的画面演化并生成对应动作。在双臂 22 自由度灵巧手 Dexter 的 50 项未见任务上，GR00T 2 零样本成功率达 **40%**，仅补 5 条演示（不到 3 分钟）在单张 RTX 5090 微调 30 分钟即可跃升至 **95%**；在接触密集型插接任务上进一步叠加真机 RL（GRPO）可将成功率拉至 **88%–96%**。

![GR00T 2 Lightning 与 SONIC 组成的人形全身移动操作三层控制栈](photo/humanoid-stack.png)

面向机载算力受限的人形全身控制，团队推出 **GR00T 2 Lightning**：将视频 VAE 升级为空间压缩 16× 的 Wan 2.2 VAE，使空间潜网格缩小 **4×**。如图所示，Lightning（S1）在 Unitree G1 机载 Jetson AGX Thor 上仅需 **124 ms** 即可预测 1.6 秒的 SONIC 潜运动 token（1 Hz），再由全身控制器 SONIC（S0）以 50 Hz 解码为关节目标交由 1000 Hz PD 控制器执行，实现边走边弯腰抓放的全身移动操作。

## 基于 WAM API 的智能体闭环控制

![Agentic GR00T 2 运行时架构：System 2 推理智能体经 MCP 统一调度 GR00T 2 与 Code-as-Policy 技能](photo/agentic-runtime.png)

如图所示，在长程多步组装等任务中，前沿多模态推理模型（System 2）通过统一 MCP 接口协同调用 GR00T 2（负责接触密集操作）与 Code-as-Policy（CaP，负责结构化恢复）。上层智能体既可在监控到零件掉落或卡滞时介入修复（连续百次装配成功率达 **97%+**），也可在摄像头画面上标注抓取与放置点，通过 **WAM API** 对 GR00T 2 做视觉目标引导，将复杂任务遵循率由纯语言指令的 40% 提升至 **92%**。
