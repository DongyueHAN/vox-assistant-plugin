# 小紫：从干净检出开始复现

**可从统一源码检出验证共享契约和两端中性渲染；尚不能只靠公开仓库重建两端现用安装包。** 现用包已装载、源码可读或模型可下载，不能替代一次干净重建。当前操作见 [Mac 离线开发组包](macos-developer-assembly.md) 与 [Windows r2 离线装配](windows-portable-rebuild.md)。

## 1. 现在就能运行：共享契约（无需账号、模型、安装包）

先从 [Node.js 官方归档](https://nodejs.org/download/release/v24.14.0/)取得适合本机的 Node **24.14.0**。在终端或 PowerShell 中：

```text
git clone -c core.autocrlf=false --single-branch --branch integration/full-development-source-web https://github.com/DongyueHAN/vox-assistant-plugin.git
cd vox-assistant-plugin
git rev-parse HEAD
node scripts/check-public-contract.mjs
node scripts/check-development-source.mjs
```

独立共享契约预期 **2 个测试通过**；统一源码检查另外包含 Mac 选定用例、跨端渲染与 Win 语音词表的隔离回归（须所检出提交已包含该补丁）。这些命令不安装依赖、不联网、不启动 DSH、不采集或合成声音。可作无模型的检查入口。

历史上曾对只含共享契约的 `main` 无凭据检出运行 2/2，通过的测试未涉及双端实现。后续 [统一 94a6908 源码基线](https://github.com/DongyueHAN/vox-assistant-plugin/tree/94a6908f6d123bacce5f9f985edc9996e1267615)和当前增量必须分别记录实际 SHA；脚本结果不代表原生运行或人工听感。

## 2. 两端复现差距

| 目标 | 已有入口和证据 | 尚未关闭的差距 |
| --- | --- | --- |
| Mac `0.8.0-beta.5+web-journal-han.experimental.1` | 统一源码保留历史 Han 源叠加层、渲染片段与 [固定 Mac 原提示音](https://github.com/DongyueHAN/vox-assistant-plugin/tree/198becebe7f86f58fb31659bb05d2d05568ac616/assets/ui-media/macos) | 未从公开检出重建已装整包；还需确定正式组包、CPAL 历史依赖、独立可取的运行输入、签名宿主与设备验收。 |
| Mac `.diagnostic.3` 开发稿 | [离线开发组包](macos-developer-assembly.md)可用公开固定官方 SDK 配置核对四份输入、链接两个 Apple Silicon 工作器并静态生成三类渲染；支持独立恢复已校验的 `ws@8.23.2`。 | 开发稿没有可安装登记文件，release assembler、运行语音和真实 DSH 未验证，不能当成现用 Han 或安装包。 |
| Win `0.8.0-beta.5+win.rust.7.test.1`（r2）及增量 | 统一源码含 r2 宿主、渲染、原生源和 [离线装配](windows-portable-rebuild.md)；有固定已有缓存的布局与中性渲染复验。 | 新电脑下载全链、干净原生编译、签名 DSH、设备与人工试听仍要验；新增词表隔离不是原 r2 已部署行为。 |

独立的[已获准公开的参考音、台词和参数](https://github.com/DongyueHAN/vox-assistant-plugin/tree/00cf91dfeaf7419e1b2f0fc19965a831906ced17/assets/macos-voice)只用作有权使用时的声线输入，不是引擎、权重、UI 提示音或发布许可证。Win r2 使用的三件和该提交逐字节相同，不必重复上传；相同输入不足以复刻整个安装包或保证两端听感。

## 3. 关闭差距的顺序

1. **冻结并审核源码闭包。** 分别锁两端实现提交、Mac 三层叠加顺序、Win .6 至 .7 更新；把真正使用的构建入口、Cargo.lock、宿主注册、编辑端源码及合成测试列清。Windows 数字测试补用新写的合成夹具；不把旧包、私有历史、录音、配置或原收据复制进仓库。
2. **锁定外部输入，再构建工作器。** 建立版本清单，为每项记官方来源、许可证、架构、SHA-256、预期相对路径与缺件错误。候选比对用 Sherpa-ONNX 2.0.3 / ONNX Runtime 1.28.2；若上游下载与封存机器的文件指纹不一致，标“替代版本”，不要冒称同版。Mac 用 Apple Silicon、Xcode SDK/clang，工作器参数包括 `SHERPA_ROOT`、启用耳部模块时的 `ORT_INCLUDE`，外加独立 CPAL 播放构建；Win 用 x64 MSVC 开发 Shell，参数 `SHERPA_ROOT`、`ORT_INCLUDE`、`ORT_LIB_DIR`，匹配 C 头、导入库与运行时 DLL。工具链版本也要记录。SDK 来源：[Sherpa-ONNX 发行版](https://github.com/k2-fsa/sherpa-onnx/releases)、[Sherpa Windows CPU 构建](https://k2-fsa.github.io/sherpa/onnx/install/windows/generated/build_cpu/windows_x64_cpu_build.html)、[ONNX Runtime 发行版](https://github.com/microsoft/onnxruntime/releases)、[Apple Xcode](https://developer.apple.com/xcode/resources/)。
3. **组包只接受声明的输入。** 从源码生成界面；给图、提示音、KWS、VAD、识别／合成权重、声码器、词表和参考音分开列版本。支持无媒体或有权使用的中性素材配置，原版输入缺失就报缺件，不扫描旧包或本机缓存补齐。模型按许可从官方来源自行取得，入口：[ZipVoice/Vocos](https://k2-fsa.github.io/sherpa/onnx/tts/zipvoice.html)、[SenseVoice 导出](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17)。不转存权重；需要素材许可时另审。
4. **在另一台干净机器独立重建。** 同一源码与输入清单生成并核对文件清单和校验；可重复构建不等于字节相同，只有两次独立结果匹配才记录字节一致。分开写无模型、离线合成、真实 DSH/设备、人工试听结果；未通过不打勾，不替换日用版。

日常同步与验收记录见 [双端开发工作流](https://github.com/DongyueHAN/vox-assistant-plugin/blob/docs/dual-platform-workflow-20261220/docs/development-workflow.md)。

## 4. 可选：Mac 只读输入预检

在统一源码根执行 `node tools/macos/mac-preflight-fixture.mjs`，只验证人工编造的测试输入，不下载或读取真实模型。可用 `node tools/macos/mac-preflight.mjs --source .` 查看旧式全量预检的缺项；当前验的是旧正式组包入口，不能用历史脚本或新开发组包冒充正式安装通过。

若团队有已授权的独立外部输入，可加 `--inputs <目录>`。本地 `inputs.local.json` 分 `assets`、`renderer`、`headers` 三组，为 27 个固定名称提供审核过的 SHA-256。只检查存在、缺失或不匹配；不生成内容，不把清单或资产提交。`null` 不算通过、也不是许可。此预检**不验证提交身份、不编译、不合成、不启动 DSH**。开发级的四项 SDK 输入和三类渲染另见[当期 Mac 指南](macos-developer-assembly.md)。

## 5. Mac 原生 SDK 与运行库：已确认来源、尚未完成重定位复现

- Apple Silicon 历史封存环境：`aarch64-apple-darwin`、最低 macOS 11.0，Apple SDK 27.2（26B118）、Apple clang 21.0.0（clang-2100.4.1.1）、Rust/Cargo 1.98.0。请用 [Apple 官方 Command Line Tools 说明](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools/)核对，不把当前最新版当作历史 pin。
- [Sherpa 2.0.3 编译头](https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.3/sherpa-onnx/c-api/c-api.h)与历史输入内容相同。官方 LF 为 186,217 B、SHA-256 `1f738de63a206328253ff471edda96b011fa1bd6f2a028f82967a7761abc2edd`；历史组装器使用将 5,248 个 LF 仅转换为 CRLF 后的 191,465 B、SHA-256 `eb381cae3813f7eed54fef71f853eacaf214b84682e445519f3853500747bb6d`。
- [ORT 1.17.3 编译头](https://github.com/microsoft/onnxruntime/blob/v1.17.3/include/onnxruntime/core/session/onnxruntime_c_api.h)是 206,358 B、SHA-256 `7e47eb78563da119f740dc0ddfda96800e779e0bcbd169a9a49e9c10746c4cd5`，声明 C API 17。**运行部署的 ORT 是 1.28.2**，不能据此拿 1.28.2 头替换历史编译头。
- 官方 arm64 运行库归档候选：[Sherpa 2.0.3](https://github.com/k2-fsa/sherpa-onnx/releases/expanded_assets/v2.0.3) 的 `sherpa-onnx-v2.0.3-osx-arm64-shared-lib.tar.bz2`，SHA-256 `632ea83f617d9995f01a889cc61f19579e64b0964f67e84a3526a94a049d0c70`（选含 TTS 的共享库）；[ORT 1.28.2](https://github.com/microsoft/onnxruntime/releases/expanded_assets/v1.28.2) 的 `onnxruntime-osx-arm64-1.28.2.tgz`，SHA-256 `c4fceacfc53765d0869dc9180c31ec91054d149017a99d1e80ffe28dc79596de`。
- 已识别历史 dylib 的运行版本和 `@loader_path` 布局；**还未证明上述官方归档经过相同路径重定位与签名即可还原部署文件**。Mac DSH 当前版本使用 RC.2；[官方发布说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/publishing/README.zh.md)的 latest 不是 RC.2 归档 pin，历史 DMG 确切下载地址和归档 SHA 尚待核实。
