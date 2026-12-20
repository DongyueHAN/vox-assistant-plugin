# Windows 从源码重新构建（不依赖原安装）

目标：Windows x64 的 `0.8.0-beta.5+win.rust.7.test.1` 源码行为；使用公开中性图，不提供原头像或三段提示声。主插件、渲染器片段、Rust/C 桥、依赖锁、构建与装配脚本、KWS 文本模板和合成测试留在 Git；模型、动态库、音频、SDK、测试录音、生成 JS 和安装包不留在 Git。请使用当前 Win 开发分支固定提交，不用旧 `.1` 的工程清单。

## 快速核对源码，无需模型和安装

从仓库根运行：

```powershell
node tools/windows/test-public-rules.mjs
python -B tools/windows/test_offline_inputs.py
```

用明确新建的工作目录生成中性渲染器（把 `$work` 指向仓库外一个可写的新目录）：

```powershell
New-Item -ItemType Directory -Path $work
node tools/windows/render-neutral.mjs platforms/windows/arch (Join-Path $work 'client.js')
```

不触发 API、语音、个人配置或 DSH。默认唤醒字面量“小紫小紫”由装配器源码生成到新隔离目录（不是用户配置），用官方 [Sherpa ppinyin 格式](https://k2-fsa.github.io/sherpa/onnx/kws/index.html) 编写；默认声学阈值仍由 C 桥负责。西文和数字用例只验证规则和协议，不代替真麦和试听。

## 准备依赖（下载路径是你单独选的缓存目录）

1. `node tools/windows/fetch-win-inputs.mjs plan` 列基础输入的官方 URL 与 SHA-256：Sherpa-ONNX Core 2.0.3 x64 wheel、ORT 1.28.2 x64 CPU SDK、SenseVoice 中文及多语 INT8、ZipVoice Distill INT8、Vocos 以及已授权的三件参考输入。只在 ZipVoice 非商业许可允许时下载。工具不会安装程序。
2. 依照 `tools/windows/win-source-input-pins.json` 取得固定 Silero、KWS 四文件和 CMUdict 两文件，KWS 下载后保持原文件名，另从相同 KWS 上游发行版权利附带文件中取得 `LICENSE` 并保存为 `kws-LICENSE`。不要把实际使用目录复制到缓存。CMUdict 文件命名 `cmu-cmudict.dict` 与 `cmu-LICENSE`。对于 KWS 上游 tarball，整包摘要尚未固定；以内容独立固定的四个成员加许可为准，别从压缩包无选择提取。模块要求 `profile.json` 与固定官方 GitHub 参考提交完全相同；不要拿任何本机同名文件替换。
3. `npm pack ws@8.23.2 --ignore-scripts` 放 `ws-8.23.2.tgz` 到缓存（仅官方下载）。只取并核对锁定的 19 项发行包文件。现有 `fetch-win-inputs.mjs` 不包括此步，也不会自动拉 DSH。
4. 拿到 `Cargo.lock` 的 16 份 crates.io 对应 `.crate`，原名放另一个缓存目录；可在联网准备阶段通过标准 Cargo 获取，然后复制原始 `.crate`。需要的具体名称/摘要直接由 `platforms/windows/native/Cargo.lock` 决定。不要重打包或替换锁定依赖。
5. 需要编译时，开启正规 MSVC x64 Developer PowerShell，准备 Rust/Cargo 1.100.1（host `x86_64-pc-windows-msvc`）、MSVC 14.44.35207 和 Windows SDK 10.0.22621.0；Python 3.11+、Node 20+（本次静态路径使用 Node 24.15.0）。所有第三方条款见 `platforms/windows/arch/plugin/THIRD-PARTY.md`。

## 从干净目录离线生成（不改注册的日用插件）

```powershell
python -B tools/windows/build-win-offline.py --downloads $downloads --crate-cache $crateCache --new-work $newWork
```

`$newWork` 必须是源码树之外尚不存在目录。入口只用你给的缓存，不访问网络，不读取旧目录或账户，不注册插件。先校验轮子/SDK/外部字节，再由确切公开源组织 Cargo、本地编译和中性界面；最后解出两个模型包的允许成员、生成词典并校验 40 个依赖与声线槽位。若先验收依赖和界面，用新的空目录加 `--sources-only`（不需 crate 缓存，不产出 PE）。`assembly/plugin` 是工作产物，不推到 Git。检查 `ASSEMBLY-NOT-AN-INSTALLATION.json`，有 pending 就不进宿主。

## 已知证据和下一步

- 已在 Windows 从审核源码的独立目录重建并静态解析中性渲染器；此前对已校验缓存的两个模型压缩包重新解包，按固定 CMUdict 输入生成 125,112 个发音键，40 个槽位对上冻结 Win 候选。新的下载布局准备器仍需用开发者完整的官方缓存做端到端测试，不能把这次缓存装配误写成联网全套复现。
- 两处经批准的可写构建目录中，Cargo 都在创建 `target/release` 时被 Windows 拒绝（错误码 5）；开发终端、Rust、MSVC 和 SDK 版本已对上，但这轮没有新 PE。标准 Windows 可写开发终端运行同一命令才算 native clean build，不需要修改系统安全权限。
- 原 Win 试装记录用的是 DSH 0.3.0-rc.4。固定官方 Windows 安装器 URL 与发布方 SHA-512 见 `win-source-input-pins.json`，下载仍要核对实际 SHA-512 和 Authenticode，不能把 GitHub 源码压缩包当 EXE。以独立测试配置做真实宿主、麦克风、扬声器与连续对话验收。没有这一步，不宣称发行或原包逐字节复现。
