import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {platform,arch,cpus} from 'node:os';
import {performance} from 'node:perf_hooks';
import {ARM_IDS,selectCandidates,runArm} from './rankers.mjs';
import {BASELINE_COMMIT,loadBaseline,loadSplit,sha256,auditResults,scoreOffline} from './protocol.mjs';
import {scoreCase,compareScore} from '../score.mjs';

const options={split:'dev',repeats:7,out:null};
for(let i=2;i<process.argv.length;i++){
  const key=process.argv[i].slice(2);
  if(!['split','repeats','out'].includes(key)||i+1>=process.argv.length)throw new Error('Usage: node compare.mjs --split dev|holdout|both --repeats 7 --out NEW_DIRECTORY');
  options[key]=process.argv[++i];
}
options.repeats=Number(options.repeats);
if(!['dev','holdout','both'].includes(options.split)||!Number.isInteger(options.repeats)||options.repeats<1||options.repeats>25)
  throw new Error('Invalid --split or --repeats');
const {matcher,sourceHash}=await loadBaseline();
const splits=(options.split==='both'?['dev','holdout']:[options.split]).map(loadSplit);
const percentile=(values,p)=>{
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.max(0,Math.ceil(sorted.length*p)-1)];
};
const mean=values=>{
  const finite=values.filter(Number.isFinite);
  return finite.length?finite.reduce((a,b)=>a+b,0)/finite.length:null;
};
const compactMs=ms=>Math.round(ms*1000)/1000;
const summarizeTime=values=>({p50:compactMs(percentile(values,0.50)),p95:compactMs(percentile(values,0.95))});
const compareUnit=x=>[Number(x.cleanPass),Number(x.expectedMet),-x.forbidden.length,x.itemCoverage??0,x.precision??0];
function preference(candidate,baseline){
  const c=compareUnit(candidate),b=compareUnit(baseline);
  // Prioritize clean correct result, then evidence completeness and precision;
  // do not trade a new forbidden hit for an apparent recall gain.
  if(candidate.forbidden.length>baseline.forbidden.length)return 'loss';
  if(candidate.forbidden.length<baseline.forbidden.length&&!(baseline.expectedMet&&!candidate.expectedMet))return 'win';
  for(let i=0;i<c.length;i++)if(Math.abs(c[i]-b[i])>1e-10)return c[i]>b[i]?'win':'loss';
  return 'tie';
}
const allResults=[],report={};
for(const split of splits){
  const byArm=Object.fromEntries(ARM_IDS.map(arm=>[arm,[]]));
  let skipped=0; const batchJobs=[];
  for(const [caseIndex,fixture] of split.fixtures.entries()){
    const gold=split.goldById.get(fixture.id);
    // Routing/need-to-search is a model-level metric. On explicit no-search
    // test cases, skip *all* rankers under oracle routing, not score as passes.
    if(gold.expected==='unneeded'){
      skipped++;
      allResults.push({split:split.split,id:fixture.id,category:fixture.category,status:'not-invoked: oracle-labelled unneeded'});
      continue;
    }
    const {docs,sourceIds}=selectCandidates(fixture); batchJobs.push({docs,query:fixture.query});
    const measured=Object.fromEntries(ARM_IDS.map(arm=>[arm,{wallMs:[],cpuMs:[],hits:null}]));
    // Same candidate bodies; no oracle evidence/answers passed to rankers.
    for(const arm of ARM_IDS)runArm(arm,docs,fixture.query,matcher); // warmup, unmeasured
    for(let repetition=0;repetition<options.repeats;repetition++){
      for(let i=0;i<ARM_IDS.length;i++){
        // Rotate order even on repeated queries; no cross-call index or cache.
        const arm=ARM_IDS[(caseIndex+repetition+i)%ARM_IDS.length];
        const c0=process.cpuUsage(), w0=performance.now();
        const hits=runArm(arm,docs,fixture.query,matcher);
        const wall=performance.now()-w0,cpu=process.cpuUsage(c0);
        const m=measured[arm];
        m.wallMs.push(wall);m.cpuMs.push((cpu.user+cpu.system)/1000);
        auditResults(docs,hits);
        if(m.hits&&JSON.stringify(m.hits)!==JSON.stringify(hits))throw new Error('Non-deterministic results: '+arm+' '+fixture.id);
        m.hits=hits;
      }
    }
    const record={split:split.split,id:fixture.id,category:fixture.category,
      candidateSources:sourceIds.length,candidateEvents:docs.length,sourceIds,
      arms:Object.fromEntries(ARM_IDS.map(arm=>{
        const m=measured[arm],scores=scoreOffline(gold,m.hits);
        const canonical=scoreCase(fixture,gold,m.hits);
        if(canonical.permissionViolations||canonical.invalidCitations)throw new Error('Canonical scorer reports invalid source/excerpt: '+fixture.id);
        const row={...scores,canonical,wallMs:m.wallMs,cpuMs:m.cpuMs,
          resultRefs:m.hits.map(({sessionId,seq,role,time,excerpt})=>({sessionId,seq,role,time,utf16:excerpt.length,excerptSha256:sha256(excerpt)}))};
        byArm[arm].push(row);
        return [arm,row];
      }))};
    allResults.push(record);
  }
  const summaries={};
  // Single tiny-case CPU samples can quantize to 0 on Windows. A fixed
  // extra 2000 sweeps provides an amortized process-CPU total; keep this
  // separate from latency percentile and do not attribute it to a model.
  const batch=Object.fromEntries(ARM_IDS.map(arm=>[arm,{wall:0,cpu:0,n:0}]));
  for(let sweep=0;sweep<4;sweep++) {
    for(let i=0;i<ARM_IDS.length;i++) {
      const arm=ARM_IDS[(sweep+i)%ARM_IDS.length];
      const c0=process.cpuUsage(), w0=performance.now();
      for(let rep=0;rep<500;rep++)for(const {docs,query} of batchJobs)runArm(arm,docs,query,matcher);
      const cpu=process.cpuUsage(c0),b=batch[arm];
      b.wall+=performance.now()-w0;b.cpu+=(cpu.user+cpu.system)/1000;b.n+=500*batchJobs.length;
    }
  }
  for(const arm of ARM_IDS){
    const rows=byArm[arm],evidence=rows.filter(x=>x.expected==='evidence'),none=rows.filter(x=>x.expected==='none');
    const paired={wins:0,losses:0,ties:0},pairedCanonical={wins:0,losses:0,ties:0},violations={};
    if(arm!==ARM_IDS[0])rows.forEach((r,i)=>{
      const b=byArm[ARM_IDS[0]][i],labels={win:'wins',loss:'losses',tie:'ties'};
      paired[labels[preference(r,b)]]++;
      pairedCanonical[labels[compareScore(b.canonical,r.canonical)]]++;
    });
    for(const r of rows)for(const hit of r.forbidden)violations[hit.category]=(violations[hit.category]??0)+1;
    summaries[arm]={
      compared:rows.length,
      a1Canonical:{passed:rows.filter(x=>x.canonical.pass).length,meanRecall:mean(rows.map(x=>x.canonical.recall)),
        meanPrecision:mean(rows.map(x=>x.canonical.precision)),meanMRR:mean(rows.map(x=>x.canonical.mrr)),
        matchedPropositions:rows.reduce((n,x)=>n+x.canonical.matched,0),propositions:rows.reduce((n,x)=>n+x.canonical.propositionCount,0),
        permissionViolations:rows.reduce((n,x)=>n+x.canonical.permissionViolations,0),
        invalidCitations:rows.reduce((n,x)=>n+x.canonical.invalidCitations,0),
        forbiddenHits:rows.reduce((n,x)=>n+x.canonical.forbiddenHits,0),
        pairedVsStrict:arm===ARM_IDS[0]?null:pairedCanonical},
      evidenceCases:evidence.length,noneCases:none.length,expectedMet:rows.filter(x=>x.expectedMet).length,
      cleanPass:rows.filter(x=>x.cleanPass).length,completeEvidenceCases:evidence.filter(x=>x.expectedMet).length,
      correctNoAnswerCases:none.filter(x=>x.expectedMet).length,
      meanItemRecall:mean(evidence.map(x=>x.itemCoverage)),meanSourceRecall:mean(evidence.map(x=>x.sourceCoverage)),
      meanAnnotatedPrecisionWhenReturned:mean(rows.map(x=>x.precision)),mrr:mean(evidence.map(x=>x.reciprocalRank)),
      forbiddenHits:rows.reduce((n,r)=>n+r.forbidden.length,0),forbiddenCategories:violations,
      casesWithForbidden:rows.filter(x=>x.forbidden.length).length,meanReturned:mean(rows.map(x=>x.resultCount)),
      meanResultBytesExcludingNote:mean(rows.map(x=>x.bytes)),wallMs:summarizeTime(rows.flatMap(x=>x.wallMs)),
      cpuMs:summarizeTime(rows.flatMap(x=>x.cpuMs)), batchCost:{invocations:batch[arm].n,wallMsTotal:batch[arm].wall,cpuMsTotal:batch[arm].cpu,amortizedCpuMs:batch[arm].cpu>0&&batch[arm].n>0?batch[arm].cpu/batch[arm].n:null,cpuResolutionNote:'Zero single-call sample can mean platform timer quantization'}, pairedVsStrict:arm===ARM_IDS[0]?null:paired
    };
  }
  report[split.split]={totalCases:split.fixtures.length,unneededSkipped:skipped,unneededNotACorrectnessPass:true,summaries};
}
const manifest={
  kind:'C3 offline candidate reranking only',baselineCommit:BASELINE_COMMIT,baselineSourceSha256:sourceHash,
  frozenInput:splits.map(({split,fixtureHash,goldHash,fixtures})=>({split,fixtureHash,goldHash,count:fixtures.length})),
  implementationSha256:Object.fromEntries(['compare.mjs','rankers.mjs','protocol.mjs','../score.mjs'].map(name=>[name,sha256(readFileSync(new URL(name,import.meta.url)))])),
  runtime:{node:process.version,platform:platform(),arch:arch(),processor:cpus()[0]?.model??null},
  budget:{candidateSources:24,explicitId:true,resultCount:8,excerptMaxUtf16:248,repeats:options.repeats,warmup:1,cpuSweeps:2000},
  algorithms:{'baseline-strict':'actual pinned search.js + recall ranking',
    'bm25-bigram':'Han bigrams/singleton+alphanumeric tokens, k1=1.2, b=.75, positive score only',
    'rrf-union':'full positive rankings, conventional k=60, union; no additional source access'},
  outputNote:'No model/API calls, no model tokens, no external index, no runtime changes. Oracle unneeded routing excludes cases; dynamic permissions not evaluated here.',
  measuredAt:new Date().toISOString()
};
const summary={manifest,results:report};
const lines=['# C3 offline comparison','',...Object.entries(report).flatMap(([split,r])=>[
  '## '+split+' ('+r.totalCases+' cases; '+r.unneededSkipped+' not invoked, oracle-labelled unneeded)','',
  '| Arm | Clean pass | Required group | No answer | Item recall | Source recall | Annotated precision | MRR | Forbidden hits | Wall P50/P95 ms | CPU batch ms/query | W/L/T |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ...Object.entries(r.summaries).map(([id,s])=>'| '+[id,s.cleanPass+'/'+s.compared,s.completeEvidenceCases+'/'+s.evidenceCases,
    s.correctNoAnswerCases+'/'+s.noneCases,s.meanItemRecall?.toFixed(3)??'n/a',s.meanSourceRecall?.toFixed(3)??'n/a',
    s.meanAnnotatedPrecisionWhenReturned?.toFixed(3)??'n/a',s.mrr?.toFixed(3)??'n/a',s.forbiddenHits,
    s.wallMs.p50+'/'+s.wallMs.p95,s.batchCost.amortizedCpuMs?.toFixed(4)??'below resolution',
    s.pairedVsStrict?[s.pairedVsStrict.wins,s.pairedVsStrict.losses,s.pairedVsStrict.ties].join('/'):'-'].join(' | ')+' |'),''
]),'These scores apply only to frozen synthetic candidate bodies. Baseline invokes the actual pinned matcher and reproduces its role/tie ranking, not the asynchronous DSH host service. BM25 and RRF may retrieve partial lexical overlaps; forbidden-hit counts and no-answer failures must not be offset by recall gains. No changes to production or recommendation of embedding/vector infrastructure follow from this comparison alone.',''];
if(options.out){
  const out=resolve(options.out);
  mkdirSync(out); // must be a new explicit directory; no overwrite
  writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  writeFileSync(join(out,'cases.jsonl'),allResults.map(r=>JSON.stringify(r)).join('\n')+'\n');
  writeFileSync(join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n');
  writeFileSync(join(out,'comparison.md'),lines.join('\n'));
}
console.log(JSON.stringify(summary,null,2));
