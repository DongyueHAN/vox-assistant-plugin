# C3 – 纯离线候选对照（非生产功能）

这个目录没有被生产插件 import。只读取同仓库 `fixtures` 中经过 A1 冻结的合成数据，通过 `git show 67c604e5b86d76e69fcbb085abb1e87bba013c1d:packages/dsh-memory/src/core/search.js` 加载原始严格匹配函数。没有个人数据、额外 LLM 调用、向量、云服务、新依赖、持久索引或权限机制。

## 一次运行

在仓库根目录 PowerShell：

```powershell
node --test benchmarks/vox-memory/offline/rankers.test.mjs
$out = Join-Path $env:TEMP ('vox-memory-c3-dev-'+[Guid]::NewGuid().ToString('N'))
node benchmarks/vox-memory/offline/compare.mjs --split dev --repeats 7 --out $out
node benchmarks/vox-memory/offline/crosscheck.mjs $out <A1-baseline-dev-output-directory>
```

正式 holdout 用 `--split holdout`，必须先冻结算法，不用于调参。`--out` 可省略（只输出 JSON 到 stdout）；指定时必须是尚不存在的目录。产生 manifest.json、cases.jsonl、summary.json、comparison.md；清单记录被冻结 Git matcher SHA256、fixture/gold 哈希、脚本哈希、节点环境、算法参数及预算。所有结果只含合成坐标和原文长度/哈希，不保存正文。Windows 的 CRLF 还原为基线 fixture 的 LF 规范后核验 `fixtures/freeze.json`。

## 三臂

- **baseline-strict**：实际 Git 固定版本 `prepareHistoryMatch/historyMatch`，复刻 recall.js 优先用户陈述、降低疑问句权重和 tie-break 规则。纯静态候选投影，不是完整的 Tool/DSH 原生循环。
- **bm25-bigram**：Unicode NFKC 小写化，Han 双字切分（单个 Han 字按字），保留 ASCII/数字等词元；标准 BM25 (k1=1.2, b=0.75)，任一词元正匹配即允许排序。选择原始正文中的一段连续片段，优先覆盖 IDF 权重，最多 248 个 UTF-16 code units。没有测试后调阈值。
- **rrf-union**：原始严格排名与 BM25 全部正排名做 RRF (k=60)，按同一消息坐标去重后取前八。双方共有消息保留严格匹配的片段；仅 BM25 命中者保留 BM25 片段。此实验只比较这一种词法融合，不代表所有 RRF/Embedding 设计。

同一个合成候选集合：granted/visible、原生 owner 消息归属、最多24个非定向来源；指定合法且已授权旧源时只读该源。每臂最多8结果且单个 excerpt ≤248，同一真实消息的连续原文。未经授权、隐藏等不送入任何算法。禁用证据可能是已授权但无关、过期、错误对象/标识的内容，不能与实际权限泄漏混为一谈。动态授权、撤权、epoch、缓存与生命周期不在本层验证，见 A1/A2。

## 度量

评分完成后才读取 gold 评分；gold 不参加 rank/IDF/候选策略、严格匹配或 RRF。`scoreCase` canonical 度量与 A1 对照，另有更严格的必需片段完整召回、来源覆盖率、返回结果标注精度。完整证据组需各必需消息同时覆盖对应关键原文。负例无结果才算通过。Unneeded 由 oracle 标注而全部不调用，不计成正确，也无法证明 LLM 真的会避免调用。

配对报告同时保留 A1 canonical compareScore 与更保守的“不新增 forbidden”规则；新增任何禁用类别的结果不能因召回上升而视作胜利，降低禁用又不破坏已有完整证据才有价值。局部计时按每题每臂热身一次，7 次每次重新计算、旋转执行顺序；process.cpuUsage 单次常为 0（Windows 平台粒度），再固定 2000 轮批量折算 CPU 每查询时间。耗时不含宿主、授权读取、IPC、模型/网络，字节只计 results JSON 不含提示 note，不猜 token 或端到端延迟。

`crosscheck.mjs` 验证同一个 split 的 A1 pinned Git archive baseline 与 C3 严格静态臂是否一致：来源数量、可见事件数量、实际返回顺序/角色/时间/消息坐标/原文 SHA256、canonical 评分。诊断不含完整候选 ID 列表，故不能声称已经逐来源审核真实 ACL。

仅当同数据/预算下确有收益、没有禁用证据或误答退化，才值得提出后续正式生产实验。不会根据 C3 自动改生产运行时。
