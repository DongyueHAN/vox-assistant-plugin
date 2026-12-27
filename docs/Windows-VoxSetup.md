# Windows VoxSetup 一键部署（正式 Worker 固定下载）

**入口：** 仓库根目录 `VoxSetup.ps1`。必须与同一份源代码目录一起使用，不是把一段孤立 PowerShell 文件下载后从互联网执行。已核验的宿主为官方 Windows x64 DeepSeek Harness **0.3.0-rc.5、0.4.0-rc.1** 两个精确构建；脚本检查 DeepSeek 与 OpenJS Foundation Authenticode 签名，以及官方提取件的 exe、app.asar、Node SHA-256。不自动更新、下载或安装 DSH，也不设置版本豁免。

## 1. 先看安装计划

```powershell
$DSH = 'D:\DeepSeek Harness'
$Root = 'D:\VoxSetup\resources'
$Home = 'D:\VoxSetup\dsh-home'
$common = @{ DSHPath=$DSH; ResourceRoot=$Root; HomePath=$Home; Profile='vox-local' }
.\VoxSetup.ps1 -Action Plan -Level all @common
```

Plan 输出目标、两个 Git 固定地址、所有下载文件 URL、精确大小、SHA-256、许可说明和总大小，不创建这些目录、不下载资源。省略两个路径时默认位于用户 LocalAppData 下的 VoxSetup 专用目录，**不会选日用 DSH 的 home**。

选项：
- `text`：仅 Vox Memory 与 Companion 两个插件，无本地语音资源。
- `classic`：加本地 SenseVoice、Silero、KWS、ZipVoice、Vocos、字典、授权参考音及隔离 Python 解包运行时。
- `natural`：classic 加严格锁定的自然双工 Python 运行时、模型和 wheel。
- `desktop`：classic 加官方独立 Electron 桌宠，不自动启桌宠或开麦；无自然双工模型。
- `all`：classic + natural + desktop。可选择合法经典原图和可选鱼图集，不自动选择皮肤、开启麦克风或全局历史。
- `-SharedArt`：可选，两张固定 Git 提交的已授权原图（仅本人合法使用），不下载原始提示音 PCM。默认 neutral mark 和内置 bell。也可 `-RenderAssets 'D:\已授权本地目录'`，按既有严格媒体 pin 校验，不能同时指定 SharedArt。

全量（含两张可选经典图及正式 Worker）33 个唯一网络资源原始字节合计 **819,427,874**（约 781.5 MiB）；另可选鱼图集 5 张 + LICENSE + ASSET_LICENSE.md 共 **7,172,441** 字节，合法本地导入时不计网络流量；DSH 插件/依赖下载另计。验收资源目录约 1.30 GB（含独立 manager 目录，两套隔离 Python、Electron 与模型），加验证缓存约 2.12 GB；推荐至少准备 4 GB 空间用于临时 stage、修复保留目录与日志；不含已安装 DSH、后续用户会话/记忆增长或发布编译工具。

## 2. 安装

```powershell
.\VoxSetup.ps1 -Action Install -Level text @common
.\VoxSetup.ps1 -Action Check -Level text @common
& "$Root\Start-Vox.ps1"
```

经典/自然/独立桌宠前请阅读 [ZipVoice 模型许可](https://huggingface.co/k2-fsa/ZipVoice/raw/889dd609a42f0de9cf9aac335eae42677becb1b9/README.md)（模型权重 CC-BY-NC，代码许可与权重不同）及 [SenseVoiceSmall 模型协议](https://raw.githubusercontent.com/QwenAudio/SenseVoice/4b6dcb6793b756d56de7b5d092535d0a9725d682/MODEL_LICENSE.md)。只有确实接受并符合非商业用途的安装者才传入 `-AcceptZipVoiceNonCommercial`；脚本不擅自接受。参考音来自项目固定公开参考样本，代码许可不能推定合成声线授权、人格权或一般再分发权。

正式 [Windows x64 Worker Release](https://github.com/DongyueHAN/vox-assistant-plugin/releases/tag/worker-win-x64-ede73af) 已由固定源提交 `ede73af905e54d181756e9596bd84ce024422305` 的 GitHub Actions 实际编译并独立验收。经典/自然/桌宠/全量默认从唯一固定 [Worker ZIP](https://github.com/DongyueHAN/vox-assistant-plugin/releases/download/worker-win-x64-ede73af/vox-worker-win-x64.zip) 下载（2,029,139 字节，SHA-256 `fff4e931e582a3cf5fbb48667320d27ab7a41046986ed69972fd101354a66ac0`）；已验证缓存可复用，不使用浮动 latest，不需要手动寻找 CI 工件或填 ZIP/SHA。对应源码、NOTICE、构建 manifest 同页提供；两个 EXE 未 Authenticode 签名，固定哈希不是签名，绝不要关闭 Windows 安全保护。构建者见 [setup-classic.md](../tools/windows/setup-classic.md)，消费者无需 Rust/MSVC 编译工具，但须有兼容的 VC++ x64 运行库（脚本不会自动全局安装）：

```powershell
.\VoxSetup.ps1 -Action Install -Level all @common -AcceptZipVoiceNonCommercial
.\VoxSetup.ps1 -Action Check -Level all @common
& "$Root\Start-Vox.ps1"
```

仍可显式传入 `-WorkerZip <reviewed-local-zip>` 与 `-WorkerSha256 <independently-verified-64-hex>`，两者必须同时提供；该模式不用默认发布下载。旧研发 `imported-lab-only` 不是正式发布，必须同时提供上述本地文件、独立哈希和 `-AllowImportedLabWorker`，本地研发例外永远不走默认路径。默认 Check 按固定发布包/Worker receipt 及两个 EXE 的实际字节、SHA 核验现有安装，无下载；显式本地例外 Check/Repair 同样须保留其明确参数。已部署不同 Worker 的用户应审查后执行 Repair，旧资源完整目录保留，不由 Install 悄悄覆盖。

应用启动后，在对应真实原生会话按用户自己的需要切换“紫 · 助手”和“紫 · 语音”；设置中的 DSH 全局历史检索默认关闭，须所有者独立明确确认。关闭助手不会单独禁止该会话成为授权的历史来源；旧逐会话来源开关已停用。原生 Chat 工具配置与全局历史授权互相独立。语音仍须独立确认录音权限。若桌宠已配置，用户从原生会话点击打开独立桌宠，才会启动 Electron；打开不表示自动开麦。模型账户由用户自行使用宿主合法登录，安装器不获取、复制或登录任何账户，不改变工作区 ACL 或 Agent Loop。

## 2.1 第三皮肤「大肥鱼」可选资源

正式 main 已含三皮肤代码，但是图集不随插件或安装包分发。鱼素材唯一权威 pin 来自产品 `packages/dsh-companion/desktop-pet/fish-assets-manifest.json`：VoxDesk 固定 252a013，作者 YunYueSama，共五张图集与两份原许可，只有确实具备本地合法使用权时才选择。作者 custom attribution license 不自动包含原角色、社区参考作品或第三方权利。安装器不自动确认此许可、不下载音乐或原提示音、不把素材打包至源代码或 GitHub release。默认不获取鱼资源；缺资源/错哈希/缺许可时产品安全降级紫团子。

```powershell
# 已经审查并有权本地使用的七文件目录
.\VoxSetup.ps1 -Action Plan -Level all -SharedArt -FishAssets "D:\VoxLocal\fish-reviewed" @common
.\VoxSetup.ps1 -Action Install -Level all -SharedArt @common `
  -AcceptZipVoiceNonCommercial `
  -FishAssets "D:\VoxLocal\fish-reviewed" -AcceptFishAssetLicense
```

仅在本人审查源作者条款且确认有权从固定公开来源下载时，才用 `-FetchFishArt -AcceptFishAssetLicense` 替代 FishAssets。本地模式仅复制七个精确允许文件，逐一核对字节、SHA256/图片尺寸/原许可；额外文件不复制，不读取私有图像。可验证的已有资源复用不重新下载或隐式扩大许可。完整安装后写稳定本地 startup 字段 fishAssets，用户自己在 DSH 设置选择大肥鱼。鱼素材失败不会引起录音或授权，无需使用鱼皮肤即可正常使用紫团子。

## 2.2 旧版原生安装升级至当前 main

对于已由 VoxSetup 管理、固定旧 `1535f04c9d1fed71d0a23d41393a53666b307c1a` 的同一 ResourceRoot/HomePath/CachePath/Profile，可执行新版 Install/Repair。不删除历史、长期记忆或工作区；新 Git 两包安装成功之前不发布新的 startup JSON；失败时核验旧依赖、bundle、receipt 状态并保持旧版可启动。未知手工安装源、非本工具管理的包不能直接接管。先完整关闭相同目标实例，保留原路径参数与合法素材配置，再执行 Plan。默认仍为隔离目标，不会自行选择日用 DSH home。

历史 `7f89236 → 1535f04` 验收与本轮 `1535f04 → 559abdc` 验收不同。后者在实际官方签名 DSH 0.4.0-rc.1、专用新建 profile 中，通过官方 manager 下载精确旧/新 Git 两包；重复验证了故意离线升级失败、在线升级、Check、离线 Repair、卸载、重复卸载、重装、显式降级和再次升级。以前轮冻结默认路径及正式旧 4295510 源码分别完整通过，共两轮独立测试。合成原生 Session 事件哈希、记忆 ID/revision/scope、已有 legacy grant、已明确确认的全局授权，以及无关包/patch 均保留。离线失败时旧 receipt、startup JSON、profile manifest 字节级恢复/保持，旧版的原生记忆及历史功能仍可使用；31 个已校验缓存及同一个正式 Worker 始终不变（资源缓存复用，不是全冷下载）。

旧 1535f04 已采用全局历史独立授权，安装升级不重新授权，也不抹除先前明确确认的选择。全新 profile 默认 OFF；实测当前产品 OFF 时不声明 `vox_history_search`，不确认不能重新开启，明确确认后可正常检索已授权历史。麦克风、唤醒、后台收音授权仍各自独立，安装器不自动改变。

如果需要回到旧产品，先关闭目标实例，再用精确旧安装器源提交 `42955102736308c034e688d97ac3d01d1812ee71`、原目标和相同许可参数执行 Install/Check。它固定旧 1535f04；当前安装器固定 559abdc。上述两个方向已在隔离合成数据中验证。不是对任意历史版本/任意手工安装/真实用户数据的降级承诺；日用更新前仍先备份。

## 3. 日用实例（高级、显式授权）

先完整退出真实 DSH，不要强杀后台会话。准确知道真实 DSH home/profile、确认选择，才可以执行以下形式。日用数据目录不能作为 ResourceRoot/Cache，已有手工插件不同来源或不完整时会拒绝接管；若已经装好相同固定版本，Setup 不会把手工装的包标成自己所有，卸载不会擅自移除。**不要把下面示例中的 HomePath 当成你电脑的真实路径。**

```powershell
# 示例，替换为本人核验的实际路径
$DailyHome = 'C:\Users\YourName\.dsh'
$DailyResources = 'D:\VoxSetup\daily-resources'
.\VoxSetup.ps1 -Action Plan -Level text -DSHPath $DSH -HomePath $DailyHome `
  -Profile desktop -ResourceRoot $DailyResources -Existing `
  -ConfirmExistingTarget "${DailyHome}::desktop"
# 审核 Plan 后，按同样精确参数自行执行 Install；全量时必须自行确认适用的模型许可。
# 已有用户配置不会被重置；脚本不读取日用历史正文。
```

运行生成的 `Start-Vox.ps1`，将稳定的 `voice.local.json` 作为 `VOX_STARTUP_CONFIG` 仅传给此次宿主进程。对选定的隔离 Web profile 走宿主正式 CLI；已显式选择既有 desktop profile 时启动正常桌面。再次启动前完整退出旧 DSH。宿主升级后先重新运行 Plan/Check，未知构建故意拒绝，不放开版本保护。这种真实日用分支本轮没有执行过；实际验证均在专用隔离实例。

## 4. 复查、修复、卸载

```powershell
.\VoxSetup.ps1 -Action Check -Level all @common
# 已完整装好的版本，可验证/从缓存修复；经典需明确接受非商业协议。
.\VoxSetup.ps1 -Action Repair -Level all @common -AcceptZipVoiceNonCommercial
.\VoxSetup.ps1 -Action Uninstall @common
```

- 使用此前合法通过 SHA 的资源缓存时，使用相同 `-CachePath`。文件名为 SHA256.blob，每次取用均重新核验大小和 SHA；断点只有合法 range 才继续，服务器忽略 range 则从头安全下载；错误/超大/损坏文件永不当作成功。默认缓存随 ResourceRoot 保留。
- `-Offline` 禁止主动下载资源并要求官方 pnpm 离线。正式 Worker 尚未缓存、已安装版本不符合 pin 且缓存缺损时明确失败，不切换旧实验工件；已验证的现有 Worker 无需网络。完整已装 Git 包的实际 Offline Repair 成功；但是官方 pnpm 11 在卸载后 Git lock 条目消失，**即使内容 store 已缓存也可能无法离线重新解析 Git SHA**。本轮真实重装失败且安全保留数据，因此此时需明确去掉 Offline，再在线用固定 SHA 重新安装；不自动转联网。
- 重新运行 Install 保留已有资源和用户配置，不隐式降级已部署功能。损坏的 setup-owned 权重/运行时只有 Repair 才修复；原目录安全保留，未知目录不覆盖。Windows 短暂共享占用重命名可有界重试，下次运行可恢复唯一完整验证的 stage。手动配置有冲突则明确拒绝并保留。
- 安装与启动共享锁；如果进程中止并遗留 lock，只在已确认该 PID 不存在/该专用宿主已正常退出后清理对应锁（不要直接删用户数据目录或结束其他 DSH 进程）。
- 官方 DSH plugin manager 只 add/remove 指定的 Vox 包。每次执行其 bundled pnpm 前先核实实际项目 manifest、node_modules、store/cache 目录；从不执行 HOME 安装、全局 npm/pnpm。Uninstall 仅移除本 Setup 所有、来源仍相同的两个插件，保留用户历史、Vox Memory、本地设置、worker、运行时、下载缓存和其他插件。没有删除历史/重置 profile 的快捷选项。

## 5. 复现与源锁

- `tools/windows/setup-worker-release-pin.mjs`：唯一正式 Worker ZIP pin 和已安装 Worker receipt/EXE 精确字节与 SHA；`tools/windows/setup-classic.mjs`（classicPins/classicFiles）、`tools/windows/setup-classic.md`：完整经典资源 pin、参考音、许可、原始 Worker 构建来源。
- `tools/windows/setup-natural-pins.json`、`tools/windows/setup-natural.md`：CPython 3.13.17 便携式隔离嵌入环境（不声称使用全局 Python 或标准 venv）、七个 wheel、四个自然模型、Electron 45.8.2 ZIP/EXE、两张共享图的锁。
- `tools/windows/setup-core.test.mjs`、`setup-classic.test.mjs`、`test_setup_classic.py`、`setup-natural.test.mjs`：下载、哈希、断点、取消、恶意压缩包、权限、修复等。
- `tools/windows/setup-lifecycle-proof.mjs`：专用测试 profile 本地 mock 原生会话和记忆验收。只对新建隔离 home 执行，绝不能传日用 home。
- `tools/windows/setup-upgrade-proof.mjs`：历史 7f89236 → 1535f04 专项，只允许在仍固定 1535f04 的安装器（例如 4295510）运行；后续 pin 使用新的当前升级验收。
- `tools/windows/setup-current-upgrade-proof.mjs` + `setup-current-upgrade-fixture.mjs`：本轮正式旧 4295510 → 新产品 pin 的复现专项，已用真实宿主完整运行。要求互不重叠、全在临时目录下的隔离官方 RC.1 宿主、干净旧安装器源码、待测新安装器源码、已验资源 cache 和新的 `a-b-upgrade-proof-*` 证明目录。命令形式如下；只能用于合成研发测试、确实接受非商业模型许可时明确传入参数，禁止传日用路径：

```text
node tools/windows/setup-current-upgrade-proof.mjs <isolated-RC1-host> <old-4295510-source> <new-setup-source> <verified-cache> <fresh-a-b-upgrade-proof-root> <A-full-product-SHA> --accept-zipvoice-noncommercial --revert
```

当前两包 Git 安装地址固定为经过两代实际宿主、分发包与完成提醒验收的产品提交 559abdc07a6159d4f1b7bc030bc55b4245ad782c（含三皮肤、共享语音策略、独立 Memory 命令与语音生命周期）。正式 Worker pin 仍固定其构建提交 ede73af905e54d181756e9596bd84ce024422305。此次部署提交只更换明确产品 pin，Worker 对应源码/二进制不变，不能无提示改成浮动分支。部署不增加记忆机制、工具授权或公开数据权威。
