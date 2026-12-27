// T1: replay exact history queries observed in the authorized synthetic pilot.
// Only the two explicit result JSONs are loaded. No other profile files, no provider.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {channel} from 'node:diagnostics_channel';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const commit='67c604e5b86d76e69fcbb085abb1e87bba013c1d';
const opt=Object.fromEntries(process.argv.slice(2).flatMap((a,i,x)=>a.startsWith('--')?[[a.slice(2),x[i+1]]]:[]));
if(!opt['pilot-root']||!opt['v2-root'])throw Error('Use --pilot-root <authorized synthetic pilot result directory> --v2-root <frozen v2 code snapshot> [--candidate-root <candidate snapshot>]');
const digest=x=>createHash('sha256').update(x).digest('hex');
const json=x=>JSON.stringify(x);
const baseline=mkdtempSync(join(tmpdir(),'vox-pilot-replay-baseline-'));
execFileSync('tar',['-xf','-','-C',baseline],{input:execFileSync('git',['archive','--format=tar',commit,'packages/dsh-memory'],{cwd:repo,maxBuffer:256*1024*1024}),maxBuffer:64*1024*1024});
const codeRoots={baseline,v2:resolve(opt['v2-root']),...(opt['candidate-root']?{candidate:resolve(opt['candidate-root'])}:{})};
const pilots={};
for(const name of ['baseline','candidate']){
 const path=join(resolve(opt['pilot-root']),'pilot-'+name+'-run','pilot-result.json'), raw=readFileSync(path,'utf8'), data=JSON.parse(raw);
 if(data.kind!=='real DeepSeek paired pilot'||data.status!=='completed'||data.cases.length!==8||Object.keys(data.sourceReceipts).length!==4)throw Error('Unexpected pilot shape');
 pilots[name]={sha256:digest(raw),data};
}
const signal=new AbortController().signal;
const user=(seq,text,time)=>({seq,time,type:'user/message',data:{source:{kind:'user',principal:{kind:'owner'}},content:[{type:'text',text}]}});
function fixture(data,c,{createHistoryAccess,historyTool,memoryTables}){
 const records=new Map(),aliases=new Map(),receiver={id:c.sessionId,session:{header:{id:c.sessionId,cwd:'/synthetic',agentPreset:'standard'},inheritedEventCount:0,snapshotEvents:()=>[user(1,'请回顾合成测试历史依据。',1)]}};
 records.set(receiver.id,{session:receiver.session,events:receiver.session.snapshotEvents(),cursor:1,updatedAt:0});
 for(const [key,r] of Object.entries(data.sourceReceipts)){
  const events=Object.values(r.turns).map(t=>user(t.seq,t.text,t.time));
  records.set(r.sessionId,{session:{header:{id:r.sessionId,cwd:'/synthetic',agentPreset:'standard'},inheritedEventCount:0,snapshotEvents:()=>events},events,cursor:Math.max(...events.map(e=>e.seq)),updatedAt:Math.max(...events.map(e=>e.time)),granted:r.granted});
  aliases.set(r.sessionId,key);
 }
 const workspace={archivedSessionIds:[],list:()=>[{id:'synthetic',sessionIds:[...records.keys()]}]};
 const query={async observeSession(id){const r=records.get(id);if(!r)throw Error('unknown');return {header:r.session.header,events:r.events,inheritedEventCount:0,cursor:r.cursor,[Symbol.dispose](){}}},
 async readSurface(id){const r=records.get(id);if(!r)throw Error('unknown');return {session:{...r.session.header},inheritedEventCount:0,capturedThroughSeq:r.cursor,events:structuredClone(r.events)}}};
 const access=createHistoryAccess({grants:memoryTables().grants,query:()=>query,workspace:()=>workspace,clock:()=>1,receiverOf:a=>a===receiver,listSessionMetadata:()=>[...records.entries()].map(([id,r])=>({id,updatedAt:r.updatedAt,exists:true,preset:'standard'}))});
 return {records,aliases,access,tool:historyTool(access,receiver,'personal',()=>true)};
}
const diagnostics=channel('vox.memory.history-search');
const publicResult=(x,aliases)=>x.map(({sessionId,seq,role,excerpt})=>({source:aliases.get(sessionId),seq,role,excerpt}));
const arms=[];
for(const [code,root] of Object.entries(codeRoots)){
 const pkg=join(root,'packages/dsh-memory');
 const imp=p=>import(pathToFileURL(join(pkg,p)).href);
 const imports={...await imp('src/dsh/recall.js'),...await imp('src/core/search.js'),...await imp('test/helpers.mjs')};
 const rows=[];
 for(const [trace,{data}] of Object.entries(pilots)){
  for(const c of data.cases){
   const f=fixture(data,c,imports);
   for(const [id,r] of f.records)if(r.granted)await f.access.allow('personal',id,signal);
   for(const call of c.nativeToolCalls){
    if(call.name!=='vox_history_search')continue;
    const args=typeof call.args==='string'?JSON.parse(call.args):call.args;
    const actual=c.nativeResults.find(x=>x.callId===call.callId);
    if(!actual)throw Error('Missing result for observed call '+c.id);
    const observed=publicResult(actual.value.results??[],f.aliases),stats=[];
    let res,err=null; const sub=s=>stats.push(s);diagnostics.subscribe(sub);
    try{res=await f.tool.execute(args,{signal})}catch(e){err=e.code??e.name;res={results:[]}}finally{diagnostics.unsubscribe(sub)}
    const output=publicResult(res.results,f.aliases),plan=imports.prepareHistoryMatch(args.query),eligible=[];
    for(const [id,r] of f.records)if(r.granted&&(!args.sessionId||args.sessionId===id))
      for(const e of r.events)if(imports.historyMatch(plan,e.data.content[0].text))eligible.push(f.aliases.get(id)+':'+e.seq);
    rows.push({trace,case:c.id,query:args.query,target:args.sessionId?f.aliases.get(args.sessionId):null,terms:plan.terms,strict:plan.strict,
      observed:observed.map(x=>x.source+':'+x.seq),replay:output.map(x=>x.source+':'+x.seq),pureEligible:eligible,
      exactObserved:json(observed)===json(output),error:err,stats:stats[0]??null});
   }
  }
 }
 arms.push({code,root,searchSha256:digest(readFileSync(join(pkg,'src/core/search.js'))),recallSha256:digest(readFileSync(join(pkg,'src/dsh/recall.js'))),calls:rows.length,
   observedMisses:rows.filter(r=>!r.observed.length).length,replayMisses:rows.filter(r=>!r.replay.length).length,exactObserved:rows.filter(r=>r.exactObserved).length,
   ungranted:rows.filter(r=>r.replay.some(x=>x.startsWith('sD:'))).length,rows});
}
const report={scope:'offline replay of the two explicitly authorized synthetic result files, no model calls',baselineCommit:commit,fixtureHashes:Object.fromEntries(Object.entries(pilots).map(([k,x])=>[k,x.sha256])),arms};
const out=opt.out??join(mkdtempSync(join(tmpdir(),'vox-pilot-query-replay-')),'report.json');
writeFileSync(out,json(report));
console.log(JSON.stringify({out,arms:arms.map(({rows,...a})=>({...a,changed:rows.filter(r=>!r.exactObserved).map(({trace,case:caseId,query,target,strict,observed,replay,pureEligible,error})=>({trace,case:caseId,query,target,strict,observed,replay,pureEligible,error}))}))},null,2));
