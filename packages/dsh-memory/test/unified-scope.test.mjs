import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryTables} from './helpers.mjs';
import {memoryDomainSpec} from '../src/dsh/schema.js';
import {createMemoryEngine} from '../src/core/engine.js';
import {newRun,normalizedRun} from '../src/core/organization-run.js';
import {grantKey,unifyDomain,migrationView,dismissMigration} from '../src/dsh/unified-scope.js';

const U='personal',A='workspace:synthetic',key='unified-v6';
function tables(){
 const data=memoryTables();
 for(const [name,t] of Object.entries(data)){
   const put=t.put;t.put=(k,v)=>put(k,memoryDomainSpec.tables[name].valueSchema.parse(v));
 }
 return data;
}
const dom=d=>({table:n=>d[n]});
async function seed(){
 const d=tables(),e=createMemoryEngine({tables:d,clock:()=>700});
 const m=await e.remember({id:'same-title-a',scope:A,text:'合成同文',source:{kind:'user',quote:'original evidence'}});
 await e.correct(m.id,{text:'新版合成',source:{kind:'user',quote:'revised evidence'}});
 await e.remember({id:'same-title-b',scope:U,text:'新版合成',source:{kind:'user'}});
 await e.proposeCandidate({scope:A,text:'待处理合成',targetId:m.id,source:{kind:'user'},idempotencyKey:'candidate'});
 await e.queueWrite({scope:A,text:'待处理合成修订',targetId:m.id,source:{kind:'user',seq:23},idempotencyKey:'queued'});
 await d.runs.put('fixture-run-1000',newRun(A,100));
 await d.runs.put('fixture-legacy',{scope:A,startedAt:1});
 await d.forgotten.put('old-event',{deletedAt:13});
 const bind=(id,scope=A,source='user')=>e.bindSession(id,scope,{source});
 const on=(id,scope=A)=>d.receivers.put(id,{enabled:true,scope,epoch:'prior-'+id,fromSeq:18,everEnabled:true,changedAt:202});
 const grant=(id,scope,enabled=true,mode='manual')=>d.grants.put(grantKey(scope,id),{scope,sourceId:id,workspace:'synthetic',cwd:'/synthetic',grantedAt:7,enabled,mode,grantVersion:scope+'-v'});
 await bind('allowed');await on('allowed');await grant('allowed',U);await grant('allowed',A);
 await bind('old-receiver-only');await on('old-receiver-only');
 await bind('explicit-off');await on('explicit-off');await grant('explicit-off',U,false);await grant('explicit-off',A);
 await bind('native-off',U,'preset');await grant('native-off',U,false);
 await bind('legitimate-source-only');await grant('legitimate-source-only',A);
 await bind('no-grant');
 return d;
}
const dump=d=>Object.fromEntries(Object.entries(d).map(([k,t])=>[k,[...t.entries()].sort(([a],[b])=>a.localeCompare(b))]));
function copy(d){
 const n=tables();for(const [t,entries] of Object.entries(dump(d)))for(const [k,v] of entries)n[t].put(k,structuredClone(v));return n;
}
test('v5 → v6 preserves both duplicate IDs, versions, effective timing, source evidence and pending links; no new source grants',async()=>{
 const d=await seed(),domain=dom(d);
 await unifyDomain(domain);
 for(const n of ['records','revisions','writes','candidates','receivers','bindings','runs'])for(const [,v] of d[n].entries())assert.equal(v.scope,U,n);
 assert.equal(d.records.size,2);assert.equal(d.revisions.size,3);
 assert.equal(d.records.get('same-title-a').originScope,A);
 assert.equal(d.revisions.get('same-title-a__00000001').source.quote,'original evidence');
 assert.equal(d.revisions.get('same-title-a__00000002').source.quote,'revised evidence');
 for(const n of ['writes','candidates'])assert.equal([...d[n].entries()][0][1].targetId,'same-title-a');
 assert.equal(d.forgotten.get('old-event').deletedAt,13);assert.equal(d.runs.get('fixture-legacy').originScope,A);assert.equal(normalizedRun(d.runs.get('fixture-legacy')).originScope,A);
 assert.equal(d.receivers.get('allowed').enabled,true);assert.equal(d.receivers.get('allowed').epoch,'prior-allowed');
 assert.equal(d.receivers.get('explicit-off').enabled,false);assert.equal(d.receivers.get('old-receiver-only').enabled,false);
 assert.deepEqual(migrationView(domain).reviewSessionIds,['explicit-off','native-off','old-receiver-only']);
 assert.equal(d.grants.get(grantKey(U,'explicit-off')).enabled,false);
 assert.equal(d.grants.get(grantKey(U,'explicit-off')).originGrants.length,2);
 assert.equal(d.grants.get(grantKey(U,'allowed')).enabled,true);assert.equal(d.grants.get(grantKey(U,'allowed')).originGrants.length,2);
 assert.equal(d.grants.get(grantKey(U,'no-grant')),undefined);
 assert.equal(d.grants.get(grantKey(U,'old-receiver-only')),undefined);
 await dismissMigration(domain);await unifyDomain(domain);assert.equal(migrationView(domain).dismissed,true);
});
test('crashes before/after every migration put/delete resume to identical schema-validated snapshot',async()=>{
 const original=await seed(),expected=copy(original);let calls=0;
 function wrap(d,callback){
   for(const [n,t] of Object.entries(d))for(const op of ['put','delete']){
     const run=t[op];t[op]=(...args)=>callback(()=>run(...args),n,op);
   }
 }
 wrap(expected,async run=>{calls++;return run()});
 await unifyDomain(dom(expected));assert.ok(calls>15);
 for(let at=1;at<=calls;at++)for(const failAfter of [false,true]){
   const d=copy(original);let i=0;
   wrap(d,async run=>{
     i++;if(i===at){if(failAfter)await run();throw Error('fixture power loss');}return run();
   });
   await assert.rejects(unifyDomain(dom(d)),/power loss/);
   await unifyDomain(dom(d));assert.deepEqual(dump(d),dump(expected));await unifyDomain(dom(d));assert.deepEqual(dump(d),dump(expected));
 }
});
test('old committed maintenance must finish checkpoint before migration, preserving its receipt and revision',async()=>{
 const d=await seed(),e=createMemoryEngine({tables:d}),domain=dom(d);
 const row={...d.records.get('same-title-a'),text:'已提交旧批次',revision:3};
 await d.maintenance.put('pending',{scope:A,rows:[{table:'records',key:row.id,value:row},{table:'revisions',key:row.id+'__00000003',value:row}],receipt:{requestId:'commit-old-321',run:{...newRun(A,21),phase:'succeeded',finishedAt:28}}});
 await assert.rejects(unifyDomain(domain),/checkpoint/);assert.equal(d.scopeupgrade.get(key),undefined);
 await e.recover();await unifyDomain(domain);
 assert.equal(d.records.get(row.id).text,row.text);assert.equal(d.records.get(row.id).scope,U);
 assert.equal(d.runs.get('commit-old-321').scope,U);assert.equal(d.runs.get('commit-old-321').originScope,A);assert.equal(d.maintenance.size,0);
});
