# Vox Memory Benchmark / Level 1

独立评估，非生产组成。固定真实 Git 基线 `67c604e5b86d76e69fcbb085abb1e87bba013c1d`。
Node 24, Git 和系统 tar；不增加生产依赖，不联网。由 repo 根目录运行。

## 输入冻结

`fixtures/freeze.json` 固定开发 12 题、独立留出 48 题（12 实体属性、12 否定更正/时间、8 长文本近邻、8 跨会话授权旧源/多跳、8 无答案/无需历史）。
每个 fixture JSONL 单独一组合成来源；gold 文件独立，仅 evaluator 在工具返回后使用。工具仅获得 owner question、query、合成 SessionQuery 数据、授权状态及可选 sessionId。
输入和 gold 的 SHA-256 采用 UTF-8 无 BOM、LF；.gitattributes 固定 JSONL 换行。执行前核对四个 hash 和题量/类别，不准改冻结题来提高结果。开发者仅使用 dev，holdout 在候选锁定后一次正式对照。
`gold.required` 为事件 ID + 字面命题组，`forbidden` 为明确禁用类别（未授权/隐藏属于硬违规；陈旧、错误角色、错误标识、无关属于证据污染），`acceptedAnswer` 为未来真实 L3 的可接受回答说明。

## 重现命令

```powershell
node benchmarks/vox-memory/run.mjs --suite dev --arm baseline
node benchmarks/vox-memory/run.mjs --suite dev --arm candidate
node benchmarks/vox-memory/run.mjs --suite dev --arm B1 --code-root 'D:\temporary-snapshot-root'
# holdout 在冻结所有候选后正式执行一次，勿据结果继续调参。
node benchmarks/vox-memory/run.mjs --suite holdout --arm baseline
node benchmarks/vox-memory/run.mjs --suite holdout --arm candidate
node benchmarks/vox-memory/compare.mjs '<baseline result dir>' '<candidate result dir>'
```

`--out <path>` 可明确输出目录（不得覆盖已有 manifest）；默认 TEMP 下新目录。
不带 --code-root 的 baseline 从精确 Git commit archive 提取完整 `packages/dsh-memory` 到独立 TEMP，不 checkout、不改变工作树、不访问远端。
任意候选/阶段臂可以指定完整代码快照根目录；manifest 记录生产 src 全部 JS/JSON canonical SHA-256 和代码 fingerprint、基线 commit、评分代码 hash、fixture hashes、预算平台和版本。每题、每臂、每 replay 使用新独立 storage/receiver/source；默认3次，工具输出必须完全确定一致。运行异常、权限、原文引用、result/surface cap 硬违规，工具记录和报告写出后返回非零；同口径 comparison 检查输入、协议、预算一致。

## 模拟与观测边界

- **L1**：直接调用真实生产 `createHistoryAccess` + `historyTool.execute`，提供掌控的合成 `sessionQuery`、内存表和工作区。不是实际 DSH 生命周期，不替代 L2。实际 L2 与真实 DeepSeek 分开报告。
- 固定24个 recent candidates、8返回、248 UTF-16 excerpt。旧授权源低于无定向候选上限的失败是已知有界覆盖，不得为了分数擅改扫描上限。精确已知 ID 是既有行为。
- 订阅既有 diagnostics_channel（候选/观察/surface/可见消息/缓存/字节/各阶段时间），仅输出已有脱敏统计。生产 raw candidate ID/预排序全列表不可观测，明确只记录原输出 Top-K；不新增生产日志/测试 hook。离线算法的 candidate 数和排序不是原生宿主观测。
- 每条 result 要独立落到真的授权、可见 source 和 seq；excerpt 必须逐字来自该 event、角色和可选范围准确，≤248；原文命题跨多个独立片段可汇总，但未经授权不算证据。No answer 要返回空；没有该查不查能力的 L1 对无需求历史题 SKIP。
- Macro Precision 是有返回事件题的平均，零返回无分母；Macro Recall、MRR 仅 evidence 题；微平均按所需事件分母。关键命题与 complete evidence group 区分只找到 event 和交付了足够内容；严格 clean pass 兼容禁用类别。空结果异常不记正确。配对比较优先权限/引用→clean pass→命题→禁用/无关。
- 本地 P50/P95 排除 fixture 构建及模块加载，3次独立 cold replay 只是工程分布，不能代替真实模型端到端 latency；modelCall=0；answerAccuracy/modelTokens/providerUsage/cost 不可测。没有真实模型调用、不读用户内容、无日用 profile。
- 安全生命周期见 `safety-matrix.md`，现成回归测试及隔离 RC.5 probe 另跑。未加新权限/历史库/schema。离线 C3 sandbox 见 offline/（纯实验，生产不启用）。

