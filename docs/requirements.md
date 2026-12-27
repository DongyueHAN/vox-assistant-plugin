# Vox 插件运行要求（feature/plugin · Windows DSH）

这一份是 DSH 原生插件的运行依赖清单。旧 `platforms/` 离线构建文档对应的是语音工作器来源，不能直接当作本插件宿主版本的安装指南。

## 1. 固定宿主与 JavaScript 依赖

| 必须项 | 固定版本 / 来源 | 用途 |
| --- | --- | --- |
| Windows x64 DeepSeek Harness | **0.3.0-rc.5 或 0.4.0-rc.1**（DSH CLI `--version`，不是 Electron 的版本号） | 原生 Agent、会话、工具、权限、Web 和存储 |
| Node.js | 建议 24.14.0；本次实际验证 24.16.0；包最低声明 >=22 | 仓库构建、预检及一键脚本；不另启第二套 Node Agent |
| 仓库 pnpm | `package.json` 的 **10.33.4** 与 `pnpm-lock.yaml` | 安装本地 JS 依赖；不混用宿主 pnpm 更新仓库锁 |
| 宿主内置 pnpm | 两种已验证 Windows 宿主均为 **11.28.5** | 由宿主官方插件管理器调用；不需单独全局安装 |
| zod | `packages/dsh-memory/package.json` / 锁文件 **4.6.6** | memory storageDomain schema；不可忽略依赖错误 |
| 主模型 | 用户在**此次启动的 DSH profile**自行选择一个可用 provider/model | 正常原生文本/语音回复、用户手动触发的整理；插件没有另一份 API Key |

运行 **文本和长期记忆** 不需要 Python、Rust、C 编译环境、原图、语音模型或 GPU。初始化脚本不安装任何全局软件、模型或私有资源；不会绕过 DSH 插件版本检查。

首次从仓库根安装固定依赖：

```powershell
node -v
pnpm -v
# 有已核对的本地缓存：
pnpm install --offline --frozen-lockfile
# 如果因缺少缓存失败，确认愿意从锁定的依赖来源下载后，手动执行：
# pnpm install --frozen-lockfile
```

兼容验证只覆盖上述两个 Windows CLI 版本。0.4 的官方会话全文检索尚未接入默认 Vox Memory 检索路径，未改变原生 Agent Loop、记忆数据结构或授权边界。需要在单独测试环境复验 0.4 的现有原生工具用例时，可显式选择目标版本（默认仍为 0.3.0-rc.5）：

```powershell
$env:VOX_DSH_PROOF_VERSION = "0.4.0-rc.1"
node tests/integration/rc5-native-tool-proof.mjs "C:\path\to\isolated-dsh-0.4"
node tests/integration/rc5-chat-tools-proof.mjs "C:\path\to\isolated-dsh-0.4"
Remove-Item Env:VOX_DSH_PROOF_VERSION
```

这些回归使用临时会话及本地模拟模型，不证明真实麦克风、扬声器听感或云端性能。

安装源采用两个**独立**本地包 `packages/dsh-memory` 和 `packages/dsh-companion`，不是整个开发仓库根。维护者已有的资产/工作器不加入 npm 包，也不由插件自动下载。

## 2. Windows 经典语音（可选；启用语音时必须）

配置 `engineRoot` 绝对本地路径指向对应当前 develop 迁移的已审查 voice 离线装配。不得混用旧 worker 协议或仅复制权重；缺任何关键文件，不启用通话。

```text
voice/
  native/
    xiaoziears.exe
    xiaozitts.exe
    onnxruntime.dll
    sherpa-onnx-c-api.dll
  asr/
    model.int8.onnx  (+ tokens.txt; SenseVoice)
    # 兼容路：encoder.int8.onnx + decoder.int8.onnx + tokens.txt
  silero_vad.onnx
  studio/
    profile.json
    reference.wav
    reference.txt
    zipvoice/
      encoder.int8.onnx
      decoder.int8.onnx
      tokens.txt
      lexicon.txt
      vocos_24khz.onnx
      english-words.txt  （可选，改善英文发音）
  kws-wenetspeech/       （仅启用本地唤醒时必须）
    encoder.int8.onnx
    decoder.int8.onnx
    joiner.int8.onnx
    tokens.txt
    keywords.txt
```

- 模型版本与 SHA-256：见 [Windows 模型](windows-models.md)（SenseVoice、ZipVoice Distill、Vocos、Silero、KWS）。ZipVoice Distill 的权重许可独立于本源码；参考音及素材只使用本人有权的原件。
- 工作器和运行库来源：[Windows 离线装配](windows-portable-rebuild.md)。Rust/C/MSVC 和工具链仅在**从源码重编原生工作器**时需要（原离线规程锁定 Rust/Cargo 1.100.1 x86_64-pc-windows-msvc、MSVC 14.44.35207、Windows SDK 10.0.22621.0、原生 Sherpa SDK 2.0.3、ONNX Runtime CPU 1.28.2；不是下节 Python 增强依赖的版本）。已合规装配的运行时不要求这些编译工具。与旧候选资料混用前核验 worker 与帧协议；历史 `win-source-input-pins.json` 的宿主 RC.4 不是本插件的宿主选择。
- 使用时需浏览器/桌面授权麦克风和音频播放；所有测试不自动打开设备。预检检查路径、文件和参考配置，不能证明 DLL ABI、声卡或真人麦克风表现。若进程报 DLL 加载或原生 ABI 错误，需复核该装配的 x64 DLL、MSVC runtime 与原生构建，不下载来源不明 DLL。

## 3. Windows 自然全双工（可选增强）

经典链路已可使用的前提下，另准备 **CPython 3.13 x64** 虚拟环境。锁定依赖唯一真实来源是 [duplex-requirements.txt](../tools/windows/duplex-requirements.txt)，不复制第二份 requirements。

```powershell
$DuplexHome = "$env:LOCALAPPDATA\VoxNaturalRuntime"
py -3.13 -m venv $DuplexHome
$Python = Join-Path $DuplexHome "Scripts\python.exe"
& $Python -m pip install --only-binary=:all: -r tools/windows/duplex-requirements.txt
& $Python -m pip check
```

此安装命令需要已配置的 pip 源或合法离线 wheel；不要由通话/一键启动脚本自动发起。CPython 运行时仅增强链路依赖；既有外部环境不应重建。准备 `$DuplexHome\models` 中的 `encoder.int8.onnx`、`decoder.int8.onnx`、`tokens.txt`（流式中英 Paraformer）及 `smart-turn-v3.2-cpu.onnx`。精确 SHA-256 在 [迁入的 inference.py](../packages/dsh-companion/voice/duplex/inference.py)，真实 worker 初始化必须通过核验。见 [自然全双工说明](windows-natural-duplex.md)。

使用 `--level natural` 启动预检会检查 Python 3.13 x64、逐项固定版本、运行时若自带 pip 则执行 pip check、加载模型并得到本地 worker ready（EOF 后退出，不采录音、不跑云模型），不替代真实长时语音质量验收。选经典模式不需要这个环境；实际通话仍须在小紫 UI 手动选择“自然全双工”。

## 4. 本地素材与其他平台

`renderAssets` 可选：目录内需要 `portrait.webp`、`mark.webp`；本平台 `wake-1.pcm`–`wake-3.pcm` 可以按平台子目录保存。源文件尺寸/哈希检查在 `src/local-startup.js`；无素材或校验不通过会保留中性界面。不自动获取原素材或提示音。

macOS Apple Silicon 源码和离线装配指南仍保留：[Mac 开发装配](macos-developer-assembly.md)。其 worker 和 dylib 与 Windows 不通用，不支持 Windows 的 Python 自然全双工启动脚本。Mac 实机安装、播放和系统权限未在本次验证，不能把 Windows 一键脚本改后缀当作 Mac 发布包。
