// Real installed RC.5, its DeepSeek Messages adapter, local SSE protocol
// peer and synthetic records ONLY. No account, real profile or cloud provider.
import assert from 'node:assert/strict';
import {mkdtempSync,existsSync,readFileSync,writeFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,relative,isAbsolute,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:net';
if(process.platform!=='win32'||!(process.argv[2]||process.env.DSH_INSTALL_DIR)){console.log('SKIP: pass installed RC.5 directory');process.exit(0)}
const base=resolve(process.argv[2]||process.env.DSH_INSTALL_DIR),exe=join(base,'DeepSeek Harness.exe');
assert.ok(existsSync(exe));
const runtime=join(base,'resources','app.asar','dsh','node_modules','@deepseek-ai'),cli=join(runtime,'dsh-desktop-host','lib','cli.js');
const temp=realpathSync(tmpdir()),home=mkdtempSync(join(temp,'vox-rc5-organize-proof-'));
const env={...process.env,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_ORGANIZE_PROOF:'1',VOX_PROTOCOL_MODULE:pathToFileURL(join(runtime,'dsh-llm-deepseek','lib','index.js')).href};
for(const k of Object.keys(env))if(/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD/i.test(k))delete env[k];
const args=['--expose-internals',cli,'--profile','voxproof'];let child;
try{
 const version=spawnSync(exe,['--expose-internals',cli,'--version'],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:20000});
 assert.equal(version.stdout?.trim(),process.env.VOX_DSH_PROOF_VERSION ?? '0.3.0-rc.5');assert.equal(version.status,0);
 const init=spawnSync(exe,[...args,'--from-default-profile','web','--dump-config'],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:8e6});
 assert.equal(init.status,0,'isolated profile init failed');
 const patch=join(home,'organize.patch.yml'),fixture=new URL('./rc5-organization-fixture.mjs',import.meta.url).href;
 for(const phase of ['seed-v2','exercise','restart']){
  writeFileSync(patch,[
   '- insert:',...(phase==='seed-v2'?[]:['    - id: vox-memory-local','      name: '+JSON.stringify(new URL('../../packages/dsh-memory/index.js',import.meta.url).href)]),
   '    - id: vox-organization-proof','      name: '+JSON.stringify(fixture),
   '- id: agent-default-model','  config:','    provider: vox-protocol-proof','    model: deepseek-flash',''
  ].join('\n'));
  const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
  child=spawn(exe,[...args,'--patch',patch,'--port',String(port),'--no-open'],{cwd:home,env:{...env,VOX_PROOF_PORT:String(port),VOX_PROOF_PHASE:phase},windowsHide:true,stdio:['ignore','pipe','pipe']});
  let logs='';for(const io of [child.stdout,child.stderr])io.on('data',b=>{logs=(logs+b.toString()).slice(-6000)});
  const until=Date.now()+60000,target=join(home,phase+'.json');
  while(!existsSync(target)){if(Date.now()>until||child.exitCode!==null)throw Error('Host proof unavailable: '+logs.replace(/[?&]token=[^ &\r\n]+/giu,'[redacted]').slice(-2200));await sleep(100)}
  const result=JSON.parse(readFileSync(target,'utf8'));if(!result.passed)throw Error(result.error??'proof failed');console.log(JSON.stringify(result));
  if(child.exitCode===null){const closed=new Promise(ok=>child.once('close',ok));child.kill();await closed}child=undefined;
 }
}finally{
 if(child&&child.exitCode===null){const closed=new Promise(ok=>child.once('close',ok));child.kill();await closed}
 const actual=realpathSync(home),rel=relative(temp,actual);
 assert.ok(!isAbsolute(rel)&&!rel.startsWith('..')&&basename(actual).startsWith('vox-rc5-organize-proof-'));
 rmSync(actual,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}