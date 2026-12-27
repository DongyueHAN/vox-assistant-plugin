# T4 native real-model confirmation crossover

Level 3, not a replacement for Level 1/2. The actual DSH 0.3.0-rc.5 native Chat loop controls tools and turns. The provider route for the real receiver is DeepSeek account / DeepSeek-V4.1-Flash / **Low**. No daily profile, credentials file, API key, unrelated file or history is read/copied. The host uses its normal account provider in the previously user-authenticated temporary HOME. The gold/score files remain outside the host fixture and are evaluated offline.

## Scope and fairness

- 12 frozen confirmation questions, once per arm: A = pinned `67c604e5b86d76e69fcbb085abb1e87bba013c1d`, B = conservative v2, C = locked combined candidate. Exactly 36 real receiver questions. Native title requests remain real and are separately counted.
- Each arm is initialized once using its own freshly generated profile under the authenticated **temporary** HOME, with separate explicit Session persistence, in-memory query adapter, JSON storageDomain, attachments, working directory, agents directory and output/import paths. It contains only 5 synthetic source sessions (4 explicitly granted), one owner-confirmed synthetic memory and new synthetic receivers. Source texts are seeded via native owner turns with the same deterministic local SSE acknowledgement `收到。`; source/title requests are local and counted separately, never real inference.
- Three 4-question blocks in Latin order A/B/C, B/C/A, C/A/B. Restart the native host for each block, preserving the exact arm-local corpus and receipts. Before and after each block, assert the expected persisted session IDs, memory and grants, verify original source user-message `seq`, time and text, verify source/receiver toggles, and test each previously encountered *foreign synthetic session ID* is not found. Receiver access/source are turned OFF after its one turn. Unexpected model route, registry, external tool execution request, incomplete turn, scope drift, or transport failure stops; no retry of submitted questions.
- The guard allows only the two existing Vox search tools to execute. Native Chat declaration/capture/dispatch remains intact; this guard is confined to the synthetic benchmark. The real provider is allowed only for the receiver and its native title requests, with a fixed bound on stream count. A local synthetic adapter uses only loopback and its own `SYNTHETIC_ONLY` credential string, never the account provider credentials.
- The account service public state and model catalog are verified before any real test. No account login flow is initiated by this runner. Failure reports `CROSS_LOGIN_REQUIRED`/other stop code and stops, preserving partial outputs. Do not re-run paid cases for scores.
- Latin ordering limits simple block order confounding but does not experimentally control server, network, or shared provider cache conditions. Compare ordinary native streams separately from title and actual transport counts. Usage fields absent from provider response remain `null`. A transport observer's post-2xx error event is not itself a failed or billable retry; use explicit sent/response/stream mappings.

## Reproduction

Default (all local, new unauthed disposable HOME):

```powershell
node benchmarks/vox-memory/level3/crossover/run.mjs --mode mock --dsh 'D:\DeepSeek Harness'
```

Mock uses independent synthetic fixture and native persisted Sessions to verify block order, owner authorization, real native tool declaration/result correlation, readSurface isolation and source receipts. C may use the same v2 code in default mock; optional `--candidate <locked combined snapshot>` uses exact approved combined fingerprint. Zero actual real account requests in mock.

**Real run requires separate explicit approval and prior official isolated login**, with a temporary HOME marker created by the existing `level3/launch-isolated-login.mjs`. Do not pass a daily DSH_HOME. Complete official UI login yourself, then stop only the verified temporary landing host (the marker's PID plus exact executable path and unique `login-owner.patch.yml` command line). The runner refuses to run if that PID still exists. Never remove a prior run lock merely to repeat sent questions.

```powershell
node benchmarks/vox-memory/level3/crossover/run.mjs --mode run --dsh 'D:\DeepSeek Harness' --home '<verified isolated auth HOME>' --v2 '<frozen v2 snapshot>' --candidate '<frozen combined snapshot>' --candidate-fingerprint f627cec1b338d0fee0ae104e27e53dddbb5d49596b6416c08ea63e0cff04caad --fixture-sha a3465a881fc61ca5528cc09bf34a2886a3f863ee56f05d9d0873b7f1cf77d5e7 --confirm 12-confirmation-cases-three-arms
```

The exact fixture and candidate hashes above gate real mode. An independent temporary pinned A source tree is extracted by Git archive; v2 and C are materialized from their frozen snapshots, and the unchanged verified pinned Companion bridge is reused. The runner copies only the installed existing zod 4.6.6 dependency, no installation or external dependency. It stores `manifest.json` at the run root with arm hashes, profiles, storage paths, exact ordering, and completion ledger; each arm has `pilot-result.json` and `block-N.json` (N=0..2). All benchmark result files contain synthetic data and telemetry only. **Never upload/share the authenticated HOME itself** because it also contains the native account grant.

`allRequests` and `transportRows` contain real provider streams/requests only, with globally unique arm ordinal and block index; `localSeedRequests` and `localSeedPosts` represent local seed/title in real mode. Native `requestHeaders`, `nativeToolCalls`, and `toolResults` include callId, seq, turn and step (unknown if host has no field); synthetic source and memory receipts support offline evidence assessment. Gold is never imported or included in receiver requests.