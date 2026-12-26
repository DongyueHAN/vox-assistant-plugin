# 长期记忆 Level 1 与不变契约

本目录与48题历史检索的验收分开：只观测长期记忆的现有生产函数、现有生产 Engine 及已存在的 Scoped Memory Tool，以及原基线自动回归。无真实模型、无真实用户数据、无新增写入/筛选/授权规则。

## 运行

在仓库根目录（Node 24 已验证，Git、tar 可用、依赖 zod@4.6.6 已安装）：

```powershell
node tests/benchmark-memory/memory-level1.mjs --baseline
node tests/benchmark-memory/memory-level1.mjs --candidate
node tests/benchmark-memory/memory-level1.mjs
```

最后一条从 Git 对象 `67c604e5b86d76e69fcbb085abb1e87bba013c1d` 提取所需文件至隔离临时目录，复制已安装且版本匹配的 zod，不联网，再单独测试当前工作树。输出路径由命令打印；保留 `baseline.json`、`candidate.json`、对应的原始 TAP 与 `comparison.json`。实际根目录语音回归（2+10）与两个 package 的原测试（198）统称原 210 条。生产候选新增测试同时执行，旧测试及原公共 fixture 不能被修改，未通过、跳过或缺失测试导致非零退出。临时目录保留便于审核（不会写入日用 profile 或项目业务数据）。

各臂记录 Node/平台、原基线 commit、工作树 commit、源码/依赖/测试/测试脚本及纯函数 fixture SHA-256、精确测试名与唯一原文件。Git 工作树未提交的差异由内容哈希区分。所有模型请求数为 0；provider/DSH host 字段为空。P50/P95 为 40 次纯本地微基准，排除模型、IO 和 GUI，不能推断真实延迟。

## 解释

- `searchRecords` 是纯检索排名函数，不自行决定访问授权或当前有效时间；`compileInjection` 检查记录有效性，不自行确定 receiver 权限。真实引擎和已注册工具的权限边界由现有契约及 Level 2 原生宿主测试分别验证。
- 直接制造另一个旧 scope 的负例仅为测试底层数据过滤，不意味着新版统一 scope 恢复双作用域。
- 纠正/撤回探针使用确定性时钟与独立合成 Memory Tables，调用生产接口，既核验当前检索/注入，也核验版本证据保留和管理端显式历史读取。
- 21 条等长偏好预算曲线只测现有装箱行为。默认 2000 UTF-16 字符上限下，基线选择 16 条，遗漏 5 条（最新也被遗漏），有检索工具时注入实际 1981 字符、3741 UTF-8 bytes；最新仍能主动检索到。不据此认定真实模型答错，不修改 C2 注入预算。
- 12 组安全生命周期主题映射到 29 条现有精确测试，其余测试也完整运行。真实 native Loop 的声明与 dispatch、复用已缓存旧声明、虚构 tool_use 在原生 OFF 时的实际结果必须看单独 Level 2，不由本级通过率代替。任何宿主原生文件访问不属于 Vox 插件授予的权限，未禁止此能力。
