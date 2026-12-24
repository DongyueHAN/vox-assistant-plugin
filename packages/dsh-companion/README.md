# 小紫陪伴入口

小紫的 DSH 原生 Agent 入口。这个包声明低风险的 `vox-companion` preset，并提供 `CompanionBridge`：它把一条文本消息交给 DSH 的 Session controller，监听已提交的 turn 结束事件，只返回最终 assistant 消息的 text block。

## 已实现

- `vox-companion` 是一个专用 Agent preset：只有小紫的人设，不挂载文件、终端、网络或工作区工具。Vox Memory 会在该 preset 的会话上按自己的作用域规则注册记忆工具。
- `createConversation()` 要求 Session controller 用该 preset 创建会话；`sendText()` 走原生 Session 的 prompt admission；`cancel()` 走原生取消。
- `ask()` 在提交之前监听该会话的 `session/event`，等待本次提交之后提交的 `turn/end`，不依赖容易在快速模型上竞态的 `whenIdle()`。它不返回 reasoning 或 tool result，也不把旧 turn 的回答当作新回答。
- 桥拒绝非 `vox-companion` 会话、正在运行的会话、空输入及无法确认归属的会话。它没有 `ctx.llm` 直连或多个模型请求循环。
- `VoiceTurnController` 用 utterance ID 去重；语音打断时先递增代次，再调用原生取消，并丢弃所有旧代次的迟到回答。连续快速说话时，已经开始的旧 turn 会被取消，尚未开始的中间话语被最新一句替换。它向音频界面发出 `interrupt`、`turn-start`、`answer`、`error`、`idle` 事件，自身不操作麦克风或扬声器。
- `/vox-chat <一句话>` 是文字诊断入口：它在当前 DSH 进程里懒创建一个 `vox-companion` 会话，并通过同一个桥等待原生 turn 完成，返回最终回答。它不把问题发进命令所在的工作会话；会话映射只在当前进程存活，重启后重新创建。实际隔离 Web profile 的日志已确认该命令产生 `command/done: success`，独立会话记录 `agentPreset: vox-companion` 和 `turn/end: completed`。
- 客户端入口由 `scripts/build-legacy-ui.mjs` 从旧 `platforms/windows/arch/renderer-src` 重新组装，经官方 `shell.overlay` slot 挂载；视觉、布局和面板代码来自旧 `VoxPurpleWidget`，只把旧固定演示语音控件隐藏。真实 DSH 页面已验证 `vox-purple` 挂载且可以展开；当前没有接回旧会话桥，所以面板会显示“未连接 DSH”。

## 尚未接入

语音和桌宠界面**不再用 DSH `speechToText`/`textToSpeech`、Windows `SpeechRecognitionEngine`、SAPI 或新写的 WinForms 画面代替**。此前那些临时实现已经撤销。旧桌宠 `renderer-src` 已重新挂入官方 slot；旧 ASR/TTS worker、通话协议、播放回执与会话桥仍未接回，所以现在只能看到旧 UI，不能用它说话或完成原生会话。正式资源图/提示音也仍按旧仓库的离线装配提供。

`tests/support/dsh-mock-llm` 只是本地集成测试用的确定性模型适配器，不属于产品包。DSH 的具体创建与恢复行为在不同 profile 中可能不同；已核对的版本是 `0.3.0-rc.5`。

## 2026-12-24 migration checkpoint

See [full parity matrix](../../docs/vox-companion-parity.md) for tested behavior, installation details, and unverified platform/UI/device items. Previous "unconnected voice" sections describe the earlier baseline, not the present worktree.
