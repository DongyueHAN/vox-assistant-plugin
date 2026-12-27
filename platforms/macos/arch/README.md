# Mac 开发源码

这里不是安装包。默认插件源码是 `0.8.0-beta.5+guarded-bridge.diagnostic.3` 的公开开发形态；可选 reviewed worker 的本机绑定保持关闭。实际用过的 `0.8.0-beta.5+web-journal-han.experimental.1` 保存为独立的历史源文件叠加层 `repro/historical-han/`，不等于当前诊断版或正在运行的设备配置。

## 从源码验证

从仓库根执行 `node scripts/check-development-source.mjs --platform=macos`，仅跑无宿主合成夹具与静态中性渲染检查。要比较 Han 的无媒体渲染，使用 [重建边界说明](repro/MAC-SOURCE-RECONSTRUCTION.md) 中的单独生成参数；不要将输出文件提交。默认输出不包含原媒体。已单独获准公开的两张共用图和三段 **Mac** 原提示音可按 [Mac 离线开发组包](../../../docs/macos-developer-assembly.md)可选验证；跳过外部媒体或只用两张图都不会伪装成原样成品。

- `developer-assemble.py` 可在独立目录验证两份 arm64 工作器和渲染草稿；不执行工作器、不运行 DSH，输出的注册描述和包声明仅是模板。
- `plugin/cordis.patch.yml` 保留源码的注册描述，不表示插件已可安装。
- `repro/reviewed-worker/` 为实验工作器源码；`repro/cpal/` 是播放实现和历史依赖记录，不是已验证的便携运行时。
- `repro/historical-assembler/` 是保留的旧组包源码和路径表，**此目录的副本不是可调用的现行工具**；旧目录布局、素材、签名宿主和隔离验证均不由该源码树提供。
- [本地输入清单示例](repro/MAC-INPUTS-PUBLIC-EXAMPLE.json)中的 `null` 是待独立验明的外部输入，不是自动下载许可。

## WebSocket 外部依赖

需要运行宿主协议模拟时，只使用公开官方 [ws 8.23.2 源码归档](https://registry.npmjs.org/ws/-/ws-8.23.2.tgz)。从仓库根执行 `node tools/shared/restore-ws.mjs <verified-ws-archive> <new-staging-vendor/ws>`，在你明确选择的**隔离暂存目录**解出 19 个原始文件；不要运行 npm 安装脚本，不要覆盖现有 `ws` 或将其复制回仓库。脚本校验固定官方 SRI 并保留原 MIT LICENSE。

项目代码按 GPL-3.0-only，见 [源码许可](plugin/LICENSE) 与 [第三方说明](plugin/THIRD-PARTY.md)。这里保留项目改动的源码，无图、提示音、权重、私有配置、旧归档或安装包。
