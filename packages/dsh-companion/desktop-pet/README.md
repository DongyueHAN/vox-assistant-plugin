# 小紫独立桌宠（Windows，可选）
这是 DSH 已授权语音会话的**表现层**，不是另一个 Agent、采集器或历史来源。不改变「紫 · 助手／紫 · 检索」。macOS 仍使用原有入口。

- 在机器本地启动配置 `voice.local.json` 的 `desktopPet` 填入 `{"enabled":true,"executable":"D:/VoxLocal/electron/electron.exe","sha256":"…"}`。路径只是示例；请选择自己信任的、完整的独立 Electron 发行目录，**不能**选 DSH/Codex/其他打包应用。以 `Get-FileHash -Algorithm SHA256 -LiteralPath '<electron.exe 路径>'` 对照你已核验来源的发行文件。SHA-256 固定可执行文件并不等于核验整个发行目录；不使用第三方共享或可写目录。变更版本先核验再更新摘要。插件不附带、下载或自动发现 Electron。
- 启用配置只是准备运行；仍须从本地 DSH 语音入口显式打开。不可用或启动失败时留在 DSH 内。使用既有已核验的小紫肖像；没有合法素材时使用内置中性形象，不携带或切换大肥鱼。默认形象按实际输出音量改变口型；原静态肖像不伪造面部骨骼，以口形指示标记表示音量。
- **拖动形象**可跨 Windows 显示器，**滚轮**或右键菜单缩放，透明的未占用区域鼠标穿透。显示器移除时重新夹到可见工作区。Windows 虚拟桌面（任务视图）与多显示器不是同一能力；此版不承诺同步到全部虚拟桌面。
- 右键：设置、绑定的原生会话、在 DSH 中请求开启语音、关麦、打断当前语音回答、缩放、收起。已开麦有可见「关麦」。桌宠不能自行指定 session、启动麦克风或设置后台许可。菜单「收起」关闭独立桌宠，不同于只折叠 DSH 控制面板。
- 宿主为唯一授权方；只转发五个枚举动作。使用随机的 Windows 本机命名管道；父进程提供限本次启动的随机数，子进程通过自己继承的标准输出回送另一项挑战作为确认。它们不是 DSH 令牌，握手完成后不复用。没有 TCP/HTTP 端口，不读账号凭据。默认只发送固定枚举、布尔、归一化音量与已核验的可选头像。只有在 DSH 显式勾选「桌宠显示当前字幕」，才可额外显示当前已上屏语音短句（单行至多 60 个 Unicode 码点，6 秒自动清空；关麦、切会话、撤销同意或退出立即清空）。不传历史、原始音频、会话号、Token、模型信息或异常原文，短字幕不保存。沙箱渲染器拒绝麦克风、系统权限和外部导航。
- 子进程隐藏、失联、超时或渲染器挂起将失去可见资格。宿主应立即撤销后台拾音；不因断线重开或重启音频，不中断已提交的 DSH 文本任务。临时配置目录按进程隔离，下次打开不会自动恢复后台监听。
- 隔离测试：`node --test packages/dsh-companion/test/desktop-pet.test.mjs`。可选 Windows 无头渲染回放：`node packages/dsh-companion/test/desktop-pet-browser-probe.mjs "<msedge.exe 的绝对路径>"`。该项验证实际 DOM、CSS、状态和受限操作，并非 Electron 跨屏拖动或真实设备验收。

交互参照 DongyueHAN/VoxDesk 的 `fish-edition/beta1-build5.patch`（commit `252a013daff1ec1ebe10f75379a86871592c12df`，还原树 `cf4865f29b6e1c6ca213f74fd0ca1db2d8226bf9`）中的独立窗口、姿态、命中区域和菜单。适配代码按本包 GPL‑3.0-only 许可；不分发第三方鱼素材、团队脚本、运行时或语音模型。

Windows 真窗测试（显式选择，不与日用 DSH 混用）：

    node packages/dsh-companion/test/desktop-pet-electron-probe.mjs <electron.exe 的绝对路径> <已核验 SHA256>

使用已验证的官方独立 Electron；短暂显示不抢焦点的透明桌宠，注入合成状态/滚轮/关麦动作，不动真实鼠标、麦克风或日用 DSH。此测试与无头 Chromium 检查是两类证据。