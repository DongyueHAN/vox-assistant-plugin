// SPDX-License-Identifier: GPL-3.0-only
// Historical 7f89236 -> 1535f04 proof; run from the installer revision that
// still pins 1535f04 (e.g. 4295510), not a newer product-pinned Setup.
// Run only against an old Setup-created, isolated, empty synthetic test home.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {REVISION} from './vox-setup.mjs';
assert.equal(REVISION,'1535f04c9d1fed71d0a23d41393a53666b307c1a','Historical 7f89236→1535f04 proof requires an installer pinned to 1535f04; use the current upgrade proof for a later pin.');
const [host,home,res]=process.argv.slice(2).map(x=>path.resolve(x));
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/u,''));
const digest=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const marker=read(path.join(home,'.vox-isolated-home.json'));
const receipt=path.join(res,'setup-receipt.json'),beforeReceipt=read(receipt),cfg=path.join(res,'voice.local.json');
const OLD='7f892368d86702c92cd9ddd2725fb343d11bc80a',NEW='1535f04c9d1fed71d0a23d41393a53666b307c1a';
assert.equal(marker.kind,'vox-isolated-local');assert.equal(beforeReceipt.existing,false);assert.equal(beforeReceipt.phase,'installed');assert.equal(beforeReceipt.revision,OLD);assert.equal(beforeReceipt.home,home);assert.equal(beforeReceipt.resources,res);assert.equal(beforeReceipt.dsh,host);assert.match(marker.profile,/^vox-upgrade-.*test$/);assert.equal(marker.profile,beforeReceipt.profile);
const profile=path.join(home,'profiles',marker.profile),manifest=path.join(profile,'package.json'),patch=path.join(profile,'cordis.patch.yml'),phaseFile=path.join(home,'setup-upgrade-phase.json');
assert.ok(!fs.existsSync(phaseFile)&&fs.readFileSync(patch,'utf8').split(/\r?\n/).filter(s=>s.trim()&&!s.trim().startsWith('#')).join('').trim()==='[]','Fresh profile only');
const exe=path.join(host,'DeepSeek Harness.exe'),rt=path.join(host,'resources','runtime','primary-runtime','dependencies'),node=path.join(rt,'node','bin','node.exe'),pnpm=path.join(rt,'pnpm','bin','pnpm.cjs'),cli=path.join(host,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!(/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|^VOX_|^DSH_|^NPM_CONFIG_|^PNPM_|^NODE_OPTIONS$|^ELECTRON_RUN_AS_NODE$/i.test(k))));
const pe={...env,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_STARTUP_CONFIG:cfg,npm_config_prefix:profile,GIT_TERMINAL_PROMPT:'0',CI:'true'};
const store=path.join(res,'manager','pnpm-store'),cache=path.join(res,'manager','pnpm-cache');
const flags=['--config.store-dir='+store,'--config.cache-dir='+cache,'--config.ignore-scripts=true','--config.offline=true'];
function run(executable,args,{environment=env,cwd=root,allowFailure=false}={}){
 const r=spawnSync(executable,args,{cwd,env:environment,encoding:'utf8',windowsHide:true,maxBuffer:8e6,timeout:600000});
 if(!allowFailure&&r.status!==0)throw Error('Command failed '+(r.error?.message??'')+' '+(r.stderr??'').slice(-1600)+' '+(r.stdout??'').slice(-1000));return r;
}
const specs=(revision)=>Object.fromEntries(['@vox/dsh-memory','@vox/dsh-companion'].map(n=>[n,'github:DongyueHAN/vox-assistant-plugin#'+revision+'&path:/packages/'+n.split('/')[1]]));
function selected(revision){const m=read(manifest);for(const [n,s] of Object.entries(specs(revision??NEW))){assert.equal(m.dependencies?.[n],revision?s:undefined);assert.equal(m.dsh.profile.bundles.includes(n),!!revision)}}
selected(OLD);
const unrelatedBefore=()=>{const m=read(manifest);return JSON.stringify({deps:Object.fromEntries(Object.entries(m.dependencies).filter(([n])=>!n.startsWith('@vox/dsh-memory')&&!n.startsWith('@vox/dsh-companion')).sort()),bundles:m.dsh.profile.bundles.filter(n=>!['@vox/dsh-memory','@vox/dsh-companion'].includes(n))})};
const penv={...env,npm_config_prefix:profile};
assert.equal(run(node,[pnpm,'--dir='+profile,...flags,'root'],{environment:penv,cwd:profile}).stdout.trim().toLowerCase(),path.join(profile,'node_modules').toLowerCase());
assert.ok(run(node,[pnpm,'--dir='+profile,...flags,'store','path'],{environment:penv,cwd:profile}).stdout.trim().toLowerCase().startsWith(store.toLowerCase()+path.sep));
assert.equal(run(node,[pnpm,'--dir='+profile,...flags,'config','get','cache-dir'],{environment:penv,cwd:profile}).stdout.trim().toLowerCase(),cache.toLowerCase());
run(exe,['--expose-internals',cli,'plugin','--profile',marker.profile,'add','link:'+path.join(root,'tests','support','dsh-mock-llm'),...flags],{environment:pe,cwd:profile});
fs.writeFileSync(patch,['- insert:','    - id: vox-setup-upgrade-fixture','      name: '+JSON.stringify(pathToFileURL(path.join(root,'tools','windows','setup-upgrade-fixture.mjs')).href),'- id: agent-default-model','  config:','    provider: vox-test','    model: mock',''].join('\n'));
const patchHash=digest(patch),configHash=digest(cfg),unrelated=unrelatedBefore();
const opts=['-DSHPath',host,'-HomePath',home,'-ResourceRoot',res,'-Profile',marker.profile,'-Level','text'];
function setup(action,extra=[],allowFailure=false){
 const r=run(process.env.PWSH_EXE||'pwsh.exe',['-NoProfile','-File',path.join(root,'VoxSetup.ps1'),'-Action',action,...opts,...extra],{allowFailure});
 console.info(JSON.stringify({action,extra,exit:r.status,stdout:(r.stdout??'').slice(-900),stderr:(r.stderr??'').slice(-1300)}));return r;
}
async function phase(which,viaLauncher=true){
 const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
 fs.writeFileSync(phaseFile,JSON.stringify({kind:'vox-setup-upgrade-proof',phase:which,port}));
 const argv=viaLauncher?[path.join(res,'launch.mjs'),'--no-open','--port',String(port)]:['--expose-internals',cli,'--profile',marker.profile,'--no-open','--port',String(port)];
 const child=spawn(viaLauncher?node:exe,argv,{cwd:home,env:viaLauncher?env:pe,windowsHide:true,stdio:['ignore','pipe','pipe']});
 let logs='',exit;for(const io of [child.stdout,child.stderr])io.on('data',b=>logs=(logs+b.toString()).slice(-8000));
 const closed=new Promise((ok,no)=>{child.once('error',no);child.once('close',c=>{exit=c;ok(c)})});
 const result=path.join(home,'setup-upgrade-'+which+'.json'),end=Date.now()+90000;
 while(!fs.existsSync(result)||exit===undefined){if(Date.now()>end||exit!==undefined&&!fs.existsSync(result)){throw Error('Native phase error: '+logs.replace(/[?&]token=[^&\s]+/gi,'[redacted]').slice(-2000))}await sleep(100)}
 assert.equal(await closed,0);const proof=read(result);assert.equal(proof.passed,true,JSON.stringify(proof));console.log(JSON.stringify(proof));
 assert.ok(!fs.existsSync(path.join(home,'.vox-launch.lock'))&&!fs.existsSync(path.join(home,'.vox-setup-operation.lock')));
}
await phase('seed');
const seedFile=path.join(home,'setup-upgrade-synthetic-receipt.json'),seedHash=digest(seedFile),oldReceiptHash=digest(receipt);
// First attempt intentionally offline. New main Git tar metadata isn't in this fresh cache.
const failed=setup('Install',['-Offline'],true);
assert.notEqual(failed.status,0,'Expected verified clean store to reject unavailable new Git package offline');
selected(OLD);assert.equal(digest(receipt),oldReceiptHash);assert.equal(digest(cfg),configHash);
assert.equal(unrelatedBefore(),unrelated);assert.equal(digest(patch),patchHash);
await phase('old-after-failure');
setup('Install');selected(NEW);assert.equal(read(receipt).revision,NEW);assert.equal(digest(cfg),configHash);assert.equal(unrelatedBefore(),unrelated);assert.equal(digest(patch),patchHash);
await phase('new-after-upgrade');
setup('Check');setup('Repair',['-Offline']);selected(NEW);assert.equal(digest(cfg),configHash);
setup('Uninstall');selected(null);assert.equal(unrelatedBefore(),unrelated);assert.equal(digest(patch),patchHash);await phase('removed',false);
setup('Uninstall');selected(null);
setup('Install');selected(NEW);await phase('reinstalled');
assert.equal(digest(seedFile),seedHash);assert.equal(digest(cfg),configHash);assert.equal(digest(patch),patchHash);assert.equal(unrelatedBefore(),unrelated);
console.log(JSON.stringify({passed:true,old:OLD,new:NEW,failedOfflineUpgradeSafeRollback:true,oldStartupBytesUnchanged:true,oldReceiptRestoredExactly:true,onlineUpgrade:true,oldSessionAndMemoryPreserved:true,globalHistoryDefaultOff:true,unconfirmedEnableDenied:true,offlineRepair:true,uninstallAndReinstall:true,unrelatedProviderAndPatchRetained:true}));
