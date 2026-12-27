# Windows 自然语音、独立桌宠及可选共享图片资源

本子模块仅从锁定来源准备资源到用户指定的专用目录，不修改注册表、PATH、系统 Python、日用 DSH，不启动麦克风或录音。统一入口为 VoxSetup.ps1。默认不下载共享素材，仅可由用户显式选择共享图；默认提示音为已有内置 bell，不下载原始 PCM。

## 锁定来源

完整文件名、URL、精确字节数、SHA-256、许可见 `tools/windows/setup-natural-pins.json`。

- 官方 CPython 3.13.17 x64 嵌入式 ZIP（PSF-2.0，包含原许可证和依赖声明），不依赖 Windows Python 安装器。裸 Python 可用于 classic 输入归档处理；自然模式使用另一个独立目录。它是 **嵌入式隔离运行环境**，不是标准 venv：没有 pip，也不会执行 wheel 的安装脚本或用户 .pth。通过嵌入式 python313._pth 明确列出本地模块路径；`Scripts/python.exe` 保持现有 Vox 自然语音接口要求。`-I -B` 实际验证 Python 3.13.17 及 64 位、bz2/tarfile/zipfile。
- 七个官方 PyPI Windows x64/纯 Python 锁定 wheel，从公开 PyPI 版本 JSON 核验 URL、SHA-256、长度均相符；wheel 中许可证及 dist-info 保留。安装仅做安全归档解包，处理 sherpa-onnx-core 固定 wheel 的 .data/data/Scripts 方案；拒绝冲突文件、新的数据布局或可执行 .pth。通过 importlib.metadata 核验确切七个版本和三个推理包导入。
- 流式中英 Paraformer：HF `csukuangfj/sherpa-onnx-streaming-paraformer-bilingual-zh-en` commit `8e40c43232a1c5c66c82111efc5820d3accca11b`，模型卡 Apache-2.0；Smart Turn v3.2 CPU：HF `pipecat-ai/smart-turn-v3` commit `f766f81d3cfdf7737ac64aad813d91bbfd56bf93`，模型卡 BSD-2-Clause。四个模型/词表哈希同生产 inference.py。最终真实运行 production duplex worker，以收到 ready 且正常退出（不采集、不播放）为验收，不能仅用文件存在来通过。
- 官方 Electron v45.8.2 Windows x64 完整 ZIP，原 MIT 及 Chromium 等第三方许可证随 ZIP 保留。之前独立验证官方发布 SHA 清单和 GitHub 发布摘要一致；本次固定 ZIP 原始 SHA、解包后 .exe SHA、真实 `process.versions.electron` 三层验证。EXE 未 Authenticode 签名，不把 SHA 当代码签名。完整目录而非单独 EXE 必须保留。Windows 透明窗口物理听感/本机跨屏本次不重复宣称。
- 用户明确授权的两张原图：固定 GitHub commit `cd8f353b36d73528e64e1f0098ae630be52c2798` 下 portrait.webp / mark.webp；只用于用户本地，可选。原始 NOTICE 只声明代码 GPL-3.0-only，未授予一般图片/音频再分发权；因此无默认素材下载、不把任何二进制图片提交或打包发布，也不获取任何原始提示 PCM。授权素材已通过现有产品 readOriginalMedia 精确验证。

下载字节数（自然+Electron+两张共享图片）：462,697,653 bytes，约 441.3 MiB。无共享图时少 81,932 bytes。已解包自然环境约 406,670,047 bytes，Electron 375,096,692 bytes，两图 81,932 bytes；裸 Python 还需约 22.7 MB，另外预留 staging 与可保留历史损坏目录空间。经典音频资源单独清单，不计入这些数字。

## 校验、回滚和复验

1. 共享缓存采用 SHA-256.blob；每次实际读取前重新核验大小和 SHA，不借用已解包的旧运行目录。
2. 资源分目录，每种安装有独占锁、只在新 stage 下展开，完成全部真实初始化及本地文件树清单后改名推广；缺失/损坏/不属于我们的目录不执行；显式 Repair 只替换确切同版本所有者标记的目录，旧目录改名保留。如推广失败尽量恢复原路径。用户的资源、数据不会自动删除。
3. check 重新核验资源清单及真实初始化，不信任单个文件存在。文件锁防止并发安装，但这不是针对拥有本机管理员权限的攻击者的代码签名验证；验收仍不包括实际耳麦、硬件听感、系统重装后所有 OS 依赖。

离线复验（仅使用已核验的合法缓存，任意新专用目录）：
```powershell
node --test tools/windows/setup-natural.test.mjs
node tools/windows/setup-natural-proof.mjs 'D:\VoxTest\new-resources' 'D:\VoxTest\verified-cache' --shared-art
```
去掉 `--shared-art` 验证无图片模式；凭用户授权加入 `--online` 允许从全部官方固定来源真实下载。该入口还验证重复安装不重建，且只损坏此次生成的裸 Python 许可证测试文件，验证错误拒绝和保留原损坏目录的修复。无麦克风、扬声器、真实会话、账号或全局安装。

Windows 暂时共享占用：运行时推广遇 EPERM/EBUSY/EACCES 时最多等待 11.05 秒分段重试，逐次核验源目录未重定向、目标不存在，不删除目标强制覆盖。未完成推广且目标缺失时，下一轮仅恢复具有精确 UUID 暂存目录命名、标记及完整文件树均有效且真实初始化通过的唯一 stage；不再解包整套资源。不完整或未知目录保留不动；多个合格 stage 时停止自动选择。已用官方 ZIP 裸 Python 独立验收目标模拟推广中断，断网/缓存缺失仍成功恢复，未标记暂存目录内容完整保留。

## 可选第三皮肤（Fish）

默认未选择第三皮肤时，安装器不从网络下载图集，不要求图集存在，不改变其他皮肤的可用性。选择第三皮肤的本地导入时，需用户有权在本机使用并明确确认自定义授权与第三方素材权利；必须提供已审阅的本地目录和七个精确原文件（5 张 PNG/WebP 图集 + LICENSE、ASSET_LICENSE.md）。网络方式另外明确选择固定来源取得，并声明仅本地合法使用，不意味着允许一般公开发布或商业再分发。所有固定文件的唯一权威清单是 `packages/dsh-companion/desktop-pet/fish-assets-manifest.json`，其中源为 VoxDesk commit 252a013daff1ec1ebe10f75379a86871592c12df，资产作者 YunYueSama，含原始项目归属声明及两份许可证。自定义 YunYueSama project attribution license 1.0 只能许可作者有权许可的部分；底层第三方权利并未由该许可证赋予。请先阅读资产作者许可、确认合法用途；不将原图或许可证文件本体打包进软件发布包。

安装仅复制严格锁定的七个文件，核对全部大小、SHA-256、图像格式与实际尺寸（合计 7,172,441 bytes，约 6.84 MiB）；其他文件不读取/不复制，任何一份许可证异常时拒绝，产品自身 reader 必须返回 ready。独立目标采用同一套 owner / staging / 文件树核验；既有有效安装可复用，不再要求重复给出导入路径；损坏时需要明确合法来源才能修复，否则不自动联网或覆盖，旧目录保留。第三皮肤不会自动激活麦克风或替换当前选择的皮肤。

可复现独立验收（仅从本地已审核素材取得，不发起网络请求）：

```powershell
node tools/windows/setup-natural-fish-proof.mjs 'D:\VoxTest\new-fish-proof' 'D:\ReviewedAssets\whale'
```

已验证全新目标安装、实际产品 loader、其他文件不复制、无源重复使用、相同长度的损坏 LICENSE 哈希拒绝、明确来源修复保留旧目录、明确授权下载模式的离线缓存复用，共 7/7。没有在测试时重新联网下载第三皮肤，也没有触及真实会话、日用 DSH、物理音频或将任何图集打包提交。
