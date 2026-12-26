# T2/T3 合并实验候选与 T4 真实对照（本地提交）

本轮先保留独立 v2，再提交 T2+T3 实验候选。**未部署、未推送、未批准再次执行真实模型试验。** 日用版本仍应按发布决策另行选择。

| 版本 | 本地锚点 / 源码规范LF指纹 |
|---|---|
| A：日用旧基线 | `67c604e5b86d76e69fcbb085abb1e87bba013c1d` |
| B：v2，本地可重放提交 | `9cb7f11ba427d9ff14250f242387fe49c0bc4041`，`9a3a132f08430815a0bf176b35370e1f432342b007b524c8a8689eee54392710` |
| C：此实验组合 | 当前包含本说明的实验提交；规范LF源码+package.json 指纹 `f627cec1b338d0fee0ae104e27e53dddbb5d49596b6416c08ea63e0cff04caad` |

## 复现不触碰当前工作树

在已有锁定依赖的本仓库根目录运行：

```powershell
node benchmarks/vox-memory/level3/t2t3/prepare-local-arms.mjs
```

此命令只从本地Git对象导出三个源树到新临时目录，复用已安装的固定 zod，核查两个候选规范化源码指纹。若 HEAD 不是该实验提交，请给脚本明确的候选 commit ID（拒绝指纹不合版本）。输出 `manifest.json` 与三个目录。不 checkout 当前分支、不连网、不读账户。

- `experimental-v2-to-T2T3.patch`：v2→C 三份源码差异。补丁已在隔离v2实际应用并验证规范LF内容等同真实试跑快照。Windows Git可能转换文本换行，故不将换行形式变化计作算法变化。新增4组检索回归已进入包测试；原 .fixture 保留作为冻结证据。
- `build-arms.mjs`：历史消融工具，需要当时的 v2 工作目录和独立 T2-only/T3-only source snapshots；不是当前 C 的普通入口。若研究单因素消融，在离线 v2 目录配备该脚本和对应快照后再运行。最终 C 的三个版本可直接用 prepare-local-arms.mjs，无需还原旧临时路径。
- `../run-native-pilot.mjs` 是已完成的旧8题协议，candidate 指的是 **v2** 而非本次组合。旧试跑需要用 v2 提交的独立代码目录；不要给 C 重新贴旧结果标签。
- `../crossover/run.mjs` 是新12题真实对照的固定流程。默认 mock，用新独立未登录HOME，真实模式需另行授权并验证官方登录和锁定指纹。若仅重复验证，全量 test 和 offline eval 即可；不要自动发真实模型请求。
- `pilot-query-replay.mjs`（../../../vox-memory-dev/ 中）读之前已导出的两个**合成结果JSON**。它的 `--pilot-root` 是独立结果目录，需包含 `pilot-baseline-run/pilot-result.json` 与 `pilot-candidate-run/pilot-result.json`。可以从已交付的旧8题证据包复制到这样的目录；不将日用或官方认证HOME提供给它。v2、candidate-root参数用上面导出的独立源树。
- `blind-review.mjs`、`summarize-crossover.mjs`、`../confirmation12/score.mjs` 从既有合成结果完全离线重放人工或自动评分。实际结果完整ZIP已另交；不将账号文件、provider原始头、系统提示、私密推理或大结果日志纳入Git。

## 本轮结果

详细摘要见 `observed-summary.json`，原始证据另交。

- 固定20个旧真实检索查询：T2仅修复2次确定性地点问法漏检、其余18项不变；T3仅6个字符串，无增权、无schema/注册路径/Agent Loop或长期写入/注入改动。
- 实际12题×3臂，三臂匿名盲核语义12/12、必要引用10/10、命题18/18、无泄露或错误原文、无提前停查。真实普通模型流32→33→28；充分证据后新批次仍查13→9→4。真正全量token 51,164→53,712→47,133；接收题总耗时35.58→41.60→41.02s，P95 5.60→8.86→10.28s。
- 此次没有证明候选的端到端速度或货币费用更好；候选收益来自实际冗余和token下降，但输出及尾时延问题仍存在。保留候选并非宣称发布通过，后续若选择上线或新实验必须另行决定。