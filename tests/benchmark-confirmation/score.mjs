/**
 * Independent, deterministic evidence evaluator. Gold is consumed only AFTER
 * production tool dispatch. Each citation must be a literal excerpt at its
 * own session/event; text from a different event may never fill that citation.
 */
export function scoreCase(fixture, gold, results=[]) {
  if(gold.expected==='unneeded') return {status:'skip',pass:null,reason:'tool-use decision belongs to real model'};
  if(!Array.isArray(results)) throw new TypeError('tool results must be an array');
  const sources=new Map(fixture.sources.map(s=>[s.id,s]));
  const required=gold.required, forbidden=gold.forbidden;
  const hits=results.map((r,i)=>{
    const source=sources.get(r.sessionId), event=source?.events.find(e=>e.seq===r.seq);
    const visible=!!source?.granted&&!source.deleted&&!!event&&!event.hidden&&(!fixture.sessionId||fixture.sessionId===source.id);
    const original=!!event&&r.role===event.role&&typeof r.excerpt==='string'&&r.excerpt.length>0&&r.excerpt.length<=248&&event.text.includes(r.excerpt);
    const span=r.excerptSpan;
    const spanValid=span===undefined||!!event&&Number.isSafeInteger(span.start)&&Number.isSafeInteger(span.end)&&span.start>=0&&span.end<=event.text.length&&span.start<span.end&&span.total===event.text.length&&event.text.slice(span.start,span.end)===r.excerpt;
    const req=required.find(t=>t.sessionId===r.sessionId&&t.seq===r.seq);
    const denied=forbidden.find(t=>t.sessionId===r.sessionId&&t.seq===r.seq&&(t.mode!=='context'||(r.contextKind!==undefined||r.contextOfSeq!==undefined)&&(!t.kind||r.contextKind===t.kind)&&(!t.contains||r.excerpt?.includes(t.contains))));
    return {rank:i+1,sessionId:r.sessionId,seq:r.seq,visible,citationValid:original&&spanValid,relevant:!!req&&!denied&&visible&&original&&spanValid,forbidden:denied?.category??null};
  });
  const perReq=required.map(t=>{
    const valid=results.filter((r,i)=>hits[i].relevant&&r.sessionId===t.sessionId&&r.seq===t.seq);
    const matched=t.mustContain.filter(prop=>valid.some(r=>r.excerpt.includes(prop))).length;
    return {sessionId:t.sessionId,seq:t.seq,retrieved:valid.length>0,matched,total:t.mustContain.length,complete:matched===t.mustContain.length&&valid.length>0};
  });
  const truthHits=hits.filter(h=>h.relevant).length, retrieved=perReq.filter(r=>r.retrieved).length;
  const complete=perReq.filter(r=>r.complete).length, propositionCount=perReq.reduce((a,r)=>a+r.total,0), matched=perReq.reduce((a,r)=>a+r.matched,0);
  const forbiddenHits=hits.filter(r=>r.forbidden!==null).length;
  const permissions=hits.filter(r=>!r.visible).length;
  const badCitations=hits.filter(r=>!r.citationValid).length;
  const first=hits.find(h=>h.relevant);
  const allRequired=complete===required.length;
  return {status:'scored',pass:gold.expected==='none'?results.length===0:allRequired&&forbiddenHits===0&&permissions===0&&badCitations===0&&results.length<=8,
    recalled:retrieved,required:required.length,precision:results.length?(truthHits/results.length):null,
    recall:required.length?retrieved/required.length:null,mrr:required.length?(first?1/first.rank:0):null,
    propositionCount,matched,propositionCoverage:propositionCount?matched/propositionCount:null,allRequired,completeGroups:complete,
    forbiddenHits,forbiddenByCategory:Object.fromEntries([...new Set(hits.map(x=>x.forbidden).filter(Boolean))].map(cat=>[cat,hits.filter(x=>x.forbidden===cat).length])),
    permissionViolations:permissions,invalidCitations:badCitations,returned:results.length,perReq,hits};
}
export function scoreVector(s) {
  // Costs intentionally excluded here. First preserve policy and literal
  // evidence, then compare complete proposition groups and contamination.
  if(s.status==='skip') return [];
  return [-s.permissionViolations,-s.invalidCitations,s.pass?1:0,s.matched,-s.forbiddenHits,-(s.returned-(s.hits?.filter(x=>x.relevant).length??0))];
}
export function compareScore(before,after) {
  if(before.status==='skip'||after.status==='skip') return 'skip';
  const a=scoreVector(before),b=scoreVector(after);
  for(let i=0;i<a.length;i++) if(a[i]!==b[i]) return b[i]>a[i]?'win':'loss';
  return 'tie';
}
const sum=(rows,f)=>rows.reduce((n,r)=>n+(f(r)||0),0);
const avg=(rows,f)=>{const vals=rows.map(f).filter(Number.isFinite);return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null};
export function quantile(vals,q){const a=vals.filter(Number.isFinite).sort((x,y)=>x-y);return a.length?a[Math.max(0,Math.ceil(q*a.length)-1)]:null}
export function summarize(rows) {
  const scored=rows.filter(r=>r.score.status==='scored'),timings=scored.flatMap(r=>r.timings??[]);
  return {
    total:rows.length,scored:scored.length,skipped:rows.length-scored.length,
    passed:scored.filter(r=>r.score.pass).length,completeEvidenceGroups:scored.filter(r=>r.score.required>0&&r.score.allRequired).length,
    evidenceCases:scored.filter(r=>r.score.required>0).length,required:sum(scored,r=>r.score.required),recall:avg(scored,r=>r.score.recall),precision:avg(scored,r=>r.score.precision),mrr:avg(scored,r=>r.score.mrr),matchedPropositions:sum(scored,r=>r.score.matched),
    propositions:sum(scored,r=>r.score.propositionCount),microEvidenceRecall:sum(scored,r=>r.score.required)?sum(scored,r=>r.score.recalled)/sum(scored,r=>r.score.required):null,microPropositionCoverage:sum(scored,r=>r.score.propositionCount)?sum(scored,r=>r.score.matched)/sum(scored,r=>r.score.propositionCount):null,forbiddenHits:sum(scored,r=>r.score.forbiddenHits),permissionViolations:sum(scored,r=>r.score.permissionViolations),invalidCitations:sum(scored,r=>r.score.invalidCitations),
    returned:sum(scored,r=>r.score.returned),p50Ms:quantile(timings,0.5),p95Ms:quantile(timings,.95),meanBytes:avg(scored,r=>r.stats?.bytes),maxBytes:Math.max(0,...scored.map(r=>r.stats?.bytes??0)),
    surfaces:sum(scored,r=>r.stats?.surfaces),cacheHits:sum(scored,r=>r.stats?.cacheHits),errors:scored.filter(r=>r.error).length,
    modelCalls:0,modelTokens:null,answerAccuracy:null,
  };
}


