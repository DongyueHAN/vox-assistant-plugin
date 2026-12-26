// Offline comparison of the two authorized synthetic native-host pilot artifacts.
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const load=p=>JSON.parse(readFileSync(p,'utf8'));
const metrics=['inputTokens','cacheReadTokens','cacheWriteTokens','outputTokens','reasoningTokens','totalTokens'];
const sum=(xs)=>xs.reduce((a,b)=>a+b,0);
const pct=(a,b)=>a===0?null:100*(b-a)/a;
const q=(values,p)=>values.length?[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]:null;
function aggregate(rows){
 const counters=Object.fromEntries(metrics.map(k=>[k, rows.every(r=>Number.isFinite(r.usage?.[k]))?sum(rows.map(r=>r.usage[k])):null]));
 const totalInput=[counters.inputTokens,counters.cacheReadTokens,counters.cacheWriteTokens].every(Number.isFinite)?counters.inputTokens+counters.cacheReadTokens+counters.cacheWriteTokens:null;
 return {modelStreams:rows.length,counters,totalInput,inputCacheReadRate:totalInput>0?counters.cacheReadTokens/totalInput:null,purposes:Object.fromEntries([...new Set(rows.map(r=>r.purpose))].map(k=>[k,rows.filter(r=>r.purpose===k).length]))};
}
function summarize(a){
 assert.equal(a.status,'completed');assert.equal(a.accountReady,true);assert.equal(a.cases.length,8);assert.equal(a.seedTurns.length,4);assert.equal(a.route.provider,'deepseek-account');assert.equal(a.route.model,'deepseek-flash');assert.equal(a.route.reasoningEffort,'low');assert.equal(a.preset,'chat');
 assert.equal(new Set(a.cases.map(c=>c.id)).size,8);assert.ok(a.cases.every(c=>c.endReason==='completed'&&!c.errorCode));
 for(const r of a.allRequests){assert.equal(r.provider,a.route.provider);assert.equal(r.model,a.route.model);if(r.purpose==='ordinary')assert.equal(r.effort,'low')}
 const streams=a.allRequests,recv=streams.filter(s=>s.tag.startsWith('P')),seed=streams.filter(s=>s.tag.startsWith('seed-'));
 assert.equal(recv.length+seed.length,streams.length);
 const scopes={total:aggregate(streams),receiver:aggregate(recv),receiverOrdinary:aggregate(recv.filter(r=>r.purpose==='ordinary')),receiverTitle:aggregate(recv.filter(r=>r.purpose==='session-title')),seed:aggregate(seed),seedOrdinary:aggregate(seed.filter(r=>r.purpose==='ordinary')),seedTitle:aggregate(seed.filter(r=>r.purpose==='session-title'))};
 const cases=a.cases.map(c=>{
   const rows=streams.filter(r=>r.tag===c.id),own=rows.filter(r=>r.purpose==='ordinary');
   return {id:c.id,elapsedMs:c.elapsedMs,streamCount:rows.length,ordinary:aggregate(own),includingTitle:aggregate(rows),nativeToolCalls:c.nativeToolCalls.length,historyCalls:c.nativeToolCalls.filter(x=>x.name==='vox_history_search').length,memoryCalls:c.nativeToolCalls.filter(x=>x.name==='vox_memory_search').length,deniedTools:c.deniedTools??[],assistantAttempts:c.attempts,terminal:c.endReason,queryTrace:c.nativeToolCalls.map(call=>{const result=c.toolResults.find(x=>x.callId===call.callId);let args;try{args=typeof call.args==='string'?JSON.parse(call.args):call.args}catch{}return {name:call.name,query:args?.query??null,targeted:typeof args?.sessionId==='string',hitCount:Array.isArray(result?.value?.results)?result.value.results.length:null}})};
 });
 const diag=a.cases.flatMap(c=>c.historyDiagnostics);
 const tr=a.transportRows;
 return {route:a.route,scopes,transport:{observedRequests:tr.length,sendHeaders:sum(tr.map(r=>r.sendHeaders)),bodySent:sum(tr.map(r=>r.bodySent)),response:sum(tr.map(r=>r.response)),errorEvents:sum(tr.map(r=>r.error)),response2xx:tr.filter(r=>r.statusClass===2).length,unassociated:tr.filter(r=>r.streamOrdinal===null).length},
    cases,tools:{all:sum(cases.map(c=>c.nativeToolCalls)),history:sum(cases.map(c=>c.historyCalls)),memory:sum(cases.map(c=>c.memoryCalls)),denied:sum(cases.map(c=>c.deniedTools.length)),assistantAttempts:sum(cases.map(c=>c.assistantAttempts))},elapsed:{p50Ms:q(cases.map(c=>c.elapsedMs),.5),p95Ms:q(cases.map(c=>c.elapsedMs),.95),totalMs:sum(cases.map(c=>c.elapsedMs))},localHistory:{calls:diag.length,p50Ms:q(diag.map(s=>s.totalMs).filter(Number.isFinite),.5),p95Ms:q(diag.map(s=>s.totalMs).filter(Number.isFinite),.95),bytes:sum(diag.map(s=>s.bytes??0)),cacheHits:sum(diag.map(s=>s.cacheHits??0))}};
}
const [before,after]=process.argv.slice(2,4).map(load);
assert.deepEqual(before.route,after.route,'model configuration mismatch');assert.deepEqual(before.chatAllow,after.chatAllow,'tool whitelist mismatch');
assert.deepEqual(Object.keys(before.sourceReceipts),Object.keys(after.sourceReceipts));
for(const [key,r] of Object.entries(before.sourceReceipts)){
 const other=after.sourceReceipts[key];assert.notEqual(r.sessionId,other.sessionId);assert.equal(r.granted,other.granted);
 assert.deepEqual(Object.values(r.turns).map(t=>t.text),Object.values(other.turns).map(t=>t.text));
}
const a=summarize(before),b=summarize(after);
const out={method:'one paired stochastic trace each; source text fixed, native Chat, real official account; not a causal speed or general accuracy claim',baseline:a,candidate:b,
 differences:{receiverStreamsPercent:pct(a.scopes.receiver.modelStreams,b.scopes.receiver.modelStreams),receiverOrdinaryStreamsPercent:pct(a.scopes.receiverOrdinary.modelStreams,b.scopes.receiverOrdinary.modelStreams),receiverTokensPercent:pct(a.scopes.receiver.counters.totalTokens,b.scopes.receiver.counters.totalTokens),receiverOrdinaryTokensPercent:pct(a.scopes.receiverOrdinary.counters.totalTokens,b.scopes.receiverOrdinary.counters.totalTokens),receiverUncachedInputPercent:pct(a.scopes.receiver.counters.inputTokens,b.scopes.receiver.counters.inputTokens),receiverCacheReadPercent:pct(a.scopes.receiver.counters.cacheReadTokens,b.scopes.receiver.counters.cacheReadTokens),receiverOutputPercent:pct(a.scopes.receiver.counters.outputTokens,b.scopes.receiver.counters.outputTokens),historyCallsPercent:pct(a.tools.history,b.tools.history),historyBytesPercent:pct(a.localHistory.bytes,b.localHistory.bytes),elapsedTotalPercent:pct(a.elapsed.totalMs,b.elapsed.totalMs),p50Percent:pct(a.elapsed.p50Ms,b.elapsed.p50Ms),p95Percent:pct(a.elapsed.p95Ms,b.elapsed.p95Ms)},
 caveats:['inputTokens from the installed DeepSeek Messages adapter is uncached input; cacheReadTokens and cacheWriteTokens are separate; outputTokens includes provider-counted output, independent reasoningTokens not exposed. No billing amount is inferred.','Undici send/body/response counts record actual transport attempts, not distinct billable requests by themselves. All provider streams and HTTP status checked; post-completion transport error events may be stream closure, not task failure.','The LLM/tool decisions were not fixed, and provider prefix caching/sequence affect usage; source acknowledgments generated naturally and may differ. No retries requested by evaluator. No 48-question run.']};
const txt=JSON.stringify(out,null,2)+'\n';
if(process.argv[4])writeFileSync(process.argv[4],txt,{flag:'wx'});else console.log(txt);