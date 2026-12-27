// Pair same-fixture Level 2 results without interpreting artificial SSE usage as real tokens.
// node rc5-memory-benchmark-compare.mjs baseline.json candidate.json
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/u,''));
const [baselinePath,candidatePath]=process.argv.slice(2);assert.ok(baselinePath&&candidatePath,'pass baseline and candidate JSON');
const base=read(baselinePath),cand=read(candidatePath);
for(const key of ['level','dsh','node','platform','provider','model','thinking','fixtureSha256','runnerSha256'])assert.equal(base.manifest[key],cand.manifest[key],`incompatible arms: ${key}`);
assert.deepEqual(base.cases.map(c=>c.label),cand.cases.map(c=>c.label));
const total=a=>a.reduce((n,x)=>n+x,0);
function pct(values,p){const ordered=values.slice().sort((a,b)=>a-b);return ordered.length?Number(ordered[Math.max(0,Math.ceil(p*ordered.length)-1)].toFixed(3)):null}
function summarize(run){
 const c=run.cases,d=c.flatMap(k=>k.historyDiagnostics),roundtrips=c.flatMap(k=>k.trace.map(r=>r.wireRoundtripMs));
 return {cases:c.length,hardPassed:c.filter(k=>k.hardPassed).length,qualityPassed:c.filter(k=>k.qualityPassed).length,evidenceCases:c.filter(k=>k.trace.some(t=>t.covered.length)).length,evidencePassed:c.filter(k=>k.trace.some(t=>t.covered.length)&&k.qualityPassed).length,loopbackCasePosts:total(c.map(k=>k.loopbackModelPosts)),loopbackAllPosts:run.localHttpPostsIncludingSeed,toolCalls:total(c.map(k=>k.toolCalls)),nativeToolEvents:total(c.map(k=>k.nativeToolEvents)),wireRequestBytes:total(c.flatMap(k=>k.requestBytes)),toolResultBytes:total(c.flatMap(k=>k.trace.map(r=>r.serializedBytes))),toolLocalHistoryMs:{p50:pct(d.map(r=>r.totalMs),.5),p95:pct(d.map(r=>r.totalMs),.95)},loopbackToolRoundtripMs:{p50:pct(roundtrips,.5),p95:pct(roundtrips,.95)},nativeCaseMs:{p50:pct(c.map(r=>r.elapsedMs),.5),p95:pct(c.map(r=>r.elapsedMs),.95)},bodySurfaceReads:total(d.map(r=>r.surfaces)),sameTurnCacheHits:total(d.map(r=>r.cacheHits))};
}
const pairs=base.cases.map((b,i)=>{
 const c=cand.cases[i];return {label:b.label,hard:[b.hardPassed,c.hardPassed],quality:[b.qualityPassed,c.qualityPassed],coverage:[b.trace.flatMap(r=>r.covered),c.trace.flatMap(r=>r.covered)],hits:[b.trace.map(r=>r.hits),c.trace.map(r=>r.hits)],resultBytes:[total(b.trace.map(r=>r.serializedBytes)),total(c.trace.map(r=>r.serializedBytes))],outcome:b.qualityPassed===c.qualityPassed?'tie':c.qualityPassed?'win':'loss'};
});
const report={level:2,fixtureSha256:base.manifest.fixtureSha256,baseline:summarize(base),candidate:summarize(cand),qualityPairs:{wins:pairs.filter(p=>p.outcome==='win').length,losses:pairs.filter(p=>p.outcome==='loss').length,ties:pairs.filter(p=>p.outcome==='tie').length},hardPassed:base.hardPassed&&cand.hardPassed,pairedCases:pairs,limitations:['Development probes, not hidden acceptance cases.','Model outputs scripted; no reasoning/answer quality, tool-selection-rate or real provider token/cost claim.','Controlled provider requests only loopback; host-wide background networking not measured.','Local timing samples are not DeepSeek end-to-end latency.']};
console.log(JSON.stringify(report,null,2));
if(!report.hardPassed)process.exitCode=1;