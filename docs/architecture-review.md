# 小紫项目架构与插件实现报告

本报告原始审查：基线 `1535f04` · 独立分支 `codex/isolated-work` · Windows x64。正式合并起点：`main@4295510`，原20文件已完整冻结、与已发布32个部署变更零交集。原报告证据与本轮合并验证分列。

## 结论

当前工作区交付两个原生插件。**Companion 负责用户怎么说、怎么看和怎么听，Memory 负责哪些信息可以写入和再次使用。** 两者通过 DSH 的会话事件、Agent 和 preset 协作。普通原生对话的生命周期、工具调用和模型循环由 DSH 管理。建议保留这两个包的边界，优先解决包内重复、权限状态变化和客户端构建可验证性。

本轮消除了 8 份跨端重复实现，拆出记忆命令和语音生命周期，修复了桌宠退出报错时语音宿主可能漏掉清理的问题。没有改动用户数据结构、模型、默认授权或原生音频驱动。

## 1. 运行时和源码的关系

```mermaid
flowchart TD
  UI["DSH Web 客户端 · 原生会话与小紫入口"]
  Cmd["/vox-chat"] --> Bridge
  UI --> Voice["Companion · 语音路由与状态机"]
  Pet["Windows 独立桌宠"] <-->|"视图租约、状态和操作"| Voice
  Voice <-->|"识别、合成、播放回执"| Audio["本地音频工作器"]
  Voice -->|"原生模式"| Bridge["CompanionBridge"]
  Bridge --> Host["DSH Session / Agent / ToolStep"]
  UI -->|"原生文本"| Host
  Host --> LLM["宿主模型适配器"]
  Voice -->|"明确选择私有单轮"| LLM
  Host -->|"会话事件与执行前检查"| Mem["Memory · DSH 适配层"]
  Mem -->|"上下文与获准的检索工具"| Host
  UI -->|"所有者设置 RPC"| Mem
  Mem --> Core["记忆引擎 · 写入、修订、检索、提示"]
  Core --> Store["vox_memory v6"]
  Mem --> Policy["vox_history_policy v1"]
  Mem -->|"按需核验原文"| Log["DSH 原生会话目录和日志"]
```

| 目录或组件 | 角色与实际入口 | 当前边界 |
| --- | --- | --- |
| [工作区](../pnpm-workspace.yaml) 和 [启动脚本](../scripts/vox-dsh.mjs) | pnpm 收录 `packages/*`，Windows 脚本通过官方管理器管理两个 bundle | 脚本列出 0.3.0-rc.5 和 0.4.0-rc.1；原孤立审查只实测后者。本轮合并验证及实际安装器版本见下方。 |
| [Companion 注册](../packages/dsh-companion/cordis.patch.yml) | 安装 `@vox/dsh-companion`，组合宿主 preset 和 persona，创建 `vox-companion` | preset 是宿主配置，桌宠和语音是包内能力 |
| [Memory 注册](../packages/dsh-memory/cordis.patch.yml) | 安装 `@vox/dsh-memory`，接入存储、Agent、工具、系统提示与可选连接服务 | 按 Agent 注册，原生模式仍能限制工具 |
| [Windows 旧入口](../platforms/windows/arch/plugin/lib/index.js) 和 [macOS 旧入口](../platforms/macos/arch/plugin/lib/index.js) | 同名 `dsh-purple-companion-p1a` 的两套平台实现，直接挂接语音路由 | 保留组包、复现与渲染源码。与原生 Companion 同时挂载可能争用路由 |
| [Mac 历史版本](../platforms/macos/arch/repro/historical-han/package.json) 和 [模拟模型](../tests/support/dsh-mock-llm/package.json) | 历史复现材料和集成测试适配器 | 均不在双包默认安装清单中 |
| [共享用例](../contracts/speech-cases.json)、[测试](../tests)、[评测](../benchmarks) | 语音契约、真实宿主探针、检索与记忆样本 | 本轮未执行完整记忆评测，不能推断召回率或延迟改善 |

**容易改错的入口。** [Companion 客户端生成器](../packages/dsh-companion/scripts/build-legacy-ui.mjs) 读取两端 `platforms/*/arch/renderer-src`、旧版协议和意图源码，再叠加包内适配脚本，生成约一万行的 `client.js`。修改界面应改片段或生成器并重建。运行时语音则加载包内 `voice/` 或 `macos/voice/`。Memory 的 [client.js](../packages/dsh-memory/client.js) 是直接维护的设置和会话 UI。

## 2. Companion 的实现进度

| 能力 | 已有实现 | 本轮证据和局限 |
| --- | --- | --- |
| 文本与会话 | [入口](../packages/dsh-companion/index.js) 提供独立的 `/vox-chat`。[桥接器](../packages/dsh-companion/src/bridge.js) 负责创建或绑定会话、匹配请求、流式文本、完成和取消 | 单测覆盖请求归属与取消。现有会话绑定与独立命令走不同入口 |
| 完成提醒 | [投影](../packages/dsh-companion/src/turn-completion.js) 折叠回合元数据，客户端按成功游标协调提醒 | 真宿主双窗口收到同一游标，合计安排一次铃声，刷新后未重播 |
| 语音 | [宿主](../packages/dsh-companion/src/voice-host.js) 选择平台并挂接 `/dsh-purple-live/v1`。[Windows 路由](../packages/dsh-companion/voice/dsh-route.mjs) 将绑定模式交给原生会话，私有单轮只向所选模型发送本句 | 绑定会话不重复附加语音历史。私有单轮不会在原生失败后自动接管。未进行真实模型通话 |
| 音频与打断 | [Windows 服务](../packages/dsh-companion/voice/service.mjs) 与 [Mac 服务](../packages/dsh-companion/macos/voice/service.mjs) 管理采集、识别、播报、打断和回执。Windows 可选 [Python 全双工](../packages/dsh-companion/voice/duplex) | 两端 Rust/C 工作器、Mac 播放和自然全双工仍需分别验收。导出的 `VoiceTurnController` 有单测，当前挂载路径直接使用语音服务和桥接器 |
| 桌宠 | [控制器](../packages/dsh-companion/src/desktop-pet-control.js) 对接 [Electron 窗口](../packages/dsh-companion/desktop-pet)，支持视图租约、状态快照、可选短字幕和鱼形皮肤 | Windows 可选功能。验证了启动失败、旧租约和释放顺序，未真机试用独立窗口 |

## 3. Memory 的实现进度

| 能力 | 关键路径 | 对用户的实际影响 |
| --- | --- | --- |
| 存储与恢复 | [schema](../packages/dsh-memory/src/dsh/schema.js) → [引擎](../packages/dsh-memory/src/core/engine.js) → [统一范围迁移](../packages/dsh-memory/src/dsh/unified-scope.js) | 个人记忆统一存放，保留修订、待处理项、写入队列和迁移状态。历史授权独立存储 |
| 学习 | [本地规则](../packages/dsh-memory/src/dsh/learn.js) → 排队 → [证据复核](../packages/dsh-memory/src/dsh/write-evidence.js) | 例如“我喜欢乌龙茶”可成为偏好。自动学习需核对所有者、原文、回合结果和启用时点。重启只核验已排队项，回答失败不会据此自动记住 |
| 提示与长期检索 | [提示编译](../packages/dsh-memory/src/core/prompt.js) 和 [词法检索](../packages/dsh-memory/src/core/search.js) | 默认注入预算 2,000 字符，只选择有效且允许注入的记录。`vox_memory_search` 使用词项和中文片段匹配，未接入向量数据库 |
| 历史检索 | [全局策略](../packages/dsh-memory/src/dsh/global-history-policy.js)、[会话目录](../packages/dsh-memory/src/dsh/session-catalog.js)、[原文检索](../packages/dsh-memory/src/dsh/recall.js) | `vox_history_search` 按需读原生日志，返回定位和片段。未指定 ID 时最多扫描最近 24 个合格来源，查不到不能证明从未说过 |
| 管理与整理 | [设置 RPC](../packages/dsh-memory/src/dsh/admin.js)、[命令](../packages/dsh-memory/src/dsh/command.js)、[整理](../packages/dsh-memory/src/dsh/maintenance.js) | 支持查看、纠正、撤回、遗忘和确认提案。规则学习不额外调模型，手动整理经确认才调用模型并校验结果 |

### 授权要分三个问题看

1. **这个会话可以用小紫记忆吗？** [助手策略](../packages/dsh-memory/src/dsh/receiver-policy.js) 决定接入。普通会话默认关闭，原生小紫默认开启，仍需核验所有者与会话有效性。
2. **能查其他会话原文吗？** 全局历史默认关闭。开启后，一个未启用助手的普通会话仍可能成为其他已启用会话的历史来源。当前入口传入全局策略，旧逐会话授权记录不决定这条读取路径。
3. **模型本轮能发起检索吗？** 还取决于宿主模式实际允许的工具。[对话工具配置](../packages/dsh-memory/src/dsh/chat-tools-config.js) 需要独立确认。允许工具不会授予历史读取权限。

## 4. 本轮改动与取舍

| 问题 | 已实施 | 效果 |
| --- | --- | --- |
| 跨端策略容易分叉 | 对照两个包内语音目录，17 个同名文件中 11 个忽略换行后相同。让 Mac 原路径显式转导出 `voice/` 中的 8 个模块 | 8 个 Mac 文件由 797 行变为 16 行，净减 781 行。保留引擎、平台服务和独立旧版目录 |
| Memory 入口同时负责事件、授权和命令展示 | 将 `/vox-memory` 拆到独立命令模块，宿主提供当前权限检查、绑定和错误处理 | 入口从 723 行降至 587 行。每次执行重新检查身份，补测权限变化与清空确认 |
| 桌宠与语音清理互相影响 | [语音生命周期](../packages/dsh-companion/src/voice-runtime.js) 单独管理安装、降级和释放 | 桌宠启动失败会告警，语音继续可用。桌宠退出抛错时仍调用宿主清理，重复释放无副作用 |
| 验收输出和说明过期 | [完成提醒探针](../tests/integration/rc5-companion-completion-proof.mjs) 改读 CLI 版本，同步根目录与插件说明 | 消除将 0.4.0-rc.1 误报成 RC.5 的问题，明确全局授权范围 |

共享的 8 个模块为 `history-v1`、`journal-availability`、`pending-intent`、`provider-settings`、`safe-journal`、`text-budget`、`wire-contract` 和 `work-intent`。整包包含两端路径，单独复制 `macos/voice/` 会缺少共享引用。另三份相同文件 `history.mjs`、`journal.mjs`、`input.js` 暂保留，下一步先确认旧记录和独立加载需求。

## 5. 原隔离工作树自带验证记录（不等同于合并后复验）

| 检查 | 本轮结果 |
| --- | --- |
| 两个插件的 Node 测试 | 改前 262/262。改后 Node 24.16.0 与 24.14.0 均为 268/268，无跳过。新增 6 项覆盖授权、卸载、双端共享和 PCM 协议 |
| 双端源码检查 | 在 Windows 用固定 Node 24.14.0 运行 `node scripts/check-development-source.mjs` 通过，包含跨端用例和中性渲染 |
| 生成与组包 | 在临时目录重建客户端，通过语法检查，统一换行后与仓库一致。两包分别执行本地 `npm pack`，解包后配合锁定的 zod 加载两个入口及 Mac 路由、日志和设置 |
| [历史授权集成](../tests/integration/global-history-proof.mjs) | DSH 0.4.0-rc.1 隔离 profile，初始化、6 个运行场景和 3 个重启场景通过，包括请求发出后撤销和对话模式限制。外部模型调用为 0 |
| [完成提醒集成](../tests/integration/rc5-companion-completion-proof.mjs) | 同版本 DSH，通过官方管理器链接 Companion，无头 Edge 双窗口、本地模拟回复。延迟完成、取消、语音抑制和重载检查通过 |

未覆盖真实模型效果、麦克风、扬声器、硬件打断延迟、Mac 真机、原生全量重编、日用 profile 升级和旧版宿主回归。原隔离审查阶段没有安装到日用环境、合并或发布。正式合并仍只使用隔离合成 fixture，不替代双端真机或真实模型验收。

### 复现

以下是独立开发工作树已安装测试依赖后的复现入口（源码检查固定 Node 24.14.0）。不要向 HOME 或全局安装；若需准备依赖，须先确认独立项目 manifest、明确 pnpm store/cache/prefix 与 `--ignore-scripts`。本轮实际回归复用已核验的独立 zod。集成测试须使用官方提取宿主、专用临时目录和不含真实账号的环境；完成提醒使用独立无头浏览器。

```powershell
# 已在独立项目中合法准备测试依赖；这里不安装全局依赖。
$env:TEMP = $env:TMP = "$PWD\node_modules\.tmp"
New-Item -ItemType Directory -Force $env:TEMP | Out-Null
node --test packages/dsh-memory/test/*.test.mjs packages/dsh-companion/test/*.test.mjs
node scripts/check-development-source.mjs
$dsh = 'D:\DeepSeek Harness'
$proof = Join-Path $env:TEMP ("vox-global-native-proof-" + [guid]::NewGuid())
node tests/integration/global-history-proof.mjs $dsh 0.4.0-rc.1 $proof
node tests/integration/rc5-companion-completion-proof.mjs $dsh
```

## 5.1 正式合并复验（产品 A，起点 main@4295510）

本轮保留原 20 文件改动、补齐当前安装/单一助手与全局历史授权提示，并修正完成提醒集成脚本的真实宿主版本、隔离项目管理器配置和证据保留。测试不改原工作树或日用应用。

| 检查 | 本轮合并真实结果 |
| --- | --- |
| 全项目回归 | Node 329/329、Python 17/17；包括原新增 6 项（实时 owner 命令、异常清理、8 模块共享和双端 PCM） |
| 官方签名 Node 24.14.0 双端源码检查 | Windows 与 macOS 全通过；两端中性 renderer 及原有行为契约，无设备录音 |
| 真实分发包 | 独立显式 manifest/prefix/cache 的离线 npm pack 两包：Companion 130 文件、Memory 30 文件，解包 160 文件逐字节匹配；清洁包内 14/14 导入/行为，Mac 8 转导出对象与共享模块相同；未打包素材/凭据/二进制 |
| 实际签名 RC.5 与 RC.1 原生授权 | 各 v6 seed、6 个运行场景+3 个重启场景共 9/9；每代 22 次 localhost SSE、外部模型 0。助手、全局历史、原生 Chat 白名单、请求中撤权和重新关闭均实测 |
| 实际签名 RC.5 与 RC.1 完成提醒 | 各在独立官方 manager link profile、独立无头 Edge 双 owner 标签通过：3 秒长回合、取消、语音抑制、统一完成游标、每标签一次 claim、总一声调度铃而非双响、刷新后 0。不是物理扬声器验收 |
| 错误和清理 | 原生行为第一次两代通过，但 Windows 删除自带测试临时树 EPERM，未强删或虚称整程通过，实际查询本轮进程为 0。改成保留严格隔离合成证据目录、关闭 owner 子进程，重新运行两代均 exit 0 / 残留进程 0。产品 voice-runtime 的重复安装失败、桌宠启动失败、旧租约拒绝、桌宠释放异常仍清理语音通过单元及实际解包行为检查 |

本次原生授权和完成提醒使用本地 mock，未联网调用 DeepSeek、未打开麦克风/扬声器。Mac 包内源码/导出/生成通过不证明 Mac 真机设备或宿主运行。先前 Windows 正式 Worker Release 已实际编译/默认完整部署，未改变 11 原生文件、13 构建文件及根 LICENSE 的对应源码归档；本轮产品重构不要求重新编译。安装器产品固定 SHA 和真实 1535f04→本轮 A 升级/失败回滚另由部署 B 验证，不把原报告或产品 A 测试当作日用升级验收。

## 5.2 安装器产品 pin（B）

A 实际产品提交 `559abdc07a6159d4f1b7bc030bc55b4245ad782c` 经正式 main 发布后，B 仅将安装器的两个 Git 产品 pin 更新为 A，校正文档、更新 ownership 回归及增加当前升级的可复现专项。Worker 仍为 `ede73af905e54d181756e9596bd84ce024422305` 版本、ZIP SHA-256 `fff4e931e582a3cf5fbb48667320d27ab7a41046986ed69972fd101354a66ac0`，不重复编译，不放宽许可、签名/哈希或安装范围。

真实官方 DSH 0.4.0-rc.1 隔离实例用 31 个逐项验证缓存、官方 manager 获取旧/新 Git 两包。合成原生 Session 和长期记忆由宿主实际读写，本地 mock 模型用于原生工具/loop 验证，不调用互联网 LLM。分别用前轮默认发行候选和精确正式旧 Setup `42955102736308c034e688d97ac3d01d1812ee71` 重跑两套完全独立实例；每轮 14 次真实 Setup 操作中，13 次正常操作成功、1 次故意离线升级失败；每轮 9 个原生验收阶段全部通过。离线失败后旧 receipt、startup JSON、profile manifest、无关包/patch、原 Session、记忆、旧授权均不变。在线升级、离线 Repair、卸载/重复卸载/重装、旧产品往返回退再次升级后均能确认原有数据。全局已同意的授权未被安装器扩大或清除；主动关闭后历史工具不声明，不确认开启被拒，明确确认才恢复。Worker 与全部缓存保持。不是用户日用数据迁移、实际远程模型或物理语音验收。

## 6. 建议的下一轮顺序

1. **先验证双端真实音频。** 用同一组语句记录首段可听时间、说话打断到停播时间、取消后残音和回执丢失，分别记录 Windows 经典、自然全双工与 Mac。通过条件包括切换会话后旧语音不会串入新会话。
2. **把客户端生成校验放到持续集成。** 自动对照生成产物与受版本控制的文件，并要求片段替换位置唯一。当前生成器仍依赖多处文本替换，片段改名可能导致适配遗漏。
3. **继续拆 Memory 的事件处理。** 将同会话串行队列、写入结算和冷启动恢复作为一组迁移，授权判断仍由宿主实时提供。先验证快速结束、切换 preset、撤销和重启时没有重复写入。
4. **检索优化先建立基线。** 分开测长期事实与历史原文，记录证据命中率、误召回、越权返回数和 P95 延迟。先检查最近 24 个来源的限制能解释多少漏检，再决定是否引入索引。

代码回退可按上表四组独立进行，入口、对应新模块和测试应成组恢复至 `1535f04`。本轮无需迁移或回退任何用户存储。
