# Vox Assistant Plugin · 小紫

DSH（DeepSeek Harness）语音助手插件的双端开发源码。这里是**开发用单仓**，不是可直接替换日用版本的安装包。

## 开发入口

- Mac：`platforms/macos/arch/`，包含诊断版源代码、Han 历史叠加层、对应渲染片段、Rust/C 工作器和测试。
- Windows：`platforms/windows/`、`tools/windows/`，包含 r2 的宿主及语音源码、Rust/C 工作器和中性预览、依赖校验入口。
- 两端共享契约：`contracts/`、`tests/`。在 [Node.js 24.14.0](https://nodejs.org/download/release/v24.14.0/) 下执行：
  ```sh
  node scripts/check-development-source.mjs
  ```
  可传 `--platform=macos` 或 `--platform=windows`。这项检查验证共享契约、选定的源代码用例及无原图/提示音的渲染生成；不下载模型、不启动 DSH、不验证声音或完整原生链接。

## 构建与复现

- [复现边界与 Mac 输入预检](docs/reproducibility.md)
- [Windows 干净重建步骤](docs/windows-clean-rebuild.md)与[官方模型清单](docs/windows-models.md)
- [双端工作流](docs/development-workflow.md)、[贡献说明](CONTRIBUTING.md)、[许可范围](NOTICE.md)

源码使用 GPL-3.0-only；外部宿主、模型、字典和媒体独立适用其各自许可。**模型、原角色图、提示音、二进制、安装包、个人配置或历史不在此树内。** [已获准公开的参考音三件](https://github.com/DongyueHAN/vox-assistant-plugin/tree/assets/reviewed-macos-reference/assets/macos-voice)保留在独立素材分支，按文档选用，不默认加入源码检出。两端完整的干净构建、真实宿主和人工试听需要独立验收。
