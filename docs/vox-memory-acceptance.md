# 小紫记忆 v4｜本地交付与验收

基线：Windows，feature/plugin 初版起点 `067e833`，有效 preset 修复起点 `6d74653`；DeepSeek Harness 安装版 0.3.0-rc.5。下列复验均使用合成记录，未调用云端模型、打开麦克风、修改日用 DSH profile 或打包发布。

## v4 双开关任务验收（eb6d3aa 后，本地实现）

本轮目标是拆分会话来源与接收/学习两项独立能力，不只是更换 preset 或给普通会话泄漏小紫的记忆。使用安装版 RC.5 及隔离临时 DSH_HOME，本地开发包未提交发布。真实云账户和日用 Electron 均未操作。

| 任务 | 验收事实 |
| --- | --- |
| T1 持久历史权限、自然提问 | 旧 v3 手动授权原 scope 迁移，取消逐轮关键词门槛，支持字面词＋可选确切 sessionId，显式不查历史拒绝；真实注册工具前后 owner/接收/来源/原归属复核，撤销与删除/角色变化不返回。 |
| T2 来源开关 | 普通默认关闭，原生小紫默认同绑定 scope 开，独立精确授权/撤销，旧设置手输与新开关同真相；撤销栅栏和持久 tombstone，重启/空白换 scope 不隐式复活。普通与小紫归档源均可在原权验证后冷读。 |
| T3 接收开关 | 原生 standard 和自定义普通 preset 显式启用，preset/composition/原生 Agent loop 不替换；source-only 标准无工具、无注入、无学习。真实打开、关闭、重开、原生取消以及暂停 provider 中途关闭不晋升迟到写入；禁跨作用域，未绑定／未启用仍隔离。 |
| T4 虚拟分区 | 仅现存且元数据兼容来源、按原生活动排序、名称持久、归档标记，原会话和登记分组未动。RC.5 无「未分组」下方追加公共插槽，采用公开 sidebar.panellist + native main 面板，固定入口小紫监听、面板可改名；归档需宿主手动取消归档才直接打开。 |
| T5 设置抽屉 | 历史授权与生效记忆独立折叠，手动授权、筛选、已保存但失效的撤销、整理关闭、纠正均保留。 |
| T6 回归 | **175/175 全套 Node 测试通过**（其中记忆 132，Companion/语音契约 43）；安装版 RC.5 真实隔离十二阶段通过；实际 Messages 回环协议 13 次确认→13 次 POST；真实隔离 Web 双开关及原有纠正 E2E 通过；官方隔离安装/卸载/重装与原流式语音模拟 worker 回归通过。 |

### 原生进程与实际 Web 证据

`dsh-memory-smoke.mjs` 现含 12 阶段，包括 genuine v1 和旧严格五字段 v3 grants seed、v4 迁移、原有学习/切 preset/冷恢复/排队证据/目录/归档清空，以及 `controls` 和 `controls-restart`。新阶段使用真实 RC.5 owner RPC、独立 synthetic guest、原生 standard 与 custom preset、原生工作区和本地可控模型：
- 合成普通会话未授权与 source-only 不读取、不学习；显式开启来源后自然 owner 提问无需触发词，检索 Tool 的 sessionId 参数精确限制来源、旧授权同 scope 保留、其他 scope 仍隔离，显式不要检索拒绝。
- 普通接收明确启用、关闭、重启后保持选择，native header/preset/composition 未改；已结束有效 owner turn 学习，关中途及取消的合成写入不晋升，旧工具闭包失效；小紫默认来源独立于接收 OFF。新增控制阶段额外自动模型调用为 0。
- 有效且合法授权的归档普通源、同 scope 归档原生小紫源实际 observation 为冷状态后仍可读；工作区漂移拒绝，初始 workspace 归属与原生源事件日志不改；缺失 ID 拒绝。RC.5 没有公开原生 delete API，未实际删除会话文件；删除/断开及撤销的安全失效由合成测试覆盖。
- 监听虚拟列表按真实元数据活动时间排序、改名持久，重启仍保留独立开关和列表名称。原生 scope 不被重新分组。
- 真实 `rc5-settings-ui-proof.mjs` 通过官方本地 link 安装开发包到隔离 Web profile，临时 headless Edge 在**原生 existing header utilities**实际点击两个开关；设置撤销同一来源后 header 源 OFF 而接收保持 ON。原生 New Session 产生 ID 后 **hero options** 实际显示默认 OFF 两开关，开启来源没有启用接收；纯无会话 ID 草稿无可设置实体，不伪造。真实原生侧栏入口打开虚拟监听面板、改名、折叠/展开和打开原会话，原工作区行仍选中；真实设置两个抽屉折叠；此前 1180/520px 两条记忆纠正实际点击与修订 v2/v3 仍通过。

官方安装/卸载/重装隔离测试保留其他 bundle、profile patch、原生历史与记忆数据；原 Windows 流式合成 worker proof 得到两段 TTS 调度，首段早于模型完成、确认播放 journal 仅一组，没有打开设备或使用原素材。

实际历史验证在 Native Agent 的自然 owner turn 后执行真实注册工具（包含模型可见 sessionId schema），证明无需硬编码回顾词且权限正确，**不声称已验证真实 DeepSeek 云模型一定会自主选择该工具**。日用 Electron、真实模型/账户需用户批准正式 GitHub 版本更新后的专用合成测试复验。未接触日用历史、个人记忆或凭据。

## 早期写入契约交付（v3 及之前）

以下保留此前基线与故障回归证据；与当前双开关策略不同的旧默认行为以 v4 契约及以上新验收为准。


| 任务 | 可验收结果 | 实现 / 证据 |
| --- | --- | --- |
| T1 写入契约和数据兼容 | 时间、来源、证据、修订、状态、幂等键、成功 turn 才写；旧数据仍可读 | [写入契约](spec/memory-write-contract.md)；`src/dsh/schema.js`、`src/core/engine.js`；真实宿主先创建 v1 数据，再启动 v2，重启后旧记录、合并修订均保留 |
| T2 自动学习 | 一次直接陈述就能晋升；保留后续明确格式偏好，拒绝典型疑问/引语/临时语句；无重复计数或自动 LLM | `src/dsh/learn.js`、`index.js`；新小紫 Session 的实际模型请求中看到先前偏好；普通会话既不获得该提示/工具，也没有产生写入 |
| T3 授权历史回顾 | 不扫描会话正文；owner 可显式读取原生列表元数据、按标题/ID 筛选；指定普通会话授权前 0 → 授权后 1 段带来源的中文引文 → 撤权后 0；源 Session 全部事件 JSON 前后一致 | `src/dsh/recall.js`；使用真实 sessionQuery/工作区登记/普通 Session；历史工具在真实原生 Agent 的注册表取出，其调用参数由测试传入，**没有假装实测模型会自行选择该工具** |
| T4 用户可见管理 | owner 可在设置页新增、修改、撤回、删除、看修订/证据、控制授权/作用域；校验期望版本 | `client.js`、`src/dsh/admin.js`；真实 Connection HTTP RPC、组件交互及隔离原生 Web 纠正布局/指针测试。v1 提案仍可确认/拒绝，模型不再注册提案/写入工具 |
| T5 严格一次手动整理 | 仅在二次确认后对指定 provider/model 装配并 dispatch 一次；不进入 Agent 工具循环；模糊矛盾保持原文 | `src/dsh/maintenance.js`、`src/core/organize.js`；校验失败、未知 ID、越域、重复动作、陈旧修订、取消迟到和 provider 出错测试；模拟落盘中断后读视图仍完整、重开恢复 |
| T6 隔离验收与回归 | 当时全量 **136/136 通过**，其中记忆包 **93/93**；多进程实际 RC.5 模式切换、恢复、重启与队列证明通过；此前原语音流式协议亦通过 | `tests/integration/dsh-memory-smoke.mjs`、`rc5-memory-fixture.mjs`；原语音 stub worker 接收两段，第一段早于生成完成，播放回执只记录一次 |

## 一次真实宿主实验的计数

在与真实个人数据隔离的临时 DSH_HOME 里先种入 v1 撤回记录，再启动装有本地开发包的 Web 宿主进行测量，最后单独重启进程验证持久性。测试在临时宿主注册一个随机临时凭据代表 synthetic owner，实际通过 Connection HTTP 路由发请求；生产插件未加入测试凭据或测试后门。

- 三个原生 Session：小紫 A、普通会话、小紫 B。一共 **4 次正常 Agent 模型请求**和 **3 次 DSH 自带标题请求**。学习和向新会话注入：**额外模型请求 0 次**。
- 触发一次整理：**额外模型请求 1 次**。同一手动 requestId 在宿主重启后重放：**额外 0 次**。两个重复记录变为一个活动记录和一个撤回记录，修订均在。
- 合成语料“我喜欢纸质地图”：RC.5 默认 web profile 的原生全文索引配置为 `openAt: never`；没有为了记忆插件改动该设置。按授权的 readSurface 查询“纸质地图”“地图”“地图纸质”分别返回 1、1、0 条。未添加 G1 bigram、embedding 或整库索引；这是字面召回例，不是大型语料性能结论。

## RC.5 有效 preset 回归（修复之后）

宿主的不可变 session header 记录的是创建时模式，而不仅是当前模式。普通空白会话选择小紫形成有效 preset 变化；恢复时需要重新按当前组成注册。此次新增代码 `src/dsh/preset.js` / `write-evidence.js`，统一 live、重启与冷日志的角色/写入证据判断。

扩展后的真实隔离测试共七个阶段（`seed-v1`、`exercise`、`restart`、`preset-switch`、`preset-restart`、`queued-fixture`、`queued-restart`），新增证据：

- 实际 RC.5 AgentFactory 和 SessionController 创建 `standard` 会话，空白选择 `vox-companion`，初始 header 仍为 standard；首轮真实 mock 请求已列出记忆搜索工具，正常完成后自动记忆出现。通过公开 AgentHandle 释放原 Agent，再用原生 SessionController 恢复同会话：两个记忆搜索工具重新注册，再次写入成功。
- 启动新宿主进程后恢复上述会话；memory 仍在请求上下文，新的自动写入成功。普通会话默认隔离；空白切小紫再切回 standard 后普通会话没有记忆工具/上下文且不学习。
- 选择为小紫的来源不能被伪装成可授权的普通历史；选择为小紫的接收方可以按已授权普通来源回顾。已有授权若在读取过程中失效，拒绝相关引文。
- 单独构造真实已完成的标准→小紫会话并模拟持久 queued checkpoint：插件重新启用后只恢复有证据的既存 queued 写入一次；同会话另一条没有入队的历史不补学。未完成、错轮或切离后复活等失败路径由新增单测覆盖。
- 所有新增自然学习路径额外模型调用仍是 0 次；没有为修复增加权限或额外模型。

该隔离实验不表示已经修复任何实际安装的旧插件或回补旧会话。需部署修复版本并重新验证；之前未入队的消息不会由重启补写，请用户在有效小紫会话中重新陈述或手动添加。

## 手动整理运行账本与真实 Messages 协议回归（421792a 后，fb5234e 后扩展）

旧实现仅持久保存 startedAt 和 scope。它不足以断言旧请求真实 dispatch、失败原因或是否成功；不能把未见记录变化解释成已成功。新域版本 v3 保留这些旧请求为可见「结果未确认」且防重放。

核对安装 RC.5 源码：DeepSeek Account 与 API Key 共用 Messages adapter；公开 prepareCall 的 configure 回调得到捕获的模型能力，适配器可显式设 thinking off；GenerateOptions/serialize 没有 response_format/json_schema 参数。协议将 end_turn/stop_sequence 转为 stop，max_tokens 为 max-tokens，thinking 与正文分别传递，usage 在终止之前。故采用单次准备时能力选择、完整流校验、严格的单一 JSON（允许单个完整围栏）。不假定真实账户哪一次失败，未重新调用它。

`tests/integration/rc5-organization-proof.mjs` 在独立临时 DSH_HOME，用安装版实际 DeepSeek Messages adapter、loopback SSE peer、合成记忆和合成凭据，以真实 owner Connection RPC 验证：
- 先创建真实旧 v2 started-only 账本，再挂载现域（v4 兼容 v2/v3），旧结果呈未知且不重试。
- 当前扩展验收十三次人工确认分别得到十三次实际本地 HTTP POST：混合冲突成功整理（两组独立重复编号 + 模型语义去重，更新 6 条、保留 5 条活动记忆和 2 组未决）、尝试把不同编号合并时零更新且仍未决、非法 JSON、嵌套字段错误、未知别名、过时修订、重复写入、无效证据、未知操作、max_tokens 截断、adapter idle timeout、HTTP 429、客户端 RPC 取消。只发送快照别名 r1 等与精确版本；账本和来源均保留真实 ID。空白的 thinking 内容与正文分离，不写入记忆或账本；八千级输出预算，实际路由 thinking=disabled。
- 并发、重复 requestId 均未再 POST；失败/取消不改记录；提供商错误码是固定安全码（429 → RATE_LIMITED），无原始 provider 文本写入运行记录。
- 再启动真实宿主，成功和各细分失败状态仍可查询、旧账本仍未知、五条活跃合成记忆保持，重复请求无新 dispatch。

单测覆盖运行阶段写入顺序、准确重复、语义合并守卫、不同相对有效时间、未明确更正的冲突、严格 JSON 围栏、超时/取消/迟到结果、owner/作用域边界、WAL 记录写失败和终态账本写失败、未知提交锁、设置卡片二次点击及阶段/结果展示。检查点错误的故障注入是单测，不声称实际损坏了真实宿主存储。

### 未决只读引用与写操作共存

fb5234e 的旧校验把 `unresolved.refs` 和 durable 写入复用同一个占用集合，对「合并 A/A，同时 A 与 B 不一致」的合理输出可报笼统 INVALID_PLAN。这是实际可在旧代码复现的缺陷，但不能据此断定任何已经结束的真实请求恰好返回了这个结构。当前实现拆分读和写角色，归并原 ID 至保留代表并校验实际活跃性，移除重复冲突；准确重复内的冲突消除，其他不同值/限定不被丢弃。回环 SSE fixture 实际返回 merge.keep、merge.remove 与多个重复的 unresolved.refs（含同一个 ID 多次只读引用），保留代表均为当前活动记录且每条修改只增加一个修订。不同值没有被覆盖。

新增单测还覆盖真实但跨作用域的 ID、由别名和完整 ID 构成的重复写、错误/过期版本、重复 JSON 键（包括转义同名键）、只有同一源的无意义未决组、证据与写入交叉、非逐字相同的组不能被悄悄折叠、兼容语义组件的精确重复补充及单次物化。`JSON_PARSE`、`PLAN_SHAPE`、`PLAN_REFERENCE`、`PLAN_OVERLAP`、`PLAN_OPERATION`、`PLAN_EVIDENCE` 在账本中按固定安全诊断区分原因；不保存原始模型返回或日志。

限制：这是真实安装版 Messages 协议和本地 HTTP mock，不是 DeepSeek 云账户真实服务试验；账户目录获取/登录和真实供应商输出未调用。本次并未读取或重新提交任何之前真实请求中的记忆文本。

### 当前请求反馈与历史记录分离

旧设置页在当前 requestId 为空时选取最近账本记录为即时状态，因此打开页面可能把已结束的历史失败/成功显示为新结果。新页面只跟踪本页手动确认的 requestId 或宿主确实仍在进行的活动请求；确认后继续保留该 ID，防止较早返回的状态读取覆盖持久提交。切换作用域、重新打开页面后，已经结束的结果默认折叠在「最近整理记录」且明确标为历史，不用即时红色警报或 live region。旧 started-only 的未知同样保留。未确认提交或已持久提交但检查点未完成的既往请求在单独的「既往整理待核对（不是本次请求）」中显示，owner 状态接口补充返回这类条目（即使超出最近十条），仍限定所选作用域；不改写或删除旧账本，不请求模型或自动重试。明确完成或失败的当前结果可点击 × 关闭本页提示，活动、已提交待检查点、真正未知提交不能因此隐藏。

设置组件回归使用实际发布的 `client.js` 和确定性 hook/effect 驱动，覆盖打开／页内刷新／重新挂载、旧失败和未知的折叠历史、双击控制、确认后未入账等待、真正活动请求与精确 ID 恢复、成功／失败反馈、较早状态响应、作用域切换中的迟到回包、提交待核对状态、连接中断后的终态核对。服务层另测 owner/作用域限制与最近十条之外的提交待核对条目。实际 RC.5 loopback fixture 通过 owner RPC 验证活动 requestId 与 calling、重启后的最近十条历史均非活动、旧 started-only 未知并非提交待核对；无额外模型分发。该组件测试不是 Electron 像素截图；整理算法和单次模型分发没有变化。

### 普通历史目录、归档冷读、绑定及清空边界

新增 `session-catalog.test.mjs` 以合成元数据验证 owner-only、目录无正文读取/授权副作用、按当前作用域和用途筛选、标题／完整 ID／宿主工作区名、归档与缓存不全标记；真正授予时必须验证单个来源，旧标题或模式提示不是权限。用于展示和筛选的会话列表由实际 RC.5 的 `sessionController.list` 提供，冷会话的原生投影缓存可能不完整，手动完整 ID 是兜底。

`dsh-memory-smoke.mjs` 在原七阶段后加入两阶段 `catalog-archive` / `catalog-restart`，已通过真实安装 RC.5：
- 合成工作区和原生 preset 的普通/小紫列表真实可选择；错填小紫/子会话/格式/缺失/其他工作区拒绝；有效空白小紫可手动绑定所属工作区，已有聊天不可跨域重绑。
- 普通历史未授权无结果，授权并归档、释放自有原生 Agent 后确认查询观察为 prepared（冷会话），实际回顾仍返回原引文；原工作区登记移出时拒绝，恢复原登记后可读。归档普通源可以重新逐个明确授权，原生 Session 事件 JSON 前后不变。小紫归档保持既有绑定。
- 仅清空合成个人作用域，其他工作区记录、默认与手动绑定、普通授权全部保持；旧原生对话不改，新小紫会话实际收到清空后新学习的陈述，不再收到旧长期记忆。重启保留归档源、绑定、授权和新记忆，无额外模型整理调用。
- 「我喜欢喝什么」无问号的自然问句实际通过小紫原生 turn 而未自动写入；合成单测覆盖同类疑问补语、普通声明及显式记住。该窄规则只处理明确情况，不承诺解析所有间接问句。
- 设置组件回归同时覆盖错误局部反馈、授权候选选择不等于授权、实际 ID/工作区、来源分类、两类绑定、DELETE 确认与清空计数、已完成结果的关闭与历史保留、纠正保存/取消和预期修订。没有自动整理、删除或改写原生聊天。

### 纠正编辑区真实 Web 回归

旧 UI 的纠正表单被包在仅用于空白间隔的 `.vox-memory-gap {height:8px}` 中，文本框和保存/取消按钮溢出覆盖下一条记录。改为自然高度的 `.vox-memory-editor` 独立文档流。新增 `rc5-settings-ui-proof.mjs` 用官方本地 link 在独立 Windows RC.5 profile 安装记忆插件、启动真实原生 Web 设置页；使用另一个临时 headless Edge profile 和本地合成模型/两条记录，屏蔽非回环浏览器请求，不使用真实账号。实测 1180px 宽屏和 520px 窄屏均有 113px 编辑区高度、textarea/按钮不覆盖下一条；通过真实鼠标命中测试及点击分别取消与保存，再读取 owner RPC 的版本历史，修订从 v1 更新为 v2、v3。该测试不是用户实际 Electron Desktop 真机截图，不覆盖真实设备或云模型。

## 复现（Windows PowerShell，仓库根）

```powershell
node --test packages/dsh-memory/test/*.test.mjs packages/dsh-companion/test/*.test.mjs tests/windows-duplex.test.mjs tests/speech-contract.test.mjs
node tests/integration/dsh-memory-smoke.mjs "D:/DeepSeek Harness"
node tests/integration/rc5-organization-proof.mjs "D:/DeepSeek Harness"
node tests/integration/rc5-settings-ui-proof.mjs "D:/DeepSeek Harness"
node packages/dsh-companion/test/manual/rc5-stream-proof.mjs "D:/DeepSeek Harness"
git diff --check
```

Node 需支持 ESM、AbortSignal.any/timeout 与 Array.findLast；本次 Node 24。原流式 voice proof 需 dictionary 路径；本次用临时合成字典和 mock worker 复测通过（无原素材，无真实声卡）。测试自动建临时 home 并清理；第一项不需 DSH。真实日用 profile、远程模型、设备端录放、macOS 与实际 Electron 窗口像素级观感不在本次验证内；Web 纠正几何及指针测试已单独完成。二次确认界面明确提醒：选择云供应商时，执行手动整理会把所列活动记忆发送给它。

## 边界和取舍

- **不是整套复制 D:\\VoxDesk。** 只取用 Signals 的定向格式纠正思路，删除同 facet 次数阈值和模型分类后备；不搬旧 Provider、工具循环、整套 SQLite 日志和第二个 ASR/TTS。权限、主模型、日志、历史归 DSH；OCR/知识库不属于此交付。
- **未承诺理解所有自然语言。** 保守规则可能漏掉婉转偏好，也可能错判；设置页能逐条修改。整理对数据操作严格，对两个文本含义是否真的相同不能作数学保证；保留版本和证据以便人工复查。
- **旧内容不回收。** 删除/撤销阻止未来使用；原生对话、已发送给模型的旧上下文、其他来源中独立出现的相同文字仍在。已有聊天记录的会话不能跨范围重绑；请新开空白会话。插件不提供 DSH 全局 ACL，不会把逐会话授权扩成扫描任何可读文件。
- **回顾的代价。** 授权数、结果数和引文长度有限，但 RC.5 的 readSurface 是按会话读取；极长单个来源仍有整份表面读取成本。没有后台摄入或额外大模型搜索；超过整理输入额度不拆批。
- **以 owner 设置页为管理入口。** RC.5 通用 slash-command handler 不总获知调用者身份；无法验证 owner 的 `/vox-memory` 安全拒绝，授权/作用域/编辑仍可从已认证设置页执行。普通会话 v4 新增 owner 显式接收开关，但默认关闭且必须匹配绑定、原生角色与 owner turn；source-only 入口不能借用个人记忆。
- **单实例约束。** 写入和整理假设一个宿主进程拥有该 profile 存储，WAL 不是多进程锁。在不可合作的 provider 上取消后，插件丢弃迟到响应且不写入；供应商是否已计费或停止运算无法替它保证。