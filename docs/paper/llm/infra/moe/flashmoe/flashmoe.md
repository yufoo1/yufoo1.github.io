---
sidebar_label: "FlashMoE: Fast Distributed MoE in a Single Kernel"
sidebar_position: 3
---

# FlashMoE: Fast Distributed MoE in a Single Kernel

arXiv 预印本（[arXiv:2506.04667](https://arxiv.org/abs/2506.04667)，早期版本亦称 FlashDMoE，开源实现为 [osayamenja/FlashMoE](https://github.com/osayamenja/FlashMoE)）。

作者：Osayamen Jonathan Aimuyo、Byungsoo Oh、Rachee Singh（Cornell University）

## 动机和挑战

分布式 MoE 系统在扩展至大规模专家并行时，普遍受困于低 GPU 利用率与高尾延迟，实测表明单次前向中 GPU 空闲时间甚至可高达 90%。论文指出两类根源性瓶颈：其一是 CPU 主导的细粒度算子调度与频繁 kernel 启动（传统实现单层前向需启动多达 550 个短生命周期 kernel，连 DeepEP 也会在 CUDA API 间暴露大量微小空隙，平均 SM 利用率仅约 13.55%）；其二是关键路径上的批量同步集合通信（如 `AlltoAll` / `AllGather`），不仅受制于慢节点木桶效应，还在稀疏激活下引入大量无效填充与冗余网络负载。

## 单持久化内核与 Actor 并发架构

![FlashMoE 单持久化融合内核与三类 Actor 角色分工](photo/fused-kernel.png)

如图所示，FlashMoE 将门控路由、跨卡 Dispatch、专家计算（GEMM0/GEMM1）与 Combine 全部融进**唯一一个持久化 GPU kernel**，仅需单次 kernel 启动即可完成整层分布式 MoE 前向。在内核内部，系统借鉴并发计算中的 Actor 模型，将一张 GPU 上的 $N$ 个线程块划分为两类角色：

- **Processor（$N-1$ 个线程块）**：占据绝大多数算力资源，基于 CUTLASS 执行瓦片（tile）粒度的 GEMM 与逐元素激活，并通过 NVSHMEM 发起设备端单边通信。
- **片上 OS 块（最后 1 个线程块）**：内部分为 3 个 warp 充当 **Subscriber**（负责监听远端 GPU 写入的瓦片数据包并解码为任务描述符）与 1 个 warp 充当多线程、工作守恒的 **Scheduler**（负责将就绪任务即时派发给空闲 Processor）。

为在三类 Actor 间统一调度，FlashMoE 将 FFN 两步矩阵乘与加权 Combine 抽象为统一的瓦片任务接口 $t = (M, \star, \phi)$：

$$
F_t(A, B, C, D) := C \leftarrow \phi(A \star_t B + D)
$$

其中 $\star_t$ 按元数据 $M$ 实例化为矩阵乘（用于专家 FFN）或 Hadamard 积（用于 Combine 加权累加），在寄存器内直接完成融合激活与写回，消除中间显存读写。

## 无锁单边通信与对称张量布局

![跨专家并行进程的对称张量布局与 DMA/RDMA 无冲突状态机](photo/symmetric-layout.png)

如图所示，为彻底摒弃批量同步 `AlltoAll`、改用设备端发起的 PGAS 单边 (R)DMA 传输且不引入昂贵的跨卡锁同步，FlashMoE 提出可证明无写写冲突的**对称张量布局（Symmetric Tensor Layout）**：

$$
L \in \mathbb{R}^{P \times R \times B \times E \times C \times H}
$$

其中 $P$ 为专家并行规模，$R=2$ 对应 Dispatch 与 Combine 两轮通信，$B=2$ 为每轮独立的发送/接收暂存槽位，$E$ 为本地专家数，$C$ 为专家容量，$H$ 为隐藏维。通过这种时间缓冲机制，系统仅将 token 缓冲显存扩大约 $2r = 4$ 倍（占主流模型推理总显存不足 2%），即可让所有单边写入与远端信号通知完全非阻塞地并发推进，无需全局屏障等待慢节点。

在 8 卡 NVIDIA H100（最高 128 专家、16K 序列）实测中，FlashMoE 即便在 FP32 下对比基线的 FP16，仍将平均 SM 利用率拉升至 **93.17%**，并较 FasterMoE、Megatron-TE 与 DeepEP 等方案取得最高 **$9\times$** GPU 利用率提升、**$6\times$** 延迟降低、**$5.7\times$** 吞吐提升与 **$4\times$** 重叠效率提升。
