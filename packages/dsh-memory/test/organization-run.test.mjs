import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {createMemoryEngine} from '../src/core/index.js';
import {createOrganizer,parsePlan} from '../src/dsh/maintenance.js';
import {createMemoryAdmin} from '../src/dsh/admin.js';
import {planBatch} from '../src/core/organize.js';
import {newRun,runStage} from '../src/core/organization-run.js';
import {memoryTables} from './helpers.mjs';
const scope='personal',owner={principal:{kind:'owner'}},signal=new AbortController().signal,ref=r=>({id:r.id,revision:r.revision});
const empty={operations:[],unresolved:[]};
async function ready({texts=['重复事实','重复事实'],stream,prepareError,timeoutMs=90000}={}){
 const tables=memoryTables(),engine=createMemoryEngine({tables});
 const records=[];for(const text of texts)records.push(await engine.remember({scope,text,source:{kind:'user',quote:'SYNTHETIC_QUOTE_NOT_FOR_PROVIDER'}}));
 const calls=[],stages=[],configure=[];
 const put=tables.runs.put.bind(tables.runs);
 tables.runs.put=async(id,row)=>{stages.push(row.phase);return put(id,row)};
 const route=()=>({provider:'fixture',model:'flash'}),llm=()=>({async prepareCall(c,s,config){
  if(prepareError)throw prepareError;
  configure.push(config({maxTokens:c.maxTokens},{reasoning:{efforts:[{id:'off'},{id:'high'}]},defaultMaxTokens:5000}));
  return {config:c,async *stream(o){
    calls.push(o);
    if(stream){yield*stream(records);return}
    const text='```json\n'+JSON.stringify(empty)+'\n```';
    yield {type:'block-start',index:0,blockType:'reasoning'};yield {type:'reasoning-delta',index:0,text:'SYNTHETIC_REASONING'};
    yield {type:'block-end',index:0,block:{type:'reasoning',text:'SYNTHETIC_REASONING'}};
    yield {type:'block-start',index:1,blockType:'text'};yield {type:'text-delta',index:1,text};
    yield {type:'block-end',index:1,block:{type:'text',text}};yield {type:'usage',usage:{inputTokens:1,outputTokens:1}};yield {type:'finish',reason:{kind:'stop'}};
  }};
 }});
 const organizer=createOrganizer({engine,runs:tables.runs,route,llm,timeoutMs}),handle=createMemoryAdmin({engine,organizer});
 const payload=()=>({type:'organize',manual:true,scope,requestId:randomUUID(),...route()});
 const run=(p=payload(),s=signal)=>handle('action',p,s,owner);
 const status=async(id)=>{const r=await handle('organization-status',{scope,requestId:id},signal,owner);assert.equal(r.ok,true);return r.value.runs[0]};
 return {tables,engine,records,calls,stages,configure,organizer,handle,payload,run,status,route,llm};
}
const textStream=(value,reason={kind:'stop'})=>async function*(){const text=typeof value==='string'?value:JSON.stringify(value);yield {type:'text-delta',index:0,text};yield {type:'finish',reason}};
test('sealed fence only, not JSON embedded in prose or multiple objects',()=>{
 assert.deepEqual(parsePlan('\ufeff `'+'``JSON\n{"operations":[],"unresolved":[]}\n``` '),empty);
 for(const value of ['plan: {}','{} {}','```json\n{}\n```\nthanks','[{}]','```json\n{}\n```\n```json\n{}\n```'])assert.throws(()=>parsePlan(value));
});
test('actual phase ledger; deepseek reasoning off from capability; exact duplicates supplement empty model plan',async()=>{
 const f=await ready(),p=f.payload();assert.ok((await f.run(p)).ok);
 const row=await f.status(p.requestId);assert.equal(row.phase,'succeeded');assert.equal(row.changed,2);assert.equal(row.dispatch,'attempted');
 assert.deepEqual(f.configure,[{maxTokens:5000,reasoningEffort:'off'}]);
 assert.deepEqual(f.stages,['preparing','preparing','calling','validating','committing','succeeded']);
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].tools,undefined);
 assert.equal((await f.engine.list({state:'active'})).length,1);
 const ledger=JSON.stringify([...f.tables.runs.entries()]);
 assert.doesNotMatch(ledger,/SYNTHETIC_REASONING|SYNTHETIC_QUOTE_NOT_FOR_PROVIDER|重复事实|```json/);
 assert.equal((await f.run(p)).error.code,'ALREADY_REQUESTED');assert.equal(f.calls.length,1);
 const denied=await f.handle('organization-status',{scope,requestId:p.requestId},signal,{principal:{kind:'guest'}});assert.equal(denied.error.code,'FORBIDDEN');
 assert.equal((await f.handle('organization-status',{scope:'workspace:other'},signal,owner)).error.code,'INVALID_SCOPE');
});
test('semantic duplicates retained; different IDs, qualifiers and unproved corrections stay unresolved; free reason not stored',async()=>{
 const texts=['我喜欢无糖茶','我偏好无糖茶','测试编号是ALPHA-100','测试编号是BETA-200','本次部署实验是X','部署实验是X','任务负责人是甲','任务负责人是乙'];
 const f=await ready({texts,stream:async function*(r){yield*textStream({
  operations:[{op:'merge',keep:ref(r[0]),remove:[ref(r[1])]},{op:'merge',keep:ref(r[2]),remove:[ref(r[3])]},{op:'merge',keep:ref(r[4]),remove:[ref(r[5])]},{op:'correct',target:ref(r[6]),evidence:ref(r[7]),text:r[7].text}],
  unresolved:[]})()}});
 const p=f.payload(),result=await f.run(p);assert.ok(result.ok);assert.equal(result.value.changed,2);assert.equal(result.value.unresolved.length,3);
 for(const r of f.records.slice(2))assert.equal((await f.engine.history(r.id)).length,1);
 assert.equal((await f.status(p.requestId)).unresolved.length,3);
 const other=await ready({texts:['样本是A','样本是B'],stream:async function*(r){yield*textStream({operations:[],unresolved:[{refs:r.map(ref),reason:'DO_NOT_STORE_PROVIDER_FREE_TEXT'}]})()}});
 const q=other.payload();assert.ok((await other.run(q)).ok);assert.doesNotMatch(JSON.stringify(await other.status(q.requestId)),/DO_NOT_STORE_PROVIDER_FREE_TEXT/);
});
for(const [scenario,stream,code] of [
 ['invalid JSON',textStream('bad {x}'),'INVALID_PLAN'],
 ['fenced with prose',textStream('```json\n{}\n```\nhello'),'INVALID_PLAN'],
 ['max tokens',textStream(empty,{kind:'max-tokens'}),'MAX_TOKENS'],
 ['tool block',async function*(){yield {type:'block-start',index:0,blockType:'tool-call'}},'MODEL_OUTPUT'],
 ['missing finish',async function*(){yield {type:'text-delta',text:JSON.stringify(empty)}},'MODEL_OUTPUT'],
 ['mismatched block',async function*(){yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:'{}'};yield {type:'block-end',index:0,block:{type:'text',text:'secrets'}}},'MODEL_OUTPUT'],
 ['provider throw',async function*(){throw Object.assign(Error('RAW_PROVIDER_ERROR_SECRET'),{code:'ACCOUNT_QUOTA_EXCEEDED'})},'ACCOUNT_QUOTA_EXCEEDED'],
]){
 test('durable failed result: '+scenario,async()=>{
  const f=await ready({stream}),p=f.payload(),before=await f.engine.list();const res=await f.run(p);assert.equal(res.ok,false);assert.equal(res.error.code,code);
  const row=await f.status(p.requestId);assert.equal(row.phase,'failed');assert.equal(row.code,code);assert.equal(row.changed,null);assert.ok(row.finishedAt);
  assert.deepEqual(await f.engine.list(),before);assert.equal(f.calls.length,1);assert.doesNotMatch(JSON.stringify(row),/RAW_PROVIDER_ERROR_SECRET|secrets/);
  assert.equal((await f.run(p)).error.code,'ALREADY_REQUESTED');assert.equal(f.calls.length,1);
 });
}
test('preparation refusal is persisted with no dispatch; old started-only rows stay unknown and are never retried',async()=>{
 const f=await ready({prepareError:Object.assign(Error('raw secret'),{code:'ACCOUNT_SIGN_IN_REQUIRED'})});
 const p=f.payload();assert.equal((await f.run(p)).error.code,'ACCOUNT_SIGN_IN_REQUIRED');assert.equal((await f.status(p.requestId)).dispatch,'not-started');assert.equal(f.calls.length,0);
 const old=randomUUID(),interrupted=randomUUID();await f.tables.runs.put(old,{scope,startedAt:2});
 await f.tables.runs.put(interrupted,runStage(newRun(scope,3),'calling',4,{dispatch:'attempted'}));
 const reopened=createOrganizer({engine:createMemoryEngine({tables:f.tables}),runs:f.tables.runs,route:f.route,llm:f.llm});
 await reopened.recover();
 assert.equal(reopened.status(scope,old).runs[0].code,'LEGACY_UNKNOWN');assert.equal(reopened.status(scope,old).runs[0].phase,'unknown');assert.equal(reopened.status(scope,old).runs[0].dispatch,'unknown');
 assert.equal(reopened.status(scope,interrupted).runs[0].phase,'interrupted');
 await assert.rejects(async()=>reopened.organize({...p,requestId:old}),e=>e.code==='ALREADY_REQUESTED');assert.equal(f.calls.length,0);
});
test('timeout/cancel discards late response, blocks concurrent same-scope requests and persists safe status',async()=>{
 for(const cancel of [false,true]){
  let release,started;const gate=new Promise(ok=>release=ok),begun=new Promise(ok=>started=ok);
  const f=await ready({timeoutMs:cancel?90000:60,stream:async function*(){started();await gate;yield*textStream(empty)()}});
  const p=f.payload(),controller=new AbortController(),promise=f.run(p,controller.signal);await begun;
  assert.equal((await f.status(p.requestId)).phase,'calling');
  assert.equal((await f.run()).error.code,'ALREADY_REQUESTED');assert.equal(f.calls.length,1);
  const timer=sleep(100);if(cancel)controller.abort();
  const res=await promise,code=cancel?'REQUEST_CANCELLED':'TIMEOUT';assert.equal(res.error.code,code);
  release();await timer;assert.equal((await f.status(p.requestId)).code,code);assert.equal((await f.engine.list({state:'active'})).length,2);
 }
});
test('logical commit receipt is visible even when final ledger write fails, recovers without another call',async()=>{
 const f=await ready(),p=f.payload(),put=f.tables.runs.put;
 f.tables.runs.put=async(id,row)=>{if(row.phase==='succeeded')throw Error('disk fault');return put(id,row)};
 const answer=await f.run(p);assert.ok(answer.ok);assert.equal(answer.value.checkpointPending,true);assert.equal((await f.status(p.requestId)).phase,'committed');assert.equal((await f.status(p.requestId)).changed,2);
 assert.equal(f.tables.maintenance.size,1);assert.equal((await f.engine.list({state:'active'})).length,1);
 f.tables.runs.put=put;const e=createMemoryEngine({tables:f.tables});await e.recover();
 const o=createOrganizer({engine:e,runs:f.tables.runs,route:f.route,llm:f.llm});await o.recover();
 assert.equal(o.status(scope,p.requestId).runs[0].phase,'succeeded');assert.equal(f.tables.maintenance.size,0);assert.equal((await e.history(f.records[0].id)).length,2);
 await assert.rejects(async()=>o.organize(p),e=>e.code==='ALREADY_REQUESTED');assert.equal(f.calls.length,1);
});
test('unconfirmed WAL write does not report success or safe retry',async()=>{
 const f=await ready(),p=f.payload();f.tables.maintenance.put=async()=>{throw Error('synthetic disk error')};
 assert.equal((await f.run(p)).error.code,'COMMIT_UNCERTAIN');assert.equal((await f.status(p.requestId)).phase,'unknown');
 assert.equal((await f.engine.list({state:'active'})).length,2);assert.equal((await f.run(p)).error.code,'ALREADY_REQUESTED');
 const fresh=f.payload();assert.equal((await f.run(fresh)).error.code,'COMMIT_UNCERTAIN');assert.equal(f.calls.length,1);assert.equal((await f.status(fresh.requestId)).dispatch,'not-started');
 await assert.rejects(f.engine.remember({scope,text:'另一个写入',source:{kind:'user'}}),e=>e.code==='COMMIT_UNCERTAIN');
});
test('identical relative-time wording from different validity times is not silently collapsed',()=>{
 const a={id:'a',scope,kind:'fact',text:'今天使用代号A',revision:1,state:'active',validFrom:1,source:{kind:'user'}};
 const b={...a,id:'b',validFrom:2};
 assert.equal(planBatch([a,b],empty,3).changed,0);
 const proposed=planBatch([a,b],{operations:[{op:'merge',keep:ref(a),remove:[ref(b)]}],unresolved:[]},3);
 assert.equal(proposed.changed,0);assert.equal(proposed.unresolved.length,1);
 for(const [left,right] of [['我喜欢无糖茶','我喜欢甜茶'],['实验编号是x-1','实验编号是X-1']]){
   const x={...a,text:left},y={...b,text:right};const conflict=planBatch([x,y],{operations:[{op:'merge',keep:ref(x),remove:[ref(y)]}],unresolved:[]},3);
   assert.equal(conflict.changed,0);assert.equal(conflict.unresolved.length,1);
 }
});