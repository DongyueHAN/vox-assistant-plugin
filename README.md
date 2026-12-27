# Vox Assistant Plugin · 小紫

DSH（DeepSeek Harness）语音助手插件的双端开发源码。这里是**开发用单仓**，不是可直接替换日用版本的安装包。

## DSH 原生插件改写（实施中）

[架构、插件实现与验证报告](docs/architecture-review.md) · 原生插件位于 `packages/`。Companion 将桌面入口和语音接入 DSH 原生 Agent 与会话。Memory 管理统一的个人记忆，支持按原文证据学习、手动编辑、按需检索和经确认的模型整理。

- **紫 · 助手**按会话控制记忆注入、学习和工具接入。普通会话默认关闭，原生小紫默认开启。开关不启动麦克风。
- **DSH 全局历史检索**默认关闭。所有者明确确认后，启用助手的会话可按需检索符合条件的原生会话，包括未开启助手的普通会话。旧逐会话来源开关已停用。
- **原生工具权限**仍由宿主模式控制。官方「对话」模式默认限制检索工具，所有者可在小紫设置中单独确认，通过 ConfigEditor 增加两个检索工具或还原插件新增项。新建或重启 Agent 后生效。授权工具不会自动开启历史检索。

- [小紫记忆：使用方法](packages/dsh-memory/README.md) · [写入契约](docs/spec/memory-write-contract.md) · [RC.5 隔离验收与复现](docs/vox-memory-acceptance.md)
- [Companion 迁移与语音验收边界](docs/vox-companion-parity.md) · [早期原生插件实施记录](docs/vox-native-plugin.md)

## 安装 / 运行

- **[Windows VoxSetup 正式一键部署](docs/Windows-VoxSetup.md)**：使用官方已核验 DSH 0.3.0-rc.5 / 0.4.0-rc.1，默认隔离 profile；自动下载固定 SHA 的 [正式预编译 Worker](https://github.com/DongyueHAN/vox-assistant-plugin/releases/tag/worker-win-x64-ede73af)。语音模型与素材许可须由使用者明确确认。
- [早期一键启动（Windows / RC.5）](docs/一键启动.md)：源码开发与历史复现。
- [运行 requirements](docs/requirements.md)：宿主、包管理器、ASR/TTS 资源、自然全双工 Python 锁定版本。
- [一键卸载（保留记忆和会话）](docs/一键卸载.md) · [真实 RC.5 安装/卸载/重装验收](docs/vox-plugin-lifecycle-acceptance.md)

## 开发入口

双端集成代码在 `develop`。Windows 和 Mac 分别在 `feature/windows`、`feature/macos` 开发，提交合并请求时请选择 `develop`。当前 `main` 已包含双端源码与原生插件。

原导入、文档和集成分支的历史快照保存在 `archive/<原分支名>` 标签下。两条 `assets/` 分支继续单独维护素材。

- Mac：`platforms/macos/arch/`，包含诊断版源代码、Han 历史叠加层、对应渲染片段、Rust/C 工作器和测试。
- Windows：`platforms/windows/`、`tools/windows/`，包含 r2 的宿主及语音源码、Rust/C 工作器和中性预览、依赖校验入口。
- 两端共享契约：`contracts/`、`tests/`。在 [Node.js 24.14.0](https://nodejs.org/download/release/v24.14.0/) 下执行：
  ```sh
  node scripts/check-development-source.mjs
  ```
  可传 `--platform=macos` 或 `--platform=windows`。这项检查验证共享契约、选定的源代码用例及无原图/提示音的渲染生成；不下载模型、不启动 DSH、不验证声音或完整原生链接。

## 构建与复现

- [Mac Apple Silicon 离线开发组包](docs/macos-developer-assembly.md)（不可安装的开发稿）、[双端复现边界](docs/reproducibility.md)
- [Windows r2 从零离线装配](docs/windows-portable-rebuild.md)（当前操作入口）、[历史候选与构建证据](docs/windows-clean-rebuild.md)、[官方模型清单](docs/windows-models.md)
- [双端工作流](docs/development-workflow.md)、[贡献说明](CONTRIBUTING.md)、[许可范围](NOTICE.md)

源码使用 GPL-3.0-only；外部宿主、模型、字典和媒体独立适用其各自许可。**模型、原角色图、提示音、二进制、安装包、个人配置或历史不在此树内。** [参考音三件](https://github.com/DongyueHAN/vox-assistant-plugin/tree/00cf91dfeaf7419e1b2f0fc19965a831906ced17/assets/macos-voice)与 [UI 素材](https://github.com/DongyueHAN/vox-assistant-plugin/tree/198becebe7f86f58fb31659bb05d2d05568ac616/assets/ui-media)分别获准公开。UI 包含两张共用原图、三段 Mac 和三段 Win 原提示音，按各端指南取用，不直接加入源码检出、不跨端替换提示音。Mac 旧离线装配仍是开发稿，原生 Mac 真机未验；Windows 正式 Worker 已由固定 GitHub CI 编译并核验，完整隔离安装已实测。两端物理音频、打断延迟和真机试听仍须独立验收。
