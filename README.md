# Vox Assistant Plugin · 小紫

DSH（DeepSeek Harness）语音助手插件的双端开发源码。这里是**开发用单仓**，不是可直接替换日用版本的安装包。

## DSH 原生插件改写（实施中）

新的原生插件 workspace 位于 `packages/`：`packages/dsh-memory` 是可独立启用的显式长期记忆插件；`packages/dsh-companion` 是小紫的低风险 Agent preset 与原生 Session 桥。当前落点、验证边界，以及复用旧 ASR/TTS 与旧桌宠 renderer 的下一步见 [DSH 原生插件实施记录](docs/vox-native-plugin.md)。旧的 `platforms/` 是语音和桌宠 UI 的实现来源，尚未迁入新主路径。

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
