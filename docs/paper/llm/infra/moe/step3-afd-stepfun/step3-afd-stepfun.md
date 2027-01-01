---
sidebar_label: "Step-3 is Large yet Affordable: Model-system Co-design for Cost-effective Decoding"
sidebar_position: 2
---

# Step-3 is Large yet Affordable: Model-system Co-design for Cost-effective Decoding

arXiv 预印本（[arXiv:2507.19427](https://arxiv.org/abs/2507.19427)）。

作者：StepFun Inc.（阶跃星辰）

## 动机和挑战

大模型在长上下文推理的 decode 阶段普遍面临极低的硬件利用率与高昂解码成本，单纯压低总参数量或激活参数量并不能自动转化为低成本。例如 Qwen3 MoE 235B 相比 DeepSeek-V3 总参数少 65%、激活参数少 40%，但在各自最优硬件上的理论解码成本仅低约 10%。根源在于两类失配：注意力层若一味压缩 KV Cache 却堆高算术强度（如 MLA 算术强度高达 512），会在 A800、H20 或昇腾 910B 等中低算力比硬件上卡死计算墙；而 MoE 层若过度稀疏，在严格延迟 SLA 下又无法凑够批次把专家推入计算密集区。Step-3 以最小化解码成本为第一目标，通过 **Multi-Matrix Factorization Attention（MFA）** 与 **Attention-FFN Disaggregation（AFD）** 的模型—系统协同设计，在 321B 总参数（316B LLM + 5B 视觉，单 token 激活 38B）下将理论解码成本较 DeepSeek-V3 与 Qwen3 MoE 235B 降低约 **40%**。

## 硬件对齐的模型—系统协同设计

Step-3 在 61 层、隐藏维 7168 的 Transformer 中用 **MFA** 替代标准 GQA/MLA：查询头 64 个，经低秩投影（$7168 \to 2048$）与归一化后再升维至 $64\times 256$，并共享单一 256 维 Key/Value 头，使单 token KV Cache 降至仅 512 字节且 8-bit 量化下算术强度恰好落在 **128**——贴近 A800（156）、910B（175）与 H20（74）的硬件计算访存比，同时对 KV 量化与 MTP 投机解码更为友好。

在 FFN 侧，论文结合 AFD 流水线与网络带宽推导出硬件能维持高 MFU 并完全掩盖通信的最优 MoE 稀疏度下界：

$$
S \ge \frac{H \times \mathrm{FLOPs} \times L}{\mathrm{Net} \times \mathrm{Bandwidth} \times 11.1\text{ ms}}
$$

其中 $H$ 为隐藏维、$L$ 为层数、$\mathrm{Net}$ 为网络带宽、$\mathrm{FLOPs}/\mathrm{Bandwidth}$ 为硬件算力与显存带宽。据此测算 H800（$8\times 400\text{ Gbps}$）的最小稀疏度为 0.058（计入 DeepEP 实测带宽衰减后约 0.073），因此 Step-3 刻意避免过度稀疏，将有效稀疏度（含共享专家）选定在约 **0.08**，避免在大规模部署中白白损失算力利用率。

## Attention-FFN 分离（AFD）与多阶段流水线

![Step-3 AFD 架构中 Attention 实例与 FFN 实例的模块解耦](photo/afd-architecture.png)

如图所示，在 PD 分离之上，Step-3 进一步将 decode 阶段的 Attention 与 MoE FFN 拆到独立 GPU 集群：Attention 实例以本地 DP 维护各自 KV Cache 并执行路由器选专家，FFN 实例则专注纯专家计算并可按硬件灵活组合 TP、EP 或混合 EP+TP。前向发送时 Attention 将激活量化为 **FP8** 广播给 FFN 以压缩网络流量，FFN 回传 **BF16** 以保全残差精度；在跨机 EP+TP 场景下由 Attention 侧的规约模块合并多节点部分结果。

![AFD 通信拓扑与三阶段多微批流水线时序](photo/afd-pipeline.png)

如图所示，为隐藏跨节点通信延迟，AFD 将请求切分为多微批（如 3 阶段流水线 `D1/D2/D3`）在 Attention 实例、FFN 实例与双向 Direct RDMA 间交替推进。对 61 层的 Step-3 而言，满足 50 ms TPOT SLA 的三阶段流水线要求单层 Attention、FFN 及单向通信均控制在约 **$272\,\mu\text{s}$** 以内，同时使中端卡（如 L20）也能以独立异构配比高效参与服务。

## StepMesh 零 SM 占用通信库

![StepMesh 面向 AFD 的 CPU 异步 RDMA 通信工作流](photo/stepmesh-workflow.png)

如图所示，为在 $272\,\mu\text{s}$ 内完成 FP8 token、scale、专家分布与 BF16 激活的跨机往返，同时避免像 NCCL 或传统通信核那样抢占 GPU SM 资源，团队研发并开源了专用通信库 **StepMesh**。StepMesh 将 RDMA `PostSend` 与 `PollCQ` 全部卸载至绑定 NUMA 核心的专用 CPU 收发线程，并通过预注册显存张量直接从连续 GPU 内存中切片读写，彻底消除序列化与拼接拷贝开销；在 RoCE 网络层采用同 ToR 拓扑部署、纯 PFC 无损传输与双网卡双 QP 负载均衡，并抽象统一后端以适配异构加速器。在 Hopper GPU 上（4K 上下文、FP8、关闭 MTP、50 ms TPOT SLA），Step-3 单卡解码吞吐高达 **4,039 tok/s/GPU**，显著超越同配置下 DeepSeek-V3 的 2,324 tok/s/GPU。
