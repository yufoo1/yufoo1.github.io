---
sidebar_label: "MiniMax-M4: Scaling Model Intelligence Under Compute Constraints"
sidebar_position: 1
---

# MiniMax-M4: Scaling Model Intelligence Under Compute Constraints

技术报告（[GitHub](https://github.com/MiniMax-AI/MiniMax-M4/blob/main/docs/MiniMax_M4_Technical_Report.pdf)）。

作者：MiniMax（团队署名）

## 整体架构

![MiniMax-M4 整体模型架构与核心模块结构](photo/m4-architecture.png)

如图所示，MiniMax-M4 是总参数 2.74T、激活参数 66B、原生支持 1M 上下文的开放权重原生多模态 MoE 模型，共 68 层（隐藏维 7,168，前 4 层为稠密层），每层 MoE 含 384 个路由专家（Top-4 激活）与 1 个共享专家（中间维 5,120）。全层注意力统一采用 MiniMax Sparse Attention 2（MSA2），视觉输入经 631M 参数的 MiniMax ViT（支持动态分辨率、3D RoPE 与段内跨帧双向注意力，以 $2\times 14\times 14$ 时空分块与 $2\times 2$ 空间合并实现图像 $4\times$、视频帧对 $8\times$ token 压缩）后与文本交错进入共享主干。MoE 路由采用模态分离负载均衡：文本 token 沿用带状态有界不均衡计数器的无辅助损失偏置路由，视觉 token 则在每个连续视觉块内采用 Block-Wise Expert Choice 路由，既消除视觉热点又避免因果泄漏。模型主体二维矩阵采用按语义块独立正交化的 Muon 优化器（配 10 步定制 Newton–Schulz 调度，将低至 $10^{-5}$ 的归一化奇异值拉近 1，ViT 与词表层保留 AdamW）；自 1M 阶段起全程启用 Quantization-Aware Training（QAT，路由专家 1D 块缩放 FP4，注意力与共享专家 FP8），并以无主干梯度回传的 5 层稠密 DSpark 替代早期单层 Multi-Token Prediction（MTP）作为投机解码草稿模型。

## MiniMax Sparse Attention 2

MSA2 沿用“轻量 Index Branch 块级选块 + Main Branch 精确稀疏注意力”两分支范式，围绕硬件算术强度与显存受限场景做出四项协同改进。主分支采用共享 KV 的 Multi-Query Attention（MQA，$H_q=128$ 个查询头共享 $H_{kv}=1$ 个 256 维缓存向量 $\boldsymbol{c}_j$），单 token KV 体积较 MSA 缩减 $4\times$，并在 Q-outer 反向传播中片上合并键值梯度以削减全局原子累加流量；为避免 BF16/FP8 下逆旋转（VO-RoPE）的离群值舍入误差，仅对前 $d_R=64$ 维施加 RoPE，值向量只取后 192 维无旋转子空间：

$$
\boldsymbol{c}_j = [\boldsymbol{c}_j^R;\ \boldsymbol{c}_j^N], \qquad \boldsymbol{k}_j = [\boldsymbol{R}_j \boldsymbol{c}_j^R;\ \boldsymbol{c}_j^N], \qquad \boldsymbol{v}_j = \boldsymbol{c}_j^N \in \mathbb{R}^{d_h - d_R}
$$

其中 $\boldsymbol{R}_j$ 为位置 $j$ 的旋转变换，从而在不增加 KV 体积、也不引入逆旋转的前提下避免值向量混入绝对位置信息。高 Q/KV 头比将算术强度与块大小解耦，使块长由 128 缩至 16（选 $k=128$ 块，保持 2,048 token 预算，检索粒度细化 $8\times$），且 8-bit KV 每块恰好对齐 4 KiB SSD 页。索引分支采用 16 个索引查询头配单 128 维索引键头，用可学习查询将每 4 个连续索引键加权池化为 1 个（索引计算与缓存再降 $4\times$），再以跨头与跨压缩窗口的最大缩放点积执行无指数运算的 Top-$k$ 选块。此外，对 $n \ge 2$ 层，索引分支改以第 $n-2$ 层注意力后、MoE 前的残差流 $\boldsymbol{x}'_{n-2}$ 为输入（2 层前瞻），提前留出两个 MoE 块与一个注意力块的调度窗口，用于隐藏索引计算与异步 KV 预取。

## 训练基础设施

训练系统围绕多模态、长上下文与高稀疏 MoE 的同步均衡与高有效训练时间展开设计。ViT 与 LLM 主干解耦，并按数据并行样本重分配、图像级最小堆最长处理时间优先调度、尾部高分辨输入的自适应 ViT 上下文并行三层由粗到细消除视觉负载倾斜。主干采用交错 combined-1F1B 流水调度并重构 UltraEP 实时冗余专家数据路径：将热专家副本权重同步藏入配对注意力前向，并用 GPU DMA 拷贝引擎与异步批量拷贝在注意力反向期间轻量归约副本梯度。长上下文训练基于 MagiSparse 上下文并行框架，在 MSA2 双分支间重叠键值交换与计算，并提前预取仅依赖前向张量的索引器 KL 反向计算以掩盖 MoE 通信等待。集群容错侧结合硬件/中间件/应用三层遥测、LLM 诊断智能体与全 rank 执行依赖图分析器 MGraph 自动隔离慢节点，并通过异步 `/dev/shm` 内存缓冲实现高频无阻塞检查点保存。

## 推理框架与 MFlashKV

![MFlashKV 结合 2 层前瞻索引器实现异步 SSD 读取与计算重叠的时间线](photo/mflashkv-timeline.png)

如图所示，面向多轮长程会话的 HBM 容量瓶颈，MFlashKV 将完整历史 KV 卸载至本地或远端 SSD，仅在 HBM 保留压缩索引、常驻 sink/局部块与缓存历史块。借助 MSA2 的 2 层前瞻选块与 4 KiB 页对齐布局，GPU 驱动的异步 I/O 引擎将读请求拆分为独立的提交 kernel 与完成 kernel（无常驻轮询），在两层间隔计算期间完成无读放大 SSD 预取。在国产超节点（Zhenwu M890、Ascend 950DT）上，系统进一步引入利用 Top-$k$ 降序性质跳过常规重缩放的推测在线 softmax、独立部署前瞻索引器以及融合归一化/RoPE/量化与 reduce-scatter 的 TP GEMM。针对非超节点并发解码，Attention–FFN Disaggregation（AFD）将注意力与 EP16 专家池分离，并配跨微批共享专家融合与 INT8 combine；针对高利用率持续 prefill 撞上功耗墙引发的跨算子降频耦合，采用功耗感知编程优化上游投影单操作能耗以换取下游频点恢复；面向小批量极低延迟解码，Fast MegaEngine 以每层两个持久化 megakernel、片内对等显存推送 all-reduce 及独占 Rank 0 提前一层计算索引实现无主机同步解码。

## 预训练与中期训练

基座在统一文本、代码与图文/视频交错语料上以 24K 上下文、全层 MSA2 从零预训练，学习率采用 Warmup–Stable–Decay（WSD）调度，ViT 先经 CoCa 与 VLM 阶段预训练再以 1/10 学习率联合训练。中期训练按三阶段推进（总算力约为预训练的 20%）：阶段一与阶段二使用相对 24K 原长设定缩放因子的 YaRN（因稀疏选块数固定而省略注意力温度缩放），依次将上下文扩至 192K 与 1M，同时大规模注入覆盖 Coding、Cowork、Computer Use、Design、Recursive Self-Improvement（RSI）与 Cyber 六大垂类、跨数十个外部 agent harness 与五档显式推理强度的轨迹数据；阶段三在轨迹主导的 ChatML 混合数据上执行 SFT 冷启动。

## 自动化任务合成、领域 RL 与多教师在线蒸馏

后训练（总算力约为预训练的 21%）以“自动化任务合成 + Scale-Out 领域专家 RL + Scale-In 多教师蒸馏”推动非饱和扩展。任务合成系统 MSynth 将各领域任务统一封装为 Harbor 格式的 `(Query, World, Verifier)` 三元组，结合大规模仓库/场景挖掘的标准管线与三类定向管线（弱项合成、脱敏线上失败模式挖掘、授权内部工作区快照回放），并统一经由上下文隔离的 `Author -> Solver -> Reviewer` 循环与无代理机械门禁（Mill）同步压低假阴性与假阳性并堵住奖励作弊漏洞。随后从共享 SFT 检查点并行训练 28 个跨 7+ 领域的专精 RL 专家：算法采用 FP4 Clipped Importance Sampling Policy Optimization（CISPO）与 Muon，通过合理抬高 AdamW 稳定项 $\epsilon$ 抑制词表头 softmax 残差漂移，并引入群组相对的推理长度与交互轮次联合惩罚（同时约束上限以严格保持正负样本排序），在各推理强度下以更少轮次和更短输出获得更高通过率。最终通过 Multi-Teacher On-Policy Distillation（MOPD）将全部专家整合入单一学生策略：

$$
\mathcal{L}_{\mathrm{MOPD}}(\theta) = -\mathbb{E}_{x,\ \{y_i\}_{i=1}^G \sim \pi_{\mathrm{roll}}(\cdot \mid x)}\!\left[\frac{1}{\sum_{i=1}^G |y_i|}\sum_{i=1}^G\sum_{t=1}^{|y_i|} \mathrm{sg}\!\left[\min\!\left(r_{i,t}(\theta), c\right)\right] A_{i,t}^{(d)} \log \pi_\theta(y_{i,t} \mid x, y_{i,<t})\right]
$$

其中仅在学生自采样轨迹的已采 token 上由对应领域冻结专家 $E_d$ 批量 prefill 计算截断对数概率差 $A_{i,t}^{(d)} = \mathrm{clip}(\log \pi_{E_d} - \log \pi_{\mathrm{roll}}, -c_A^-, c_A^+)$，无需专家 rollout 或全词表通信；训练中将 Muon 动量系数由 0.95 降至 0.80 避免异步分布漂移导致的早期过冲，并采用分阶段视界扩展先用截断前缀快速对齐早期决策分布，再按需延展长度补齐尾部验证行为。

## Forge 后训练基础设施

![Forge 后训练与多教师在线蒸馏系统整体架构](photo/forge-architecture.png)

如图所示，Forge 在共享加速器池上同驻 Rollout 与 Trainer，rollout 侧采用 Encode–Prefill–Decode（EPD）分离、5–10 秒内完成的 P/D 原地热切换与面向长尾请求的 Fast MegaEngine 快车道，MOPD 阶段另由 Expert Scheduler 在共享节点池上时间复用数十个冻结专家；AFlow 则在推理网关层以零侵入方式接入任意黑盒外部 agent harness 与沙箱。基于 RL 闭环全局可控的特性，AFlow 实时上报全局会话表并由统一轨迹预测器预报工具返回波次与剩余长度，驱动 Forge 提前切换 P/D 配比并尽早将 Top-$k$ 长尾轨迹路由至 Fast MegaEngine，在训练窗开启后以半异步快车道重叠长尾收尾与策略更新。统一存储与权重平面 Checkpoint Service 通过 RDMA 预加载与按需拉取将近 3T 模型的专家切换压至 10 秒内，并借差量专家热切换将专家增量压缩至完整权重的 1%–10%。在 rollout 与训练双向协同上，系统依次引入按 MSA2 块边界合并前缀并主路径优先打包的 Tree-MSA、利用上步 rollout 路由统计指导训练跨节点洗牌/层内临时副本复制与 rollout 静态排布的 Expert Parallelism Load Balancing（EPLB）、记录真实拒绝起点的 Rollout Anchor Replay（RAR）在线协同训练 DSpark、rollout 与训练共享的 ViT 编码节点，以及结合 7 秒级 HBM 句柄复用与可抢占备用节点池的分级在线容错。
