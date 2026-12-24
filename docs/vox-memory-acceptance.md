# 小紫记忆 v3｜本地交付与验收

基线：Windows，feature/plugin 初版起点 `067e833`，有效 preset 修复起点 `6d74653`；DeepSeek Harness 安装版 0.3.0-rc.5。下列复验均使用合成记录，未调用云端模型、打开麦克风、修改日用 DSH profile 或打包发布。

## 做到了什么

| 任务 | 可验收结果 | 实现 / 证据 |
| --- | --- | --- |
| T1 写入契约和数据兼容 | 时间、来源、证据、修订、状态、幂等键、成功 turn 才写；旧数据仍可读 | [写入契约](spec/memory-write-contract.md)；`src/dsh/schema.js`、`src/core/engine.js`；真实宿主先创建 v1 数据，再启动 v2，重启后旧记录、合并修订均保留 |
| T2 自动学习 | 一次直接陈述就能晋升；保留后续明确格式偏好，拒绝典型疑问/引语/临时语句；无重复计数或自动 LLM | `src/dsh/learn.js`、`index.js`；新小紫 Session 的实际模型请求中看到先前偏好；普通会话既不获得该提示/工具，也没有产生写入 |
| T3 授权历史回顾 | 不扫描会话目录；指定普通会话授权前 0 → 授权后 1 段带来源的中文引文 → 撤权后 0；源 Session 全部事件 JSON 前后一致 | `src/dsh/recall.js`；使用真实 sessionQuery/工作区登记/普通 Session；历史工具在真实原生 Agent 的注册表取出，其调用参数由测试传入，**没有假装实测模型会自行选择该工具** |
| T4 用户可见管理 | owner 可在设置页新增、修改、撤回、删除、看修订/证据、控制授权/作用域；校验期望版本 | `client.js`、`src/dsh/admin.js`；真实 Connection HTTP RPC，加前端组件交互测试（非视觉/像素验收）。v1 提案仍可确认/拒绝，模型不再注册提案/写入工具 |
| T5 严格一次手动整理 | 仅在二次确认后对指定 provider/model 装配并 dispatch 一次；不进入 Agent 工具循环；模糊矛盾保持原文 | `src/dsh/maintenance.js`、`src/core/organize.js`；校验失败、未知 ID、越域、重复动作、陈旧修订、取消迟到和 provider 出错测试；模拟落盘中断后读视图仍完整、重开恢复 |
| T6 隔离验收与回归 | 当前全量 **136/136 通过**，其中记忆包 **93/93**；多进程实际 RC.5 模式切换、恢复、重启与队列证明通过；此前原语音流式协议亦通过 | `tests/integration/dsh-memory-smoke.mjs`、`rc5-memory-fixture.mjs`；原语音 stub worker 接收两段，第一段早于生成完成，播放回执只记录一次 |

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
- 先创建 v2 started-only 账本，再挂载 v3，旧结果呈未知且不重试。
- 当前扩展验收十三次人工确认分别得到十三次实际本地 HTTP POST：混合冲突成功整理（两组独立重复编号 + 模型语义去重，更新 6 条、保留 5 条活动记忆和 2 组未决）、尝试把不同编号合并时零更新且仍未决、非法 JSON、嵌套字段错误、未知别名、过时修订、重复写入、无效证据、未知操作、max_tokens 截断、adapter idle timeout、HTTP 429、客户端 RPC 取消。只发送快照别名 r1 等与精确版本；账本和来源均保留真实 ID。空白的 thinking 内容与正文分离，不写入记忆或账本；八千级输出预算，实际路由 thinking=disabled。
- 并发、重复 requestId 均未再 POST；失败/取消不改记录；提供商错误码是固定安全码（429 → RATE_LIMITED），无原始 provider 文本写入运行记录。
- 再启动真实宿主，成功和各细分失败状态仍可查询、旧账本仍未知、五条活跃合成记忆保持，重复请求无新 dispatch。

单测覆盖运行阶段写入顺序、准确重复、语义合并守卫、不同相对有效时间、未明确更正的冲突、严格 JSON 围栏、超时/取消/迟到结果、owner/作用域边界、WAL 记录写失败和终态账本写失败、未知提交锁、设置卡片二次点击及阶段/结果展示。检查点错误的故障注入是单测，不声称实际损坏了真实宿主存储。

### 未决只读引用与写操作共存

fb5234e 的旧校验把 `unresolved.refs` 和 durable 写入复用同一个占用集合，对「合并 A/A，同时 A 与 B 不一致」的合理输出可报笼统 INVALID_PLAN。这是实际可在旧代码复现的缺陷，但不能据此断定任何已经结束的真实请求恰好返回了这个结构。当前实现拆分读和写角色，归并原 ID 至保留代表并校验实际活跃性，移除重复冲突；准确重复内的冲突消除，其他不同值/限定不被丢弃。回环 SSE fixture 实际返回 merge.keep、merge.remove 与多个重复的 unresolved.refs（含同一个 ID 多次只读引用），保留代表均为当前活动记录且每条修改只增加一个修订。不同值没有被覆盖。

新增单测还覆盖真实但跨作用域的 ID、由别名和完整 ID 构成的重复写、错误/过期版本、重复 JSON 键（包括转义同名键）、只有同一源的无意义未决组、证据与写入交叉、非逐字相同的组不能被悄悄折叠、兼容语义组件的精确重复补充及单次物化。`JSON_PARSE`、`PLAN_SHAPE`、`PLAN_REFERENCE`、`PLAN_OVERLAP`、`PLAN_OPERATION`、`PLAN_EVIDENCE` 在账本中按固定安全诊断区分原因；不保存原始模型返回或日志。

限制：这是真实安装版 Messages 协议和本地 HTTP mock，不是 DeepSeek 云账户真实服务试验；账户目录获取/登录和真实供应商输出未调用。本次并未读取或重新提交任何之前真实请求中的记忆文本。

## 复现（Windows PowerShell，仓库根）

```powershell
node --test packages/dsh-memory/test/*.test.mjs packages/dsh-companion/test/*.test.mjs tests/windows-duplex.test.mjs tests/speech-contract.test.mjs
node tests/integration/dsh-memory-smoke.mjs "D:/DeepSeek Harness"
node tests/integration/rc5-organization-proof.mjs "D:/DeepSeek Harness"
node packages/dsh-companion/test/manual/rc5-stream-proof.mjs "D:/DeepSeek Harness"
git diff --check
```

Node 需支持 ESM、AbortSignal.any/timeout 与 Array.findLast；本次 Node 24。原流式 voice proof 需 dictionary 路径；本次用临时合成字典和 mock worker 复测通过（无原素材，无真实声卡）。测试自动建临时 home 并清理；第一项不需 DSH。真实 profile、远程模型、设备端录放、macOS 和前端像素级观感不在本次验证内。二次确认界面明确提醒：选择云供应商时，执行手动整理会把所列活动记忆发送给它。

## 边界和取舍

- **不是整套复制 D:\\VoxDesk。** 只取用 Signals 的定向格式纠正思路，删除同 facet 次数阈值和模型分类后备；不搬旧 Provider、工具循环、整套 SQLite 日志和第二个 ASR/TTS。权限、主模型、日志、历史归 DSH；OCR/知识库不属于此交付。
- **未承诺理解所有自然语言。** 保守规则可能漏掉婉转偏好，也可能错判；设置页能逐条修改。整理对数据操作严格，对两个文本含义是否真的相同不能作数学保证；保留版本和证据以便人工复查。
- **旧内容不回收。** 删除/撤销阻止未来使用；原生对话、已发送给模型的旧上下文、其他来源中独立出现的相同文字仍在。已有聊天记录的会话不能跨范围重绑；请新开空白会话。插件不提供 DSH 全局 ACL，不会把逐会话授权扩成扫描任何可读文件。
- **回顾的代价。** 授权数、结果数和引文长度有限，但 RC.5 的 readSurface 是按会话读取；极长单个来源仍有整份表面读取成本。没有后台摄入或额外大模型搜索；超过整理输入额度不拆批。
- **以 owner 设置页为管理入口。** RC.5 通用 slash-command handler 不总获知调用者身份；无法验证 owner 的 `/vox-memory` 安全拒绝，授权/作用域/编辑仍可从已认证设置页执行。没有通过普通会话借用个人记忆的快捷开关。
- **单实例约束。** 写入和整理假设一个宿主进程拥有该 profile 存储，WAL 不是多进程锁。在不可合作的 provider 上取消后，插件丢弃迟到响应且不写入；供应商是否已计费或停止运算无法替它保证。