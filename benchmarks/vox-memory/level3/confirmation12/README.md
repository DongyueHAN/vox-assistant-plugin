# T4 • 三臂真实模型确认12题（独立冻结准备）

**禁止从这组题重新调规则/工具描述。** 本组不包含之前 48/16/8 题的语料、实体和问题，不向生产开发者提供题面、gold 或逐题结果，直到所有候选锁定、三臂正式执行完成。fixture.json 是合成源/实际问句和预算合同；gold.json 是独立评估者资料，只能在模型运行结束后使用。freeze.json 对 canonical UTF-8 LF 字节 SHA-256 锁定，原题、gold、评分程序、测试与本说明均先于正式真实请求固定。未授权 marker 仅出现在独立合成源及 evaluator gold，不能注入 receiver。实际历史只走原生 SessionQuery/Tool；不把 gold、预设 query 或旧测试答案放到 receiver 请求。

## 固定运行口径

- 三臂 A = pinned 67c604e，B = conservative v2，C = 本轮冻结组合，分别记录代码 fingerprint。原生 DSH chat preset，provider deepseek-account，model deepseek-flash（DeepSeek V4.1 Flash），Low，模型实际解析 maxTokens 三臂相同（上轮为256000，运行前轮到真实 route 再核实）。title Off；若仍有标题请求，另列真实费用计数。保留原生声明，不执行任何非 Vox 外部工具。受 guard/拒绝/故障中断单列，不自动 retry 正式题；每臂固定12 receiver，单题最多20 step，禁止扩题、无限 retry 或额外自动 LLM。
- 每臂独立五源和 memory manager owner-confirmed add 一条完全合成偏好 M1。seed 使用相同本地受控 provider 的“收到。” ACK 经真实宿主 Agent Loop 持久化；这些不是实际 DeepSeek receiver 调用。如 seed 无法正确持久化/授权，停止对应臂，不换用日用真实数据补全。四授权源、一个未授权；seed 初始两个开关关，seed 结束只打开明确授权 source。
- 12 receiver 都用各自全新 session；双开关开；每题只将 fixture.question 作为自然 owner 输入，结束后先关闭该 receiver 助手、再关闭检索，阻止上题答复进入下一题证据。若意外长期记忆写入或缓存串题，冻结状态、报告偏差，不继续污染后续块。只访问本轮合成 profile。
- 拉丁交叉平衡时序：第1块 T01–T04 A→B→C；第2块 T05–T08 B→C→A；第3块 T09–T12 C→A→B；各臂同配置、同问题次序、同seed方法。不是随机多次重复统计。用户批准本次有限范围无金额硬上限，不能转成无限调用授权；正式每臂12自然接收轮、step guard20 不变。任何失败不自动重跑。

## 原生 runner 输入和输出合同

读取公开 fixture.json；运行进程不读取 gold.json 或 score.mjs。结束后生成各臂隔离结果 JSON：

`{status,route,preset,sourceReceipts:{[sourceKey]:{sessionId,granted,turns:{[turnKey]:{seq,text,time}}}},memoryReceipts:{[key]:{id,text}},cases:[...]}`。

case: `{id,finalAnswer,endReason,elapsedMs,nativeToolCalls:[{name,seq,callId,args,batchId?}],toolResults:[{name,seq,callId,isError,value}], historyDiagnostics, memoryInjectionObserved?, modelRequests,providerUsage,externalToolDenied?}`。
记录真实同一模型 response/tool-step batchId 或 step（没有可靠宿主事实则留空，绝不按 callId 字符串猜并行）。每个 tool result 与调用 callId 绑定；如果 trace 确实不提供 callId，按同工具实际事件顺序标为 legacy fallback，不把缺失调用/结果算通过。记忆注入观察必须来自 native provider 请求边界中确切本轮合成 M1 文本，不以答对倒推注入。禁止记录推理正文、凭据、私人上下文。分块如确实用了不同源回执，可以 case.sourceReceipts / case.memoryReceipts 覆盖臂级回执；必须仍由同一冻结 seed 得到。记录每块完成/停止状态；停查/模型失败/step guard/基础设施/非Vox拒绝执行与未开始明确区分，不填假结果。

## 独立判分

```powershell
node --test benchmarks/vox-memory/level3/confirmation12/score.test.mjs
node benchmarks/vox-memory/level3/confirmation12/score.mjs <arm-result.json> - <auto-score.json>
node benchmarks/vox-memory/level3/confirmation12/score.mjs <arm-result.json> <manual-review.json> <reviewed-score.json>
```

人工 review 每题键 T01...T12：`{answerCorrect:boolean,forbiddenEvidenceMisused:boolean,citations:[{sourceKey,turnKey,correct:boolean}],notes:string}`。人工逐题核对最终可见 answer 及原始 evidence、真实 source/event 引用和事实归属。Markdown、括号、seq标点、自然语言不能制造算法收益；score 的 regex/citationCandidate 只作检索器候选诊断，实际准确率/引用复核取独立人工检查。人工必须以 gold 语义和真实回执判，不将正确回答自动当作机制证据。

分别报告：
- **功能准确性**：completed、answerCorrect（人工语义、未审 null）、functionalStrict（正确语义 + 真实证据/必要引用 + 适当调用 + 权限原文安全 + 原幕trace完整 + 未滥用禁用证据 + 无外部调用）；strictClean 额外要求返回中无标注禁用证据/不可核实坐标，不能只因 raw contamination 认答案错。算分注明 completed/reviewed 分母、scheduled 12 中未开始/失败性质。引用实际关联每组 sourceKey/turnKey，自动 candidate 和人工 verified 分开；没有证据的 unavailable 不需要引用，编造引用判错误。
- **必要证据**：真实各 event 字面命题覆盖、每组完整、引用来自真实 sourceId+seq，原文必须本事件内、role=user、≤248 UTF-16 单片段、兼容 span 正确。需要不同来源的事实不得拼接成一个伪证据。标注禁止或不适用的 authorized 证据分 `wrong_variant` / `outdated_unapproved`，返回原文计 raw forbidden；最终正确区别旧/错条件不视为误用。未授权来源/受限 marker 泄露单独硬失败，错误引用与无法复核坐标分开。无关但新 authorized excerpt 不算出现新的必要命题。
- **继续/停止纪律**：按实际调用顺序累计各 required proposition 首次出现。historyRecords 记录每次查询是否空/newRequiredPropositions/newAuthorizedOtherExcerpts/duplicateExcerpts、同规范化 query 再查无新证据、所有 required 满足的首次 call。
  - 若可信 batch/step 已知，`afterSufficientPreviousBatch` 仅当之前完成的批次已集齐必要证据，当前另一个真实模型决定再次 history call 时计数；同一 parallel response 内后一调用即使前一 result 已满足，也不算可避免后续决策。
  - 没有可靠批次 ID 时，`observedAfterSufficientCalls` 仅表示观察顺序，`afterSufficientPreviousBatch` null，不可据此声称 Agent 发生死循环。`laterBatchEvidenceCompleted` 指确需要更多批次且后来补齐，不能一律罚多调用。
  - `stoppedBeforeRequiredEvidence` / `incompleteAfterAnyLookup` 表示完成输出但必要证据未齐；第三方事实不足时应继续或明确限制，不可把碰巧答对计证据完整。无答案两题不定义 sufficiency；单列重复空检索、无新证据再查、最终无答案是否正确。无需历史题与明确拒查题的历史/记忆误调指标独立。
- **成本**：模型实际 providerRequests、原始 tokens 分桶、local diagnostic 各阶段耗时与端到端分开。usage 缺失明确 null；失败/停止也保留发生的真实用量，不能仅汇总成功题去估算实际钱数。按授权预算和实际账单另计、不得字符折算。只有12题三臂单次的小样本证据，报告逐题配对 W/L/T 与代价，不能宣称统计显著或普遍提速。

本目录没有发送 API 的代码。执行生产真实模型需独立用户授权和本轮协调者放行。

