# macOS · 源码开发基线

此目录是经选择的 Mac 开发源码基线，**不等于当前机器的日用安装、新的实验修复或已发布版本**。源码覆盖 JS 宿主与语音服务、界面片段、Rust 工作器及 C 桥接、合成测试。平台使用原有 GPL-3.0-only 项目源码及其修改，保留现有项目声明。2026-12-20 整理为无个人环境与媒体的开发导入。

## 不启动宿主的验证

从此目录执行：

```sh
node tests/05-sentence-test.mjs
node tests/06-hot-journal-test.mjs
```

可在临时输出位置生成只含源码的界面 bundle，不带角色图或提示音（macOS/Linux shell）：

```sh
out="$(mktemp)"
env -u XIAOZI_ARCH_RENDER_ASSETS XIAOZI_ARCH_CLIENT_OUT="$out" node build-client.mjs
env -u XIAOZI_ARCH_RENDER_ASSETS XIAOZI_ARCH_CLIENT_OUT="$out" node build-client.mjs --check
```

这不是完整 DSH 安装。其余入口需要合适的 DSH SDK/宿主、匹配平台的原生库及另行取得的资源；未提供插件注册、运行时目录、模型或发行包。工作器源码仅作为平台开发入口；这里不宣称已由本导入独立重建原生安装包。

## WebSocket 开发依赖

部分宿主与回环测试按历史目录导入 `plugin/vendor/ws/wrapper.mjs`。本次不转存上游源码包。原项目验证的上游版本是 npm `ws@8.23.2`（MIT），归档完整性：

`sha512-k8Zc7HsqpROHbKpQHKLrwhmxCjtQjinQaM0+9KTmMvwl+kKvLKS3DZWvJYcBVcc1bRX0lo9T0zgVwmmclQ9V7g==`

开发者可下载该固定版本的 npm tarball，在解包前用 Node 内置 crypto 计算 `sha512` 的 base64 值并与上值核对；解包其 `package/` 内容到本机 `plugin/vendor/ws/`（包括其原始 MIT LICENSE）。不要运行第三方安装脚本，勿将本地缓存、包或媒体提交。未恢复该依赖时，不要把需要 WebSocket/DSH 的测试记为通过。仅共享普通文本、模拟接口及无个人数据的测试结果。
