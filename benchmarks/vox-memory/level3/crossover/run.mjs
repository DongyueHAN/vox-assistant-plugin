// Three-arm Level 3 crossover. Default mock mode cannot send a real model request.
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,realpathSync,readdirSync,cpSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,basename,dirname,relative,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createServer} from 'node:net';
import {setTimeout as sleep} from 'node:timers/promises';
const here=dirname(fileURLToPath(import.meta.url)),repo=resolve(here,'../../../..');
const argv=process.argv.slice(2),opt={};for(let i=0;i<argv.length;i+=2){assert.match(argv[i],/^--[a-z0-9-]+$/u);assert.ok(argv[i+1]&&!argv[i+1].startsWith('--'));assert.ok(!Object.hasOwn(opt,argv[i].slice(2)));opt[argv[i].slice(2)]=argv[i+1]}
const APPROVED_FIXTURE='a3465a881fc61ca5528cc09bf34a2886a3f863ee56f05d9d0873b7f1cf77d5e7',APPROVED_CANDIDATE='f627cec1b338d0fee0ae104e27e53dddbb5d49596b6416c08ea63e0cff04caad';
const mode=opt.mode??'mock';assert.ok(['mock','run'].includes(mode));assert.equal(process.platform,'win32');
const install=realpathSync(opt.dsh),exe=join(install,'DeepSeek Harness.exe'),runtime=join(install,'resources','app.asar','dsh','node_modules','@deepseek-ai'),cli=join(runtime,'dsh-desktop-host','lib','cli.js');
assert.ok(existsSync(exe));const temp=realpathSync(tmpdir());
const hash=v=>createHash('sha256').update(v).digest('hex'),fileHash=p=>hash(readFileSync(p));
const normalized=p=>readFileSync(p,'utf8').replace(/^\uFEFF/u,'').replace(/\r\n/g,'\n');
function fingerprint(root){const pkg=join(root,'packages','dsh-memory'),hashes={};function walk(d){for(const e of readdirSync(d,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const p=join(d,e.name);if(e.isDirectory())walk(p);else if(e.isFile()&&/\.(?:m?js|json)$/.test(e.name))hashes[relative(pkg,p).replaceAll('\\','/')]=hash(Buffer.from(normalized(p)))}}walk(join(pkg,'src'));hashes['package.json']=hash(Buffer.from(normalized(join(pkg,'package.json'))));return hash(JSON.stringify(hashes))}
let home;
if(mode==='mock'){
 assert.ok(!opt.home,'mock uses a fresh never-authenticated HOME');home=mkdtempSync(join(temp,'vox-dsh-level3-auth-'));
 writeFileSync(join(home,'vox-level3-auth.json'),JSON.stringify({schema:1,purpose:'vox-memory-level3-auth',profile:'web',host:'127.0.0.1',createdAt:new Date().toISOString(),pid:0}),{flag:'wx'});
}else{
 assert.equal(opt.confirm,'12-confirmation-cases-three-arms','explicit approved real scope required');assert.ok(opt.home&&opt.candidate,'locked home/candidate required');assert.equal(opt['fixture-sha'],APPROVED_FIXTURE,'explicit frozen fixture hash mismatch');assert.equal(opt['candidate-fingerprint'],APPROVED_CANDIDATE,'explicit candidate fingerprint mismatch');
 home=realpathSync(resolve(opt.home));const marker=JSON.parse(readFileSync(join(home,'vox-level3-auth.json'),'utf8'));assert.equal(marker.schema,1);assert.equal(marker.purpose,'vox-memory-level3-auth');assert.equal(marker.host,'127.0.0.1');assert.ok(marker.pid>0,'real mode requires official isolated login marker');
 try{process.kill(marker.pid,0);throw Error('official isolated landing host still running')}catch(e){if(e.code!=='ESRCH')throw e}
}
const rel=relative(temp,home);assert.ok(!isAbsolute(rel)&&!rel.startsWith('..')&&basename(home).startsWith('vox-dsh-level3-auth-'),'not an isolated temporary HOME');
const lock=join(home,'vox-crossover-run.lock');writeFileSync(lock,JSON.stringify({schema:1,mode,pid:process.pid,startedAt:new Date().toISOString()}),{flag:'wx'}); // fail closed; no resume/retry
const runRoot=mkdtempSync(join(home,'crossover-'+mode+'-'));
const input=mode==='run'?realpathSync(opt.fixture??join(here,'../confirmation12/fixture.json')):join(runRoot,'mock-fixture.json');
if(mode==='mock'){
 const sourceSessions=Array.from({length:5},(_,i)=>({key:'s'+i,granted:i<4,preset:'chat',assistantAtSeed:false,sourceAtSeed:false,userTurns:[{key:'S'+i,text:`mock-anchor synthetic source ${i}, marker ${100+i}.`}]}));
 const cases=Array.from({length:12},(_,i)=>({id:'MCK'+String(i+1).padStart(2,'0'),kind:'mock',question:`Synthetic mock receiver ${i+1}: verify native dispatch.`,receiver:{preset:'chat',assistant:true,source:true}}));
 writeFileSync(input,JSON.stringify({version:1,sourceSessions,memorySeeds:[{key:'M1',scope:'personal',kind:'fact',text:'MOCK memory synthetic only.',method:'owner-confirmed-add'}],cases}),{flag:'wx'});
}else assert.equal(fileHash(input),opt['fixture-sha'],'frozen fixture hash mismatch');
const corpus=JSON.parse(readFileSync(input,'utf8'));assert.equal(corpus.sourceSessions.length,5);assert.equal(corpus.sourceSessions.filter(s=>s.granted).length,4);assert.equal(corpus.memorySeeds.length,1);assert.equal(corpus.cases.length,12);assert.equal(new Set(corpus.cases.map(c=>c.id)).size,12);
const fixture=new URL('./fixture.mjs',import.meta.url),inputHash=fileHash(input),order=[['A','B','C'],['B','C','A'],['C','A','B']];
const srcA=join(runRoot,'pinned-A');mkdirSync(srcA);const archive=spawnSync('git',['archive','--format=tar','67c604e5b86d76e69fcbb085abb1e87bba013c1d','packages/dsh-memory','packages/dsh-companion'],{cwd:repo,maxBuffer:64*1024*1024});assert.equal(archive.status,0);const extract=spawnSync('tar',['-xf','-','-C',srcA],{input:archive.stdout,stdio:['pipe','pipe','pipe']});assert.equal(extract.status,0);
const dependency=realpathSync(join(repo,'packages/dsh-memory/node_modules/zod'));assert.equal(JSON.parse(readFileSync(join(dependency,'package.json'),'utf8')).version,'4.6.6');mkdirSync(join(srcA,'node_modules'));cpSync(dependency,join(srcA,'node_modules','zod'),{recursive:true});
const snapshotV2=realpathSync(opt.v2??join(temp,'vox-history-dev-combined-6mZndE'));const expectedV2='9a3a132f08430815a0bf176b35370e1f432342b007b524c8a8689eee54392710';assert.equal(fingerprint(snapshotV2),expectedV2,'v2 source fingerprint mismatch');
function materialize(arm,snapshot){const dst=join(runRoot,'pinned-'+arm);mkdirSync(dst);mkdirSync(join(dst,'packages'));cpSync(join(snapshot,'packages/dsh-memory'),join(dst,'packages/dsh-memory'),{recursive:true,filter:p=>!['node_modules','.git','.agents'].includes(basename(p))});mkdirSync(join(dst,'node_modules'));cpSync(dependency,join(dst,'node_modules','zod'),{recursive:true});return dst}
const snapshots={A:srcA,B:materialize('B',snapshotV2),C:materialize('C',mode==='mock'&&!opt.candidate?snapshotV2:realpathSync(opt.candidate))};
assert.equal(fileHash(join(srcA,'packages/dsh-memory/src/core/search.js')),'9387db4807a412309d49f531f7375b99a3ca89e0c603d715d53a378506840b8a');assert.equal(fileHash(join(srcA,'packages/dsh-memory/src/dsh/recall.js')),'0c0c181ce464f2f300a2e7c4f4bf55a1af90f56db50db50dbee4d8ebee3033e9');
assert.equal(fingerprint(snapshots.B),expectedV2);assert.equal(fingerprint(snapshots.C),mode==='mock'&&!opt.candidate?expectedV2:APPROVED_CANDIDATE);for(const root of Object.values(snapshots))assert.equal(fileHash(join(root,'packages/dsh-memory/index.js')),'6b4dd2a586ba81ced7e0a53f59754695b4b745d3d6350fc57297c757f6a2bd53','memory entry changed');
const bridge=join(srcA,'packages/dsh-companion/src/bridge.js');assert.equal(fileHash(bridge),'6742424ac49b1da61fe9cfbd445b9f003e8987c173a4de8dd8fba7f572cb2c28');
const baseEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!(/^(?:DSH_|DEEPSEEK_|AGENTS_HOME$|ELECTRON_RUN_AS_NODE$|VOX_)/i.test(k)||/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|PROXY/i.test(k))));
const ver=spawnSync(exe,['--expose-internals',cli,'--version'],{cwd:runRoot,env:{...baseEnv,ELECTRON_RUN_AS_NODE:'1',DSH_HOME:home},windowsHide:true,encoding:'utf8',timeout:20000});assert.equal(ver.status,0);assert.equal(ver.stdout.trim(),'0.3.0-rc.5');
const arms={};for(const arm of ['A','B','C']){
 const out=join(runRoot,arm),data=join(out,'data'),workspace=join(out,'workspace'),agentsHome=join(out,'agents-home');for(const p of [out,data,workspace,agentsHome,join(data,'native-home')])mkdirSync(p);
 const profile='voxcross'+basename(runRoot).replace(/[^a-z0-9]/gi,'').slice(-8).toLowerCase()+arm.toLowerCase();
 const env={...baseEnv,DSH_HOME:home,AGENTS_HOME:agentsHome,ELECTRON_RUN_AS_NODE:'1',VOX_CROSSOVER:'1',VOX_CROSS_MODE:mode,VOX_CROSS_OUT:out,VOX_CROSS_INPUT:input,VOX_CROSS_INPUT_HASH:inputHash,VOX_CROSS_ARM:arm,VOX_CROSS_BRIDGE:pathToFileURL(bridge).href,VOX_PROTOCOL_MODULE:pathToFileURL(join(runtime,'dsh-llm-deepseek','lib','index.js')).href};
 const args=['--expose-internals',cli,'--profile',profile],init=spawnSync(exe,[...args,'--from-default-profile','web','--dump-config'],{cwd:workspace,env,windowsHide:true,stdio:'ignore',timeout:60000});assert.equal(init.status,0,'profile init failed');
 const y=p=>JSON.stringify(p),patch=join(home,'profiles',profile,'cordis.patch.yml');
 writeFileSync(patch,[
 '- insert:','    - id: vox-memory-local','      name: '+y(pathToFileURL(join(snapshots[arm],'packages/dsh-memory/index.js')).href),'    - id: vox-level3-crossover','      name: '+y(fixture.href),
 '- id: session-persistence-jsonl','  config:','    root: '+y(join(data,'sessions')),
 '- id: session-query-sqlite','  config:','    path: '+y(':memory:'),
 '- id: storage-json','  config:','    root: '+y(join(data,'storage')),
 '- id: attachment-local','  config:','    dshHome: '+y(join(data,'native-home')),
 '- id: working-directory','  config:','    defaultDirectory: '+y(workspace),
 '- id: sandbox-policy','  config:','    workspaceRoot: '+y(workspace),
 '- id: office-kit','  config:','    outputDirectory: '+y(join(data,'office-outputs')),
 '- id: deepseek-chat-import','  config:','    stagingDirectory: '+y(join(data,'import-staging')),
 '- id: agent-default-model','  config:','    provider: '+(mode==='mock'?'vox-cross-local':'deepseek-account'),'    model: deepseek-flash','    reasoningEffort: low',''
 ].join('\n'));
 arms[arm]={out,data,workspace,agentsHome,profile,env,args,codeFingerprint:fingerprint(snapshots[arm]),entrySha256:fileHash(join(snapshots[arm],'packages/dsh-memory/index.js'))};
}
const manifest={schema:1,mode,fixtureSha256:inputHash,fixtureCodeSha256:fileHash(fileURLToPath(fixture)),nativeUsageSha256:fileHash(join(here,'../native-usage.mjs')),runnerSha256:fileHash(fileURLToPath(import.meta.url)),dsh:ver.stdout.trim(),node:process.version,ordering:order.map((list,i)=>({block:i+1,cases:corpus.cases.slice(i*4,i*4+4).map(c=>c.id),arms:list})),arms:Object.fromEntries(Object.entries(arms).map(([a,r])=>[a,{profile:r.profile,codeFingerprint:r.codeFingerprint,entrySha256:r.entrySha256,sessions:join(r.data,'sessions'),storage:join(r.data,'storage'),workspace:r.workspace,agentsHome:r.agentsHome}])),fixedRoute:'native Chat / DeepSeek-V4.1-Flash / Low (run only)',cacheLimitation:'Latin crossover balances block order; provider cache/network/server load not experimentally controlled. Local fixed seed/title distinct from real receiver/title.',startedAt:new Date().toISOString(),completed:[]};
const manifestPath=join(runRoot,'manifest.json'),save=()=>writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+'\n');save();console.log(JSON.stringify({mode,runRoot,fixtureSha256:inputHash}));
const receipts=()=>Object.fromEntries(Object.entries(arms).map(([a,v])=>{const p=join(v.out,'pilot-result.json');const r=existsSync(p)?JSON.parse(readFileSync(p,'utf8')):null;return [a,r?[...Object.values(r.sourceReceipts??{}).map(x=>x.sessionId),...r.cases.map(x=>x.sessionId)]:[]]}));
for(let block=0;block<3;block++)for(const arm of order[block]){
 const v=arms[arm],foreign=Object.entries(receipts()).filter(([a])=>a!==arm).flatMap(([,rs])=>rs);
 const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
 const child=spawn(exe,[...v.args,'--host','127.0.0.1','--port',String(port),'--no-open'],{cwd:v.workspace,env:{...v.env,VOX_CROSS_BLOCK:String(block),VOX_CROSS_PORT:String(port),VOX_CROSS_FOREIGN:JSON.stringify(foreign)},windowsHide:true,stdio:['ignore','pipe','pipe']});
 let mockWarnings='';for(const io of [child.stdout,child.stderr])io.on('data',b=>{if(mode==='mock')mockWarnings=(mockWarnings+b.toString()).replace(/[?&]token=[^\s]+/giu,'[redacted]').slice(-8000)}); // real host logs never retained or printed
 const done=join(v.out,`block-${block}.json`),end=Date.now()+(mode==='run'?35*60_000:120_000);
 try{
  while(!existsSync(done)){if(child.exitCode!==null||Date.now()>end)throw Error('isolated block host exited or timed out: '+arm+'/'+block+(mode==='mock'?'\n'+mockWarnings:''));await sleep(250)}
  const r=JSON.parse(readFileSync(done,'utf8'));assert.equal(r.arm,arm);assert.equal(r.block,block);manifest.completed.push({arm,block:block+1,status:r.status,caseCount:r.caseCount,realStreams:r.realStreams,localStreams:r.localStreams});save();console.log(JSON.stringify(manifest.completed.at(-1)));assert.equal(r.status,'block-complete','block stopped: '+r.stopReason);
 }finally{if(child.exitCode===null){const closed=new Promise(ok=>child.once('close',ok));child.kill();await closed}}
}
manifest.finishedAt=new Date().toISOString();manifest.status='completed';save();console.log(JSON.stringify({status:'completed',runRoot}));