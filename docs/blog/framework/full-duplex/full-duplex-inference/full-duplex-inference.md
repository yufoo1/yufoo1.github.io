---
sidebar_label: "全双工多模态推理演进：从 OpenAI Skydive 到 vLLM-Omni 运行时实践"
sidebar_position: 1
---

# 全双工多模态推理演进：从 OpenAI Skydive 到 vLLM-Omni 运行时实践

来源：[OpenAI Meet Skydive](https://openai.com/index/meet-skydive/)、[GPT-6.1 Terra System Card（Section 10）](https://deploymentsafety.openai.com/gpt-6-1-terra/skydive)、社区客户端分析（[RainPot](https://rainpot.github.io/blog/2026-12-15-skydive-video-stream-gui-agent-architecture/)、[Skydive-Research](https://github.com/leezhuuuuu/Skydive-Research)），以及开源侧 [vLLM-Omni Full-Duplex 设计文档](https://github.com/vllm-project/vllm-omni/blob/main/docs/design/fullduplex.md)、[v0.36.0rc1 发布说明](https://github.com/vllm-project/vllm-omni/releases/tag/v0.36.0rc1) 与 [vLLM Blog: MiniCPM-o 5.5 全双工工具调用](https://vllm.ai/blog/2026-12-29-minicpm-o-5-5)。

## 从半双工回合制到系统级全双工

传统多模态对话与 Computer Use Agent（CUA）采用“采集完整输入 → 长思考 → 输出完整回复/JSON → 等待下一轮”的半双工循环，不仅单步延迟高达 2–5 秒，在执行与播报期间模型也处于“盲听/盲看”状态，无法被用户随时打断。2026 年底，闭源侧的 **OpenAI Skydive** 与开源侧的 **vLLM-Omni 全双工运行时** 分别从桌面视频流 CUA 和实时语音/多模态交互两条路线，把推理系统从“请求级无状态（request-oriented）”推进到了“会话级长驻流式（session-oriented）”。

## OpenAI Skydive：实时视频流 CUA 的系统全双工实践

Skydive 没有更换更大的基座，而是把同一个 **GPT-6.1 Terra** 接入连续桌面视频流、原生语音流与紧凑动作流的实时闭环。官方数据显示，单步“看到画面到完成点击”的速度较旧版 ChatGPT Computer Use 提升 **17×（Default）/ 26×（Fastest）**，OSWorld 2.1 单任务平均耗时从约 11 分钟降到约 2 分钟。

![OpenAI Skydive 端到端全双工流式推理架构总览](photo/skydive-pipeline.png)

如图所示，这一提速来自客户端、传输层、推理引擎与安全栈的全链路协同（需要区分：客户端与协议层可实证为系统级全双工流式管道，云端模型究竟是单序列微回合交错还是原生并行双流并未公开）：

- **低延迟 WebRTC 与帧内同步**：客户端直连 `LiveKitWebRTC` 推送硬编 H.264（2 Mbps 起步防静止降码率）与 48 kHz 单向上行 Opus 语音，经 DataChannel 接收动作流；将时间戳与鼠标坐标以 SEI 元数据塞进 H.264 帧头并把光标画入画面，实现视觉伺服微调，多屏拼单流并用帧栅栏防过期点击。
- **活 KV Cache 帧注入与双档预算**：视频以最高 30 fps 写入环形缓冲，但服务端仅在调度注入边界拉取最新一帧运行 ViT 并跳过积压旧帧，将新帧嵌入原地追加至默认 `524K` 活 KV Cache 尾部。常态巡航压在 **$\le 768$ tokens**，遇密集小字时按需发出 `inspect` 拉取 **$\le 2,048$ tokens** 高清帧。

![半双工截屏轮询与 Skydive 活 KV Cache 帧注入双工时序对比](photo/full-duplex-timeline.png)

如图所示，按每秒 5 次点击（单步 200 ms）反推，扣除采编、网络、增量 prefill 与安全检查后，留给解码的时间约 50 ms。即便以 200 tok/s 解码，单步输出上限也仅为：

$$
N_{\text{out}} \le \lfloor 200 \times 0.05 \rfloor = 10\text{ tokens}
$$

因此 Skydive 砍掉了冗长的 JSON 工具调用，改用约 33 类按行分隔的极简 DSL（如 `move`、`click`、`inspect`、`confirm`），将鼠标轨迹插值下放客户端并逐 token 流式渲染。物理输入拥有绝对优先权：用户一动键鼠即本地暂停并回传 `NACK` 触发重规划；动作下发前由**同步两级安全栈**（轻量一级探针 + 低延迟二级监控器）实时拦截。

## 开源运行时落地：vLLM-Omni 全双工架构演进（v0.26 → v0.36）

面对 MiniCPM-o、Qwen3-Omni、Nemotron VoiceChat 等原生全双工模型“持续读入的同时持续输出、长会话保活数分钟”的诉求，传统 `prompt → output → done` 并即刻释放 KV 块的推理引擎遭遇根本瓶颈。vLLM-Omni 在 2026 年下半年完成了从实验预览到统一生产框架的快速演进：

- **v0.26.0（2026-08）**：推出面向 MiniCPM-o 4.5 的实验性全双工运行时与 `/v1/realtime?duplex=1` WebSocket 入口，跑通流式收发、打断与播放回执原型。
- **v0.30.0（2026-09，PR #7413）**：重构为统一全双工框架，新增 `DuplexOmni` → `DuplexOmniEngine` → `DuplexOrchestrator` 三层继承架构，把会话所有权与生命周期彻底下沉至引擎，通用回合栈保持零侵入，同一套引擎与权重可同时承载全双工会话与标准 `/v1/chat/completions`。
- **v0.32.0（2026-10）**：补充基于 Ray 的多节点推理、会话感知副本亲和放置以及多前端全双工服务，并新增服务端 VAD 与 RL 权重传输支持。
- **v0.36.0rc1（2026-12）**：引入无需客户端手动划轮的 **OpenAI Live 会话**（`/v1/live/sessions`），正式移除旧版 `/v1/duplex` 别名统一收口至 `/v1/realtime?duplex=1`；新增基于播放进度的**未听音频缓存回滚（#12023）**，并为 Qwen3-Omni 接入本地前缀缓存 + Mooncake 恢复被驱逐 KV 与隐状态，模型谱系扩展至 Fish Audio Realtime1-Mini、Hy-SimulMT 同声传译以及 `/v1/realtime/video` 实时音视频渲染（TaoMate-R1、Invoker-Render 1.0）。

![vLLM-Omni 全双工运行时架构与 MiniCPM-o 5.5 双槽位工具调用闭环](photo/vllm-omni-duplex.png)

如图所示，vLLM-Omni 全双工引擎在核心机制上抓住了三个关键设计：

1. **会话级 KV 租约与原地追加（KV Lease & Duplex-Append）**：`DuplexSessionManager` 与每个会话独占的 `DuplexSessionRunner` 为各阶段维护长驻可恢复请求。调度器在单段输出结束时不再释放 KV 块，而是按会话租约固定在显存中直至 `close_session` 或 TTL 超时回收；新媒体单元到来时直接沿用既有 `num_computed_tokens` 向块表尾部原地追加，避免历史前缀重算。
2. **Epoch 打断与诚实历史账本**：每个响应绑定单调递增的 `epoch`，用户抢话（barge-in）时无需粗暴取消异步协程，而是递增 `epoch` 让在途生成器通过 `is_stale(epoch)` 优雅收尾。客户端播报期间持续回报 `playback.ack`，打断发生时引擎据此精确回滚听众实际尚未听到的音频对应缓存状态，保证多轮上下文历史真实可信。
3. **跨模态复用同一抽象**：会话层的输入环形缓冲与状态机对载荷类型透明，因此同一套 `DuplexSession` 既能跑全双工语音/视频对话，也直接复用于世界模型（如 LingBot World 步进交互）与实时流式视频渲染。

## MiniCPM-o 5.5 实践：双槽位并发工具调用与 3:1 混合线性注意力

2026 年 12 月底，vLLM 官方发布 **MiniCPM-o 5.5 on vLLM-Omni** 全双工工具调用实践，从协议与模型架构两方面印证了实时全双工的收敛方向：

- **OmniAgent-Flow 双槽位并发**：启用 `slot_protocol` 后，客户端每秒推入 16 kHz PCM16 音频（10 个音频 token）与可选 720p 视频帧（经 16× 下采样为 66 个视觉 token，连同槽位标记共占 **84 个位置/秒**），连续追加到同一 Thinker 请求。每个 1 秒单元内，Thinker 顺序解码两个槽位——**Spoken Slot** 决定 `Speak` 或 `Listen`（仅说话文本与隐状态经 Talker 与首 13 码即启动、3 码前瞻的因果流式 Code2Wav 合成 24 kHz 波形）；**Non-Spoken Slot**（监听时默认 45 tokens、说话时 25 tokens）则用于后台思考与 `ToolStream` 工具调用。单次函数调用可跨多个 1 秒单元续写，模型在客户端异步执行工具期间持续监听新语音，工具结果到达后随 `<|tool_started|>` 与 `call_id` 注入下一输入单元。
- **3:1 混合线性注意力化解活 KV 膨胀**：在纯 Full-Attention 模型上，持续多模态流几分钟即可吃掉上百 GiB KV Cache。MiniCPM-o 5.5 的 40 层 Qwen3.5-35B-A3B Thinker 恰好采用 **3:1 混合架构**（每 4 层为 3 层固定循环状态的 Gated DeltaNet + 1 层 16Q:2KV 的 GQA，重复 10 组），仅 10 层 GQA 随时间增长 KV Cache。在 BF16 下每位置仅占 20 KiB，按每秒 1 帧 720p + 音频计，**每分钟媒体流仅增约 89 MiB KV Cache**，使长会话多模态全双工在双卡 H100 上即可稳定常驻。

## 路线对照与趋势判断

| 维度 | OpenAI Skydive（桌面视频 CUA） | vLLM-Omni + MiniCPM-o 5.5（开源全双工栈） |
| --- | --- | --- |
| 传输与会话契约 | WebRTC（H.264+SEI / Opus）+ DataChannel 行式 DSL | WebSocket `/v1/realtime?duplex=1` / `/v1/live/sessions` + `playback.ack` |
| 活状态管理 | 注入边界取最新帧原地追加 `524K` 活 KV + 超限滚动压缩 | 会话级 KV Lease + Duplex-Append + 未播音频缓存回滚 + Mooncake 恢复 |
| 并发动作/工具机制 | 极简行式 DSL（$\le 10$ tokens/步）边解码边执行 | 双槽位 `Spoken + ToolStream` 跨 1 秒单元边听边调异步工具 |
| 打断语义 | 物理键鼠优先，客户端即刻停执并回传 `NACK` | 单调递增 `epoch` 判旧 + `playback.ack` 回滚未听状态 |
| 长流显存破局 | 巡航/高清双档视觉预算 + 滚动摘要（闭源云端） | **3:1 Gated DeltaNet + GQA** 混合架构将 1 fps 720p 压至 ~89 MiB/min |

综合来看，全双工推理正在两条战线上合流：系统层已确立**“引擎级长驻会话 + 原地追加 KV 租约 + 基于回执/Epoch 的精确打断回滚”**的通用运行时范式；模型层则以 **3:1 混合线性注意力 + 稀疏 MoE + 因果流式解码/双槽位输出** 打破了长周期视听流的显存墙，为下一代开源实时音视频助手与桌面/具身全双工 Agent 奠定了可直接落地的工程底座。
