---
sidebar_label: "GLM-5.4: Toward Generalized Coding with Our First Loop Transformer"
sidebar_position: 7
---

# GLM-5.4: Toward Generalized Coding with Our First Loop Transformer

来源：[官方博客](https://z.ai/blog/glm-5.4)（2026）。

作者：Z.ai（智谱）

## 750B 级 Loop Transformer 架构

![GLM-5.4 Loop Transformer 整体架构：由 Prelude（L1–26）、循环执行两次的 L27–54 共享块、Damp Gate 与 Coda（L55–78）构成](photo/loop-architecture.png)

对于超长链推理任务，单纯堆砌参数量收益递减，真正稀缺的是有效计算深度。GLM-5.4 是智谱首个旗舰级 **Loop Transformer** 模型：并非从零训练循环网络，而是在已预训练的 750B GLM-5 基座上，通过继续训练将中段 28 层（L27–54）改造为权重共享、循环执行两轮的结构，在不增加参数量的前提下达到接近 2T–3T 模型的推理上限。

如图所示，网络按 **Prelude（L1–26）→ Loop Pass 1（L27–54）→ Loop Pass 2（L27–54 共享权重）→ Coda（L55–78）** 组织，并针对 750B 规模落地做了三项关键改造：

- **门控渐进更新（Damp Gate）**：直接覆写中间层隐藏状态会导致跨循环激活范数爆炸。GLM-5.4 在每轮循环出口引入逐 token 独立门控，以 $x_k = x_{k-1} + \beta_k(h_k - x_{k-1})$ 按比例写回残差流。训练后两轮循环自然形成分工：第一轮保守写入以构建全局上下文，第二轮放开写入完成精细修正，且对高难度 token 会在首轮更早加大步长。
- **混合 KV Cache（Two-Bank Sparse MLA）**：为避免循环使显存翻倍，第二轮直接复用第一轮选出的稀疏前缀 KV（$k=2048$），仅额外维护自身 128-token 局部滑动窗口 KV，在单次 softmax 中联合注意力计算。由此在 1M 上下文下，多跑一轮循环只需增加一个极小滑窗的缓存开销。
- **稀疏索引零开销复用**：第二轮完全移除索引器，直接复用第一轮生成的稀疏注意力 top-$k$ 索引，在几乎无损的前提下省去全部二次索引计算。

## 同参扩展规律与隐式思考压缩

在同架构 30B 模型上的严格等参数对照（总训练算力仅多约 10%）显示，引入 Loop 架构后，越依赖长链条推导的任务收益越大（如 AIME25 +11.3、GPQA-Diamond +8.7、AA-LCR +7.3）。同时，在 GPQA-Diamond、MMLU-Pro 等基准上平均输出长度反而缩短了 10%–14%——相当于把一部分显式思维链（CoT）卸载进了循环带来的隐式计算深度中。推理系统侧配合算子融合削减跨循环中间显存读写，在离线峰值可达 200 tokens/s、高峰期稳定在 70–80 tokens/s。

## 泛化编码（Generalized Coding）

基于更强的代码与视觉协同能力，GLM-5.4 将编程从传统软件工程拓展为通用问题求解接口，覆盖视频脚本生成与剪辑、FreeCAD 机械结构建模、完整游戏开发（物理/地图/战斗逻辑）以及纯数学几何与 GLSL 着色器 3D 场景构建。
