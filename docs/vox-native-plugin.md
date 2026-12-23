# 小紫 DSH 原生插件（实施状态）

本文记录已经落地并能验证的部分，以及按用户纠正后的语音/桌宠复用路线。旧 `vox-assistant-plugin` 的 ASR/TTS worker、播放/打断协议、自然全双工和 renderer 是语音与桌宠的实现来源；DSH 自带语音能力不再作为替代方案。

## 已落地

- `packages/dsh-memory`：可独立启用的长期记忆 Host+Client 插件。显式写入、模板、成功 `turn/end` 提交门控、确认候选、版本/有效期、作用域、工具和提示词注入、owner-only Connection RPC 管理页和 `/vox-memory` 命令。
- `packages/dsh-companion`：低风险 `vox-companion` preset、`CompanionBridge`、`VoiceTurnController` 和 `/vox-chat`。桥通过 DSH `sessionController` 进入原生 Agent；控制器只做 utterance 去重、代次失效和原生取消顺序，不采集音频，也不调用模型。
- `packages/dsh-companion/client.js` 由 `scripts/build-legacy-ui.mjs` 从旧 `renderer-src` 生成，以官方 `shell.overlay` 挂到真实 DSH 页面。使用旧 `VoxPurpleWidget` 的 DOM/状态与中性占位头像，旧固定演示语音入口暂时隐藏；尚未接回旧会话桥，因此旧面板显示“未连接 DSH”。
- `tests/integration/dsh-memory-smoke.mjs`：隔离 DSH `0.3.0-rc.5` 的两个进程、两个原生 Session，确认显式“记住：我不吃香菜”在成功 turn 后写入并进入后续 Session。
- 隔离 Web profile 的 DSH 日志曾确认真实 `/vox-chat` 产生 `command/done: success`、`agentPreset: vox-companion` 的独立会话和 `turn/end: completed`。

新 `packages/` 内没有可执行的 `ctx.llm`、`registerDshModelHost` 或 `speakThroughDsh` 调用。`platforms/` 的旧代码仍在原位，不属于新主路径。

## 已撤销的错误替代

为避免把“插件化重写”变成替换用户认可的语音与视觉资产，下列实现已经移除：

- Windows WinForms 自绘桌宠、`/vox-pet` 命令和 stdio 桌宠协议；
- Windows `SpeechRecognitionEngine` 语音输入和 Windows SAPI 播报；
- 把 DSH `speechToText`/`textToSpeech` 接入当作语音完成度的方案。

后续不会再以这些方案填补缺失。没有配置旧 ASR/TTS 模型时，应报告模型/资产未就绪，而不是用另一种识别器或音色冒充。

## 下一阶段的正确接入方式

### 语音 I/O

从 `platforms/windows/arch/plugin/voice/`（以及 macOS 对应目录）搬出可复用的语音运行时，但只替换“生成回答”的那一层：

1. 保留旧 ASR/TTS worker 的启动、模型校验、PCM 传输、播放回执、打断、自然全双工和会话边界逻辑。模型、音色和提示音继续走原仓库的离线装配与许可流程，不把模型打进包。
2. 旧 `voice/service.mjs` 的 `makeVoiceService` 允许注入 `reply`、`configureSession` 等回调。用该 seam 把最终转写交给 `CompanionBridge`/`VoiceTurnController`，不再调用旧的 `speakThroughDsh` 或 `ctx.llm`。
3. 旧渲染器依赖的主机通话协议改成新插件的传输适配；事件和音频顺序继续由旧 UI/状态机决定。不要同时运行旧语音 host 与新语音 host 抢占设备。
4. 真实设备只负责采集/播放；录音不落盘，转写只随用户提交进入原生 Session。

### 桌宠 UI

`platforms/windows/arch/renderer-src/` 的旧 `VoxPurpleWidget` 保留了用户认可的形象、布局、气泡、拖动和动效。它已作为唯一视觉来源，用官方 DSH Client slot 承载，复用原有 DOM/状态代码和旧资源管线；不改画一个新角色或新窗口。当前只接回了视觉层，旧会话桥与语音 transport 仍是下一步。

`tools/windows/render-neutral.mjs` 可以从旧 fragments 组装带占位图的公开预览。新生成脚本复用它同样的占位素材做法，把旧 UI 挂进 DSH 后已在页面中确认 `.vox-purple` 可见并可展开。正式角色图、提示音和模型仍按旧仓库资产说明单独提供。没有这些资源时只能使用中性占位，并标明未完成。

## 仍未完成

- 旧 ASR/TTS worker 与旧桌宠 renderer 的新插件适配和资源接入；
- 按用户已批准的旧实现验收真实麦克风、扬声器、播放回执、插话与自然全双工；
- macOS 对应接入；
- 旧 `platforms/` 宿主在新路径验收后的退役与删除；
- 历史记忆的 `sessionQuery` 适配及实际使用验收。

这些能力未实现前，不能把新插件称为最终版桌宠。
