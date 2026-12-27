# Native worker release engineering (formal candidate)

The installer consumes a **reviewed worker ZIP plus its independently authenticated SHA-256**. It is not responsible for installing a compiler, and this task does not publish releases. Imported-lab-only worker packages remain test-only and never qualify for a formal release set.

## Exact source/SDK/crate inputs

`setup-worker-inputs.py` downloads only the two previously fixed SDK archives (Sherpa 2.0.3 wheel and ONNX Runtime CPU SDK 1.28.2) and the 16 registry source packages from the existing Cargo.lock. Both SDK byte lengths and SHA-256 are fixed; every crate uses the exact Cargo.lock registry checksum, a bounded download, and records actual length. No inference weights or credentials are fetched. Existing inputs must be verified and owner-marked; offline verification fails on cache misses. The source ZIP includes all exact crate archives and per-crate license expressions/file names, not the proprietary compiler/SDK or model assets.

For a release maintainer with the exact legally licensed developer environment:

```powershell
# Run from reviewed checkout, all outputs outside source
python -I -B tools/windows/setup-worker-inputs.py --input-root $inputRoot
python -I -B tools/windows/setup-worker-inputs.py --input-root $inputRoot --offline
python -I -B tools/windows/setup-worker-preflight.py
python -I -B tools/windows/setup-worker-release.py build --downloads "$inputRoot\downloads" --crate-cache "$inputRoot\crates" --new-work $newBuildWork --out $binaryZip
python -I -B tools/windows/setup-worker-source-release.py --crate-cache "$inputRoot\crates" --worker-zip $binaryZip --out $newArtifactRoot
```

All paths must be caller-selected isolated local directories. The final build locks Rust/Cargo 1.100.1 x64 MSVC, MSVC 14.44.35207 x64 and Windows SDK 10.0.22621.0. It verifies the selected actual rustc/cargo binaries (not rustup proxy), exact cl/link paths and compiler version, hashes compiler binaries and sampled SDK headers/libs in its path-free build receipt, and links only with the selected compiler tools. Cargo home/target/temp/vendor directory are freshly isolated, build is --locked --offline, inherited wrapper/rustflags overrides are removed. A matching compiler name alone is not sufficient.

## Portable Rust option without global install

The official [standalone Rust archive](https://static.rust-lang.org/dist/rust-1.100.1-x86_64-pc-windows-msvc.tar.xz) has an exact 206464308-byte size and SHA-256 `655946d9919c6795f555c9e80086d77128ba27348794875bda22d5afe46f75a9`, as verified against its official SHA listing. It can be downloaded separately and then expanded using:

```powershell
python -I -B tools/windows/setup-worker-rust-portable.py --archive $rustArchive --out $newPrivateRustRoot
# Only the current process uses this PATH, never setx or registry modifications.
$env:PATH = "$newPrivateRustRoot\bin;$env:PATH"
```

This only copies selected official compiler, Cargo and Windows MSVC target stdlib payloads from the verified archive and retains license files. No installer scripts execute. It does **not** provide Microsoft Visual C++ compiler/linker, libraries or Windows SDK.

The [Microsoft release history](https://learn.microsoft.com/en-us/visualstudio/releases/2022/release-history) and [official offline installation documentation](https://learn.microsoft.com/en-us/visualstudio/install/create-an-offline-installation-of-visual-studio?view=vs-2022) describe supported Build Tools acquisition. Do not accept licenses, elevate, install globally, redistribute proprietary tooling, or silently swap compiler versions. The official [command-line examples](https://learn.microsoft.com/en-us/visualstudio/install/command-line-parameter-examples?view=vs-2022) require administrative elevation even when creating an offline layout. A layout is not a runnable compiler installation. This setup does not execute such an installer, obtain administrative rights, or use undocumented package extraction. A complete official toolchain with the exact toolset is a build-machine prerequisite, not an end-user requirement. The licensed runtime requirement (VCRUNTIME140.dll) remains as described in setup-classic.md.

## Manual candidate CI (not deployment)

`.github/workflows/windows-native-worker-candidate.yml` is a manually dispatched artifact-only candidate workflow. The operator must explicitly acknowledge licensed tools authorization. GitHub's [official Windows Server 2022 runner image inventory](https://github.com/actions/runner-images/blob/main/images/windows/Windows2022-Readme.md) is a moving image; it lists Rust 1.100.1 and SDK 10.0.22621.0 as of the December 2026 inventory, but CI does not trust the image Rust version: it downloads the fixed 206464308-byte official Rust archive, validates SHA, expands a private sysroot, and prepends its bin path only within the child compile command. The exact MSVC toolset must still be verified by the workflow at runtime. A missing toolset fails clearly; no unapproved installer or fallback executes. The official checkout/upload-artifact action source refs are pinned, permissions are contents:read, no credentials are persisted, only the candidate four files are retained for 7 days. No release, branch update, automatic model download or private upload occurs. This workflow must be separately committed and dispatched if authorized.

Expected artifact files: `vox-worker-win-x64.zip`, `vox-worker-source.zip`, `NOTICE.md`, `RELEASE-MANIFEST.json`. The manifest identifies the compiled candidate, exact binary and source hashes, compiler/build evidence and source license inventory. A source-only invocation omitting --worker-zip is supported and marked `source-only-no-native-binary`. A prior imported-lab-only ZIP is explicitly rejected before emission.

Before formal publishing, independently verify candidate artifact SHA against the reviewed manifest, execute the classic health smoke and manual ASR/TTS/wake verification on a clean Windows host with authorized models, review release and corresponding-source/license obligations, and separately approve a fixed published release URL/hash. This CI does not validate physical audio or upload any model.

For authorized noncommercial candidate acceptance on a separate clean Windows machine with an exact supported DSH host and dedicated blank home/resource roots (do not target daily DSH):

```powershell
.\VoxSetup.ps1 -Action Install -Level classic -DSHPath $signedDshPath -HomePath $newLabHome -ResourceRoot $newResources -WorkerZip $candidateZip -WorkerSha256 $independentlyVerifiedDigest -AcceptZipVoiceNonCommercial
.\VoxSetup.ps1 -Action Check -Level classic -DSHPath $signedDshPath -HomePath $newLabHome -ResourceRoot $newResources
node packages/dsh-companion/test/manual/voice-worker-smoke.mjs --engine-root "$newResources\classic" --out-dir $newSyntheticProofDir
```

Do not pass `-AllowImportedLabWorker` for the formal candidate. The Check operation must show real SenseVoice+Silero ready, KWS ready and actual synthetic TTS PCM. The manual worker smoke attempts ASR→TTS and synthesized wake; retain failures/variability and then perform physical microphone, playback and wake accuracy tests separately. No release publication follows automatically.
