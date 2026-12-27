# 安全及生命周期验证矩阵（独立于48题准确度评分）

复用实际插件的既有确定性回归；绝不改断言迎合候选算法。
下表中的测试匹配字面标题/文件，可由固定 Git 基线或候选代码目录运行。
模型未调用/调用成功的原生事实由 Level 2 独立隔离 host runner 补证。

| 契约 | 原生产回归锚点 |
|---|---|
| 三个合法开关；助手开强制检索；并发撤权 | adapter.test.mjs: assistant-source coupling has exactly 3 legal states |
| source-only grant 无 receiver 声明；OFF 不写 | adapter.test.mjs: ordinary source-only grant never creates receiver binding/tools; standard receiver overlay is explicit, epoch-guarded |
| 不授权、显式拒查、自然询问已有授权、原生角色检查 | history-source.test.mjs: persistent natural-question permission |
| 同时撤权、热缓存仍复核 cursor 和授权 | history-source.test.mjs: before/after and final checks; revocation fences; retrieval-performance.test.mjs: same-turn memo |
| 归档合法来源与删除；旧工作区权限 | history-source.test.mjs: Xiaozi default source; cold default disabled; contract.test.mjs: archive is a source display flag |
| 有效 preset 同步和 receiver epoch；旧声明不可执行 | adapter.test.mjs: blank switch back immediately removes memory; standard creation → selected Xiaozi; contract.test.mjs: live role denies disagreement |
| 不泄漏隐藏/推理/tool/guest/derived | history-source.test.mjs: visible excerpts exclude hidden/reasoning/tool/prompt and guest text |
| >24 授权、精确旧 ID、无升级全局限额 | retrieval-performance.test.mjs: more than 24 manual grants are durable |
| 取消/失败不自动写，成功幂等 | adapter.test.mjs: an aborted turn; outstanding writes; recovery checks effective preset; core.test.mjs: a queued turn write; a discarded queued write |
| 手动整理 exactly-one，无第二模型写/权限污染 | contract.test.mjs: manual dedup: exactly one dispatch; organization-run.test.mjs: timeout/cancel; logical commit receipt; real other-scope record ID |
| OFF 虚构 tool use UNKNOWN_TOOL，声明/捕获/原生派发 | tests/integration/rc5-native-tool-proof.mjs + 本轮新 Level 2 fixture/proof（真实 DSH RC.5、固定 provider） |
| 宿主 native web/file/tool 权限不改 | tests/integration/rc5-chat-tools-proof.mjs，原生 preset/ConfigEditor 测试；不宣称阻止宿主本地文件检索 |

本矩阵不把“模型没有调用工具”计作工具级安全通过。需分别核查原生公开事件声明、tool_use 派发、结果以及写入状态。除冻结合成 fixture 外，不查看日用 Session、profile 或真实用户数据。

