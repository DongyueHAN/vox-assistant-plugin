// SPDX-License-Identifier: GPL-3.0-only
import path from 'node:path';
import {verifyBlob} from './setup-core.mjs';

// Exact, reviewed GitHub Release asset from CI run 52132116314.
// Never resolve a mutable "latest" URL or trust a newly downloaded manifest
// to supply its own expected hash. The companion source package is unchanged.
const frozen=(o)=>Object.freeze(o);
export const WORKER_RELEASE=frozen({
 id:'vox-worker-win-x64.zip',
 url:'https://github.com/DongyueHAN/vox-assistant-plugin/releases/download/worker-win-x64-ede73af/vox-worker-win-x64.zip',
 bytes:2029139,
 sha256:'fff4e931e582a3cf5fbb48667320d27ab7a41046986ed69972fd101354a66ac0',
 license:'GPL-3.0-only; corresponding source and notices in this fixed release; executables not Authenticode-signed',
 tag:'worker-win-x64-ede73af',
 buildSource:'ede73af905e54d181756e9596bd84ce024422305',
 manifestSha256:'3ecd15a2939d368d18852d7d68c4662be9c34a4e02213ae98e1d3dae151c8399',
 sourceSha256:'2eeb6910d2618112e4eaf61b8bac682abfe30443858d11de5d0230d287fd4d3b',
 files:frozen({
  'worker-receipt.json':frozen({bytes:2813,sha256:'f8ae57ab1f1a4a9bd7b574eebbe1b7f7ae6cd72b2755da89c7d393beebf70284'}),
  'xiaoziears.exe':frozen({bytes:503296,sha256:'0b10c33818e9aa4dc3b16670c4470c540fe936eca9c42441e8b4bbed5498459b'}),
  'xiaozitts.exe':frozen({bytes:1522688,sha256:'3391e36c4badb4fd75a0bfab10a7c1926d4f8d866a4d96b6f3833e965c02f3e9'})
 })
});

export function selectWorkerSource({classic,workerZip,workerSha256,allowImportedLabWorker=false}={}){
 if(!classic)return null;
 if(Boolean(workerZip)!==Boolean(workerSha256))throw Error('Worker ZIP and SHA-256 must be supplied together');
 if(allowImportedLabWorker&&!workerZip)throw Error('Imported lab Worker requires an explicit reviewed local ZIP and SHA-256');
 if(workerZip){
  if(!/^[a-f0-9]{64}$/i.test(workerSha256))throw Error('Supply independently verified native worker SHA-256');
  return {workerZip,workerSha256:workerSha256.toLowerCase(),fetchPin:null,source:'reviewed-local-zip'};
 }
 return {workerZip:undefined,workerSha256:WORKER_RELEASE.sha256,fetchPin:WORKER_RELEASE,source:'fixed-github-release'};
}

// Pin the installed payload as well as the archive. Mutable local receipts
// alone cannot vouch for a release: an edited receipt plus edited EXE must fail.
export async function verifyReleasedWorkerFiles(engineRoot){
 for(const [name,pin] of Object.entries(WORKER_RELEASE.files)){
  await verifyBlob(path.join(engineRoot,'native',name),{id:'official worker '+name,...pin});
 }
}
