# 小紫：从干净检出开始复现

**现在能复现共享文本契约，不能只靠公开仓库重建两端现用安装包。** 文档不将现用包已装载、源码可读或模型可下载等同于可复现。

## 1. 现在就能运行：共享契约（无需账号、模型、安装包）

先从 [Node.js 官方归档](https://nodejs.org/download/release/v24.14.0/)取得适合本机的 Node **24.14.0**。在终端或 PowerShell 中：

```text
git clone --single-branch --branch docs/reproducibility-20261220 https://github.com/DongyueHAN/vox-assistant-plugin.git
cd vox-assistant-plugin
node scripts/check-public-contract.mjs
```

预期 **2 个测试通过**，试例覆盖标识和语义说明完整性、文件名／运算／否定原文保留。脚本只调用 Node 内置测试，不安装依赖、不访问网络、不启动 DSH、不采集或合成声音。可用作双端 CI 的无模型步骤；目前不启用远程 CI。

已用不带 GitHub 凭据的干净 GitHub `main` 检出跑过相同测试，Node 24.14.0，2/2 通过。公开 Mac 源码检出的纯文本测试与无媒体渲染已验证；公开 Windows 源码的四个 JS 模块通过语法检查和纯 JS 小样，Cargo 离线元数据可读。这些都不是原生运行时或人工听感证据。

## 2. 两端复现差距

| 目标 | 公开仓库能拿到什么 | 目前不能从零构建的原因 |
| --- | --- | --- |
| Mac 现用 `0.8.0-beta.5+web-journal-han.experimental.1` | [macOS 审查源码基线](https://github.com/DongyueHAN/vox-assistant-plugin/tree/927054f8286d37aea0d93cb93e92ec3750314468/platforms/macos/arch)，Rust 工作器/C 桥、宿主及界面源码片段、样例测试 | 历史基线叠加了 native 播放、Web Audio／日志、Han 三层，本机封存物并非公开检出的产物。还缺经审核的实际封存版本差异、CPAL 播放构建与锁定、可移植组包／注册描述、原生 SDK 和运行输入清单；少部分 JS 测试还缺可独立恢复的 `ws@8.23.2`。 |
| Mac `.diagnostic.3` | 同一公开开发基线，仅能作为工程入口 | 诊断叠加层和运行证据应独立于现用版；待审核源码、构建规则与锁定输入，未做干净构建或 DSH 验收。不能改现用版本号冒充诊断版。 |
| Win `0.8.0-beta.5+win.rust.7.test.1`（r2） | [Windows 审查源码子集](https://github.com/DongyueHAN/vox-assistant-plugin/tree/0377b106f63c9cd5044f36cd0e6a9da5f832ed0c/platforms/windows)，来自 .6，含 Rust/C 和四个 JS 模块 | 缺完整 .6 宿主/渲染/注册及组包脚本，以及安装候选更新的 `package.json`、`service.mjs`、`english-context.mjs`、`filename-speech.mjs`、`numeric-speech.mjs`。旧组包需从前版包取图片、提示音、DLL 和模型，不能从干净 Git 检出重建。Windows x64 签名宿主 DSH `0.3.0-rc.4` 的载入证据不等于干净构建、真麦或人工试听。 |

独立的[已获准公开的参考音、台词和参数](https://github.com/DongyueHAN/vox-assistant-plugin/tree/00cf91dfeaf7419e1b2f0fc19965a831906ced17/assets/macos-voice)只用作有权使用时的声线输入，不是引擎、权重或发布许可证。Win r2 使用的 WAV、台词、参数与该提交三份源文件逐字节相同，不必重复上传；它们不足以复刻整个安装包。若使用中性新素材，构建和验证结果标明“功能复现，非原声线／原安装包”。

## 3. 关闭差距的顺序

1. **冻结并审核源码闭包。** 分别锁两端实现提交、Mac 三层叠加顺序、Win .6 至 .7 更新；把真正使用的构建入口、Cargo.lock、宿主注册、编辑端源码及合成测试列清。Windows 数字测试补用新写的合成夹具；不把旧包、私有历史、录音、配置或原收据复制进仓库。
2. **锁定外部输入，再构建工作器。** 建立版本清单，为每项记官方来源、许可证、架构、SHA-256、预期相对路径与缺件错误。候选比对用 Sherpa-ONNX 2.0.3 / ONNX Runtime 1.28.2；若上游下载与封存机器的文件指纹不一致，标“替代版本”，不要冒称同版。Mac 用 Apple Silicon、Xcode SDK/clang，工作器参数包括 `SHERPA_ROOT`、启用耳部模块时的 `ORT_INCLUDE`，外加独立 CPAL 播放构建；Win 用 x64 MSVC 开发 Shell，参数 `SHERPA_ROOT`、`ORT_INCLUDE`、`ORT_LIB_DIR`，匹配 C 头、导入库与运行时 DLL。工具链版本也要记录。SDK 来源：[Sherpa-ONNX 发行版](https://github.com/k2-fsa/sherpa-onnx/releases)、[Sherpa Windows CPU 构建](https://k2-fsa.github.io/sherpa/onnx/install/windows/generated/build_cpu/windows_x64_cpu_build.html)、[ONNX Runtime 发行版](https://github.com/microsoft/onnxruntime/releases)、[Apple Xcode](https://developer.apple.com/xcode/resources/)。
3. **组包只接受声明的输入。** 从源码生成界面；给图、提示音、KWS、VAD、识别／合成权重、声码器、词表和参考音分开列版本。支持无媒体或有权使用的中性素材配置，原版输入缺失就报缺件，不扫描旧包或本机缓存补齐。模型按许可从官方来源自行取得，入口：[ZipVoice/Vocos](https://k2-fsa.github.io/sherpa/onnx/tts/zipvoice.html)、[SenseVoice 导出](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17)。不转存权重；需要素材许可时另审。
4. **在另一台干净机器独立重建。** 同一源码与输入清单生成并核对文件清单和校验；可重复构建不等于字节相同，只有两次独立结果匹配才记录字节一致。分开写无模型、离线合成、真实 DSH/设备、人工试听结果；未通过不打勾，不替换日用版。

日常同步与验收记录见 [双端开发工作流](https://github.com/DongyueHAN/vox-assistant-plugin/blob/docs/dual-platform-workflow-20261220/docs/development-workflow.md)。

## 4. 可选：Mac 只读输入预检

在复现指南分支运行 `node tools/macos/mac-preflight-fixture.mjs` 可验证人工编造的输入用例，不下载或读取真实模型。对相邻的 Mac 审查源码检出运行 `node tools/macos/mac-preflight.mjs --source ../vox-macos-reviewed`，当前应明确报告缺少这三项：

- `scripts/source-paths.json`
- `platforms/macos/arch/assemble-local.py`
- `platforms/macos/arch/runtime-paths.json`

若团队已有经授权的本机输入目录，可以另加 `--inputs ../local-input-kit`。本地 `inputs.local.json` 分 `assets`、`renderer`、`headers` 三组为 27 个固定名称提供独立审核的 SHA-256；只列存在、缺失或不匹配，不生成内容，不将输入清单或资产纳入本仓库。校验所期待的 Apple Silicon、SDK 27.2（26B118）、Rust/Cargo 1.98.0 来自 Mac 基线的历史工具链；变更版本应重新核对。预检只检查布局和输入指纹，**不验证提交身份、不编译、不合成、不启动 DSH**；原生、Han 和诊断叠加配方未补齐仍报受阻。

## 5. Mac 原生 SDK 与运行库：已确认来源、尚未完成重定位复现

- Apple Silicon 历史封存环境：`aarch64-apple-darwin`、最低 macOS 11.0，Apple SDK 27.2（26B118）、Apple clang 21.0.0（clang-2100.4.1.1）、Rust/Cargo 1.98.0。请用 [Apple 官方 Command Line Tools 说明](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools/)核对，不把当前最新版当作历史 pin。
- [Sherpa 2.0.3 编译头](https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.3/sherpa-onnx/c-api/c-api.h)与历史输入内容相同。官方 LF 为 186,217 B、SHA-256 `1f738de63a206328253ff471edda96b011fa1bd6f2a028f82967a7761abc2edd`；历史组装器使用将 5,248 个 LF 仅转换为 CRLF 后的 191,465 B、SHA-256 `eb381cae3813f7eed54fef71f853eacaf214b84682e445519f3853500747bb6d`。
- [ORT 1.17.3 编译头](https://github.com/microsoft/onnxruntime/blob/v1.17.3/include/onnxruntime/core/session/onnxruntime_c_api.h)是 206,358 B、SHA-256 `7e47eb78563da119f740dc0ddfda96800e779e0bcbd169a9a49e9c10746c4cd5`，声明 C API 17。**运行部署的 ORT 是 1.28.2**，不能据此拿 1.28.2 头替换历史编译头。
- 官方 arm64 运行库归档候选：[Sherpa 2.0.3](https://github.com/k2-fsa/sherpa-onnx/releases/expanded_assets/v2.0.3) 的 `sherpa-onnx-v2.0.3-osx-arm64-shared-lib.tar.bz2`，SHA-256 `632ea83f617d9995f01a889cc61f19579e64b0964f67e84a3526a94a049d0c70`（选含 TTS 的共享库）；[ORT 1.28.2](https://github.com/microsoft/onnxruntime/releases/expanded_assets/v1.28.2) 的 `onnxruntime-osx-arm64-1.28.2.tgz`，SHA-256 `c4fceacfc53765d0869dc9180c31ec91054d149017a99d1e80ffe28dc79596de`。
- 已识别历史 dylib 的运行版本和 `@loader_path` 布局；**还未证明上述官方归档经过相同路径重定位与签名即可还原部署文件**。Mac DSH 当前版本使用 RC.2；[官方发布说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/publishing/README.zh.md)的 latest 不是 RC.2 归档 pin，历史 DMG 确切下载地址和归档 SHA 尚待核实。
