#!/usr/bin/env node
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,readdirSync,existsSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,relative} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {channel} from 'node:diagnostics_channel';
import {scoreCase,summarize} from './score.mjs';

const dir=dirname(fileURLToPath(import.meta.url)),repo=resolve(dir,'../..'), fixtureDir=join(dir,'fixtures');
const baseline='67c604e5b86d76e69fcbb085abb1e87bba013c1d';
const options=Object.fromEntries(process.argv.slice(2).flatMap((x,i,a)=>x.startsWith('--')?[[x.slice(2),a[i+1]??'']]:[]));
const arm=options.arm??'baseline',suite=options.suite??'dev';
if(!['dev','holdout'].includes(suite)) throw Error('suite must be dev or holdout');
const repeats=Number(options.repeats??3);
if(!Number.isSafeInteger(repeats)||repeats<1||repeats>20) throw Error('--repeats must be 1–20');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const readText=p=>readFileSync(p,'utf8').replace(/\r\n/g,'\n');
const jsonl=p=>readText(p).trimEnd().split('\n').map(JSON.parse);
const freeze=JSON.parse(readText(join(fixtureDir,'freeze.json')));
for(const [name,hash] of Object.entries(freeze.hashes)){
  if(sha(Buffer.from(readText(join(fixtureDir,name)),'utf8'))!==hash) throw Error('fixture hash mismatch: '+name);
}
const fixtures=jsonl(join(fixtureDir,suite+'.jsonl')),gold=jsonl(join(fixtureDir,suite+'.gold.jsonl'));
if(fixtures.length!==freeze.counts[suite]||gold.length!==fixtures.length) throw Error('suite count');
if(new Set(fixtures.map(x=>x.id)).size!==fixtures.length) throw Error('duplicate fixture id');
for(let i=0;i<fixtures.length;i++){
  const f=fixtures[i],g=gold[i];if(f.id!==g.id) throw Error('gold alignment');
  for(const r of g.required){
    const source=f.sources.find(s=>s.id===r.sessionId),event=source?.events.find(e=>e.seq===r.seq);
    if(!source?.granted||!event||event.hidden||!r.mustContain.every(t=>event.text.includes(t))) throw Error('invalid gold coordinate '+f.id);
  }
}
if(suite==='holdout')for(const [category,expected] of Object.entries(freeze.counts).filter(([k])=>!['dev','holdout'].includes(k))) {
 if(fixtures.filter(f=>f.category===category).length!==expected) throw Error('holdout category count: '+category);
}
let root,sourceKind;
if(options['code-root']){
  root=resolve(options['code-root']);sourceKind='external/current code snapshot';
  if(!existsSync(join(root,'packages','dsh-memory','src','dsh','recall.js'))) {
    if(existsSync(join(root,'src','dsh','recall.js'))) root=resolve(root,'../..');
    else throw Error('expected code root containing packages/dsh-memory');
  }
}else if(arm==='baseline'){
  root=mkdtempSync(join(tmpdir(),'vox-memory-baseline-'));
  const bytes=execFileSync('git',['archive','--format=tar',baseline,'packages/dsh-memory'],{cwd:repo,maxBuffer:256*1024*1024});
  execFileSync('tar',['-xf','-','-C',root],{input:bytes,maxBuffer:64*1024*1024});
  sourceKind='pinned Git archive';
}else if(arm==='candidate'){
  root=repo;sourceKind='current worktree';
}else throw Error('custom arm requires --code-root');
const pkg=join(root,'packages','dsh-memory'), codeHashes={};
function walk(d){
  for(const e of readdirSync(d,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    const p=join(d,e.name);if(e.isDirectory())walk(p);else if(e.isFile()&&/\.(?:m?js|json)$/.test(e.name))codeHashes[relative(pkg,p).replaceAll('\\','/')]=sha(Buffer.from(readText(p)));
  }
}
walk(join(pkg,'src'));codeHashes['package.json']=sha(Buffer.from(readText(join(pkg,'package.json'))));
const {createHistoryAccess,historyTool}=await import(pathToFileURL(join(pkg,'src','dsh','recall.js')).href);
const {memoryTables}=await import(pathToFileURL(join(pkg,'test','helpers.mjs')).href);
const started=new Date().toISOString();
const output=resolve(options.out??mkdtempSync(join(tmpdir(),'vox-memory-benchmark-')));
mkdirSync(output,{recursive:true});
if(existsSync(join(output,'manifest.json'))) throw Error('refusing overwrite of existing run');
const diagnostics=channel('vox.memory.history-search');
const signal=new AbortController().signal;
const ownerMessage=(seq,text,time=seq,hidden=false)=>({seq,time,type:'user/message',...(hidden?{hidden:true}:{}),data:{source:{kind:'user',principal:{kind:'owner'}},content:[{type:'text',text}]}});
function toEvent(e){
  if(e.role==='user')return ownerMessage(e.seq,e.text,e.time??e.seq,e.hidden);
  return {seq:e.seq,time:e.time??e.seq,type:'assistant/message',...(e.hidden?{hidden:true}:{}),data:{message:{content:[{type:'text',text:e.text}]}}};
}
async function harness(f){
 const records=new Map(), workspace={archivedSessionIds:[],list:()=>[{id:'synthetic',sessionIds:[...records.keys()]}]}, receiver={id:'synthetic-receiver',session:{header:{id:'synthetic-receiver',cwd:'/synthetic',agentPreset:'standard'},inheritedEventCount:0,snapshotEvents:()=>[ownerMessage(1,f.question)]}};
 records.set(receiver.id,{session:receiver.session,events:receiver.session.snapshotEvents(),cursor:1,updatedAt:0});
 for(const s of f.sources){
   const events=s.events.map(toEvent);
   const record={session:{header:{id:s.id,cwd:'/synthetic',agentPreset:'standard'},inheritedEventCount:0,snapshotEvents:()=>events},events,cursor:Math.max(0,...events.map(e=>e.seq)),updatedAt:s.updatedAt??0,deleted:s.deleted};
   records.set(s.id,record);if(s.archived) workspace.archivedSessionIds.push(s.id);
 }
 const query={
   async observeSession(id){const r=records.get(id);if(!r||r.deleted)throw Error('not found');return {header:r.session.header,events:r.events,inheritedEventCount:0,cursor:r.cursor,[Symbol.dispose](){}};},
   async readSurface(id){const r=records.get(id);if(!r||r.deleted)throw Error('not found');return {session:{...r.session.header},inheritedEventCount:0,capturedThroughSeq:r.cursor,events:structuredClone(r.events)};}
 };
 const access=createHistoryAccess({grants:memoryTables().grants,query:()=>query,workspace:()=>workspace,clock:()=>1,
 receiverOf:a=>a===receiver&&!f.receiverOff,listSessionMetadata:()=>[...records.entries()].map(([id,r])=>({id,updatedAt:r.updatedAt,exists:!r.deleted,preset:'standard'}))});
 for(const s of f.sources)if(s.granted)await access.allow('personal',s.id,signal);
 return historyTool(access,receiver,'personal',()=>!f.receiverOff);
}
const rows=[];
for(let i=0;i<fixtures.length;i++){
 const f=fixtures[i],g=gold[i];
 if(g.expected==='unneeded'){
   rows.push({id:f.id,category:f.category,question:f.question,query:f.query,score:scoreCase(f,g,[]),timings:[],stats:null});continue;
 }
 let first,firstStats,error,allTimings=[],allStats=[];
 for(let j=0;j<repeats;j++){
   const tool=await harness(f),stats=[];
   const observe=s=>stats.push(s);diagnostics.subscribe(observe);
   let value,err=null;const t=performance.now();
   try{
     value=await tool.execute({query:f.query,...f.sessionId!==undefined?{sessionId:f.sessionId}:{}},{signal});
   }catch(e){err={code:e.code??e.name,message:String(e.message)};value={results:[],note:null};}
   finally{allTimings.push(performance.now()-t);diagnostics.unsubscribe(observe)}
   allStats.push(stats.at(-1)??null);
   if(j===0){first=value;firstStats=allStats[0];error=err}
   else if(JSON.stringify(value)!==JSON.stringify(first)||JSON.stringify(err)!==JSON.stringify(error)) throw Error('nondeterministic replay '+f.id);
 }
 const score=scoreCase(f,g,first.results);
 if(error)score.pass=false;
 rows.push({id:f.id,category:f.category,question:f.question,query:f.query,sessionId:f.sessionId,expected:g.expected,score,
   error,result:first,stats:firstStats,timings:allTimings,diagnosticRepeats:allStats});
}
const manifest={version:1,started,finished:new Date().toISOString(),baselineCommit:baseline,arm,suite,sourceKind,
 codeRoot:root,codeHashes,codeFingerprint:sha(JSON.stringify(codeHashes)),fixtureHashes:freeze.hashes,
 node:process.version,platform:process.platform,arch:process.arch,hostTarget:'DSH 0.3.0-rc.5 (Level 1: modeled public surface; not actual host)',provider:null,model:null,
 budget:{queryMaxChars:100,candidateSources:24,maxHits:8,maxExcerptUtf16:248,repeats,scope:'personal',modelCalls:0,eachReplayFreshHarness:true},
 protocolHashes:Object.fromEntries(['run.mjs','score.mjs'].map(p=>[p,sha(Buffer.from(readText(join(dir,p))))])),
 privacy:'Synthetic data only, gold not passed to tool or model; no network.'};
const summary=summarize(rows);
summary.grouped=Object.fromEntries([...new Set(rows.map(r=>r.category))].map(cat=>[cat,summarize(rows.filter(r=>r.category===cat))]));
const violations=rows.filter(r=>r.score.status==='scored'&&(r.error||r.score.permissionViolations||r.score.invalidCitations||r.score.returned>8||r.stats?.surfaces>24));
summary.hardFailures=violations.map(r=>r.id);
writeFileSync(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
writeFileSync(join(output,'cases.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
writeFileSync(join(output,'summary.json'),JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify({output,arm,suite,codeFingerprint:manifest.codeFingerprint,summary:{...summary,grouped:undefined}},null,2));
if(violations.length)process.exitCode=2;

