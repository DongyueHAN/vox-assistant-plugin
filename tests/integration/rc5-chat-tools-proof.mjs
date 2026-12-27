// Actual installed native Agent loop using local DeepSeek Messages protocol.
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
const temp=realpathSync(tmpdir()),home=mkdtempSync(join(temp,'vox-rc5-chat-tools-proof-'));
const env={...process.env,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_CHAT_TOOLS_PROOF:'1',VOX_PROTOCOL_MODULE:pathToFileURL(join(runtime,'dsh-llm-deepseek','lib','index.js')).href};
for(const k of Object.keys(env))if(/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD/i.test(k))delete env[k];
const args=['--expose-internals',cli,'--profile','voxproof'];let child,failed=false;
try{
 const version=spawnSync(exe,['--expose-internals',cli,'--version'],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:20000});
 assert.equal(version.stdout?.trim(),process.env.VOX_DSH_PROOF_VERSION ?? '0.3.0-rc.5');assert.equal(version.status,0);
 const init=spawnSync(exe,[...args,'--from-default-profile','web','--dump-config'],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:8e6});
 assert.equal(init.status,0,'isolated profile init failed');
 const patch=join(home,'profiles','voxproof','cordis.patch.yml'),fixture=new URL('./rc5-chat-tools-fixture.mjs',import.meta.url).href;
 const launchPatch=join(home,'launch-test.patch.yml'),homePatch=join(home,'cordis.patch.yml');
 assert.ok(existsSync(patch),'native profile patch missing');
 const profilePatch=[
  '- insert:','    - id: vox-memory-local','      name: '+JSON.stringify(new URL('../../packages/dsh-memory/index.js',import.meta.url).href),
  '    - id: vox-native-tool-proof','      name: '+JSON.stringify(fixture),
  '    - id: preset-vox-native-tool-proof',"      name: '@deepseek-ai/dsh-agent-preset'",
  '      config:','        id: vox-companion','        name: Xiaozi','        plugins: []',
  '- id: agent-default-model','  config:','    provider: vox-native-tool-proof','    model: deepseek-flash',''
 ];
 writeFileSync(patch,profilePatch.filter((_,i)=>i!==1&&i!==2).join('\n'));
 for(const phase of ['seed-v4','exercise','restart','unloaded','cleanup','home-refusal','launch-refusal']){
  if(phase==='exercise')writeFileSync(patch,profilePatch.join('\n'));
  const launch=phase==='launch-refusal';
  if(phase==='home-refusal'||launch){
   const {removed}=JSON.parse(readFileSync(join(home,'native-tool-ids.json'),'utf8'));
   const changed=structuredClone(removed);changed.description=phase+' synthetic customization';
   writeFileSync(launch?launchPatch:homePatch,JSON.stringify([{id:'preset-chat',config:changed}]));
  }
  if(launch&&existsSync(homePatch))rmSync(homePatch);
  const watched=phase==='home-refusal'?homePatch:launch?launchPatch:null,original=watched?readFileSync(watched,'utf8'):null;
  const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
  child=spawn(exe,[...args,...(launch?['--patch',launchPatch]:[]),'--port',String(port),'--no-open'],{cwd:home,env:{...env,VOX_PROOF_PORT:String(port),VOX_PROOF_PHASE:phase},windowsHide:true,stdio:['ignore','pipe','pipe']});
  let logs='';for(const io of [child.stdout,child.stderr])io.on('data',b=>{logs=(logs+b.toString()).slice(-9000)});
  const safeLogs=()=>logs.replace(/[?&]token=[^ &\r\n]+/giu,'[redacted]').slice(-4500);
  const until=Date.now()+90000,target=join(home,phase+'.json');
  while(!existsSync(target)){if(Date.now()>until||child.exitCode!==null)throw Error('Host proof unavailable: '+safeLogs());await sleep(100)}
  const result=JSON.parse(readFileSync(target,'utf8'));console.log(JSON.stringify(result));
  if(result.error)throw Error(result.error+'\nIsolated host: '+safeLogs());
  if(!result.passed)failed=true;if(watched)assert.equal(readFileSync(watched,'utf8'),original,'non-profile patch was modified');
  if(child.exitCode===null){const closed=new Promise(ok=>child.once('close',ok));child.kill();await closed}child=undefined;
 }
 if(failed)throw Error('Native tool results did not meet acceptance; see case evidence above.');
}finally{
 if(child&&child.exitCode===null){const closed=new Promise(ok=>child.once('close',ok));child.kill();await closed}
 const actual=realpathSync(home),rel=relative(temp,actual);
 assert.ok(!isAbsolute(rel)&&!rel.startsWith('..')&&basename(actual).startsWith('vox-rc5-chat-tools-proof-'));
 rmSync(actual,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}