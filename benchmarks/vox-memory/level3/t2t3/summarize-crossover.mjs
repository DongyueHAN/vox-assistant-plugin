// Offline aggregate of completed three-arm crossover. Only the explicit
// synthetic result JSON files are read. No model or network operations.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
const load=p=>JSON.parse(readFileSync(p,'utf8'));
const keys=['inputTokens','cacheReadTokens','cacheWriteTokens','outputTokens','reasoningTokens','totalTokens'];
const sum=x=>x.reduce((a,b)=>a+b,0);
const mean=x=>x.length?sum(x)/x.length:null;
const p=(xs,q)=>xs.length?[...xs].sort((a,b)=>a-b)[Math.ceil(q*xs.length)-1]:null;
const change=(a,b)=>a===0||a==null||b==null?null:(b-a)*100/a;
const isReal=r=>r.provider==='deepseek-account'&&r.model==='deepseek-flash';
const usage=rows=>{
 const counters=Object.fromEntries(keys.map(k=>[k,rows.length&&rows.every(r=>Number.isFinite(r.usage?.[k]))?sum(rows.map(r=>r.usage[k])):null]));
 const input=['inputTokens','cacheReadTokens','cacheWriteTokens'].every(k=>Number.isFinite(counters[k]))?sum([counters.inputTokens,counters.cacheReadTokens,counters.cacheWriteTokens]):null;
 return {streams:rows.length,counters,inputTokensTotal:input,cacheReadShare:input?counters.cacheReadTokens/input:null,unknownUsage:rows.filter(r=>!Number.isFinite(r.usage?.totalTokens)).length,
  purposes:Object.fromEntries([...new Set(rows.map(r=>r.purpose))].map(k=>[k,rows.filter(r=>r.purpose===k).length]))};
};
function verifySources(before,after){
 assert.deepEqual(Object.keys(before.sourceReceipts),Object.keys(after.sourceReceipts));
 for(const [id,r] of Object.entries(before.sourceReceipts)){
  const other=after.sourceReceipts[id];assert.ok(r.sessionId&&other.sessionId&&r.sessionId!==other.sessionId,'source ID isolation failed');
  assert.equal(r.granted,other.granted);assert.deepEqual(Object.keys(r.turns),Object.keys(other.turns));
  assert.deepEqual(Object.values(r.turns).map(t=>t.text),Object.values(other.turns).map(t=>t.text));
 }
 assert.deepEqual(Object.values(before.memoryReceipts).map(r=>r.text),Object.values(after.memoryReceipts).map(r=>r.text));
}
function summarize(r){
 assert.equal(r.route.provider,'deepseek-account');assert.equal(r.route.model,'deepseek-flash');assert.equal(r.route.reasoningEffort,'low');assert.equal(r.preset,'chat');
 assert.ok(Array.isArray(r.cases)&&r.cases.length<=12);
 const streams=r.allRequests.filter(isReal);for(const row of streams)if(row.purpose==='ordinary')assert.equal(row.effort,'low');
 const known=new Set(r.cases.map(c=>c.id)),realReceiver=streams.filter(x=>known.has(x.tag)),title=realReceiver.filter(x=>x.purpose==='session-title'),ordinary=realReceiver.filter(x=>x.purpose==='ordinary');
 const otherReal=streams.filter(x=>!known.has(x.tag));const local=r.allRequests.filter(x=>!isReal(x));
 const cases=r.cases.map(c=>{
   const rows=streams.filter(x=>x.tag===c.id),calls=c.nativeToolCalls??[],diags=c.historyDiagnostics??[];
   return {id:c.id,block:c.block??null,terminal:c.endReason,elapsedMs:c.elapsedMs??null,streams:usage(rows),ordinary:usage(rows.filter(x=>x.purpose==='ordinary')),titles:usage(rows.filter(x=>x.purpose==='session-title')),calls:calls.length,
    historyCalls:calls.filter(t=>t.name==='vox_history_search').length,memoryCalls:calls.filter(t=>t.name==='vox_memory_search').length,
    deniedTools:(c.deniedTools??[]).length,attempts:c.attempts??null,queryTrace:calls.map(call=>{let args;try{args=typeof call.args==='string'?JSON.parse(call.args):call.args}catch{}const match=c.toolResults?.find(r=>r.callId===call.callId);return {name:call.name,query:args?.query??null,targeted:!!args?.sessionId,step:call.step??null,turn:call.turn??null,seq:call.seq??null,hitCount:Array.isArray(match?.value?.results)?match.value.results.length:null}}),
    localHistoryMs:sum(diags.map(d=>d.totalMs??0)),localHistoryBytes:sum(diags.map(d=>d.bytes??0)),localSurfaceReads:sum(diags.map(d=>d.surfaces??0)),localCacheHits:sum(diags.map(d=>d.cacheHits??0))};
 });
 const complete=cases.filter(c=>c.terminal==='completed'),latency=complete.map(c=>c.elapsedMs).filter(Number.isFinite),diag=r.cases.flatMap(c=>c.historyDiagnostics??[]);
 const tr=r.transportRows??[];
 return {status:r.status,route:r.route,completed:complete.length,tested:cases.length,expected:12,scope:{receiver:usage(realReceiver),ordinary:usage(ordinary),titles:usage(title),otherReal:usage(otherReal),allReal:usage(streams),localSeed:usage(local),localSeedRequests:r.localSeedRequests??null},
   tools:{all:sum(cases.map(c=>c.calls)),history:sum(cases.map(c=>c.historyCalls)),memory:sum(cases.map(c=>c.memoryCalls)),denied:sum(cases.map(c=>c.deniedTools)),attempts:sum(cases.map(c=>c.attempts??0))},
   elapsed:{p50Ms:p(latency,.5),p95Ms:p(latency,.95),medianMs:latency.length%2?p(latency,.5):latency.length?(p(latency,.5)+p(latency,.5+1/latency.length))/2:null,sumMs:sum(latency),meanMs:mean(latency)},
   localHistory:{calls:diag.length,p50Ms:p(diag.map(d=>d.totalMs).filter(Number.isFinite),.5),p95Ms:p(diag.map(d=>d.totalMs).filter(Number.isFinite),.95),sumMs:sum(cases.map(c=>c.localHistoryMs)),bytes:sum(cases.map(c=>c.localHistoryBytes)),surfaceReads:sum(cases.map(c=>c.localSurfaceReads)),cacheHits:sum(cases.map(c=>c.localCacheHits))},
   transport:{created:tr.length,attemptedSend:sum(tr.map(t=>t.sendHeaders??0)),bodySent:sum(tr.map(t=>t.bodySent??0)),responses:sum(tr.map(t=>t.response??0)),response2xx:tr.filter(t=>t.statusClass===2).length,errorEvents:sum(tr.map(t=>t.error??0)),unassociated:tr.filter(t=>t.streamOrdinal==null).length},
   cases};
}
const paths=process.argv.slice(2,5),outPath=process.argv[5];assert.ok(paths.every(Boolean)&&paths.length===3,'provide baseline, v2 and candidate result JSON');
const [a,b,c]=paths.map(load);
assert.deepEqual(a.route,b.route);assert.deepEqual(a.route,c.route);assert.deepEqual(a.chatAllow,b.chatAllow);assert.deepEqual(a.chatAllow,c.chatAllow);verifySources(a,b);verifySources(a,c);verifySources(b,c);
const stats={baseline:summarize(a),v2:summarize(b),candidate:summarize(c)};
const pair=(a,b)=>({streams:change(a.scope.receiver.streams,b.scope.receiver.streams),ordinaryStreams:change(a.scope.ordinary.streams,b.scope.ordinary.streams),totalTokens:change(a.scope.receiver.counters.totalTokens,b.scope.receiver.counters.totalTokens),ordinaryTokens:change(a.scope.ordinary.counters.totalTokens,b.scope.ordinary.counters.totalTokens),uncachedInput:change(a.scope.receiver.counters.inputTokens,b.scope.receiver.counters.inputTokens),cacheRead:change(a.scope.receiver.counters.cacheReadTokens,b.scope.receiver.counters.cacheReadTokens),output:change(a.scope.receiver.counters.outputTokens,b.scope.receiver.counters.outputTokens),historyCalls:change(a.tools.history,b.tools.history),totalElapsed:change(a.elapsed.sumMs,b.elapsed.sumMs),p95:change(a.elapsed.p95Ms,b.elapsed.p95Ms)});
const data={method:'3-arm crossover, fixed seed text and 12 independent synthetic queries, one model trace per arm per case; source seed confirmation fixed local if provided by runner; no causal single-factor claims',
 ...stats,percentChanges:{v2VsBaseline:pair(stats.baseline,stats.v2),candidateVsV2:pair(stats.v2,stats.candidate),candidateVsBaseline:pair(stats.baseline,stats.candidate)},caveats:['Raw provider usage from real account native adapter. Input tokens uncached, cacheRead/cacheWrite separate. Independent reasoning or actual bill may be unknown. Never infer currency from tokens.','Transport events and message streams observed separately; exposure is not a billing guarantee.','Local seed streams and title calls are not receiver ordinary generation. Cross-over mitigates arm-order bias, cannot remove provider cache/LLM variation.','A missing or stopped case must not be scored as a success; report incomplete arms and per-case evidence separately.']};
const text=JSON.stringify(data,null,2)+'\n';
if(outPath)writeFileSync(outPath,text,{flag:'wx'});else console.log(text);