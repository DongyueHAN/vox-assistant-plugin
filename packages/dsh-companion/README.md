# 小紫陪伴入口 · DSH 0.3.0-rc.5 / 0.4.0-rc.1

小紫保留 `develop` 的桌面入口和语音状态机。DSH 原生 Agent 负责正常模式的模型与工具循环；插件不用第二套 AgentLoop。用 `/vox-chat 一句话` 可以单独诊断原生文本通道。

## 安装与卸载

Windows 首选 [VoxSetup 正式一键部署](../../docs/Windows-VoxSetup.md)；默认使用隔离 profile，固定正式 Worker 下载及独立许可确认。历史 [一键启动](../../docs/一键启动.md)、[requirements](../../docs/requirements.md) 和 [一键卸载](../../docs/一键卸载.md) 继续用于开发复现。两包已有官方 RC.5/RC.1 隔离 manager 验证；日用 Desktop 须明确由用户选择。

## 怎样在本地启用原语音和素材

1. 安装或加载这个**包目录**而不是仓库根：`packages/dsh-companion`。这是源码包，不含离线模型或已编译 worker。建议先用隔离 DSH profile，不要覆盖日用安装。
2. 把本包的 `startup-config.example.json` 拷贝为 **`voice.local.json`**，将示例路径替换为本人已授权的本地绝对路径。也可以在启动 DSH 前设置 `VOX_STARTUP_CONFIG` 指向别处的配置文件（适合安装器会复制源码目录的情况）。不要提交或向他人分发这份私有文件。
3. 重启对应 profile 的插件宿主。Windows 在原生会话头部点击「紫 · 语音」明确绑定该会话；从悬浮小紫也可绑定当前会话，或明确选择新建原生小紫会话。模型和工具由原生宿主决定。勾选本次语音授权后，再主动开启通话或本机唤醒；仅查看 UI 不会开麦。macOS 仍保留原有入口和选择器。

| 配置项 | 指向什么 |
| --- | --- |
| `engineRoot` | 原平台离线装配的 voice 根目录，包含 `native/`、`asr/`、`kws-wenetspeech/`、`silero_vad.onnx`、`studio/`（ZipVoice、参考音、文字和 profile）。保留既有文件名；不要指向单个可执行文件。 |
| `duplexHome` | 可选，Windows 原自然全双工的本地 Python 运行时与模型根（含 `Scripts/python.exe`、`models/`）。经典模式不需要；增强模式不可用时沿用原降级逻辑。 |
| `renderAssets` | 可选，本机原素材目录：`portrait.webp`、`mark.webp`，以及本平台的 `wake-1.pcm` 至 `wake-3.pcm`（平铺，或在 `windows/` / `macos/` 内）。只配两张原图也可以。宿主按原件的尺寸、SHA-256 核验，失败时使用中性 UI，不会加载任意媒体。 |
| `speechStream` | `live`（默认）：首句齐了就交给原 TTS，不等模型结束。`committed`：只朗读 DSH 已提交的无工具文本，换取更严格的内容确定性。 |
| `completionCue` | 默认 `bell`，复用小紫已有的固定通知铃；也可显式选 `wake-1`、`wake-2`、`wake-3` 中的一段本机已校验音频。未配齐时仍用原铃。不在插件中打包用户音频。 |

以上均可省略；前四项对应环境变量 `VOX_ENGINE_ROOT`、`VOX_DUPLEX_HOME`、`VOX_RENDER_ASSETS`、`VOX_SPEECH_STREAM` 的优先级高于文件。模型根不配时按旧逻辑在包内查找，缺模型时不可通话；无已授权素材时保留中性 UI。只选信任的本地装配目录，宿主会以当前用户权限启动其中的 worker。平台装配来源见仓库里的 `docs/windows-portable-rebuild.md` 和 `docs/macos-developer-assembly.md`。

## 可选独立桌宠与旧记录

Windows 支持明确启动的独立透明 Electron 桌宠，配置方式和安全边界见 [desktop-pet/README.md](desktop-pet/README.md)。没有本地经核验的独立 Electron 时保留内置小紫。新语音使用原生 DSH 会话；设置中单列的「私有单轮语音」仍可明确选择、确认并只向所选模型发送本句转写，不开启原生会话或记忆。旧没有原生会话号的语音记录保留在设置中的只读「小紫语音」记录页，具有原生来源号的记录可尝试原生跳转。不自动迁移、覆盖或删除历史。旧独立工作台/聊天入口在 Windows 不再注册；原生完成提醒继续可用。会话助手与全局历史检索的授权范围见 [小紫记忆](../dsh-memory/README.md)。

## 语音、会话、回执的边界

- 普通原生会话的成功结束按宿主已提交的 `turn/end`（`completed`）提示；界面只接收完成游标，不读聊天内容。查看其他会话时仍可提示，重连、刷新不补响历史。铃声受现有「提示音」按钮、浏览器首次交互和系统输出状态控制；实时语音已有播放链路，不再叠加铃声。此功能不依赖记忆插件或会话检索开关。
- 输入走原采集、VAD/KWS、ASR 状态机，不使用操作系统默认的朗读/听写来替代原 worker。经典/自然全双工、续说、打断和播放回执继续由旧 service 统一管理。
- Windows 原生绑定：沿用明确选择的 standard、Chat 或 `vox-companion` 等受支持原生会话的当前路线和权限；只有明确选新建而没有 ID 时，首个有效转写才由原生宿主创建。0.3/0.4 的 `agent/assistant-stream` 通过本请求的 RPC ID、turn、attempt 与 revision 筛选，仅把可见文本交回原分句器。推理和工具参数不进朗读；不重复播放 durable commit。明确打断只取消本轮受控原生请求；收起面板不关麦，隐藏窗口默认关麦并脱离音频，已经提交的原生任务保留。只有独立桌宠可见且用户本次显式允许才继续后台采集，失联不自动恢复。
- 提前朗读无法预知模型后来要重试、改写或调用工具。尚未交给 worker 的草稿可撤回；已经下发的语音不能“收回”，此时停止这次播报，不把新回答拼到已播放部分，也不记为已确认对话。不能接受猜测性首句时使用 `committed`。打字模式始终以提交文本为准。
- 授权的 Journal 只接受本次播放的正确回执。DSH 原生 Session 日志与“听过并确认的历史”并非一回事。显式选择的私有单轮保留旧的 model-only 兼容通道；原生失败不自动降级到直连。没有新增长期记忆存储机制。
- 已跟踪的 `client.js` 是 Windows/macOS 通用的中性构建；原图及提示音按本地启动配置载入，不需要为换素材改源码或重新打包。执行 `node packages/dsh-companion/scripts/build-legacy-ui.mjs`（不带平台参数）重建通用版本。

实测范围和复验命令见仓库的 [迁移验收矩阵](../../docs/vox-companion-parity.md)。**源码可运行、离线宿主验证、真人和跨平台发布是三个不同的结论。**
