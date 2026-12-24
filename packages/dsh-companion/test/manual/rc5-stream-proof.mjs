// Example: node test/manual/rc5-stream-proof.mjs "D:/DeepSeek Harness"
// Launches the installed Windows RC.5 CLI in an isolated temporary profile.
// No real model, microphone, speaker, credentials, network download or durable profile changes.
import assert from 'node:assert/strict';
import {mkdtempSync,existsSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:net';
if(process.platform!=='win32'||!process.argv[2])throw Error('Pass the Windows RC.5 installation directory');
const base=resolve(process.argv[2]), exe=join(base,'DeepSeek Harness.exe');
assert.ok(existsSync(exe),'missing DSH executable');
const cli=join(base,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
const home=mkdtempSync(join(tmpdir(),'vox-rc5-stream-proof-'));
const env={...process.env,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_LOCAL_STREAM_PROOF:'1'};
for(const k of Object.keys(env))if(/(TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD)/i.test(k))delete env[k];
const args=['--expose-internals',cli,'--profile','voxproof'];
let child,logs='';
try{
  const init=spawnSync(exe,[...args,'--from-default-profile','web','--dump-config'],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:8e6});
  if(init.status!==0)throw Error('Isolated profile init: '+String(init.stderr??init.error).slice(-700));
  const fixture=new URL('./rc5-stream-probe-plugin.mjs',import.meta.url).href;
  const patch=join(home,'proof.patch.yml');
  writeFileSync(patch,[
    '- insert:', '    - id: vox-speech-proof','      name: '+JSON.stringify(fixture),
    '    - id: preset-vox-speech-proof',"      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:', '        id: vox-companion', '        name: Vox speech proof', '        plugins: []',
    '- id: agent-default-model', '  config:', '    provider: vox-proof', '    model: mock','',
  ].join('\n'));
  const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
  child=spawn(exe,[...args,'--patch',patch,'--port',String(port),'--no-open'],{cwd:home,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  for(const io of [child.stdout,child.stderr])io.on('data',b=>{logs=(logs+b.toString()).slice(-5000)});
  const deadline=Date.now()+60000, target=join(home,'proof.json');
  while(!existsSync(target)){if(Date.now()>deadline||child.exitCode!==null)throw Error('Host proof unavailable: '+logs.replace(/[?&]token=[^ &]+/gi,'[redacted]').slice(-2300));await sleep(100)}
  const r=JSON.parse(readFileSync(target,'utf8'));if(!r.passed)throw Error(r.error??'proof failed');
  console.log(JSON.stringify(r));
} finally {
  if(child&&child.exitCode===null&&child.signalCode===null){
    const done=new Promise(ok=>child.once('close',ok));child.kill();await done;
  }
  rmSync(home,{recursive:true,force:true,maxRetries:4,retryDelay:120});
}
