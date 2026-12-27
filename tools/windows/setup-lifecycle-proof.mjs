// SPDX-License-Identifier: GPL-3.0-only
// Explicit disposable setup-owned profile only. Runs mock model and synthetic data.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync,spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const [dsh,home,resources,cache,workerZip,workerSha256]=process.argv.slice(2).map(x=>x);
assert.ok(workerSha256,'Usage: node setup-lifecycle-proof.mjs <host> <setup-owned test home> <resources> <cache> <worker zip> <sha>');
const source=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/u,''));
const sha=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const marker=read(path.join(home,'.vox-isolated-home.json')),state=read(path.join(resources,'setup-receipt.json'));
assert.equal(marker.kind,'vox-isolated-local');assert.equal(state.existing,false);const resume=process.argv[8]==='--resume-removed';assert.equal(state.phase,resume?'installing':'installed');assert.equal(state.home,path.resolve(home));assert.equal(state.resources,path.resolve(resources));assert.equal(state.dsh,path.resolve(dsh));assert.match(marker.profile,/^vox-.*-test$/);assert.equal(marker.profile,state.profile);
const profile=path.join(home,'profiles',state.profile),manifest=path.join(profile,'package.json'),patch=path.join(profile,'cordis.patch.yml'),phaseFile=path.join(home,'setup-test-phase.json');
if(!resume)assert.ok(!fs.existsSync(phaseFile)&&(!fs.existsSync(patch)||fs.readFileSync(patch,'utf8').split(/\r?\n/).filter(x=>x.trim()&&!x.trim().startsWith('#')).join('').trim()==='[]'),'Proof requires fresh independent setup profile with no user patch');
const exe=path.join(dsh,'DeepSeek Harness.exe'),rt=path.join(dsh,'resources','runtime','primary-runtime','dependencies'),node=path.join(rt,'node','bin','node.exe'),pnpm=path.join(rt,'pnpm','bin','pnpm.cjs'),cli=path.join(dsh,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
const env=Object.fromEntries(Object.entries(process.env).filter(([n])=>!(/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|^VOX_|^DSH_|^NPM_CONFIG_|^PNPM_|^NODE_OPTIONS$|^ELECTRON_RUN_AS_NODE$/i.test(n))));
const cfg=path.join(resources,'voice.local.json'),store=path.join(resources,'manager','pnpm-store'),pcache=path.join(resources,'manager','pnpm-cache');
const cmdEnv={...env,ELECTRON_RUN_AS_NODE:'1',DSH_HOME:home,VOX_STARTUP_CONFIG:cfg,GIT_TERMINAL_PROMPT:'0',npm_config_prefix:profile,CI:'true'};
const flags=['--config.store-dir='+store,'--config.cache-dir='+pcache,'--config.ignore-scripts=true','--config.offline=true'];
function run(p,a,childEnv=env,allowFail=false){
 const r=spawnSync(p,a,{cwd:source,env:childEnv,encoding:'utf8',windowsHide:true,maxBuffer:8e6,timeout:600000});
 if(!allowFail&&r.status!==0)throw Error('Command failed: '+(r.error?.message??'')+' '+(r.stdout??'').slice(-2000)+' '+(r.stderr??'').slice(-2000));
 return r;
}
const ps=process.env.PWSH_EXE||'pwsh.exe';
const opts=['-DSHPath',dsh,'-HomePath',home,'-ResourceRoot',resources,'-CachePath',cache,'-Profile',state.profile,'-Level','all','-SharedArt','-AcceptZipVoiceNonCommercial','-AllowImportedLabWorker','-WorkerZip',workerZip,'-WorkerSha256',workerSha256];
function setup(action,extra=[],allowFail=false){
 const r=run(ps,['-NoProfile','-File',path.join(source,'VoxSetup.ps1'),'-Action',action,...opts,...extra],env,allowFail);
 console.log(JSON.stringify({action,exit:r.status,output:(r.stdout??'').slice(-2000),stderr:(r.stderr??'').slice(-1800)}));return r
}
function selected(expected){
 const m=read(manifest);
 for(const n of ['@vox/dsh-memory','@vox/dsh-companion']){assert.equal(Object.hasOwn(m.dependencies??{},n),expected);assert.equal(m.dsh.profile.bundles.includes(n),expected)}
}
async function phase(which,installed){
 const server=createServer();await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const port=server.address().port;await new Promise(ok=>server.close(ok));
 fs.writeFileSync(phaseFile,JSON.stringify({kind:'vox-setup-proof-only',phase:which,port}));
 const args=installed?[path.join(resources,'launch.mjs'),'--no-open','--port',String(port)]:['--expose-internals',cli,'--profile',state.profile,'--no-open','--port',String(port)];
 const child=spawn(installed?node:exe,args,{cwd:source,env:installed?env:cmdEnv,windowsHide:true,stdio:['ignore','pipe','pipe']});
 let logs='',exit;for(const io of [child.stdout,child.stderr])io.on('data',b=>{logs=(logs+b.toString()).slice(-5000)});
 const closed=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>{exit=code;resolve(code)})});
 const result=path.join(home,which+'.json'),deadline=Date.now()+90000;
 while(!fs.existsSync(result)||exit===undefined){
  if(Date.now()>deadline||exit!==undefined&&!fs.existsSync(result))throw Error('Isolated host phase failed: '+logs.replace(/[?&]token=[^ &\r\n]+/giu,'[redacted]').slice(-2200));
  await sleep(100);
 }
 assert.equal(await closed,0);const proof=read(result);assert.equal(proof.passed,true,JSON.stringify(proof));console.log(JSON.stringify(proof));
 assert.ok(!fs.existsSync(path.join(home,'.vox-launch.lock'))&&!fs.existsSync(path.join(home,'.vox-setup-operation.lock')),'Launcher lock cleanup failed');
}
if(resume){
 assert.equal(read(phaseFile).phase,'removed'); assert.equal(read(path.join(home,'removed.json')).passed,true);assert.equal(read(path.join(home,'installed.json')).passed,true);selected(false);const e=path.join(home,'lifecycle-session.json'),eh=sha(e),ch=sha(cfg),ph=sha(patch);setup('Install');selected(true);await phase('reinstalled',true);assert.equal(sha(e),eh);assert.equal(sha(cfg),ch);assert.equal(sha(patch),ph);console.log(JSON.stringify({passed:true,resumedAfterOfflineGitFailure:true,onlineReinstall:true,nativeSessionBytesUnchanged:true,voxMemoryAfterReinstall:true,configurationUnchanged:true}));process.exit(0);
}
selected(true);
const originalConfig=sha(cfg),before=read(manifest);
// Verify manager project's explicit prefix + stores before adding the test mock.
assert.ok(fs.existsSync(manifest));
const pnEnv={...env,npm_config_prefix:profile};
assert.equal(run(node,[pnpm,'--dir='+profile,...flags,'root'],pnEnv).stdout.trim().toLowerCase(),path.join(profile,'node_modules').toLowerCase());
assert.ok(run(node,[pnpm,'--dir='+profile,...flags,'store','path'],pnEnv).stdout.trim().toLowerCase().startsWith(store.toLowerCase()+path.sep));
assert.equal(run(node,[pnpm,'--dir='+profile,...flags,'config','get','cache-dir'],pnEnv).stdout.trim().toLowerCase(),pcache.toLowerCase());
run(exe,['--expose-internals',cli,'plugin','--profile',state.profile,'add','link:'+path.join(source,'tests','support','dsh-mock-llm'),...flags],cmdEnv);
const others=read(manifest).dsh.profile.bundles.filter(n=>!['@vox/dsh-memory','@vox/dsh-companion'].includes(n));
fs.writeFileSync(patch,[
 '- insert:',
 '    - id: vox-setup-lifecycle-test',
 '      name: '+JSON.stringify(pathToFileURL(path.join(source,'tools','windows','setup-lifecycle-fixture.mjs')).href),
 '- id: agent-default-model','  config:','    provider: vox-test','    model: mock',''
].join('\n'),{flag:fs.existsSync(patch)?'w':'wx'});
const patchHash=sha(patch);
await phase('installed',true);
const evidence=path.join(home,'lifecycle-session.json'),sessionHash=sha(evidence);
const lock=path.join(home,'.vox-launch.lock');fs.writeFileSync(lock,'synthetic lock fixture\n',{flag:'wx'});
try{assert.notEqual(setup('Uninstall',[],true).status,0);selected(true)}finally{fs.unlinkSync(lock)}
// Actual offline repair exercises exact stores and already-cached public Git packages.
setup('Repair',['-Offline']);selected(true);
assert.equal(sha(cfg),originalConfig);assert.equal(sha(patch),patchHash);assert.equal(sha(evidence),sessionHash);
setup('Uninstall');selected(false);
assert.deepEqual(read(manifest).dsh.profile.bundles,others);assert.equal(sha(cfg),originalConfig);assert.equal(sha(patch),patchHash);assert.equal(sha(evidence),sessionHash);
setup('Uninstall');selected(false);
await phase('removed',false);
const offlineReinstall=setup('Install',['-Offline'],true).status===0;if(!offlineReinstall){selected(false);assert.equal(sha(evidence),sessionHash);assert.equal(sha(cfg),originalConfig);assert.equal(sha(patch),patchHash);setup('Install');}selected(true);
await phase('reinstalled',true);
assert.equal(sha(evidence),sessionHash);assert.equal(sha(cfg),originalConfig);assert.equal(sha(patch),patchHash);
console.log(JSON.stringify({passed:true,actualGeneratedLauncher:true,offlineRepair:true,offlineReinstall,onlineReinstallRequired:!offlineReinstall,idempotentUninstall:true,inUseGuard:true,unrelatedBundleRetained:true,nativeSessionBytesUnchanged:true,voxMemoryAfterReinstall:true,configurationUnchanged:true,physicalAudio:false}));
