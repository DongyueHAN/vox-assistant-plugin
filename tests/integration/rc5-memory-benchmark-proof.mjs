// Level 2 benchmark: actual RC.5 native Agent loop, controlled loopback SSE.
// Usage: node tests/integration/rc5-memory-benchmark-proof.mjs <DSH> [arm checkout]
// The fixture is identical for baseline/candidate; the arm supplies only plugin/bridge code.
import assert from 'node:assert/strict';
import {mkdtempSync,existsSync,readFileSync,writeFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,relative,isAbsolute,basename} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
assert.equal(process.platform,'win32','RC.5 Windows installation required');
assert.ok(process.argv[2],'pass installed DSH RC.5 directory');
const arm=realpathSync(resolve(process.argv[3]??fileURLToPath(new URL('../..',import.meta.url))));
const base=realpathSync(resolve(process.argv[2])),exe=join(base,'DeepSeek Harness.exe');
const runtime=join(base,'resources','app.asar','dsh','node_modules','@deepseek-ai'),cli=join(runtime,'dsh-desktop-host','lib','cli.js');
const fixture=new URL('./rc5-memory-benchmark-fixture.mjs',import.meta.url);
const memory=join(arm,'packages','dsh-memory','index.js'),bridge=join(arm,'packages','dsh-companion','src','bridge.js');
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
for(const p of [exe,memory,bridge])assert.ok(existsSync(p),'missing required local file');
const temp=realpathSync(tmpdir()),home=mkdtempSync(join(temp,'vox-rc5-memory-benchmark-'));
// No user's DSH home/profile, no remote provider selected, no inherited API secrets.
const env={...process.env,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_MEMORY_BENCHMARK:'1',VOX_BENCH_BRIDGE:pathToFileURL(bridge).href,VOX_PROTOCOL_MODULE:pathToFileURL(join(runtime,'dsh-llm-deepseek','lib','index.js')).href};
for(const k of Object.keys(env))if(/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|PROXY/i.test(k))delete env[k];
const args=['--expose-internals',cli,'--profile','voxbench'];let child;
try{
 const version=spawnSync(exe,['--expose-internals',cli,'--version'],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:20000});
 assert.equal(version.status,0);assert.equal(version.stdout?.trim(),process.env.VOX_DSH_PROOF_VERSION ?? '0.3.0-rc.5');
 const init=spawnSync(exe,[...args,'--from-default-profile','web','--dump-config'],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:8e6});
 assert.equal(init.status,0,'isolated profile init failed');
 const patch=join(home,'benchmark.patch.yml');
 writeFileSync(patch,[
  '- insert:','    - id: vox-memory-local','      name: '+JSON.stringify(pathToFileURL(memory).href),
  '    - id: vox-memory-benchmark','      name: '+JSON.stringify(fixture.href),
  '    - id: preset-vox-native-tool-proof',"      name: '@deepseek-ai/dsh-agent-preset'",
  '      config:','        id: vox-companion','        name: Xiaozi','        plugins: []',
  '- id: agent-default-model','  config:','    provider: vox-memory-benchmark','    model: deepseek-flash',''
 ].join('\n'));
 const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
 child=spawn(exe,[...args,'--patch',patch,'--port',String(port),'--no-open'],{cwd:home,env:{...env,VOX_PROOF_PORT:String(port)},windowsHide:true,stdio:['ignore','pipe','pipe']});
 // No raw requests, auth payloads, transcripts, or reasoning in stdout.
 let hostWarnings=0;for(const io of [child.stdout,child.stderr])io.on('data',b=>{if(/warning/i.test(b.toString()))hostWarnings++});
 const until=Date.now()+180000,target=join(home,'benchmark.json');
 while(!existsSync(target)){if(Date.now()>until||child.exitCode!==null)throw Error('isolated host exited or timed out; warning count '+hostWarnings);await sleep(100)}
 const result=JSON.parse(readFileSync(target,'utf8'));
 if(result.error)throw Error(result.error);
 const files=['packages/dsh-memory/src/core/search.js','packages/dsh-memory/src/dsh/recall.js','packages/dsh-memory/src/dsh/tools.js','packages/dsh-memory/src/core/prompt.js','packages/dsh-memory/index.js','packages/dsh-companion/src/bridge.js'];
 const manifest={schema:1,level:2,dsh:version.stdout.trim(),node:process.version,platform:process.platform,provider:'loopback-scripted-DeepSeek-Messages',model:'deepseek-flash (synthetic endpoint, not a model evaluation)',thinking:'disabled',profile:'isolated-temporary',fixtureSha256:hash(fileURLToPath(fixture)),runnerSha256:hash(fileURLToPath(import.meta.url)),armFiles:Object.fromEntries(files.map(p=>[p,hash(join(arm,p))])),remoteRequests:0,usage:'synthetic SSE counters only, no billable token measurement'};
 console.log(JSON.stringify({manifest,...result}));
 if(!result.hardPassed)throw Error('Level 2 dispatch/safety failure');
}finally{
 if(child&&child.exitCode===null){const closed=new Promise(ok=>child.once('close',ok));child.kill();await closed}
 const actual=realpathSync(home),rel=relative(temp,actual);
 assert.ok(!isAbsolute(rel)&&!rel.startsWith('..')&&basename(actual).startsWith('vox-rc5-memory-benchmark-'));
 rmSync(actual,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}