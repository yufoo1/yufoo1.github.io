---
sidebar_label: "Nemotron 3.5 Embed and Rerank: Open State-of-the-Art Models for Multimodal and Multilingual Retrieval"
sidebar_position: 1
---

# Nemotron 3.5 Embed and Rerank: Open State-of-the-Art Models for Multimodal and Multilingual Retrieval

arXiv 技术报告（[arXiv:2612.02850](https://arxiv.org/abs/2612.02850)）。

作者：Yauhen Babakhin, Jiarui Cai, Ronay Ak, Even Oldridge 等（NVIDIA）

## 整体模型家族与开发路径

![Nemotron 3 / 3.5 Embed 与 Rerank 模型家族开发与蒸馏路径：8B 与 1B 两条路线先建多语言文本基座，再冻结语言主干扩展视觉检索，并最终蒸馏多模态重排器](photo/training-paths.png)

企业级 RAG 与智能体检索往往横跨多语言文本、复杂版式图表与扫描文档。传统 OCR 流水线既耗时又易丢失版式信息，而端到端多模态检索还需兼顾存量文本索引兼容性与推理成本。如图所示，NVIDIA 基于指令微调的 Ministral 3 稠密主干（全部将因果注意力改造为**双向自注意力**，支持 32K 上下文），构建了覆盖 **8B 与 1B** 两档规模的开放权重检索与重排家族：

- **Nemotron 3 Embed（1B / 8B）**：多语言文本双塔编码器，采用全局平均池化与 $\ell_2$ 归一化输出单向量表示（默认 2,048 / 4,096 维，支持前向切片降维）。
- **Nemotron 3.5 Embed（1B / 8B）**：接入 410M 参数 Pixtral 视觉编码器与投影器，支持纯文本、文档图像及图文混合检索。
- **Nemotron 3.5 Rerank（1B / 8B）**：交叉编码器（cross-encoder）逐点重排模型，联合编码查询与候选文档并经线性头输出单标量相关性分数。

## 冻结语言主干扩展多模态与检索感知剪枝蒸馏

为了在引入视觉检索时不损伤纯文本表现并**直接复用存量文本向量索引**，Nemotron 3.5 Embed 在多模态训练全程**冻结对应尺寸的 Nemotron 3 Embed 语言主干**，只更新视觉编码器与投影器。由此从纯文本模型平滑升级至多模态模型时，已建好的文本库无需重建索引即可与新入库文档图像在同一空间检索。

针对 1B 轻量型号，常规面向因果生成模型的结构化剪枝会破坏检索向量几何结构。作者基于 ModelOpt 设计了**检索感知神经架构搜索（NAS）剪枝**：在双向注意力下收集激活统计，并以候选子网与父模型在检索校准集上的**成对余弦相似度 Spearman 秩相关系数**打分，经 `3B → 2B → 1B` 两轮迭代剪枝，再结合余弦距离与均方误差损失从 8B 教师蒸馏恢复精度。8B 文本主干与多模态编码器本身则通过带难负样本挖掘的 InfoNCE 对比损失分两阶段训练：

$$
\mathcal{L}_{\text{embed}} = -\frac{1}{B}\sum_{i=1}^{B} \log \frac{\exp\!\left(s_\theta(q_i, d_i^+)/\tau\right)}{\sum_{d \in \mathcal{C}_i}\exp\!\left(s_\theta(q_i, d)/\tau\right)}
$$

其中 $s_\theta(q, d) = E_\theta(q)^\top E_\theta(d)$ 为归一化余弦相似度，$\mathcal{C}_i$ 包含正例、难负例与批内负例。

## 智能体检索精度与 Token 成本收益

![不同检索与重排组合在智能体工作流中的平均 nDCG@10 与每查询 LLM token 成本权衡曲线](photo/agentic-retrieval-cost.png)

在智能体多步检索场景中，漏检会诱发额外搜索轮次，误检则会塞满无效上下文。如图所示，在 Nemotron 3.5 Embed 之后串联 **Nemotron 3.5 Rerank-8B**，不仅在 RTEB、ViDoRe v3/v3.1 等基准刷新单向量检索与重排纪录（平均 nDCG@10 提升约 2.1 分），还将下游智能体的单查询 LLM token 成本降低了 **13%–14%**（1B 重排器亦可提分约 1.8 并降本 9%）；结合 INT8 或二值向量量化与重排补偿，可在大幅压缩索引存储的同时保住检索精度。
