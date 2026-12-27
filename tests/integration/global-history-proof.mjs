import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:net';
const [baseArg,version,homeArg]=process.argv.slice(2);
if(process.platform!=='win32'||!baseArg||!version||!homeArg)throw Error('Usage: node global-history-proof.mjs <host directory> <expected version> <new isolated proof home>');
const base=resolve(baseArg),home=resolve(homeArg);assert.ok(basename(home).startsWith('vox-global-native-proof-'));assert.ok(!existsSync(home),'fresh isolation required');
mkdirSync(home,{recursive:true});
const exe=join(base,'DeepSeek Harness.exe'),runtime=join(base,'resources','app.asar','dsh','node_modules','@deepseek-ai'),cli=join(runtime,'dsh-desktop-host','lib','cli.js');
assert.ok(existsSync(exe));const env={...process.env,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_GLOBAL_HISTORY_PROOF:'1',VOX_PROTOCOL_MODULE:pathToFileURL(join(runtime,'dsh-llm-deepseek','lib','index.js')).href};
for(const key of Object.keys(env))if(/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD/i.test(key))delete env[key];
const args=['--expose-internals',cli,'--profile','voxproof'];let child;
try{
 const actual=spawnSync(exe,['--expose-internals',cli,'--version'],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:20000});
 assert.equal(actual.status,0);assert.equal(actual.stdout.trim(),version);
 const init=spawnSync(exe,[...args,'--from-default-profile','web','--dump-config'],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:8e6});
 assert.equal(init.status,0,'isolated initialization failed');
 const patch=join(home,'profiles','voxproof','cordis.patch.yml'),fixture=new URL('./global-history-fixture.mjs',import.meta.url).href;
 assert.ok(existsSync(patch));
 const common=['    - id: vox-global-proof','      name: '+JSON.stringify(fixture),
  '    - id: preset-vox-global-proof',"      name: '@deepseek-ai/dsh-agent-preset'",'      config:','        id: vox-companion','        name: Xiaozi','        plugins: []',
  '- id: agent-default-model','  config:','    provider: vox-global-proof','    model: deepseek-flash',''];
 for(const phase of ['seed','exercise','restart']){
  if(phase!=='restart')writeFileSync(patch,['- insert:',...(phase==='seed'?[]:['    - id: vox-memory-local','      name: '+JSON.stringify(new URL('../../packages/dsh-memory/index.js',import.meta.url).href)]),...common].join('\n'));
  const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
  child=spawn(exe,[...args,'--port',String(port),'--no-open'],{cwd:home,env:{...env,VOX_PROOF_PORT:String(port),VOX_PROOF_PHASE:phase},windowsHide:true,stdio:['ignore','pipe','pipe']});
  let logs='';for(const io of [child.stdout,child.stderr])io.on('data',b=>logs=(logs+b.toString()).slice(-12000));
  const target=join(home,phase+'.json'),end=Date.now()+120000;
  while(!existsSync(target)){if(Date.now()>end||child.exitCode!==null)throw Error('Native proof unavailable '+logs.replace(/[?&]token=[^ &\r\n]+/gi,'[redacted]').slice(-6000));await sleep(60)}
  const result=JSON.parse(readFileSync(target,'utf8'));console.log(JSON.stringify({version,...result}));
  if(result.error||!result.passed)throw Error('Native proof failed '+(result.error??'')+'\n'+logs.replace(/[?&]token=[^ &\r\n]+/gi,'[redacted]').slice(-6000));
  if(child.exitCode===null){const wait=new Promise(ok=>child.once('close',ok));child.kill();await wait}child=undefined;
 }
}finally{if(child&&child.exitCode===null){const wait=new Promise(ok=>child.once('close',ok));child.kill();await wait}}
