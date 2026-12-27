# Classic voice resource provisioning and worker release

This setup is Windows x64 only. Application data and account profiles are handled by the VoxSetup owner; this module manages only its dedicated classic resource directory. `classicPins` is the download lock: exact URL, SHA-256, byte count, license description. `classicFiles` is the final per-file size/hash lock (models, DLLs, generated CMUdict lexicon, and project-authored wake keyword). The parent setup passes an explicit portable CPython executable. No npm, pip, Rust/MSVC, global software installation or microphone permission is required for the **binary-consumer** path.

## Required acceptance and distribution boundaries

- ZipVoice Distill weights: vendor [model card at 889dd60](https://huggingface.co/k2-fsa/ZipVoice/raw/889dd609a42f0de9cf9aac335eae42677becb1b9/README.md), which distinguishes Apache-2.0 source code from CC-BY-NC weights trained on Emilia. Model-card SHA-256 f70e09af66ce80f5aa439069ba68c9f39136fb99d6b2e09fc64260fa2e85b6c7, 3390 bytes. Every Install/Repair of classic resources, including reuse of existing cached bytes, requires the user's explicit noncommercial acknowledgement. Do not infer commercial rights from GPL or Apache licenses.
- SenseVoice archive contains its own 71-byte LICENSE pointing to FunASR. The [SenseVoiceSmall model agreement](https://raw.githubusercontent.com/QwenAudio/SenseVoice/4b6dcb6793b756d56de7b5d092535d0a9725d682/MODEL_LICENSE.md) has SHA-256 43e61671aac902b3b60ca4f86f66c0e2b682f1326140ff3a7a7f602b184d8f91, 9525 bytes. Review that agreement independently of toolkit code; keep model/source attribution.
- Sherpa ONNX upstream [source license](https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/7e227a529be6c383134a358c5744d0eb1cb5ae1f/LICENSE) Apache-2.0 (11358 bytes SHA-256 cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30); ONNX Runtime upstream [1.28.2 license](https://raw.githubusercontent.com/microsoft/onnxruntime/v1.28.2/LICENSE) MIT (1073 bytes SHA-256 2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c). The reviewed Python wheel is used only for native DLLs. Before redistribution, review actual wheel/runtime notices and any transitive third-party notices; do not treat the linked upstream source licenses as a complete binary redistribution determination.
- Vocos upstream code [license](https://raw.githubusercontent.com/charactr-platform/vocos/eb39abfc42c1dee4854d9b10d44dd7d4fd3b0e53/LICENSE) MIT (1069 bytes SHA-256 8f36ba0c214d4f487ffd7ee0b8528da9b67b459bef2d115de9cd001316589f46); ONNX weights are the pinned Sherpa distribution used by ZipVoice, not a blanket grant of commercial rights.
- KWS four ModelScope member pins match the original selected INT8 data. Github's canonical similarly named archive is a different byte revision; it is not interchangeable. Apache 2.0 text is pinned. Silero VAD MIT and CMUdict BSD-style licenses are fetched and retained.
- Reference wav/transcript/profile come from the project's fixed public commit 00cf91dfeaf7419e1b2f0fc19965a831906ced17. Its public repository contains a GPLv3 LICENSE, also pinned; this is provenance, **not a determination of a speaker's voice, personality, consent or all rights to redistribute cloned speech**. This local developer use is authorized; confirm speaker/reference rights before public/commercial deployment. Do not replace it with private recordings or extract third-party test WAVs from upstream model archives.

## Release engineering (not an installed user prerequisite)

The source-only repository does not currently provide a published native worker ZIP URL. Do not invent one or silently download arbitrary executables. Release-builder machine should have the reviewed Rust/Cargo 1.100.1 (x86_64-pc-windows-msvc), MSVC 14.44.35207 and Windows SDK 10.0.22621.0 developer shell. Prepare exact external vendor wheel and ORT SDK using the existing source pins. Fetch Cargo.lock registry archives into a **dedicated isolated Cargo cache** as described in windows-portable-rebuild.md. The source builder checks registry .crate hashes from Cargo.lock, uses fresh cargo home, target and temporary directories with offline vendor config, then packages only the two executable files and a source/hash/toolchain JSON receipt.

```powershell
node tools/windows/fetch-win-inputs.mjs fetch $downloads --only=sherpa_onnx_core-2.0.3-py3-none-win_amd64.whl
node tools/windows/fetch-win-inputs.mjs fetch $downloads --only=onnxruntime-win-x64-1.28.2.zip
python -I -B tools/windows/setup-worker-release.py build --downloads $downloads --crate-cache $crateCache --new-work $newWork --out $newZip
Get-FileHash -LiteralPath $newZip -Algorithm SHA256
```

The official standalone Rust archive can be separately obtained and verified with the official SHA listing: `https://static.rust-lang.org/dist/rust-1.100.1-x86_64-pc-windows-msvc.tar.xz` SHA-256 655946d9919c6795f555c9e80086d77128ba27348794875bda22d5afe46f75a9. Do not auto-install global toolchains. Compiler or matching MSVC SDK absent: fail with a clear prerequisite; never label an old build as new.

The consumer needs the ZIP and its independently authenticated expected SHA-256. This setup rejects unknown ZIP members, non-x64 PE executables, missing source hashes, mismatch to current native source, and file digest mismatches. A release maintainer must validate clean build and full smoke on clean Windows, review GPL corresponding source/third-party licensing, and publish the fixed ZIP plus SHA/size and corresponding source, not commit the binary/models into Git. The `import-lab` action is specifically an isolated developer fallback to validate installation with the *known prior accepted build*: checks every native source file (11), matching compiled PE digests, previous successful build log and Rust metadata. Its output is marked `imported-lab-only` and must not be represented as fresh or public release.

## Verification

```powershell
python -I -B tools/windows/test_setup_classic.py
node --test tools/windows/setup-classic.test.mjs
node packages/dsh-companion/test/manual/voice-worker-smoke.mjs --engine-root <managed-classic-root> --out-dir <new-isolated-proof-dir>
```

The production check loads SenseVoice+Silero and KWS until ready/EOF and synthesizes a short TTS utterance in RAM; there is no capture/playback, no remote model call, and no history update. Install performs this check before publishing the resource receipt. The more detailed manual loopback uses newly synthesized test speech, runs ASR inference and attempts KWS; actual KWS hit can depend on synthesized pronunciation/duration. A ready/EOF test is not a physical microphone or wake-accuracy acceptance.
The current reviewed PE files import VCRUNTIME140.dll and UCRT APIs. Check requires an existing compatible [Microsoft Visual C++ x64 runtime](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist); it never installs system runtimes or copies System32 DLLs. If the runtime is missing, obtain it from the official source with separate user approval or use a separately reviewed/licensed app-local release.
