---
sidebar_label: "OpenAI Skydive 技术解析：实时视频流 CUA 与系统级全双工推理"
sidebar_position: 1
---

# OpenAI Skydive 技术解析：实时视频流 CUA 与系统级全双工推理

来源：[OpenAI Meet Skydive](https://openai.com/index/meet-skydive/)、[GPT-6.1 Terra System Card（Section 10）](https://deploymentsafety.openai.com/gpt-6-1-terra/skydive)，结合社区 macOS 客户端静态分析（[RainPot](https://rainpot.github.io/blog/2026-12-15-skydive-video-stream-gui-agent-architecture/)、[Skydive-Research](https://github.com/leezhuuuuu/Skydive-Research)、[Folkbench](https://folkbench.com/en/research/openai-skydive-realtime-cua-architecture)）。文中严格区分官方披露、客户端实证与云端机理推演。

## 从半双工截屏到实时视频流

传统 Computer Use Agent（CUA）采用“截屏 → 长思考 → 下发 JSON 工具调用 → 等待下一张截图”的回合制循环，单步延迟往往在 2–5 秒，操作期间模型处于盲飞状态，也无法随时被打断。

Skydive 没有更换更大的基座，而是把同一个 **GPT-6.1 Terra** 接入连续桌面视频流、原生语音流与紧凑动作流的实时闭环。官方数据显示，单步“看到画面到完成点击”的速度较旧版 ChatGPT Computer Use 提升 **17×（Default）/ 26×（Fastest）**，OSWorld 2.1 单任务平均耗时从约 11 分钟降到约 2 分钟。

![OpenAI Skydive 端到端全双工流式推理架构总览](photo/skydive-pipeline.png)

如图所示，这一提速来自客户端、传输层、推理引擎与安全栈的全链路协同。需要说明的是，客户端与协议层已能确认是**系统级全双工流式管道**，但云端模型本身究竟是单序列微回合交错，还是原生并行双流架构，官方并未公开。

## 低延迟 WebRTC 链路与帧内同步

客户端直接通过 `LiveKitWebRTC` 与云端建立长连接，上行推送硬编 H.264 视频和 48 kHz Opus 语音，下行经预协商的 DataChannel 接收动作指令。后台预先缓存连接票据并预热硬件编码器，呼出时跳过完整握手；初始带宽设为 2 Mbps，避免桌面静止后码率掉底导致滚动时画面突然变糊。

为了对齐时空信息并降低交互干扰，客户端做了三项关键取舍：

- **帧内绑定时间戳与光标**：将采集时间戳和光标坐标以 SEI 元数据直接塞进 H.264 帧头，避免视频与数据通道抖动不同步；同时把鼠标箭头画进视频帧，让模型能直接靠像素偏差做视觉伺服微调。
- **多屏拼成单路流**：当前活动屏占主画面，其余屏幕以缩略图拼在同一帧内，切屏时靠帧栅栏拦截过期在途点击。
- **只录不播的单向语音**：音频仅上行输入，反馈改由动作和屏上文字/标注完成，省去语音合成竞争，也避免蓝牙耳机被迫切进低音质通话模式。

## 活 KV Cache 帧注入与双档视觉预算

![半双工截屏轮询与 Skydive 活 KV Cache 帧注入双工时序对比](photo/full-duplex-timeline.png)

如图所示，客户端埋点揭示了服务端的核心推理节拍：视频虽然以最高 30 fps 持续流入环形缓冲，但推理引擎只在每个调度注入边界拉取最新一帧才运行视觉编码，自动丢弃过期中间帧。编码后的新帧嵌入直接原地追加进默认 `524K` 窗口的持久活 KV Cache 尾部，固定前缀无需重算。

为了平衡持续推流的开销与桌面小字的可读性，系统按每 $32 \times 32$ 像素对应 1 个视觉 token 切分两档预算：常态巡航帧压在 **$\le 768$ tokens**，遇到密集表格或小字时由模型主动发出 `inspect` 指令，按需拉取一帧 **$\le 2,048$ tokens** 的高清画面。会话逼近上下文上限时，由服务端触发滚动压缩切入新窗口，靠笔记与历史分页延续记忆。至于云端是否对历史旧帧 KV 做池化驱逐，以及 Fastest 档（周配额消耗为 Default 的 9.26×）是否跑在专用低延迟芯片上，目前均属黑盒。

## 极简行式 DSL、流式执行与物理抢占

按每秒 5 次点击（单步 200 ms）反推，扣除采编、网络、增量 prefill 与安全检查后，留给模型解码的时间只有约 50 ms。即使解码速度达到 200 tok/s，单步输出上限也仅为：

$$
N_{\text{out}} \le \lfloor 200 \times 0.05 \rfloor = 10\text{ tokens}
$$

因此 Skydive 砍掉了冗长的 JSON 工具调用，改用约 33 类按行分隔的极简文本 DSL（如 `move`、`click`、`inspect`、`confirm` 及屏上绘图原语），并把鼠标平滑轨迹插值交给本地客户端完成。服务端逐 token 流式下发片段，打字与画笔不必等整条命令生成完即可实时渲染。

当人与模型共享同一桌面时，物理输入拥有绝对优先权。只要用户动了鼠标或键盘，客户端立即暂停后续命令并向云端回传打断信号（`NACK`），促使模型放弃旧计划并按最新意图重规划。

## 同步两级安全护栏与开源路线启示

每秒数次点击让传统的异步事后审计彻底失效。根据 System Card 披露，Skydive 改用**同步两级安全栈**：一级轻量探针快速筛查候选动作，命中风险后再同步升级给低延迟二级推理监控器裁决，在动作发出前直接拦截；发消息、永久删除等高危操作还会叠加本地倒计时确认与双按 Esc 急停。

放回 2026 年的全双工多模态谱系来看，Skydive 走的是 **Append-Only 活 KV Cache 帧注入 + 紧凑行式 DSL** 路线。在纯 Full-Attention 模型上，持续视频流几分钟就能吃掉上百 GiB KV Cache；对开源社区而言，将 **3:1 混合线性注意力（如 Gated DeltaNet）** 引入实时视频 CUA——用固定循环状态承接 75% 层的画面增量更新、25% 稀疏/全注意力层保留精准空间检索，再配合原生 MTP 加速短 DSL 解码——是最有希望逼近这一延迟与成本曲线的方向。
