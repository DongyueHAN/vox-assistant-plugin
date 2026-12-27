# 小紫陪伴入口 · DSH 0.3.0-rc.5

小紫保留 `develop` 的桌面入口和语音状态机。DSH 原生 Agent 负责正常模式的模型与工具循环；插件不用第二套 AgentLoop。用 `/vox-chat 一句话` 可以单独诊断原生文本通道。

## 安装与卸载

仓库统一使用 [一键启动](../../docs/一键启动.md)、[requirements](../../docs/requirements.md) 和 [一键卸载](../../docs/一键卸载.md)。两包联装有隔离 RC.5 的官方 manager 复验；日用 Desktop 须明确由用户选择。

## 怎样在本地启用原语音和素材

1. 安装或加载这个**包目录**而不是仓库根：`packages/dsh-companion`。这是源码包，不含离线模型或已编译 worker。建议先用隔离 DSH profile，不要覆盖日用安装。
2. 把本包的 `startup-config.example.json` 拷贝为 **`voice.local.json`**，将示例路径替换为本人已授权的本地绝对路径。也可以在启动 DSH 前设置 `VOX_STARTUP_CONFIG` 指向别处的配置文件（适合安装器会复制源码目录的情况）。不要提交或向他人分发这份私有文件。
3. 重启对应 profile 的插件宿主，打开「小紫工作台」或悬浮小紫。仅查看 UI 不会开启麦克风或播放声音；选择模型和会话模式，再由本人开启通话或唤醒。

| 配置项 | 指向什么 |
| --- | --- |
| `engineRoot` | 原平台离线装配的 voice 根目录，包含 `native/`、`asr/`、`kws-wenetspeech/`、`silero_vad.onnx`、`studio/`（ZipVoice、参考音、文字和 profile）。保留既有文件名；不要指向单个可执行文件。 |
| `duplexHome` | 可选，Windows 原自然全双工的本地 Python 运行时与模型根（含 `Scripts/python.exe`、`models/`）。经典模式不需要；增强模式不可用时沿用原降级逻辑。 |
| `renderAssets` | 可选，本机原素材目录：`portrait.webp`、`mark.webp`，以及本平台的 `wake-1.pcm` 至 `wake-3.pcm`（平铺，或在 `windows/` / `macos/` 内）。只配两张原图也可以。宿主按原件的尺寸、SHA-256 核验，失败时使用中性 UI，不会加载任意媒体。 |
| `speechStream` | `live`（默认）：首句齐了就交给原 TTS，不等模型结束。`committed`：只朗读 DSH 已提交的无工具文本，换取更严格的内容确定性。 |
| `completionCue` | 默认 `bell`，复用小紫已有的固定通知铃；也可显式选 `wake-1`、`wake-2`、`wake-3` 中的一段本机已校验音频。未配齐时仍用原铃。不在插件中打包用户音频。 |

以上均可省略；前四项对应环境变量 `VOX_ENGINE_ROOT`、`VOX_DUPLEX_HOME`、`VOX_RENDER_ASSETS`、`VOX_SPEECH_STREAM` 的优先级高于文件。模型根不配时按旧逻辑在包内查找，缺模型时不可通话；无已授权素材时保留中性 UI。只选信任的本地装配目录，宿主会以当前用户权限启动其中的 worker。平台装配来源见仓库里的 `docs/windows-portable-rebuild.md` 和 `docs/macos-developer-assembly.md`。

## 语音、会话、回执的边界

- 普通原生会话的成功结束按宿主已提交的 `turn/end`（`completed`）提示；界面只接收完成游标，不读聊天内容。查看其他会话时仍可提示，重连、刷新不补响历史。铃声受现有「提示音」按钮、浏览器首次交互和系统输出状态控制；实时语音已有播放链路，不再叠加铃声。此功能不依赖记忆插件或会话检索开关。
- 输入走原采集、VAD/KWS、ASR 状态机，不使用操作系统默认的朗读/听写来替代原 worker。经典/自然全双工、续说、打断和播放回执继续由旧 service 统一管理。
- 原生模式：给专用 `vox-companion` preset 创建独立会话，按用户选择绑定该会话的模型。RC.5 的 `agent/assistant-stream` 通过本请求的 RPC ID、turn、attempt 与 revision 筛选，仅把可见文本交回原分句器。推理和工具参数不进朗读；不重复播放 durable commit。用户打断后清理旧代次并取消自己的原生请求。
- 提前朗读无法预知模型后来要重试、改写或调用工具。尚未交给 worker 的草稿可撤回；已经下发的语音不能“收回”，此时停止这次播报，不把新回答拼到已播放部分，也不记为已确认对话。不能接受猜测性首句时使用 `committed`。打字模式始终以提交文本为准。
- 授权的 Journal 只接受本次播放的正确回执。DSH 原生 Session 日志与“听过并确认的历史”并非一回事。显式选择的私有单轮保留旧的 model-only 兼容通道；原生失败不自动降级到直连。没有新增长期记忆存储机制。
- 已跟踪的 `client.js` 是 Windows/macOS 通用的中性构建；原图及提示音按本地启动配置载入，不需要为换素材改源码或重新打包。执行 `node packages/dsh-companion/scripts/build-legacy-ui.mjs`（不带平台参数）重建通用版本。

实测范围和复验命令见仓库的 [迁移验收矩阵](../../docs/vox-companion-parity.md)。**源码可运行、离线宿主验证、真人和跨平台发布是三个不同的结论。**
