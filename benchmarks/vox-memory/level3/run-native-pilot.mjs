// Level 3 runner. Actual requests only when invoked --mode run under a fresh
// official isolated login home; default is preflight and denies any LLM stream.
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,realpathSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,basename,dirname,relative,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createServer} from 'node:net';
import {setTimeout as sleep} from 'node:timers/promises';
const here=dirname(fileURLToPath(import.meta.url));
const repo=resolve(here,'../../..');
const opt=Object.fromEntries(process.argv.slice(2).flatMap((x,i,a)=>x.startsWith('--')?[[x.slice(2),a[i+1]]]:[]));
const mode=opt.mode??'preflight';assert.ok(['preflight','run'].includes(mode));
const arm=opt.arm??'baseline';assert.ok(['baseline','candidate'].includes(arm));
assert.equal(process.platform,'win32');const install=realpathSync(opt.dsh);
const exe=join(install,'DeepSeek Harness.exe'),cli=join(install,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
assert.ok(existsSync(exe)&&existsSync(cli.replace(/app\.asar.*$/u,'app.asar')));
let home;
if(!opt.home){
 assert.equal(mode,'preflight','real pilot requires a user-authenticated isolated home');
 home=mkdtempSync(join(realpathSync(tmpdir()),'vox-dsh-level3-auth-'));
 writeFileSync(join(home,'vox-level3-auth.json'),JSON.stringify({schema:1,purpose:'vox-memory-level3-auth',profile:'web',host:'127.0.0.1',createdAt:new Date().toISOString(),pid:0}),{flag:'wx'});
}else home=realpathSync(resolve(opt.home));
const rel=relative(realpathSync(tmpdir()),home);
assert.ok(!isAbsolute(rel)&&!rel.startsWith('..')&&basename(home).startsWith('vox-dsh-level3-auth-'),'not a fresh marked temporary HOME');
const marker=JSON.parse(readFileSync(join(home,'vox-level3-auth.json'),'utf8'));
assert.equal(marker.schema,1);assert.equal(marker.purpose,'vox-memory-level3-auth');assert.equal(marker.host,'127.0.0.1');
if(mode==='run'){
 assert.ok(marker.pid>0,'real mode requires official login landing marker');
 assert.equal(opt.confirm,'8-new-synthetic-cases','explicit approved experiment scope required');
 // Do not stop or inspect the official login process here; the user must
 // finish authorization and close it or an operator must verify ownership.
 try {process.kill(marker.pid,0);throw Error('Finish official login and stop the isolated landing server before running.');}
 catch(e){if(!['ESRCH'].includes(e.code??''))throw e}
}
const expectedHash='a9e33b6347b6bbdeae8bcf4b8261fd845d98fbc64a4b70fbf1f345e80f484826';
const input=join(here,'pilot-fixture.json'),hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
assert.equal(hash(input),expectedHash,'pilot fixture hash mismatch');
let root;
if(arm==='baseline'){
 root=mkdtempSync(join(realpathSync(tmpdir()),'vox-level3-pinned-'));
 const bytes=execFileSyncSafe('git',['archive','--format=tar','67c604e5b86d76e69fcbb085abb1e87bba013c1d','packages/dsh-memory','packages/dsh-companion'],{cwd:repo,maxBuffer:64*1024*1024});
 const x=spawnSync('tar',['-xf','-','-C',root],{input:bytes,stdio:['pipe','pipe','pipe']});assert.equal(x.status,0);
 const src=existsSync(join(repo,'node_modules','zod','package.json'))?join(repo,'node_modules','zod'):join(repo,'packages','dsh-memory','node_modules','zod');const target=join(root,'node_modules');
 // Source package may rely on a package-local/node root zod link. Use a local
 // standalone copy of exactly the existing installed 4.6.6 package; no network.
 const installed=JSON.parse(readFileSync(join(src,'package.json'),'utf8'));assert.equal(installed.version,'4.6.6');
 mkdirSync(target);const {cpSync}=await import('node:fs');cpSync(realpathSync(src),join(target,'zod'),{recursive:true});
}else{
 root=repo;
 assert.equal(hash(join(root,'packages/dsh-memory/src/core/search.js')),'9725e99c9e6f4f71419dd28030b2311519074d3e40f3e447855193dbfd634305','candidate changed');
 assert.equal(hash(join(root,'packages/dsh-memory/src/dsh/recall.js')),'7b286fd88d41edfa76c4536e9cecb3aa6f973f35b099e84d55888963d227df79','candidate changed');
}
function execFileSyncSafe(cmd,args,opts){
 const r=spawnSync(cmd,args,opts);if(r.status!==0)throw Error('pinned arm archive failed');return r.stdout;
}
const out=join(home,'pilot-'+arm+'-'+mode);mkdirSync(out,{recursive:false});
const data=join(out,'data'),workspace=join(out,'workspace'),agentsHome=join(out,'agents-home');
for(const p of [data,workspace,agentsHome,join(data,'native-home')])mkdirSync(p);
const profile='voxp'+arm+(mode==='preflight'?'check':'run');
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!(/^(?:DSH_|DEEPSEEK_|AGENTS_HOME$|ELECTRON_RUN_AS_NODE$)/i.test(key)||/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|PROXY/i.test(key))));
Object.assign(env,{DSH_HOME:home,AGENTS_HOME:agentsHome,ELECTRON_RUN_AS_NODE:'1',VOX_REAL_PILOT:'1',VOX_PILOT_MODE:mode,VOX_PILOT_OUT:out,VOX_PILOT_INPUT:input,
 VOX_PILOT_BRIDGE:pathToFileURL(join(root,'packages/dsh-companion/src/bridge.js')).href});
const args=['--expose-internals',cli,'--profile',profile];
const ver=spawnSync(exe,['--expose-internals',cli,'--version'],{cwd:workspace,env,windowsHide:true,encoding:'utf8',timeout:20000});assert.equal(ver.status,0);assert.equal(ver.stdout.trim(),'0.3.0-rc.5');
const init=spawnSync(exe,[...args,'--from-default-profile','web','--dump-config'],{cwd:workspace,env,windowsHide:true,stdio:'ignore',timeout:60000});assert.equal(init.status,0,'fresh profile init failed');
const fixture=new URL('./native-pilot-fixture.mjs',import.meta.url);
const memory=pathToFileURL(join(root,'packages/dsh-memory/index.js')).href;
const y=p=>JSON.stringify(p),patch=join(home,'profiles',profile,'cordis.patch.yml');
// Only arm-local source/config files. Storage root & persistence separate.
// ConfigEditor itself will perform the native Chat whitelist compatibility
// operation in this disposable profile, preserving the native Loop.
const lines=[
'- insert:',
'    - id: vox-memory-local','      name: '+y(memory),
'    - id: vox-real-pilot','      name: '+y(fixture.href),
'- id: session-persistence-jsonl','  config:','    root: '+y(join(data,'sessions')),
'- id: session-query-sqlite','  config:','    path: '+y(':memory:'),
'- id: storage-json','  config:','    root: '+y(join(data,'storage')),
'- id: attachment-local','  config:','    dshHome: '+y(join(data,'native-home')),
'- id: working-directory','  config:','    defaultDirectory: '+y(workspace),
'- id: sandbox-policy','  config:','    workspaceRoot: '+y(workspace),
'- id: agent-default-model','  config:','    provider: deepseek-account','    model: deepseek-flash','    reasoningEffort: low',
''];
writeFileSync(patch,lines.join('\n'));
const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));env.VOX_PILOT_PORT=String(port);
const child=spawn(exe,[...args,'--host','127.0.0.1','--port',String(port),'--no-open'],{cwd:workspace,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
// Never print host stdout, logs, raw responses, or error payloads.
let warnings=0;for(const io of [child.stdout,child.stderr])io.on('data',b=>{if(/warn/i.test(b.toString()))warnings++});
const result=join(out,'pilot-result.json'),end=Date.now()+(mode==='run'?45*60_000:60_000);
console.log(JSON.stringify({mode,arm,out,hostPid:child.pid,fixtureSha256:hash(input)}));
const manifest={version:1,mode,arm,dsh:ver.stdout.trim(),node:process.version,fixtureSha256:hash(input),
 nativeFixtureSha256:hash(fileURLToPath(fixture)),searchSha256:hash(join(root,'packages/dsh-memory/src/core/search.js')),recallSha256:hash(join(root,'packages/dsh-memory/src/dsh/recall.js')),
 preset:'native-chat',profile,storageIsolation:{sessions:join(data,'sessions'),storage:join(data,'storage'),sessionQuery:':memory:',workspace},
 scope:'8 synthetic cases plus 4 synthetic sources only; no daily DSH data. Provider authorized by normal account service. No credential handling.'};
writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
try{
 while(true){
   if(existsSync(result)){try{const r=JSON.parse(readFileSync(result,'utf8'));if(['completed','preflight-passed','stopped','login-required'].includes(r.status)){
     console.log(JSON.stringify({arm,status:r.status,accountReady:r.accountReady??null,caseCount:r.cases.length,modelStreams:r.allRequests.length,stopReason:r.stopReason??null,path:result}));if(r.status==='stopped'||r.status==='login-required')process.exitCode=1;break;
   }}catch{}}
   if(child.exitCode!==null||Date.now()>end)throw Error('isolated host stopped or timed out; warning chunks '+warnings);
   await sleep(300);
 }
}finally{
 if(child.exitCode===null){const closed=new Promise(ok=>child.once('close',ok));child.kill();await closed}
}