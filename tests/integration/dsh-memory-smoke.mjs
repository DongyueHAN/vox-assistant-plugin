// Example: node tests/integration/dsh-memory-smoke.mjs "D:/DeepSeek Harness"
// Launches the installed Windows RC.5 CLI in an isolated temporary profile.
// No real model, microphone, speaker, credentials, network download or durable profile changes.
import assert from 'node:assert/strict';
import {mkdtempSync,existsSync,readFileSync,writeFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,relative,isAbsolute,basename} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:net';
if(process.platform!=='win32'||!(process.argv[2]||process.env.DSH_INSTALL_DIR)){console.log('SKIP: pass Windows RC.5 installation directory or set DSH_INSTALL_DIR');process.exit(0)}
const base=resolve(process.argv[2]||process.env.DSH_INSTALL_DIR), exe=join(base,'DeepSeek Harness.exe');
assert.ok(existsSync(exe),'missing DSH executable');
const cli=join(base,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
const tempRoot=realpathSync(tmpdir()),home=mkdtempSync(join(tempRoot,'vox-rc5-memory-proof-'));
const env={...process.env,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_LOCAL_MEMORY_PROOF:'1'};
for(const k of Object.keys(env))if(/(TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD)/i.test(k))delete env[k];
const args=['--expose-internals',cli,'--profile','voxproof'];
let child,logs='';
try{
  const init=spawnSync(exe,[...args,'--from-default-profile','web','--dump-config'],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:8e6});
  if(init.status!==0)throw Error('Isolated profile init: '+String(init.stderr??init.error).slice(-700));
  const fixture=new URL('./rc5-memory-fixture.mjs',import.meta.url).href;
  const patch=join(home,'proof.patch.yml');
  for(const phase of ['seed-v1','seed-v3-grant','seed-v5','exercise','restart','migrated-v5','migrated-v5-restart','preset-switch','preset-restart','queued-fixture','queued-restart','catalog-archive','catalog-restart','controls','controls-restart']){
  writeFileSync(patch,[
    '- insert:', ...(['seed-v1','seed-v3-grant','seed-v5','queued-fixture'].includes(phase)?[]:['    - id: vox-memory-local','      name: '+JSON.stringify(new URL('../../packages/dsh-memory/index.js',import.meta.url).href)]),'    - id: vox-proof','      name: '+JSON.stringify(fixture),
    '    - id: preset-vox-memory-proof',"      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:', '        id: vox-companion', '        name: Xiaozi', '        plugins: []','    - id: preset-vox-ordinary-proof',"      name: '@deepseek-ai/dsh-agent-preset'",'      config:','        id: vox-ordinary-proof','        name: Ordinary','        plugins: []',
    '- id: agent-default-model', '  config:', '    provider: vox-proof', '    model: mock','',
  ].join('\n'));
  const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
  child=spawn(exe,[...args,'--patch',patch,'--port',String(port),'--no-open'],{cwd:home,env:{...env,VOX_PROOF_PORT:String(port),VOX_PROOF_PHASE:phase},windowsHide:true,stdio:['ignore','pipe','pipe']});
  for(const io of [child.stdout,child.stderr])io.on('data',b=>{logs=(logs+b.toString()).slice(-5000)});
  const deadline=Date.now()+(phase==='controls'?120000:60000), target=join(home,phase+'.json');
  while(!existsSync(target)){if(Date.now()>deadline||child.exitCode!==null)throw Error('Host proof unavailable: '+logs.replace(/[?&]token=[^ &]+/gi,'[redacted]').slice(-2300));await sleep(100)}
  const r=JSON.parse(readFileSync(target,'utf8'));if(!r.passed)throw Error((r.error??'proof failed')+'\nIsolated host log: '+logs.replace(/[?&]token=[^ &\r\n]+/giu,'[redacted]').slice(-4000));
  console.log(JSON.stringify(r));
  if(child.exitCode===null){const closed=new Promise(ok=>child.once('close',ok));child.kill();await closed;}child=undefined;
  }
} finally {
  if(child&&child.exitCode===null&&child.signalCode===null){
    const done=new Promise(ok=>child.once('close',ok));child.kill();await done;
  }
  const actual=realpathSync(home),rel=relative(tempRoot,actual);
  assert.ok(!isAbsolute(rel)&&!rel.startsWith('..')&&basename(actual).startsWith('vox-rc5-memory-proof-'),'refuse cleanup outside the isolated temporary profile');
  rmSync(actual,{recursive:true,force:true,maxRetries:4,retryDelay:120});
}
