---
sidebar_label: "TensorHub: Scalable and Elastic Weight Transfer for LLM RL Training"
sidebar_position: 11
---

# TensorHub: Scalable and Elastic Weight Transfer for LLM RL Training

发表于 [SOSP '26](https://doi.org/10.1145/3830418.3843859)（[arXiv:2604.09107](https://arxiv.org/abs/2604.09107)）。

作者：Chenhao Ye²、Huaizheng Zhang¹、Mingcong Han¹、Baoquan Zhong¹、Xiang Li¹、Qixiang Chen¹、Xinyi Zhang¹、Weidong Zhang¹、Kaihua Jiang¹、Wang Zhang¹、He Sun¹、Wencong Xiao¹、Andrea C. Arpaci-Dusseau²、Remzi H. Arpaci-Dusseau²（¹ByteDance Seed，²威斯康星大学麦迪逊分校）

## 动机和挑战

大规模生产级 LLM RL 越来越依赖弹性抢占式（spot）GPU 实例与跨数据中心异构算力，需要在数千张动态扩缩容的 GPU 间高频同步 TB 级模型权重。现有方案难以兼顾吞吐、弹性与开销：以 NCCL 为代表的集合通信依赖静态通信组，节点扩缩容或单点故障即导致通信组重建停顿；点对点通信虽具灵活性，却在千卡高扇出场景下引发严重网络拥塞，且二者均强耦合训练与推理的控制流；而参数服务器或分布式对象存储虽能解耦控制面，却引入“先推后拉”的双倍数据搬运以及难以承受的额外存储与内存开销。

## 引用导向存储（ROS）抽象

![Reference-Oriented Storage（ROS）读写与直连 RDMA 工作流](photo/ros-workflow.png)

如图所示，TensorHub 洞察到 RL 推理集群天然在海量 GPU 上持有同一版本权重的高冗余副本，由此提出无需物理落盘存储的 **Reference-Oriented Storage（ROS）** 抽象。ROS 对外提供类似存储系统的解耦读写语义，底层却不保存任何权重数据本体，仅由中心化的 Reference Server 维护哪些 worker 的显存正持有何种版本的权重引用。发布端（Trainer 或已就绪的 Rollout）通过 `Write` 向 Reference Server 注册本地张量引用并承诺不可变性；拉取端通过 `Read` 获取最优源引用后，经 Direct RDMA 直接从源 GPU 显存零拷贝拉取张量，并在就绪后自动成为新的数据源参与后续分发。系统通过可变性契约（Mutability Contract）保护正在被读取的权重不被覆盖，并借助租约与保留协议（Retention Protocol）防止最后一份副本在消费完成前被释放。

## 拓扑感知流水线复制

![TensorHub 流水线复制（Pipeline Replication）工作流](photo/pipeline-replication.png)

如图所示，新版本权重刚由训练侧发布时仅存在极少数源副本，直接扇出极易打爆源端网卡带宽。TensorHub 结合模型权重天然按层切分为多个张量的特点，设计了**流水线复制（Pipeline Replication）**：拉取端无需等待全部权重复制完毕，每通过 RDMA 收齐部分层张量并推进进度计数器，即可立刻将已就绪张量作为上游源服务下游节点，使复制树按指数级动态展开。

在调度层，Reference Server 掌握全局集群拓扑与实时传输负载，始终为拉取端匹配同机/同机架优先且负载最轻的源副本，底层引擎则按硬件亲和性自动选择 NVLink、RDMA 或跨机房链路。面对跨数据中心慢速链路，TensorHub 仅令目标机房内的单个种子副本（seeding replica）跨城拉取一次，并在本地借助 RDMA 流水线向其余机房内副本扩散，避免慢链路拖死整个流水线，同时可选用少量 CPU 内存缓存进一步缩短种子 GPU 停顿。

## 模型并行一致性与弹性容错

由于 RL 中单个 rollout 副本通常跨越多个模型并行（TP/PP/EP）分片，若不同分片独立发布与拉取，可能出现同一副本内混用新旧版本分片的不一致状态。TensorHub 采用面向模型并行的命名与原子版本视图机制，仅当副本内所有分片均完成注册后才对外暴露该副本为可用完整源，保证分片级一致性而无需在数据面增加额外同步屏障。面对 spot 实例频繁抢占或节点宕机，单点失效仅触发受影响拉取端自动从 Reference Server 重新获取健康源继续剩余张量的传输，不影响全局其他节点。在字节跳动生产环境与大规模评测中，TensorHub 充分打满 RDMA 带宽，在独立 rollout、弹性扩缩容 rollout 与跨数据中心 rollout 三类场景下分别将 GPU 总停顿时间降低最高 $6.7\times$、$4.8\times$ 与 $19\times$。
