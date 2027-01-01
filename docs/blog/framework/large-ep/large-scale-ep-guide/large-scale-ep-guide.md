---
sidebar_label: "大规模专家并行（Large-Scale EP）工程全景：从 DeepEP、TBO/DBO、EPLB 到生产落地"
sidebar_position: 1
---

# 大规模专家并行（Large-Scale EP）工程全景：从 DeepEP、TBO/DBO、EPLB 到生产落地

来源：[DeepSeek-V3/R1 推理系统架构剖析](../../../../paper/llm/model/deepseek/deepseek-v3-insights/deepseek-v3-insights.md)、[LMSYS / SGLang Large-Scale EP（96×H100）](https://www.lmsys.org/blog/2025-05-05-large-scale-ep/)、[vLLM Wide-EP on H200 / Blackwell GB200](https://vllm.ai/blog/2025-12-17-large-scale-serving)（[GB200 Part I](https://vllm.ai/blog/2026-02-03-dsr1-gb200-part1)），并串联仓库中 [MegaScale-Infer](../../../../paper/llm/infra/moe/megascale-infer-bytedance/megascale-infer-bytedance.md)、[Step-3](../../../../paper/llm/infra/moe/step3-afd-stepfun/step3-afd-stepfun.md)、[FlashMoE](../../../../paper/llm/infra/moe/flashmoe/flashmoe.md)、[UltraEP](../../../../paper/llm/infra/moe/ultraep-pku/ultraep-pku.md) 与 [ReLibra](../../../../paper/llm/infra/rl/relibra-pku/relibra-pku.md) 等核心论文。

## 为什么超大规模 MoE 必须走向大 EP

以 DeepSeek-V3/R1（671B 总参、256 路由专家、37B 激活）和 GLM-5（744B-A40B）为代表的细粒度稀疏 MoE，在 Decode 阶段同时撞上两堵墙：一是若对本就窄小的专家 FFN 做张量并行（TP），矩阵乘法迅速退化为严重访存受限且每层都要付全量 All-Reduce 延迟；二是若只做小规模专家并行，每张卡驻留数十个专家权重会挤占 KV Cache 显存，导致全局并发 batch 上不去，分摊到单个专家的有效 token 数过少而打不满 Tensor Core 算力。

**大 EP（Large-Scale / Wide EP）**的核心解法，是在 **PD 分离 + DP Attention** 的基础上把全部专家摊到数十甚至数百张 GPU 上（例如 Prefill 用 EP32、Decode 用 EP72–EP320），使每卡仅驻留 **1–2 个物理专家**：权重显存大幅释放给 KV Cache，DP Attention 消除 MLA 潜在投影与 KV 的跨卡冗余拷贝，从而把全局有效 batch 放大数倍，让稀疏专家重新回到高算术强度的计算密集区。

![大规模专家并行（Large-Scale EP）全栈工程图谱](photo/large-ep-stack.png)

如图所示，生产级大 EP 不是把通信库换掉就能生效，而是**部署拓扑、计算—通信重叠、低延迟通信/分组算子与专家负载均衡**四层耦合的系统工程。

## 通信基石：DeepEP 双模式与无 SM 占用路径

标准 NCCL 面向稠密规整集合通信设计，在大 EP 动态不规则的 token 路由下会暴露三类致命开销：主机代理拷贝、通信核抢占宝贵 GPU SM 资源，以及小包跨机尾延迟剧烈抖动。**DeepEP** 针对 Prefill/训练与 Decode 截然不同的负载特征提供了两套专用路径：

- **Normal（High-Throughput）模式**：面向 Prefill 与训练，采用 **NVLink + RDMA 分层转发**——先在节点内经高速 NVLink 汇总发往同一远端节点的 token，再通过 RDMA 跨机发送并在目标机内二次分发，最大化跨节点有效带宽。
- **Low-Latency 模式**：面向 Decode，彻底绕开 NVLink 转发与 CPU 代理，改用纯 RDMA **IBGDA（InfiniBand GPUDirect Async）**由 GPU 设备端直接写网卡门铃发送 FP8 激活，并通过**零 SM 占用的后台 `hook`** 轮询接收完成信号，把全部 SM 留给并发执行的 Attention 与 MoE Grouped GEMM。

在通信之上的算子层，由于每个专家每步收到的 token 数动态波动，生产引擎普遍配合 **DeepGEMM / FlashInfer Grouped GEMM**（Masked 或 Contiguous 布局）避免无效补零；在更激进的探索中，[FlashMoE](../../../../paper/llm/infra/moe/flashmoe/flashmoe.md) 则尝试把门控、设备端单边通信、GEMM 与 Combine 全部融进**单个持久化 GPU kernel**，借助 4 倍对称张量布局消除所有 kernel 启动缝隙，在 8×H100 单机上将 SM 利用率推至 93.17%。

## 计算—通信重叠：TBO / DBO 与多阶段乒乓流水

![大 EP 串行执行与双微批重叠 TBO/DBO 时序对比](photo/tbo-deepep-timeline.png)

如图所示，即便 DeepEP 压低了单次跨机延迟，若单步仍按 `Attention → Dispatch → MoE → Combine` 串行推进，GPU 计算流与 RDMA 网卡仍会交替空等。大 EP 生产框架普遍采用**双微批重叠**（SGLang 称为 **Two-Batch Overlap，TBO**；vLLM 称为 **Dual-Batch Overlap，DBO**，`--enable-dbo`）：

- 在单步内把批次一分为二（微批 A / B）交错推进：当微批 A 的 FP8 token 经 DeepEP Low-Latency 后台 `Dispatch` 时，全部 SM 专注计算微批 B 的 Attention 与 Router；随后微批 A 进入 MoE Grouped GEMM 时，后台同时掩盖微批 B 的 `Dispatch` 与微批 A 的 `Combine`（Shared Expert 也可灵活穿插填缝）。
- SGLang 在 96×H100 上的实测显示，TBO 在 Prefill 阶段不仅带来 **27%–35%** 的同批吞吐增益，还因分批降低峰值激活显存使单卡最大 token 数翻倍（8K → 16K，综合提速 40.5%）；vLLM 结合 DBO、算子融合与 DeepEP 在 H200 集群将 DeepSeek 解码吞吐从 ~1.5k 推升至 **2.2k tok/s/GPU**，在 Blackwell GB200 上进一步达到 **26.2K Prefill / 10.1K Decode TPGS**。

当进一步将 Attention 与 MoE FFN 拆至物理隔离的异构节点（**AF 分离 / Disaggregated EP**）时，双微批扩展为 $m$ 阶段乒乓流水线：[MegaScale-Infer](../../../../paper/llm/infra/moe/megascale-infer-bytedance/megascale-infer-bytedance.md)（M2N 通信库）与 [Step-3](../../../../paper/llm/infra/moe/step3-afd-stepfun/step3-afd-stepfun.md)（StepMesh 通信库）均将 RDMA 收发完全卸载至 CPU 线程以保证零 SM 占用，其中 Step-3 更进一步从模型侧用 **MFA（算术强度 128）** 与 **硬件对齐稀疏度（0.08）** 协同设计，在 50 ms TPOT SLA 下把 Hopper 单卡解码吞吐拉到 **4,039 tok/s/GPU**。

## 专家负载均衡的三代演进：EPLB → UltraEP → ReLibra

随着 EP 规模扩大至 72–320 卡，真实请求中的热点专家倾斜会被放大为严重的木桶效应（最慢单卡拖死全组同步）。社区已围绕不同硬件与工作负载演进出三代负载均衡范式：

| 方案 | 适用场景与硬件 | 核心机制 | 优势与边界 |
| --- | --- | --- | --- |
| **EPLB**（DeepSeek / SGLang / vLLM `--enable-eplb`） | 通用跨机以太/IB 集群在线推理 | 滑动窗口统计历史路由负载，增配冗余物理专家（如 256→288，同时解锁 EP72/EP144 等非 2 的幂部署），按层次化/全局策略周期重排 | 工程成熟、直接集成于 SGLang/vLLM；面对突发流量切换存在统计滞后与重载代价 |
| **[UltraEP](../../../../paper/llm/infra/moe/ultraep-pku/ultraep-pku.md)** | NVL72 等机柜级超节点（RSN）训练与 Prefill | 放弃历史统计，借超节点高带宽在每层门控后的**热路径上 0.3 ms 内实时求解**“只复制、不重排”的配额方案，并用无屏障分块流式中继分发热点权重 | 跨卡不均衡度压至 **1.01–1.04**，达理想均衡 94.3%；依赖超节点极高 scale-up 带宽 |
| **[ReLibra](../../../../paper/llm/infra/rl/relibra-pku/relibra-pku.md)** | MoE RL 后训练（微批次热点剧烈漂移） | 直接复用 [R3](../../../../paper/llm/infra/rl/r3-routing-replay/r3-routing-replay.md) 在 rollout 捕获的精确路由日志提前预知负载，拆为**批间跨节点重排 + 批内层间共享缓冲区动态复制** | 规避历史统计失灵与频繁跨机重排，30B–235B MoE RL 训练提速最高 **1.6×** |

## 生产框架落地对照（SGLang vs. vLLM）与工程选型

| 维度 | SGLang Large-Scale EP | vLLM Wide-EP |
| --- | --- | --- |
| **典型架构** | PD 分离 + DP Attention + DeepEP（Normal/LL）+ TBO + EPLB | PD 分离 + DP Attention（`mp`/`ray`）+ DeepEP / Perplexity / NCCL + DBO + EPLB |
| **代表实测** | 96×H100（EP72 Decode）达 **22,282 tok/s/node**（较 TP16 提速 **5.2×**） | H200 达 **2.2k tok/s/GPU**；GB200（4P×2 + 1D×8）达 **26.2K Prefill / 10.1K Decode TPGS** |
| **关键开关** | `--enable-dp-attention`、`--enable-two-batch-overlap`、`--enable-eplb` | `--enable-expert-parallel`、`--enable-dbo`、`--enable-eplb`、`--all2all-backend deepep_low_latency` |

**落地选型建议**：
- **标准 IB/RoCE 集群部署 DeepSeek / GLM / Kimi 类大模型**：首选 **PD 分离 + DP Attention + 大 EP + DeepEP + TBO/DBO + EPLB**（SGLang 与 vLLM 均已打通端到端生产配方），按集群卡数与延迟 SLA 在 EP32–EP144 间寻找吞吐与故障半径的平衡点。
- **异构卡降本（如 H20/L20 跑 Attention + 高算力卡跑 FFN）**：评估 **AF 分离**路线（[MegaScale-Infer](../../../../paper/llm/infra/moe/megascale-infer-bytedance/megascale-infer-bytedance.md) / [Step-3 + StepMesh](../../../../paper/llm/infra/moe/step3-afd-stepfun/step3-afd-stepfun.md)），并注意模型侧注意力算术强度与 MoE 稀疏度是否与目标硬件匹配。
- **NVL72 超节点或 MoE RL 后训练**：在线超节点可关注 [UltraEP](../../../../paper/llm/infra/moe/ultraep-pku/ultraep-pku.md) 的热路径动态复制思路；RL 后训练则优先把 [R3](../../../../paper/llm/infra/rl/r3-routing-replay/r3-routing-replay.md) 路由重放与 [ReLibra](../../../../paper/llm/infra/rl/relibra-pku/relibra-pku.md) 均衡结合，一举解决稳定性和吞吐瓶颈。
