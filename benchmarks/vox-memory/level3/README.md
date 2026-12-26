# Level 3：真实模型（本轮未运行）

当前目录没有调用模型的代码。受控本地 provider 可以证明 DSH 声明、捕获、派发和返回工具结果，但不能证明真实模型会在恰当时机调用工具、给出正确答案或花多少钱。

放行条件：

1. 用户确认具体 provider、模型 ID（DeepSeek 4.1 只是系列名）、推理设置、计费来源、币种和本次硬上限。凭据只由用户在隔离宿主侧配置，不写入仓库、试题、报告和日志。
2. 先用 **8 道留出风格但不是正式 48 的合成题**做预算试跑。两臂的 preset、provider、推理档位、来源授权、输出上限都固定；不把金标、预设查询、可接受答案塞进被测原生 Agent。检查 standard、native chat、小紫入口的兼容性时分别报告，不把三个模式当作算法臂。无法确保隔离、计费或预算上限就停。
3. 记录任务触发、原生声明与实际派发、证据引用是否完整、最终回答、拒答/误拒；记录真实 provider/宿主指标。调用本地工具的耗时、端到端时延与 provider usage 分开。没有公布 reasoning token 计数时记为 unknown，不保存 reasoning 文本；不要把 DSH 界面聚合数当作 provider 账单。
4. 用试跑的实际请求和（如有）实际账单估算 48 题 × 两臂的规模；估算不是上限，试跑许可不等于正式批量许可。停下确认后才开始 48 题。

## 离线核算

`node benchmarks/vox-memory/level3/pilot-budget.mjs <counts.jsonl>`。输入是用户授权试跑后**预先脱敏**的计数账本，不接收请求正文、工具参数、回复、原生会话 ID、凭据或 header。每个**实际 provider 请求**一行；重试采用不同的本地匿名请求 ID。字段：`caseId,requestId,provider,model,preset,effort`，和可选 `inputTokens,cachedInputTokens,uncachedInputTokens,outputTokens,reasoningTokens,totalTokens,billed,currency`。仅填写有真实来源的计数；若模型未公开档位，填固定标签 `not-exposed`。实际金额不可得就留空；不把字符数、推理时间或模拟响应折算成钱。

若任一请求缺某项，整批该项总计为 `null`，另报有该项的请求数。脚本按单一配置与单币种检查，会拒绝重复请求 ID、上下文/正文列与矛盾的输入 token 分桶。只有恰好 8 个 case 才输出一个**假设两个正式臂平均成本与本次试跑相同**的线性估算；没有实际结算金额就不给出金额。它不负责发请求或代替预算控制器。

`node --test benchmarks/vox-memory/level3/pilot-budget.test.mjs` 只跑合成计数测试。