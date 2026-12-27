// Offline blinding of human answer review. The reviewer receives only the
// anonymized directory, never source-code arm, order, model args, usage, notes
// or tool-count metadata; score/evaluator will be joined AFTER review freezes.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const [baseline,v2,candidate,dir]=process.argv.slice(2);
assert.ok(dir,'baseline, v2, candidate and new output directory required');
const root=resolve(dir);mkdirSync(root,{recursive:false});mkdirSync(join(root,'review'));
const map={};
for(const [arm,path] of Object.entries({baseline,v2,candidate})){
 const r=JSON.parse(readFileSync(path,'utf8'));assert.equal(r.status,'completed');assert.equal(r.cases.length,12);
 const anon=randomUUID().slice(0,12);map[anon]=arm;
 const packet={reviewId:anon,sourceReceipts:r.sourceReceipts,memoryReceipts:r.memoryReceipts,cases:r.cases.map(c=>{
   const hits=new Map();
   for(const x of c.toolResults??[]){
    for(const hit of x.value?.results??[]){
      // Only sufficient synthetic provenance, deduplicated and sorted;
      // no call count/order, note/score or model query text.
      let proof=x.name==='vox_history_search'?{kind:'history',sessionId:hit.sessionId,seq:hit.seq,role:hit.role,excerpt:hit.excerpt}:x.name==='vox_memory_search'?{kind:'memory',id:hit.id,text:hit.text}:null;
      if(proof)hits.set(JSON.stringify(proof),proof);
    }
   }
   return {id:c.id,finalAnswer:c.finalAnswer,endReason:c.endReason,observedMemoryInjection:c.memoryInjectionObserved??null,proofs:[...hits.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,v])=>v)};
 })};
 writeFileSync(join(root,'review',anon+'.json'),JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
}
writeFileSync(join(root,'arm-map.json'),JSON.stringify(map,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({reviewDirectory:join(root,'review'),mappingPath:join(root,'arm-map.json')}));