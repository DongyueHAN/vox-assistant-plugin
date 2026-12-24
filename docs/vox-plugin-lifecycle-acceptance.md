# RC.5 插件安装 / 启动 / 卸载验收

Windows x64、feature/plugin 的本地开发工作树，安装宿主实际 CLI 版本 **0.3.0-rc.5**；宿主自带 **pnpm 11.28.5**，仓库 **pnpm 10.33.4**，外部 Node **24.16.0**。没有直接编辑 DSH 日用 profile、应用目录、用户历史、凭据，没有进入真实模型/设备，也没有发布新的 Git 版本。

## 已验证的一键路径

```powershell
node tests/integration/rc5-lifecycle-probe.mjs "<RC.5 的本机安装目录>"
```

此命令创建并限制到独立临时 DSH_HOME，用于验证的第三个插件是仓库已有的 `@vox/dsh-mock-llm`，不进行网络下载。该测试实际运行 `scripts/vox-dsh.mjs` 的 check、install、start、uninstall 和重新 start；通过本机 HTTP 的实际 Connection RPC 和 Companion DSH 路由确认宿主已挂载，不以 package.json 有字段当作运行成功。

| 步骤 | 结果 |
| --- | --- |
| 首次 install（默认 Web 配置） | 使用官方 RC.5 manager 的 `plugin add link:<两包目录> --offline`，两包真实加入依赖和 bundle 列表 |
| start 真宿主 | 两条插件路由可用，小紫 preset 由实际安装包声明；本地假模型完成一轮，记忆 RPC 读到新的合成记录 |
| uninstall | 官方 manager 仅 remove 两个准确包名；依赖和 bundle 都消失；两个插件运行路由消失；普通原生 Session 事件结构未变 |
| 重复 uninstall | 不重新创建 profile，不额外移除任何包 |
| 无关内容 | 独立 mock 插件、原生 profile 配置 patch、原生 Session 均保留，mock 模型仍可解析 |
| 再安装并启动 | 同一个独立 DSH_HOME；新小紫会话得到卸载前保存的旧记忆 |

实验输出对应 `installed`、`removed`、`reinstalled` 三阶段全部通过。另验证了 check 不创建 home、已有未标记目录拒绝卸载、正在使用的锁拒绝卸载。真实宿主使用 **Web GUI** 模板，未操作日用 Desktop GUI 的安装和卸载按钮。卸载未实际生成真人语音 Journal；启动器不调用其删除 API、不移除其存储目录。

## 语音预检

在开发机现成、已经配置的本地资源上检查：

- `check --level classic`：原图/素材签名核验通过；经典语音文件、参考音/文字/profile、KWS 唤醒输入均齐全。仅证明这些输入存在，不代表真实 DLL ABI/启动/声卡验收。
- `check --level natural`：现成 x64 CPython 3.13 增强运行时逐项依赖版本符合唯一 requirements，原模型 worker 通过 SHA-256 检查，实际本地模型初始化返回 ready（输入 EOF 后退出）。该现成部署环境不含 pip；pip 是安装工具，部署预检有 pip 时执行 pip check，否则仍核对完整版本和真实 worker ready。未启动语音采集或合成设备。
- 两项 check 均未创建指定的测试 home；没有联网下载、重新生成模型或更改原资源及私有启动配置。

## 安全与复现边界

启动器约束：精确 RC.5 和包管理器版本、仅 Windows x64、home 必须空或带本脚本的专用标记，禁止根目录、仓库内目录、路径重定向；初始化仅一次，随后拒绝替换其它来源的同名包。锁阻止同一入口运行时边卸载。不删除文件的清理入口，没有全局安装器和开机自启。

一键 startup 使用官方 Web profile；日用 Desktop 用户仍可在其官方插件页面分别加包/卸载。真实 DSH 模型账户、麦克风、音箱、声卡、Mac 和 Desktop GUI 像素/热加载均属下一层验收。启用模型需要本人登录/配置；真实使用云模型可能产生费用。

[启动](一键启动.md) · [卸载](一键卸载.md) · [固定依赖](requirements.md)
