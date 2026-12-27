# Apple Silicon Mac：离线开发组包

本页适用于包含 `platforms/macos/arch/developer-assemble.py` 的审查源码。它从统一开发基线 [94a6908](https://github.com/DongyueHAN/vox-assistant-plugin/tree/94a6908f6d123bacce5f9f985edc9996e1267615) 增量补全开发装配入口，**不是小紫安装包，也不是原日用 Han 包**。用开发分支检出，先运行 `git rev-parse HEAD` 记录实际提交；单独检出 94a6908 不包含新增入口。

## 1. 不需要模型：先检查源码

从仓库根执行：

```sh
node scripts/check-development-source.mjs --platform=macos
node tools/macos/mac-preflight-fixture.mjs
```

前者检查共享结构、Mac 源码用例和无媒体渲染，后者只检查 **27 个合成输入文件**的存在、摘要和错误路径等逻辑。没有下载模型、编译工作器、运行语音、读取账号或启动 DSH；也不用拿旧安装目录补材料。

## 2. 准备四份外部输入和离线 Cargo 缓存

需 Apple Silicon arm64、Node 24、Python 3.9+、Rust/Cargo **1.98.0** 和 macOS SDK **27.2（26B118）**。脚本用 SDK 自带 clang，目标 `aarch64-apple-darwin`、部署下限 macOS 11.0；官方工具准备见 [Apple Command Line Tools](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools/)。先核对：

```sh
uname -m
node --version
rustc --version
cargo --version
xcrun --sdk macosx --show-sdk-version
xcrun --sdk macosx --show-sdk-build-version
```

把下面四份**已确权、已校验**输入按相对名称放在独立目录 `MAC_INPUTS`。不要用用户 DSH 目录、旧安装包或其备份作为输入目录。两个编译头在两种配置中相同，两个动态库只能成组选用，不能混入其他版本。

| 两种配置共用的头 | 固定来源与 SHA-256 |
| --- | --- |
| `include/sherpa-onnx/c-api/c-api.h` | [Sherpa-ONNX v2.0.3 原始 LF 头](https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.3/sherpa-onnx/c-api/c-api.h)，`1f738de63a206328253ff471edda96b011fa1bd6f2a028f82967a7761abc2edd` |
| `include/onnxruntime_c_api.h` | [ONNX Runtime v1.17.3 官方编译头](https://github.com/microsoft/onnxruntime/blob/v1.17.3/include/onnxruntime/core/session/onnxruntime_c_api.h)，C API 17，`7e47eb78563da119f740dc0ddfda96800e779e0bcbd169a9a49e9c10746c4cd5` |

| 选择的原生配置 | `lib/libsherpa-onnx-c-api.dylib` SHA-256 | `lib/libonnxruntime.dylib` SHA-256 |
| --- | --- | --- |
| `official-sherpa-2.0.3`（从公开上游开始，须显式选） | `449a179b2349906debfe7c56333a9fc05e67db32e5d184291b0df177281e6180`（4,962,096 B） | `3567d114f7299d559993e536d605a6f46d7bc9d2542004accc80ee9bf5457f0b`（28,775,120 B） |
| `verified-local`（默认，只用已校验的本地适配运行库） | `0a7562cab532282d3dda62d36fdb42b3fc472ac842b97a05e5f068d3fa8ee8fd` | `b0613d0ae53199a83b05fa48e169211498e9d40d54beaa372068ebe5ec5b0929` |

**从零准备，推荐显式用官方配置。** [Sherpa 2.0.3 arm64 shared-lib 归档](https://github.com/k2-fsa/sherpa-onnx/releases/expanded_assets/v2.0.3)为 8,997,173 字节，包含两份直接 dylib，已有 arm64、`@rpath` 和 `@loader_path`；这条开发入口不必另下载 ORT 运行库，也不要求重签或重定位。以下只获取两个官方头和一个 SDK 归档，不下载任何模型。若已有确定的四份输入，跳过下载并保留所选配置。

```sh
MAC_INPUTS="$(mktemp -d)"
(
  set -e
  cd "$MAC_INPUTS"
  mkdir -p include/sherpa-onnx/c-api lib
  curl --fail --silent --show-error --location \
    https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/v2.0.3/sherpa-onnx/c-api/c-api.h \
    --output include/sherpa-onnx/c-api/c-api.h
  curl --fail --silent --show-error --location \
    https://raw.githubusercontent.com/microsoft/onnxruntime/v1.17.3/include/onnxruntime/core/session/onnxruntime_c_api.h \
    --output include/onnxruntime_c_api.h
  stem=sherpa-onnx-v2.0.3-osx-arm64-shared-lib
  curl --fail --silent --show-error --location \
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/$stem.tar.bz2" \
    --output "$stem.tar.bz2"
  printf '%s  %s\n' 632ea83f617d9995f01a889cc61f19579e64b0964f67e84a3526a94a049d0c70 "$stem.tar.bz2" |
    shasum -a 256 -c -
  for dylib in libsherpa-onnx-c-api.dylib libonnxruntime.dylib; do
    tar -xOf "$stem.tar.bz2" "$stem/lib/$dylib" > "lib/$dylib"
  done
)
```

然后用下节的 `--native-profile official-sherpa-2.0.3`，装配时还会校验两个头与两个成员。选错配置时应直接拒绝，不会下载或回退。官方输入与默认适配运行库的字节不同；适配件的复现仍待验证；1.28.2 运行库也不等于 1.28.2 编译头。归档和历史 SDK 细节见[复现差距](reproducibility.md#5-mac-原生-sdk-与运行库已确认来源尚未完成重定位复现)。

`MAC_CARGO_HOME` 是独立、可信的本地依赖缓存，不能带 `config` 或 `config.toml`。脚本拒绝源码所在目录到父级的 `.cargo/config{,.toml}`，验证冻结 `Cargo.lock`，编译保持离线。若缓存尚未准备，先用 `MAC_CARGO_HOME="$(mktemp -d)"` 创建隔离缓存，再在联网准备阶段、可信开发环境运行 `CARGO_HOME="$MAC_CARGO_HOME" cargo +1.98.0 fetch --locked --target aarch64-apple-darwin --manifest-path platforms/macos/arch/rust/Cargo.toml`；随后切回离线构建。工具本身不下载模型，不需要 ws/npm 或个人配置。

## 3. 离线开发组包

将两个变量设为自己已经准备好的独立目录，另建一个仓库外的父工作目录。`--out` 必须尚不存在，每次改用一个新路径。从仓库根执行：

```sh
MAC_WORK="$(mktemp -d)"
python3 -B platforms/macos/arch/developer-assemble.py \
  --source platforms/macos/arch --inputs "$MAC_INPUTS" \
  --native-profile official-sherpa-2.0.3 \
  --cargo-home "$MAC_CARGO_HOME" --out "$MAC_WORK/neutral"
```

| 选择 | 输入 | 可确认的输出 |
| --- | --- | --- |
| 默认，不加媒体参数 | 不需要任何图或提示音 | 无媒体渲染，0 图、0 提示音 |
| `--shared-art <目录>` | 共用的两张原 WebP 和两项 `manifest.json` | 2 图、0 提示音 |
| `--mac-ui <目录>` | 共用的两张 WebP、3 段**仅 Mac**原版 PCM 和五项 `manifest.json` | 2 图、3 Mac 提示音 |

两个可选参数互斥。脚本核对输入摘要及渲染结果中的媒体摘要，拒绝错误、替代或多余文件；不退回其他输入。然后将两个已链接的 arm64 工作者与 dylib 放到 `plugin-draft-NOT-INSTALLABLE/voice/native`，生成渲染 JS、布局和回执。组包运行合成源码用例、读 Mach-O 元数据，但**不执行工作器、不会验证声音或安装宿主**。`package.json.template` 与 `cordis.patch.yml.template` 故意仅保留模板，不要重命名并安装。即使选择原图和提示音，素材仍只是渲染器预览输入，不意味着组件已经可以发布或运行。

上例选择官方输入；只有准备的是原先已核验的本地适配件时，改用 `--native-profile verified-local` 或省略该选项。

## 4. 可选：从固定素材提交准备图与提示音

两张原图在 [cd8f353 的已批准素材提交](https://github.com/DongyueHAN/vox-assistant-plugin/tree/cd8f353b36d73528e64e1f0098ae630be52c2798/assets/ui-media)已核对。Windows 提示音从同一提交的 `windows/` 获取，但不用于 Mac。仅 Mac 新增三条原提示音见[固定提交 198bece 的 macos/](https://github.com/DongyueHAN/vox-assistant-plugin/tree/198becebe7f86f58fb31659bb05d2d05568ac616/assets/ui-media/macos)，它沿用原两张图，不是外部声线、用户录音或唤醒模型。

只做原图无提示音预览，可从固定公开源执行 `node tools/shared/prepare-ui-media.mjs shared-art "$MAC_WORK/shared-art"`；若已持有固定素材检出，可加 `--offline-from <该检出的 assets/ui-media 目录>`。再把上节命令的输出改为 `"$MAC_WORK/original-art"`，加 `--shared-art "$MAC_WORK/shared-art"`。

要生成 Mac 原图和原提示音预览，将公开素材检出到仓库外，固定至真实公开提交，然后只复制、验证以下五项到本机新隔离目录。没有授权的再分发或不相符的字节不能加入。

```sh
git clone -c core.autocrlf=false --single-branch --branch assets/reviewed-ui-media \
  https://github.com/DongyueHAN/vox-assistant-plugin.git "$MAC_WORK/media-source"
git -C "$MAC_WORK/media-source" checkout --detach 198becebe7f86f58fb31659bb05d2d05568ac616
python3 -B - "$MAC_WORK/media-source/assets/ui-media" "$MAC_WORK/mac-ui" <<'PY'
from hashlib import sha256
from pathlib import Path
import json
import sys

source, out = map(Path, sys.argv[1:])
rows = (
    ('portrait.webp', 36010, 'bddd7fca4a36307eef592b8d9ee437f37a580011b9228c58b35ae47b944a2def'),
    ('mark.webp', 45922, 'b4420b2d163e36f76426b43d474003b060725d42d4e25e8b884e54d679b0707c'),
    ('macos/wake-1.pcm', 30720, 'f7a7187d19c983b806b46f891150824590c6c97090db7829e8cb0f80ae126014'),
    ('macos/wake-2.pcm', 68400, '016ff9d6e1552043042777d21d6d41c7cf4df781f3a1358782c7a16659ce2d5a'),
    ('macos/wake-3.pcm', 44880, 'e85ceb09a0a4196c5f0958b0608e8e808c923c37ac1353bceb66373972a82a4b'),
)
payload, manifest = {}, {}
for rel, length, digest in rows:
    path = source / rel
    if not path.is_file() or path.is_symlink() or path.stat().st_size != length:
        raise SystemExit(f'Missing or wrong-size approved asset: {rel}')
    data = path.read_bytes()
    if len(data) != length or sha256(data).hexdigest() != digest:
        raise SystemExit(f'SHA-256 mismatch for approved asset: {rel}')
    payload[path.name] = data
    manifest[path.name] = digest
out.mkdir(mode=0o700)
for name, data in payload.items():
    with (out / name).open('xb') as f:
        f.write(data)
with (out / 'manifest.json').open('x', encoding='utf-8') as f:
    f.write(json.dumps(manifest, indent=2) + '\n')
PY

python3 -B platforms/macos/arch/developer-assemble.py \
  --source platforms/macos/arch --inputs "$MAC_INPUTS" \
  --native-profile official-sherpa-2.0.3 \
  --cargo-home "$MAC_CARGO_HOME" --mac-ui "$MAC_WORK/mac-ui" \
  --out "$MAC_WORK/original-mac-ui"
```

Mac 三条 PCM 格式为裸 s16le、单声道 24 kHz，共 144,000 字节；只有归档中的确切三个编号声可以声称原字节。保持检出、媒体暂存和生成物在源码仓库外。参考 WAV、台词及参数在[单独批准分发的固定参考提交](https://github.com/DongyueHAN/vox-assistant-plugin/tree/00cf91dfeaf7419e1b2f0fc19965a831906ced17/assets/macos-voice)，是语音模型参考输入，不替代提示音或增加许可。所有素材的许可与 GPL 源码分开。

## 5. 还没过的关口

- 已有证据：在 Apple Silicon 的隔离开发目录，确认两份新 Mach-O 的动态依赖、三种界面组合（0/0、2/0、2/3）、每种 31 份草稿文件及合成测试。显式官方配置也已实际离线链接两个 arm64 工作器，并生成 2 图／3 Mac 提示音草稿。两配置互不接受对方动态库摘要。未执行工作器、不算有真麦、扬声器或听感证据。
- 要做完整运行包，还需核准正式发行的运行库和许可闭包、CPAL/历史 Han 的便携方案、正确的 ws/ASR/TTS/VAD/KWS/词表和配置、可带回滚的正式装配与签名；[旧 27 输入盘点](../platforms/macos/arch/repro/MAC-INPUTS-PUBLIC-EXAMPLE.json)中的 `null` 表示缺 pin，不能拿假音或假摘要填满。原部署的模型/声线也不能只凭名字或提示词声称可复刻。
- 真机验证应使用同事自己的签名 DSH、自己的账号和授权，不改任何日用安装。会话模型由使用者在 DSH 授权范围内精确选择。编译、素材校验、DSH 加载、语音设备、人工试听和回退分开记录。
