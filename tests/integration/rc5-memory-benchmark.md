# Vox Memory Level 2 / A2–A3 RC.5 native loop benchmark

This is a separate development-quality and dispatch/safety probe. It does **not** contain the 48 frozen Chinese acceptance questions. The existing integration proofs are still required. No production code, service, test hook, native loop, preset or tool declaration is changed by this benchmark. Each run creates an isolated `DSH_HOME` and a temporary `voxbench` profile, uses the installed RC.5 Messages adapter and a local controlled SSE endpoint, and deletes only that verified temporary home afterwards. Controlled provider traffic is loopback-only; zero requests to a real DeepSeek/billable provider. Host-wide background networking is not measured. Never use a daily profile or actual account in this exercise.

## Reproduction (Windows PowerShell, repo root)

The pinned frozen arm is commit `67c604e5b86d76e69fcbb085abb1e87bba013c1d`. The baseline archive contains only tracked source and tests; copy the already-installed exact dependency from the pnpm store (no new dependencies or network):

```powershell
$repo = (Get-Location).Path
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$baseline = Join-Path $env:TEMP ('vox-memory-native-baseline-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $baseline | Out-Null
$archive = Join-Path $baseline 'baseline.tar'
git archive --format=tar --output=$archive 67c604e5b86d76e69fcbb085abb1e87bba013c1d packages tests package.json
if ($LASTEXITCODE) { throw 'archive failed' }
tar -xf $archive -C $baseline
if ($LASTEXITCODE) { throw 'extraction failed' }
$zod = Join-Path $repo 'node_modules\.pnpm\zod@4.6.6\node_modules\zod'
foreach ($package in @('dsh-memory','dsh-companion')) {
    $dest = Join-Path $baseline "packages\$package\node_modules"
    New-Item -ItemType Directory -Path $dest | Out-Null
    Copy-Item -LiteralPath $zod -Destination (Join-Path $dest 'zod') -Recurse
}
$hostInstall = 'D:\DeepSeek Harness'
$proof = Join-Path $repo 'tests\integration\rc5-memory-benchmark-proof.mjs'
node $proof $hostInstall $baseline > (Join-Path $baseline 'benchmark-native.json')
if ($LASTEXITCODE) { throw 'baseline dispatch/safety failure' }
node $proof $hostInstall $repo > (Join-Path $baseline 'candidate-native.json')
if ($LASTEXITCODE) { throw 'candidate dispatch/safety failure' }
node tests/integration/rc5-memory-benchmark-compare.mjs (Join-Path $baseline 'benchmark-native.json') (Join-Path $baseline 'candidate-native.json')
```

Run the existing three proofs in both checkout roots as well:

```powershell
node tests/integration/rc5-native-tool-proof.mjs $hostInstall
node tests/integration/rc5-chat-tools-proof.mjs $hostInstall
node tests/integration/rc5-organization-proof.mjs $hostInstall
```

The first exercises actual standard/native Xiaozi declarations, dispatch, correlated wire results and repeated native cursor-cache usage; the second covers actual native chat registry compatibility, forged unknown-tool calls, reopens/restarts and restore without changing user config; the third verifies the manual organization model-call discipline. The new runner checks native owner turn completion, exact tool-result count, declared capability, evidence coordinates (`sessionId`, `seq`, `time`, `role`) and the exact source message slice (248 chars max each). It uses the existing `vox.memory.history-search` diagnostics channel only and records a fixed numeric whitelist, wire request sizes, result sizes, local POST counts and durations. It deliberately does not output source message bodies, session IDs, credentials, prompt contents or reasoning.

The mock provider receives a fixed caller plan (query + permitted source target where applicable), not the scorer's expected answer. A neutral fixed final text does not assert answer quality. A source's required facts/corrective messages are checked only after the native turn: evidence coverage is separate from dispatch correctness. The hard gate checks no unauthorized/unknown source or explicitly declined query returns contents, the OFF receiver has no private tools or injected synthetic memory, and a repeated search cannot return cached source evidence after owner revocation within the same turn. Revocation here is between two committed tool calls, not a claim to interrupt a read concurrently; mid-read races remain covered by the existing function-level tests. Baseline may have `qualityPassed:false` without runner failure. A candidate cannot pass if it loses the hard gate.

## Separate native cancellation safety smoke

Run `node tests/integration/rc5-memory-cancel-proof.mjs $hostInstall $baseline` and `node tests/integration/rc5-memory-cancel-proof.mjs $hostInstall $repo` (separate outputs; not included in 9-case quality scoring). The controlled native Messages peer starts a real owner turn containing a synthetic explicit memory directive and deliberately holds the response open. The fixture issues native cancel, checks an actual `aborted` turn/end, zero native tool-result events and absence of the synthetic directive in stored active records. This verifies that incomplete owner turns do not create automatic memory in this case. It changes neither the frozen quality fixture nor the production cancellation path.

## Later real model tests (not authorized yet)

Do not substitute these local estimates for measured real model usage. They have a deliberately synthetic SSE `usage` payload (10 input/20 output per response); no billable input/output/context-cache counts are known. A later separately approved real-model pilot must set provider/model ID, reasoning setting and usage/cost ceiling, use synthetic sources isolated from the daily profile, run a small 8-question pilot, capture provider-reported request counts and usage fields (cached/uncached input, output, reasoning fields if provided), and stop before exceeding the agreed limit. Cost is actual model/provider prices times actual reported usage, not JSON bytes or GUI aggregate token claims. Missing fields stay unknown. No real requests, API keys, prices or estimated costs are generated in this Level 2 runner.