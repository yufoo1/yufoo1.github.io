---
sidebar_label: "Miles v0.1: Production-Level Post-Training"
sidebar_position: 8
---

# Miles v0.1: Production-Level Post-Training

arXiv 预印本（[arXiv:2609.08368](https://arxiv.org/abs/2609.08368)，继承并演进自 [slime](https://github.com/THUDM/slime) 体系）。

作者：RadixArk（RadixArk）

## 动机和挑战

前沿大模型的后训练已从单轮短回复转向多轮工具调用、外部沙箱交互与万亿参数 MoE 模型的全异步 RL，生产系统同时面临硬件利用率低、训推数值偏移与长链路稳定性三大挑战。在多轮 agentic 场景中，文本侧重分词（re-tokenization）会引入隐蔽的 token 错位，而 SGLang 推理引擎与 Megatron/FSDP 训练后端在低精度量化、算子融合与 MoE 专家路由上的细微差异，会在长序列与数千步迭代中放大为严重的 train-rollout mismatch，甚至引发训练坍塌。Miles v0.1 延续 slime 清晰、可验证、可定制的架构原则，围绕准确性、效率、可靠性与可扩展性构建全栈生产级后训练系统。

## 整体架构

![Miles 全栈 RL 训练闭环架构](photo/miles-loop.png)

如图所示，Miles 的训练闭环由 SGLang Rollout、Data Buffer、Megatron-LM/FSDP Trainer 与多模式权重同步四部分组成。Rollout 侧由 SGLang Router 统一调度多推理引擎，通过 session-aware 与 DP-rank-aware 的键值亲和路由将同一多轮会话固定在持有其前缀 KV Cache 的引擎与 DP rank 上，避免重复 prefill；全异步模式下支持样本粒度（sample granularity）即时补位，单条轨迹一结束便回收槽位启动新任务以打满推理算力。Trainer 侧通过统一接口屏蔽 Megatron-LM（支持 5D 并行与超大规模 MoE）与 PyTorch FSDP（原生直读 Hugging Face 权重）的差异，同时支持 LoRA RL、On-Policy Distillation（OPD）以及优化器状态卸载至 CPU/NVMe。

## TITO 会话服务与 MoE 路由重放

![Miles TITO 会话服务端到端轨迹收集与拼接流程](photo/tito-session.png)

如图所示，传统 agentic harness 在多轮交互间以纯文本往返传递历史，重新分词后可能与推理实际采样的 token 序列不一致，导致训练阶段在从未真实发生过的轨迹上计算梯度。Miles 在 agent harness 与 SGLang 引擎之间插入 Token-In-Token-Out（TITO）Session Server，直接保存每轮生成的精确输入/输出 token ID、采样 logprob 与 MoE 路由专家编号；后续轮次仅对新增后缀做分词并校验历史前缀匹配，从根源消除多轮文本重分词带来的轨迹错位。对于 MoE 模型，Miles 进一步通过 `--use-rollout-routing-replay` 集成 Rollout Routing Replay（R3），让 SGLang 在 rollout 时直接返回每个 token 的路由专家并在训练前向精确重放，消除训推专家分歧。

## 低精度闭环、训推一致性与权重同步

为在低精度下维持训推对齐，Miles 约束 rollout 与训练前向采用一致的量化语义，提供 FP8 blockwise（$128\times 128$）、MXFP8（$1\times 32$）与 NVFP4（$1\times 16$）端到端配方，同时支持 BF16 训练配合 FP8 推理的过渡模式。对于推理与训练后端算子差异造成的残余分布偏移，系统基于重要性采样比率

$$
r = \exp(\log \pi_{\text{train}} - \log \pi_{\text{rollout}})
$$

提供 Truncated Importance Sampling（TIS，默认将 $r$ 截断至 $[0, 2]$ 作为每 token 权重）与 Clip-or-Pop（将越界离群 token 的梯度掩码置零）两种修正，并在支持配置下进一步提供 True-On-Policy Alignment 模式——通过统一 FlashAttention-3、批不变（batch-invariant）GEMM、确定性集合通信以及 prefill 重打分，将训推 logprob 误差降至严格为零。权重同步方面，Miles 按 512 MB 分桶完成张量并行聚合与格式转换（MoE 路由专家单走第二遍 expert pass），并按集群拓扑提供共置 CUDA IPC、NCCL Broadcast、点对点 RDMA 与共享存储 Disk-Delta 四种传输路径。在 64 张 NVIDIA GB300 GPU（32 卡推理 + 32 卡训练）上对 GLM-5.2（744B-A40B）执行 65,536 上下文的全异步终端编程 RL 时，Miles 在前 30 步取得 263 秒的中位单步耗时，训推 KL 均值稳定在 0.0369。
