// SPDX-License-Identifier: GPL-3.0-only
// Actual 1535f04 -> current fixed plugin pin, rollback, reinstall and optional revert.
// Fresh isolated RC.1 host, synthetic native sessions, loopback mock model only.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const [hostArg,oldArg,newArg,cacheArg,proofArg,A,...rest]=process.argv.slice(2);
assert.ok(hostArg&&oldArg&&newArg&&cacheArg&&proofArg&&/^[a-f0-9]{40}$/u.test(A)&&rest.every(x=>['--accept-zipvoice-noncommercial','--revert'].includes(x))&&rest.includes('--accept-zipvoice-noncommercial'),'Usage: node setup-current-upgrade-proof.mjs <isolated RC.1 DSH host> <isolated old Setup source 4295510> <isolated new Setup source> <verified resource cache> <fresh proof root> <new product SHA> --accept-zipvoice-noncommercial [--revert]');
const norm=x=>path.resolve(x).toLowerCase();
const inside=(a,b)=>norm(a).startsWith(norm(b)+path.sep);
const tmp=fs.realpathSync(os.tmpdir());
const rootCheck=x=>{const y=fs.realpathSync(path.resolve(x));assert.equal(norm(y),norm(x),'No redirected source root');assert.ok(inside(y,tmp),'Use dedicated temporary isolated roots');assert.ok(fs.statSync(y).isDirectory());return y};
const host=rootCheck(hostArg),oldRoot=rootCheck(oldArg),newRoot=rootCheck(newArg),oldCache=rootCheck(cacheArg),proof=path.resolve(proofArg);
assert.equal(norm(path.dirname(proof)),norm(fs.realpathSync(path.dirname(proof))),'No redirected proof parent');
assert.ok(inside(proof,tmp)&&/^a-b-upgrade-proof-/u.test(path.basename(proof))&&!fs.existsSync(proof),'Fresh named proof root inside temporary directory only');
const roots=[host,oldRoot,newRoot,oldCache,proof];
for(let i=0;i<roots.length;i++)for(let j=i+1;j<roots.length;j++) assert.ok(norm(roots[i])!==norm(roots[j])&&!inside(roots[i],roots[j])&&!inside(roots[j],roots[i]),'Input and output roots must not overlap');
const OLD_SETUP='42955102736308c034e688d97ac3d01d1812ee71',OLD='1535f04c9d1fed71d0a23d41393a53666b307c1a',WORKER='fff4e931e582a3cf5fbb48667320d27ab7a41046986ed69972fd101354a66ac0';
assert.notEqual(A,OLD);
const exe=path.join(host,'DeepSeek Harness.exe'),rt=path.join(host,'resources/runtime/primary-runtime/dependencies'),node=path.join(rt,'node/bin/node.exe'),pnpm=path.join(rt,'pnpm/bin/pnpm.cjs'),cli=path.join(host,'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js');
const fixture=path.join(path.dirname(fileURLToPath(import.meta.url)),'setup-current-upgrade-fixture.mjs'),fixtureSource=path.join(proof,'fixture-source');
const home=path.join(proof,'home'),res=path.join(proof,'resources'),cache=path.join(proof,'cache'),profileId='vox-upgrade-default-test';
const profile=path.join(home,'profiles',profileId),manifest=path.join(profile,'package.json'),patch=path.join(profile,'cordis.patch.yml'),phaseFile=path.join(home,'setup-a-b-upgrade-phase.json');
const receipt=path.join(res,'setup-receipt.json'),cfg=path.join(res,'voice.local.json'),classic=path.join(res,'classic'),store=path.join(res,'manager/pnpm-store'),pcache=path.join(res,'manager/pnpm-cache'),manager=path.join(res,'manager'),scratch=path.join(manager,'user');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/u,''));
const digest=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const redact=s=>s.replace(/[?&]token=[^&\s]+/giu,'[redacted]');
const env=Object.fromEntries(Object.entries(process.env).filter(([n])=>!(/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|^VOX_|^DSH_|^NPM_CONFIG_|^PNPM_|^GIT_CONFIG|^GIT_DIR$|^GIT_WORK_TREE$|^GIT_INDEX_FILE$|^GIT_ASKPASS$|^SSH_ASKPASS$|^NODE_PATH$|^NODE_OPTIONS$|^ELECTRON_RUN_AS_NODE$/i.test(n))));
function run(exe,args,{environment=env,cwd=oldRoot,allowFailure=false,timeout=600000}={}){
 const r=spawnSync(exe,args,{cwd,env:environment,encoding:'utf8',windowsHide:true,maxBuffer:12e6,timeout});
 if(!allowFailure&&r.status!==0)throw Error('Command failed '+(r.error?.message??'')+' '+redact(r.stderr??'').slice(-1600)+' '+redact(r.stdout??'').slice(-1000));
 return r;
}
// Read-only Git and executable checks, before creating any target.
assert.equal(run('git.exe',['-C',oldRoot,'rev-parse','HEAD']).stdout.trim(),OLD_SETUP);
assert.equal(run('git.exe',['-C',oldRoot,'status','--porcelain','--untracked-files=no']).stdout.trim(),'','Old Setup tracked sources must match 4295510');
for(const f of [exe,node,pnpm,fixture])assert.ok(fs.statSync(f).isFile());
const options=['-DSHPath',host,'-HomePath',home,'-ResourceRoot',res,'-CachePath',cache,'-Profile',profileId,'-Level','all','-AcceptZipVoiceNonCommercial'];
const ps=process.env.PWSH_EXE||'pwsh.exe';
const runs=[];
function setup(root,action,extra=[],allowFailure=false,label=action){
 const r=run(ps,['-NoProfile','-File',path.join(root,'VoxSetup.ps1'),'-Action',action,...options,...extra],{cwd:root,allowFailure});
 const log=path.join(proof,label+'.log');fs.writeFileSync(log,redact(r.stdout??'')+'\n'+redact(r.stderr??''),{flag:'wx'});
 const brief={action,label,exit:r.status,stdout:redact(r.stdout??'').slice(-1000),stderr:redact(r.stderr??'').slice(-1200),downloads:(r.stderr??'').split(/\r?\n/).filter(s=>s.includes('[download '))};
 runs.push({label,exit:r.status,downloads:brief.downloads.length});console.log(JSON.stringify(brief));return r;
}
function plan(root,label,revision){
 const r=setup(root,'Plan',[],false,label),p=JSON.parse(r.stdout);
 assert.equal(p.revision,revision);assert.equal(p.worker.sha256,WORKER);assert.equal(p.worker.developerLabException,false);
 assert.equal(p.resources.length,31);assert.equal(p.resources.filter(x=>x.sha256===WORKER).length,1);return p;
}
const specs=rev=>Object.fromEntries(['@vox/dsh-memory','@vox/dsh-companion'].map(n=>[n,'github:DongyueHAN/vox-assistant-plugin#'+rev+'&path:/packages/'+n.split('/')[1]]));
function selected(rev){const m=read(manifest);for(const [n,s]of Object.entries(specs(rev??OLD))){assert.equal(m.dependencies?.[n],rev?s:undefined);assert.equal(m.dsh.profile.bundles.includes(n),!!rev)}}
function unrelated(){const m=read(manifest);return JSON.stringify({deps:Object.fromEntries(Object.entries(m.dependencies??{}).filter(([n])=>!['@vox/dsh-memory','@vox/dsh-companion'].includes(n)).sort()),bundles:m.dsh.profile.bundles.filter(n=>!['@vox/dsh-memory','@vox/dsh-companion'].includes(n))})}
function managerEnv(){for(const f of ['npmrc','npmrc-global','gitconfig'])assert.ok(fs.statSync(path.join(scratch,f)).isFile());
 return {...env,HOME:scratch,USERPROFILE:scratch,GIT_CONFIG_GLOBAL:path.join(scratch,'gitconfig'),GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never',npm_config_prefix:profile,npm_config_userconfig:path.join(scratch,'npmrc'),npm_config_globalconfig:path.join(scratch,'npmrc-global'),npm_config_cache:pcache,npm_config_store_dir:store,npm_config_ignore_scripts:'true',PNPM_HOME:path.join(manager,'pnpm-home'),CI:'true'};
}
function flags(){return ['--config.store-dir='+store,'--config.cache-dir='+pcache,'--config.state-dir='+path.join(manager,'pnpm-state'),'--config.ignore-scripts=true','--config.offline=true']}
function isolatedCliEnv(){return {...managerEnv(),DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_STARTUP_CONFIG:cfg}}
function installMock(){
 assert.ok(fs.existsSync(manifest));
 const pe=managerEnv(),f=flags();
 assert.equal(run(node,[pnpm,'--dir='+profile,...f,'root'],{environment:pe,cwd:profile}).stdout.trim().toLowerCase(),path.join(profile,'node_modules').toLowerCase());
 assert.ok(run(node,[pnpm,'--dir='+profile,...f,'store','path'],{environment:pe,cwd:profile}).stdout.trim().toLowerCase().startsWith(store.toLowerCase()+path.sep));
 assert.equal(run(node,[pnpm,'--dir='+profile,...f,'config','get','cache-dir'],{environment:pe,cwd:profile}).stdout.trim().toLowerCase(),pcache.toLowerCase());
 run(exe,['--expose-internals',cli,'plugin','--profile',profileId,'add','link:'+path.join(oldRoot,'tests/support/dsh-mock-llm'),...f],{environment:isolatedCliEnv(),cwd:profile});
 const previous=fs.readFileSync(patch,'utf8').split(/\r?\n/).filter(x=>x.trim()&&!x.trim().startsWith('#')).join('').trim();
 assert.equal(previous,'[]');
 fs.writeFileSync(patch,['- insert:','    - id: vox-a-b-upgrade-fixture','      name: '+JSON.stringify(pathToFileURL(fixture).href),'- id: agent-default-model','  config:','    provider: vox-test','    model: mock',''].join('\n'));
}
function freezeFixtureSource(){
 // Preserve only installed old-product code and its Zod dependency, never session data.
 // Resolve inside the independent official manager's node_modules, then copy.
 const prefix=path.join(profile,'node_modules');
 for(const name of ['dsh-memory','dsh-companion']){
  const from=fs.realpathSync(path.join(prefix,'@vox',name)),to=path.join(fixtureSource,'packages',name);
  assert.ok(inside(from,prefix));fs.mkdirSync(to,{recursive:true});
  fs.copyFileSync(path.join(from,'package.json'),path.join(to,'package.json'));
  fs.cpSync(path.join(from,'src'),path.join(to,'src'),{recursive:true,errorOnExist:true});
  if(name==='dsh-memory'){
   const req=createRequire(path.join(from,'package.json')),zod=fs.realpathSync(path.dirname(req.resolve('zod/package.json')));
   assert.ok(inside(zod,prefix));fs.mkdirSync(path.join(to,'node_modules'));
   fs.cpSync(zod,path.join(to,'node_modules/zod'),{recursive:true,dereference:true,errorOnExist:true});
  }
 }
}
const phaseResults={};
async function phase(which,installed=true){
 const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
 const protocolModule=pathToFileURL(path.join(host,'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-llm-deepseek/lib/index.js')).href;
 fs.writeFileSync(phaseFile,JSON.stringify({kind:'vox-a-b-upgrade-proof',phase:which,port,protocolModule,fixtureSource}));
 const argv=installed?[path.join(res,'launch.mjs'),'--no-open','--port',String(port)]:['--expose-internals',cli,'--profile',profileId,'--no-open','--port',String(port)];
 const child=spawn(installed?node:exe,argv,{cwd:home,env:installed?env:isolatedCliEnv(),windowsHide:true,stdio:['ignore','pipe','pipe']});
 let logs='',exit;for(const io of [child.stdout,child.stderr])io.on('data',b=>logs=(logs+b.toString()).slice(-8000));
 const closed=new Promise((ok,no)=>{child.once('error',no);child.once('close',c=>{exit=c;ok(c)})});
 const result=path.join(home,'setup-a-b-'+which+'.json'),end=Date.now()+120000;
 try{
  while(!fs.existsSync(result)||exit===undefined){if(Date.now()>end||exit!==undefined&&!fs.existsSync(result))throw Error('Native phase error: '+redact(logs).slice(-3000));await sleep(100)}
  assert.equal(await closed,0);const p=read(result);assert.equal(p.passed,true,JSON.stringify(p));phaseResults[which]=p;console.log(JSON.stringify(p));
  assert.ok(!fs.existsSync(path.join(home,'.vox-launch.lock'))&&!fs.existsSync(path.join(home,'.vox-setup-operation.lock')));
 }finally{if(exit===undefined){child.kill();await Promise.race([closed,sleep(5000)])}}
}
function cacheSnapshot(pins){return Object.fromEntries(pins.map(p=>{const f=path.join(cache,p.sha256+'.blob');assert.equal(fs.statSync(f).size,p.bytes);assert.equal(digest(f),p.sha256);return [p.sha256,{bytes:p.bytes,sha:p.sha256}]}))}
function workerSnapshot(){const r=read(path.join(classic,'classic-receipt.json'));assert.equal(r.workerZipSha256,WORKER);const w=read(path.join(classic,'native/worker-receipt.json'));assert.equal(w.kind,'compiled');return {receipt:digest(path.join(classic,'classic-receipt.json')),ear:digest(path.join(classic,'native/xiaoziears.exe')),tts:digest(path.join(classic,'native/xiaozitts.exe'))}}
fs.mkdirSync(proof);
const p0=plan(oldRoot,'old-plan',OLD);assert.ok(!fs.existsSync(home)&&!fs.existsSync(res)&&!fs.existsSync(cache));
fs.mkdirSync(cache);fs.writeFileSync(path.join(cache,'.vox-setup-owner.json'),JSON.stringify({schema:1,kind:'vox-content-cache'})+'\n',{flag:'wx'});
for(const p of p0.resources){const from=path.join(oldCache,p.sha256+'.blob'),to=path.join(cache,p.sha256+'.blob');assert.equal(fs.statSync(from).size,p.bytes);assert.equal(digest(from),p.sha256);fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);assert.equal(digest(to),p.sha256)}
const cacheBase=cacheSnapshot(p0.resources);console.log(JSON.stringify({prepared:true,all31PinsVerified:true,workerCacheReused:true,noModelColdDownload:true}));
setup(oldRoot,'Install',[],false,'old-install');selected(OLD);freezeFixtureSource();const initialCfg=digest(cfg),initialWorker=workerSnapshot();
installMock();const patchHash=digest(patch),others=unrelated();
await phase('seed');
const seedFile=path.join(home,'setup-a-b-synthetic-receipt.json'),seedHash=digest(seedFile);
setup(oldRoot,'Uninstall',[],false,'old-temporary-remove-for-legacy-fixture');selected(null);assert.equal(digest(cfg),initialCfg);assert.equal(unrelated(),others);
await phase('legacy-seed',false);
setup(oldRoot,'Install',[],false,'old-reinstall-legacy-fixture');selected(OLD);
await phase('old-ready');
const originalReceiptHash=digest(receipt),configHash=digest(cfg),manifestHash=digest(manifest),workerBase=workerSnapshot();
assert.equal(configHash,initialCfg);assert.deepEqual(workerBase,initialWorker);
const p1=plan(newRoot,'new-plan',A);assert.deepEqual(p1.resources.map(({sha256,bytes})=>({sha256,bytes})),p0.resources.map(({sha256,bytes})=>({sha256,bytes})));
const failed=setup(newRoot,'Install',['-Offline'],true,'new-offline-upgrade-expected-failure');
assert.notEqual(failed.status,0,'Expected unavailable new Git SHA in clean old manager store');
selected(OLD);assert.equal(digest(receipt),originalReceiptHash);assert.equal(digest(cfg),configHash);assert.equal(digest(manifest),manifestHash);assert.equal(digest(patch),patchHash);assert.equal(digest(seedFile),seedHash);assert.equal(unrelated(),others);assert.deepEqual(workerSnapshot(),workerBase);assert.deepEqual(cacheSnapshot(p0.resources),cacheBase);
await phase('old-after-failure');
setup(newRoot,'Install',[],false,'new-online-upgrade');selected(A);assert.equal(read(receipt).revision,A);assert.equal(digest(cfg),configHash);assert.equal(digest(patch),patchHash);assert.equal(unrelated(),others);assert.deepEqual(workerSnapshot(),workerBase);
await phase('new-after-upgrade');
setup(newRoot,'Check',['-Offline'],false,'new-check');setup(newRoot,'Repair',['-Offline'],false,'new-offline-repair');selected(A);assert.equal(digest(cfg),configHash);
setup(newRoot,'Uninstall',[],false,'new-uninstall');selected(null);assert.equal(unrelated(),others);assert.equal(digest(patch),patchHash);
await phase('removed',false);
setup(newRoot,'Uninstall',[],false,'new-uninstall-repeat');selected(null);
setup(newRoot,'Install',[],false,'new-reinstall');selected(A);
await phase('reinstalled');
if(rest.includes('--revert')){
 setup(oldRoot,'Install',[],false,'explicit-old-revert');selected(OLD);assert.equal(digest(cfg),configHash);await phase('reverted');
 setup(newRoot,'Install',[],false,'explicit-new-reupgrade');selected(A);await phase('reupgraded');
}
assert.equal(digest(seedFile),seedHash);assert.equal(digest(cfg),configHash);assert.equal(digest(patch),patchHash);assert.equal(unrelated(),others);assert.deepEqual(workerSnapshot(),workerBase);assert.deepEqual(cacheSnapshot(p0.resources),cacheBase);
const result={passed:true,oldSetupSource:OLD_SETUP,old:OLD,new:A,oldMemoryAndNativeSessionsSeeded:true,syntheticLegacyGrantInsertedViaActualStorageDomainWhileVoxUnloaded:true,globalAuthorizationExplicitlyConfirmedAndPersisted:true,failedOfflineUpgradeSafeRollback:true,oldReceiptRestoredExactly:true,oldStartupBytesUnchanged:true,oldProfileManifestExact:true,oldWorkerAndAll31CachedResourcesUnchanged:true,onlineUpgrade:true,newPackagePinActual:true,oldMemoryIdentityAndNativeEventsPreserved:true,newNativeHistoryAuthorizeAndRead:true,offlineRepair:true,uninstallAndReinstall:true,unrelatedProviderAndPatchRetained:true,explicitOldRevert:rest.includes('--revert'),physicalAudio:false,realRemoteModel:false,phaseResults,runs};
fs.writeFileSync(path.join(proof,'a-b-upgrade-proof-final.json'),JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));
