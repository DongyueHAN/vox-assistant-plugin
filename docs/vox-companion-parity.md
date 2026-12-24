# Vox Assistant 功能迁移验收矩阵（2026-12-24）

## 当前工作树：实时朗读、原素材本地启动（2026-12-24）

本轮基线为 `feature/plugin@067e833`，比较旧 `develop@256d864`。以下是最新变更，取代下方历史表中「只能读提交后的文字」「素材需要构建时内嵌」和「Windows/Mac 必须分别选择 client」的表述。长期记忆写入不在本轮范围。

| 验收项 | 目前路径、证据、边界 |
| --- | --- |
| 原 token→分句→语音队列 | 真实安装的 RC.5 以隔离临时 profile 启动，原生 Session / AgentLoop 和真实事件总线连接原 Windows voice service。离线假 provider 在发出首个正文片段后被闸门卡住，只有旧分句器向假 TTS worker 下发第一句才允许生成后半句。两句按序、无重复，无 reasoning；错误播放回执不入历史，正确回执重复发送只入一次。假 ASR 与零样本帧验证协议，未合成声音；下发时间不是声卡首音延迟。 |
| 所有权 / 重试 / 中途改写 | 用 requestId 对应已提交 user/message，匹配 agent 实例、turn、attempt、revision/index；过滤 stale、重复、工具参数与推理。音频未下发可撤回；已下发遇改写/废弃即停止，不成功记账。流分片缺失时等待 canonical commit 补齐。不保证已物理播出的字永远正确；保守模式等 commit。 |
| 原形象/提示音/模型 | 本地忽略配置 `voice.local.json` 或 `VOX_STARTUP_CONFIG` 指向原资源；二进制、模型、图、提示音和机器私有配置均不进可打包文件列表。实测本机读到已校验的原图和 3 段 Windows 唤醒音；不代表进行过真人试听。缺少可选资源时保持中性 UI。启动方式见 [包 README](../packages/dsh-companion/README.md)。 |
| 真机未验与范围 | 旧平台已接入的模型选择、工作台、日记、会话、私有单轮与真实 Windows ASR/TTS worker 路径保留。上轮的真人未开麦 Web UI 和 worker 回环属于历史证据，本轮未重做物理音频验收。Mac 有原平台源码/通用前端/独立配置；尚未完成 Apple Silicon 真机编译签名、桌面 broker 到设备全链路以及两端真人首音与打断延迟对比。不能据此宣布全平台已交付。 |

复验（仓库根；仅第二行指定本机安装路径，所有 DSH 测试用临时独立 profile）：

```text
node --test packages/dsh-companion/test/*.test.mjs packages/dsh-memory/test/*.test.mjs tests/windows-duplex.test.mjs tests/speech-contract.test.mjs
node packages/dsh-companion/test/manual/rc5-stream-proof.mjs "D:/DeepSeek Harness"
node tools/windows/test-public-rules.mjs
node scripts/check-development-source.mjs
```

从包目录执行 `npm pack --dry-run --offline --ignore-scripts --json` 可核对源代码包，不会发布。此树实测清单不含机器配置、素材、模型、worker 可执行文件。宿主 fixture 需要 Windows、已安装 RC.5 和本机开发运行时中的语音词典；不要把测试插件装入日用 profile。

## 先前阶段的记录（以最新验收为准）

依据 origin/develop 256d864，本地工作树基线 997e661275dfe571a8a5573d1e7d191c173733df。全部修改留在工作树，未 add、commit、push 或覆盖日用安装。**源码进入执行路径与真实设备验收是不同状态；以下不能作为全部功能已验收的声明。**

| 旧功能/入口 | 新入口与实现 | 验证证据及剩余问题 |
| --- | --- | --- |
| 文本入口、模型目录及精确模型选择 | dsh-companion client 保留 40–70；Host 保留 providers/models/check 与 typed-lease/status/stop/send；bridge 以专用 preset/Session 原生提交，model.select 为 Session 局部，避免修改全局默认 | 隔离 RC.5 实际 HTTP 200、mock native turn 完成、typed 回执重试相同、未授权 401。未使用真实云模型；真实前端点击未验证 |
| 桌面形象、侧边栏、聊天、语音控件、日记、工作台、待办日报及审批状态 | build-legacy-ui 生成原有 00–70 全部片段，保留老权限过滤/本地工作意图，通过同源 WebSocket 或原 Electron broker 接 Host | Windows 和 Mac 全量 00–70 渲染结果 syntax check，并通过两端原生/私有授权适配回归；实际网页 UI 尚未观察（浏览器控制审批超时），真实面板点击、审批导航需验。没有擅自删去前端入口 |
| STT 经典模式、VAD、SenseVoice 和 KWS | 原 Windows native worker、service、input.js、sense-ledger；不替换原麦克风实现 | 合成回环 TTS→ASR 返回正确中文，合成唤醒词 KWS 命中。真人麦克风、声卡切换、外放回声未验 |
| Windows 自然全双工、暂态字/终稿、续说、插话、暂停恢复 | 仅一个旧 service 拥有语音状态；duplex 全模块保留 | 10 个旧 duplex 测试通过；真实 worker 模拟 WS classic、缺依赖 fallback、实际 Paraformer+Smart Turn natural 路径及本地工作查询全部通过。实际真人全双工交谈与外放回声仍未验证 |
| TTS 文本清洗、分句、中英数字、语速/声线、非文本隐藏 | 原 speech-text、filename/numeric/english-context、原生 ZipVoice；Mac 保留独立 CPAL/reviewed TTS | public rule fixtures + shared speech contract；真实本地 TTS PCM 3.75s 非零。真人声/听感仍需人工验证 |
| PCM、播放与 ACK、停止/重试、错误降级 | 原 wire contract 和 service；Bridge 仅在已提交的无工具文本步骤提供增量及全量，不播放失败 attempt 或 tool-preface，尽可能在 turn/end 前获得安全文本 | 4 个新增 Bridge 测试、旧 smoke 的错误 ACK 不记账/正确 ACK 单次记账；不能保证在模型尚未提交时安全朗读 token，真实使用首音延迟需测 |
| Journal/历史、记忆开关、旧记录兼容 | 原 safe-journal 接 DSH storageDomain 和 sessionQuery，保留 copy-legacy、分页、typed receipts、回退检查；新的 native turn 仅接收最近三条已经确认的 scoped history，不自动重放未听到的 native output | 隔离 HTTP history/typed-status 读回、同一次 retry 无新请求、第二个 synthetic native turn 获得前一条确认的历史。旧实际用户历史没有读取或迁移；仅 Mac 原 hot-journal fixture 验证旧兼容 |
| 私有无记录模式 | RC.5 原生 Session 默认有持久日志，未发现已验证的 ephemeral controller 模式；保留明确选择的旧低权限 DSH model-only/no-retention 模式，native 模式出错不自动切换 | 前端选择原生会话/记忆或私有单轮，原生持久化用新授权键，不承认旧存储授权。真实 worker 合成私有模式回环、无 journal 写入通过；独立模式仍需要真实 app 验收，不能声称已实现原生无持久化隐私模式 |
| 权限/工作范围/卸载 | 原 localOwner、Origin、lease、privacyWork 持续生效；专用低风险 preset；Bridge 禁止取消其他 preset；route disposal 和 journal close | 实际 HTTP unauth 401，protected 422；原工作台权限门和卸载测试须通过真实 UI 再验 |
| Mac 完整平台源码 | packages/dsh-companion/macos/voice 与 native 源码，保留 CPAL、reviewed TTS、原 Mac service；macos/repro 下补全 CPAL 和 reviewed-worker 源码；build-legacy-ui --platform=macos，Host platform selection | Mac host 模块可导入，渲染语法检查，原 05-sentence/06-hot-journal/12-cue-fence 通过。在 Windows 无法编译 Apple Silicon、验证签名 DSH Desktop、麦克风/声卡/试听、真实 Mac package 装配 |
| 原图/唤醒提示音、模型数据及许可 | renderer 支持与旧 builder 一样的 XIAOZI_ARCH_RENDER_ASSETS manifest SHA256 校验；本地模型与 worker 在包目录对应位置，Git ignore | 默认生成中性 client；需本地构建使用已授权 Win/Mac 对应素材。没有把实体模型、参考音、个人配置、凭证或历史提交到代码 |

## 运行与复验

- node --test packages/dsh-memory/test/*.test.mjs packages/dsh-companion/test/*.test.mjs
- node --test tests/windows-duplex.test.mjs tests/speech-contract.test.mjs
- node tools/windows/test-public-rules.mjs
- node packages/dsh-companion/test/manual/voice-worker-smoke.mjs
- node packages/dsh-companion/test/manual/voice-duplex-native-smoke.mjs packages/dsh-companion（只用合成语音与 fake native reply，非真实麦克风。指定下方已经验证的 VOX_DUPLEX_HOME 后可测增强模式。）
- DSH_CLI 指向本机 DSH launcher 后运行 node tests/integration/dsh-memory-smoke.mjs；仅创建隔离 DSH_HOME。
- node packages/dsh-companion/scripts/build-legacy-ui.mjs --platform=windows 或 --platform=macos；可用 XIAOZI_ARCH_RENDER_ASSETS 选择已授权素材，XIAOZI_ARCH_CLIENT_OUT 用于生成单独局部预览。资源需依原 docs/windows-portable-rebuild.md 与 docs/macos-developer-assembly.md 的版本/许可/哈希组装。Mac 的资源部署需放在 packages/dsh-companion/macos/voice 对应目录。

**不得覆盖日用 DSH 安装。** 真实 RC.5 集成仅用新建隔离 web profile、mock 模型与本地 synthetic 数据，已关闭临时 host。后续仍需对旧实际 UI 逐项比对、补真正设备验收、完成 Mac 真机组包。

## Windows 自然全双工：真实增强 worker 环境补齐

已在新的隔离临时目录建立运行环境，未动日用 DSH、系统 Python、用户缓存或原工作区模型；模型仅供合成验证。可用于同一台机器后续本地测试（Temp 目录可能被系统清理）：

- VOX_DUPLEX_HOME = C:\Users\22601\AppData\Local\Temp\vox-duplex-audit-441e9082d6654eada847c85cc87610e5
- Scripts/python.exe 为官方 CPython 3.13.17 Windows AMD64 embeddable，来自 https://www.python.org/downloads/release/python-31317/ ，ZIP SHA256 = 9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38；仅在该目录提取并安装精确 wheel 到 Scripts/site-packages，python313._pth 显式包含 site-packages 与 import site。
- 7 份 wheel 为 tools/windows/duplex-requirements.txt 固定版本，来自官方 PyPI；全部按 PyPI release JSON digests.sha256 单独核对。wheel-manifest.json（仅临时文件）保存文件名、官方 URL 和 SHA256，可离线复查；下载与安装禁用缓存，不安装到全局环境。
- Paraformer 三件模型从 D:\VoxDesk\VoxDeskVoice\models\sherpa-onnx-streaming-paraformer-bilingual-zh-en 复制至隔离 models 目录。不移动、不修改原模型；核对 inference.py 的三项 PINS。
- Smart Turn v3.2 CPU 从官方 Pipecat Hugging Face commit f766f81d3cfdf7737ac64aad813d91bbfd56bf93 下载，模型卡 BSD-2-Clause；https://huggingface.co/pipecat-ai/smart-turn-v3/blob/main/smart-turn-v3.2-cpu.onnx ，SHA256 = 2bb026316b14a660486a75b1733cd3fbab8c2fd0314dc9af7be49f8cca967e4f。核对后才运行。

PowerShell 从工作树执行：

    $env:VOX_DUPLEX_HOME = 'C:\Users\22601\AppData\Local\Temp\vox-duplex-audit-441e9082d6654eada847c85cc87610e5'
    '' | & (Join-Path $env:VOX_DUPLEX_HOME 'Scripts\python.exe') -I -B -u -X utf8 packages/dsh-companion/voice/duplex/worker.py (Join-Path $env:VOX_DUPLEX_HOME 'models')
    & 'D:\VoxAssistant-Web\node.exe' packages/dsh-companion/test/manual/voice-duplex-native-smoke.mjs packages/dsh-companion

Worker preflight 返回 ready，initMs=1328.11。实际合成回环通过 classic、缺增强依赖 fallback、natural，以及本地工作请求不调用模型、不记 Journal。额外 private mode 合成回环通过，只运行明确同意的 direct-model 轻量路径，不调用 native reply，不存 Journal。合成数据不是实际麦克风录音；真正设备/桌面验收仍不可标记通过。

## 尚未闭环的实现与验收边界

- 隔离 Web profile 的 Host/typed native Agent 已实测；完整使用者可见 UI 挂载、入口点击、原生桌面 broker 与真人麦克风/扬声器无法在本次审批环境中确认，不得据源码生成量宣称完整 UI 迁移验收。
- Mac runtime adapter 和平台原生/CPAL/reviewed-worker 源码已接入；**新包的 Mac 正式可安装组包、签名和完整所需运行时资产装配尚未完成**，不仅是缺少设备试听。原 Mac developer-assemble.py 本来也输出 NOT-INSTALLABLE 开发稿，不应把它冒充可发布版本。
- 原生 Agent 的 token delta 可能在 tool/失败 attempt 之前产生，因此语音只放行已提交无工具的 assistant 文本步骤，保留取消和 ACK；尚未实现安全的未提交 token 级实时朗读，不能假装与旧 direct stream 首音延迟完全相同。
- RC.5 原生不留本地记录的 Session 未找到可用公开 API；私有模式是保留旧低权限 model-only 兼容路径，**不是**原生 memory Session。

## 后续真实 Web UI 验收

- 经用户重新授权 Microsoft Edge，对原隔离 RC.5 `voxaudit` profile 进行可视交互，非日常 DSH 安装。最初真机发现「打开完整对话」无法导航；已修复共享 renderer builder，为 `purple-voice-journal` 同时注册 `main` 和 `sidebar.panellist`，并在 Windows、macOS 生成物增加回归测试。
- 重新启动隔离服务，确认从实际侧边栏「小紫工作台」点击「打开完整对话」进入「小紫语音记录」，显示两条先前回执确认的合成测试记录。实际点击工作台「待处理」「日报」均显示相应区块。
- 通过聊天模型菜单读取本机服务商目录，仅选择 `vox-test / mock` 本地确定性模拟模型；发送 `UI synthetic parity test`，观察「小紫正在回复」后显示「已回复 / MOCK_OK」；刷新记录后仍显示同一确认回执。未调用远程模型。
- 实际打开小紫浮窗、会话与待办、聊天页语音控制；选中模型传入语音控制，原生会话/私有单轮说明、开启语音与本地模型唤醒入口、经典模式与自然全双工（实验性）选择器可见。没有开启语音、录制真实麦克风或接受麦克风权限；实际音频设备、桌面 Electron broker 与 Mac 安装验收仍待实机进行。
- 本次只关闭自建的测试浏览器标签和隔离服务；未修改用户日常 DSH 配置、未提交 Git。以上更新覆盖前文「Web UI 未观察」的旧状态，仍不属于真实麦克风、远程模型或桌面 Electron 验收。
