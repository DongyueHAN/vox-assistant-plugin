# Vox Assistant Plugin · 小紫

DSH（DeepSeek Harness）语音助手插件的双端开发源码。这里是**开发用单仓**，不是可直接替换日用版本的安装包。

## DSH 原生插件改写（实施中）

原生插件位于 `packages/`。`packages/dsh-companion` 把小紫前端和语音链路接到 DSH 原生 Agent/Session；`packages/dsh-memory` 为小紫提供按原文证据自动晋升的事实/偏好、owner 可编辑的记忆页、按需的授权历史回顾，以及只在手动确认后发生的一次模型整理。普通 DSH 会话默认既不成为历史来源，也不接入小紫个人记忆；owner 可分别开启“可检索此会话”和“在本会话使用小紫”，复用实际原生 Agent/preset，不替换宿主工作区。使用原生公开插槽及独立虚拟监听面板。检索工具仍遵守原生模式允许列表：标准/原生小紫支持两个直接搜索；官方「对话」模式默认只允许网页工具；小紫设置中可由 owner 独立确认通过官方 ConfigEditor 为当前 profile 增加两个原生检索工具，或精确还原插件新增项。新建或重启原生 Agent 后生效；未启用接收的会话、监听授权和原生模式/Loop 不改变。

- [小紫记忆：使用方法](packages/dsh-memory/README.md) · [写入契约](docs/spec/memory-write-contract.md) · [RC.5 隔离验收与复现](docs/vox-memory-acceptance.md)
- [Companion 迁移与语音验收边界](docs/vox-companion-parity.md) · [早期原生插件实施记录](docs/vox-native-plugin.md)

## 安装 / 运行

- [一键启动（Windows / RC.5）](docs/一键启动.md)：从固定依赖、模型配置、文本到可选原语音。
- [运行 requirements](docs/requirements.md)：宿主、包管理器、ASR/TTS 资源、自然全双工 Python 锁定版本。
- [一键卸载（保留记忆和会话）](docs/一键卸载.md) · [真实 RC.5 安装/卸载/重装验收](docs/vox-plugin-lifecycle-acceptance.md)

## 开发入口

双端集成代码在 `develop`。Windows 和 Mac 分别在 `feature/windows`、`feature/macos` 开发，提交合并请求时请选择 `develop`。默认分支 `main` 暂时只保留项目规范。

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

源码使用 GPL-3.0-only；外部宿主、模型、字典和媒体独立适用其各自许可。**模型、原角色图、提示音、二进制、安装包、个人配置或历史不在此树内。** [参考音三件](https://github.com/DongyueHAN/vox-assistant-plugin/tree/00cf91dfeaf7419e1b2f0fc19965a831906ced17/assets/macos-voice)与 [UI 素材](https://github.com/DongyueHAN/vox-assistant-plugin/tree/198becebe7f86f58fb31659bb05d2d05568ac616/assets/ui-media)分别获准公开。UI 包含两张共用原图、三段 Mac 和三段 Win 原提示音，按各端指南取用，不直接加入源码检出、不跨端替换提示音。Mac 目前只生成不可安装开发草稿；Win 有离线装配工具，干净原生重编与两端 DSH 真机/试听仍须单独验收。
