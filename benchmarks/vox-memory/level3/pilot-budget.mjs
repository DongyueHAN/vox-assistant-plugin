// Offline usage ledger only. No provider client, credentials, model endpoint, or DSH writes.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const validInt = v => Number.isSafeInteger(v) && v >= 0;
const metrics = ['inputTokens','cachedInputTokens','uncachedInputTokens','outputTokens','reasoningTokens','totalTokens'];
const allowed = new Set(['caseId','requestId','provider','model','preset','effort','inputTokens','cachedInputTokens','uncachedInputTokens','outputTokens','reasoningTokens','totalTokens','billed','currency']);
function invariant(condition,message){if(!condition) throw new Error(message)}
export function summarize(rows,{pilotCases=8,formalCases=48,arms=2}={}) {
  invariant(Array.isArray(rows)&&rows.length>0,'empty ledger');
  invariant([pilotCases,formalCases,arms].every(x=>validInt(x)&&x>0),'invalid comparison size');
  const seen=new Set(), cases=new Set(), contexts=new Set(), currencies=new Set();
  const known=Object.fromEntries(metrics.map(m=>[m,[]])); const billed=[];
  for(const row of rows){
    invariant(row && typeof row==='object' && Object.keys(row).every(k=>allowed.has(k)),'unrecognized column; supply counters only (no prompts, replies, headers, or credentials)');
    for(const k of ['caseId','requestId','provider','model','preset','effort'])invariant(typeof row[k]==='string'&&row[k].trim().length>0&&row[k].length<=100,'missing or invalid case/request/config identifier');
    invariant(!seen.has(row.requestId),'duplicate requestId');seen.add(row.requestId);cases.add(row.caseId);
    contexts.add(JSON.stringify([row.provider,row.model,row.preset,row.effort]));
    for(const m of metrics){const n=row[m];if(n==null)continue;invariant(validInt(n),'invalid token counter');known[m].push(n)}
    if(row.inputTokens!=null && row.cachedInputTokens!=null && row.uncachedInputTokens!=null)invariant(row.cachedInputTokens+row.uncachedInputTokens===row.inputTokens,'inconsistent input buckets; normalize per provider first');
    if(row.billed!=null){invariant(Number.isFinite(row.billed)&&row.billed>=0&&/^[A-Z]{3}$/u.test(row.currency??''),'invalid provider-billed amount or currency');billed.push(row.billed);currencies.add(row.currency)}
  }
  invariant(contexts.size===1,'split ledgers by provider/model/preset/effort');
  invariant(currencies.size<=1,'split ledgers by billing currency');
  const totals=Object.fromEntries(metrics.map(m=>[m,known[m].length===rows.length?known[m].reduce((a,b)=>a+b,0):null]));
  const billing=billed.length===rows.length?billed.reduce((a,b)=>a+b,0):null;
  const completePilot=cases.size===pilotCases;
  return {scope:'Offline accounting, not an authorization or execution mechanism.',configuration:JSON.parse([...contexts][0]),
    observed:{cases:cases.size,requests:rows.length,requestsPerCase:rows.length/cases.size,totals,knownCounts:Object.fromEntries(metrics.map(m=>[m,known[m].length])),providerBilled:billing,currency:[...currencies][0]??null},
    projection:!completePilot?null:{formalCases,arms,assumes:'Both arms have the same average usage and price as this complete pilot. Not an upper bound.',requests:rows.length*formalCases*arms/pilotCases,billed:billing===null?null:billing*formalCases*arms/pilotCases},
    caveats:['Missing provider fields are null, never approximated from text length or GUI totals.','reasoningTokens may be a subset of outputTokens; do not add counters into a new total.','Every billed retry is a separate request. Confirm actual prices, a maximum budget, and permission before any live run.']};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  if(!process.argv[2]){ console.error('Usage: node pilot-budget.mjs <redacted provider-usage JSONL>; OFFLINE ONLY');process.exitCode=2 }
  else{const rows=readFileSync(process.argv[2],'utf8').split(/\r?\n/u).filter(s=>s.trim()).map(s=>JSON.parse(s));console.log(JSON.stringify(summarize(rows),null,2))}
}