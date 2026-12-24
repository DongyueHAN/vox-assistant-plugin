import test from 'node:test';
import assert from 'node:assert/strict';
import {createMemoryEngine,workspaceScope} from '../src/core/index.js';
import {createMemoryAdmin} from '../src/dsh/admin.js';
import {createSessionCatalog} from '../src/dsh/session-catalog.js';
import {createHistoryAccess} from '../src/dsh/recall.js';
import {memoryTables} from './helpers.mjs';

const owner={principal:{kind:'owner'}},guest={principal:{kind:'guest'}},signal=new AbortController().signal;
const personal='personal',alpha=workspaceScope('A'),beta=workspaceScope('B');
const source={kind:'user',actor:'fixture'};
const summary=(id,preset,title,extra={})=>({sessionId:id,agentAvailable:false,blank:false,running:false,formatStatus:'current',updatedAt:1,
 projections:{kind:'cached',values:{agentPreset:preset,title,unneeded:'SYNTHETIC_NOT_EXPOSED'}},...extra});
async function fixture(){
 const tables=memoryTables(),engine=createMemoryEngine({tables});
 const groups=[{id:'A',title:'合成甲工作区',sessionIds:['regular-A','archived-A','xiaozi-open','xiaozi-archive','child-A','blank-A','unknown-A']},
  {id:'B',title:'合成乙工作区',sessionIds:['regular-B']}];
 const ws={list:()=>groups,archivedSessionIds:['archived-A','xiaozi-archive']};
 const items=[
  summary('regular-A','standard','普通合成甲'),summary('archived-A','standard','归档合成甲'),
  summary('xiaozi-open','vox-companion','小紫合成甲',{agentAvailable:true}),
  summary('xiaozi-archive','vox-companion','归档小紫'),
  summary('blank-A','vox-companion','空白小紫',{agentAvailable:true,blank:true}),
  summary('regular-B','standard','普通合成乙'),summary('child-A','standard','派生合成甲',{parentSessionId:'regular-A'}),
  summary('unknown-A',null,'模式未缓存'),
  summary('migrate-A','standard','待迁移普通',{formatStatus:'migration-required'}),
 ];
 let lists=0,observations=0,surfaceReads=0;
 const controller={async list(){lists++;return{items}}};
 const hosts=new Map([['blank-A',{preset:'vox-companion'}],['xiaozi-open',{preset:'vox-companion'}]]);
 const catalog=createSessionCatalog({controller:()=>controller,workspace:()=>ws,agentFor:id=>hosts.get(id),presetOf:a=>a.preset});
 const query={async observeSession(id){
  observations++;
  const row=items.find(r=>r.sessionId===id);
  if(!row)throw Object.assign(Error('fixture not found'),{code:'SESSION_QUERY_SESSION_NOT_FOUND'});
  const header={id,agentPreset:row.projections.values.agentPreset,cwd:'/fixture',...(row.parentSessionId?{parentSession:row.parentSessionId}:{})};
  return{header,events:[],inheritedEventCount:0,[Symbol.dispose](){}};
 },async readSurface(){surfaceReads++;throw Error('must never scan conversation content in selector')}};
 const historyAccess=createHistoryAccess({grants:tables.grants,workspace:()=>ws,query:()=>query});
 const binds=[];
 const handle=createMemoryAdmin({engine,historyAccess,sessionCatalog:catalog,bindScope:async(...args)=>{binds.push(args);await engine.bindSession(args[0],args[1],{source:'user'})}});
 const action=(payload,peer=owner)=>handle('action',payload,signal,peer);
 const catalogRead=(purpose,scope=personal,query='',peer=owner)=>handle('session-catalog',{scope,purpose,query},signal,peer);
 return{tables,engine,ws,groups,items,hosts,historyAccess,handle,action,catalogRead,binds,metrics:()=>({lists,observations,surfaceReads})};
}

test('owner-only native list is metadata-only, filtered by scope/purpose, never grants or scans',async()=>{
 const f=await fixture();
 await f.engine.bindSession('xiaozi-open',personal,{source:'user'});
 await f.engine.bindSession('xiaozi-archive',personal,{source:'preset'});
 assert.equal((await f.catalogRead('history',personal,'',guest)).error.code,'FORBIDDEN');
 assert.equal((await f.catalogRead('history','workspace:unknown')).error.code,'INVALID_SCOPE');
 assert.deepEqual(f.metrics(),{lists:0,observations:0,surfaceReads:0});
 const state=(await f.handle('state',null,signal,owner)).value;
 assert.deepEqual(state.workspaces.map(w=>[w.scope,w.title]),[[alpha,'合成甲工作区'],[beta,'合成乙工作区']]);
 assert.equal(state.bindingAvailability.find(b=>b.sessionId==='xiaozi-archive').archived,true);
 assert.equal(state.bindingAvailability.find(b=>b.sessionId==='xiaozi-open').mode,'live-xiaozi');
 assert.equal(f.metrics().lists,0);
 const result=(await f.catalogRead('history',personal)).value;
 assert.deepEqual(result.items.map(r=>r.id),['regular-A','archived-A','regular-B','unknown-A','migrate-A']);
 const archived=result.items.find(r=>r.id==='archived-A');
 assert.equal(archived.archived,true);assert.equal(archived.selectable,true);assert.equal(archived.workspaceTitle,'合成甲工作区');
 assert.ok(result.items.find(r=>r.id==='unknown-A').reason.includes('核查'));
 assert.doesNotMatch(JSON.stringify(result),/SYNTHETIC_NOT_EXPOSED|\/fixture/);
 for(const [term,reason] of [['小紫合成甲','小紫会话'],['派生合成甲','子会话'],['待迁移普通','需要迁移']]){
  const v=(await f.catalogRead('history',personal,term)).value.items[0];assert.equal(v.selectable,false);assert.ok(v.reason.includes(reason),v.reason);
 }
 const bindings=(await f.catalogRead('binding',personal)).value;
 assert.equal(bindings.items.find(r=>r.id==='blank-A').selectable,true);
 assert.equal(bindings.items.find(r=>r.id==='xiaozi-open').selectable,false);
 assert.equal(bindings.items.find(r=>r.id==='xiaozi-archive').archived,true);
 assert.equal(bindings.items.find(r=>r.id==='xiaozi-archive').selectable,false);
 assert.deepEqual(bindings.related.map(r=>r.id),['xiaozi-open','xiaozi-archive']);
 assert.equal(f.historyAccess.list().length,0);assert.equal(f.metrics().observations,0);assert.equal(f.metrics().surfaceReads,0);
 // Selecting a list row is only UI choice; the explicit owner grant must
 // re-read the single source, and a new role makes the prior hint irrelevant.
 const row=f.items.find(r=>r.sessionId==='regular-A');row.projections.values.agentPreset='vox-companion';
 const refused=await f.action({type:'grant-history',scope:personal,sourceId:'regular-A'});
 assert.equal(refused.error.code,'HISTORY_DENIED');assert.ok(refused.error.message.includes('小紫'));
 row.projections.values.agentPreset='standard';
 assert.ok((await f.action({type:'grant-history',scope:personal,sourceId:'archived-A'})).ok);
 assert.equal((await f.catalogRead('history',personal)).value.related[0].id,'archived-A');
 assert.equal(f.historyAccess.list().length,1);assert.equal(f.metrics().surfaceReads,0);
});

test('unified wipe removes all memory copies; bindings, grants and future new writes survive',async()=>{
 const f=await fixture(),{engine,tables}=f;
 await engine.bindSession('xiaozi-archive',personal,{source:'preset'});
 await engine.bindSession('xiaozi-open',personal,{source:'user'});
 await engine.bindSession('blank-A',personal,{source:'user'});
 const a=await engine.remember({scope:personal,text:'合成个人事实',source});
 const old=await engine.remember({scope:personal,text:'合成历史事实',source});await engine.retract(old.id,{source});
 const other=await engine.remember({scope:personal,text:'工作区独立事实',source});
 const grantOnly=await engine.remember({scope:personal,text:'仅授权保留范围',source});
 const input={scope:personal,text:'合成待写',kind:'fact',source,idempotencyKey:'synthetic-old-event'};
 const queued=await engine.queueWrite(input);
 await engine.proposeCandidate({scope:personal,text:'合成候选',source,idempotencyKey:'synthetic-candidate'});
 await f.action({type:'grant-history',scope:personal,sourceId:'archived-A'});
 await f.action({type:'grant-history',scope:personal,sourceId:'regular-B'});
 const before=(await f.handle('state',null,signal,owner)).value;
 assert.equal(before.wipeCounts.personal.candidates,1);assert.equal(before.wipeCounts.personal.queued,1);
 const noConfirm=await f.action({type:'wipe',scope:personal,confirmText:'delete'});assert.equal(noConfirm.error.code,'CONFIRMATION_REQUIRED');
 const denied=await f.action({type:'wipe',scope:personal,confirmText:'DELETE'},guest);assert.equal(denied.error.code,'FORBIDDEN');
 assert.equal((await f.action({type:'wipe',scope:personal,scopeContract:6,confirmText:'DELETE'})).value.count,4);
 const after=(await f.handle('state',null,signal,owner)).value;
 assert.deepEqual(after.bindings,before.bindings);assert.deepEqual(after.grants,before.grants);
 assert.equal(after.previews.personal,'');assert.deepEqual((await engine.list({scope:personal})),[]);
 assert.equal((await engine.listCandidates({scope:personal})).length,0);assert.equal((await engine.listWrites({scope:personal})).length,0);
 assert.equal((await engine.history(a.id).catch(e=>e.code)),'NOT_FOUND');assert.equal((await engine.history(old.id).catch(e=>e.code)),'NOT_FOUND');
 assert.deepEqual(await engine.list(),[]);
 assert.ok(tables.forgotten.get(queued.id));assert.equal((await engine.queueWrite(input)).state,'discarded');
 // Existing binding continues to serve new directives; no user bind is lost.
 const reopened=createMemoryEngine({tables});assert.equal(reopened.bindingFor('xiaozi-archive').source,'preset');
 const fresh=await reopened.queueWrite({...input,text:'合成新记忆',idempotencyKey:'synthetic-new-event'});
 await reopened.completeWrite(fresh.id);assert.match(reopened.promptForScopeSync(personal).text,/合成新记忆/);
 // Old cached clients may not widen an old scope wipe to every record.
 assert.equal((await f.action({type:'wipe',scope:beta,scopeContract:6,confirmText:'DELETE'})).error.code,'INVALID_SCOPE');
 assert.equal((await f.action({type:'wipe',scope:personal,confirmText:'DELETE'})).error.code,'CONFIRMATION_REQUIRED');
 assert.deepEqual((await f.handle('state',null,signal,owner)).value.scopes,[personal]);
 assert.ok((await f.action({type:'revoke-history',scope:personal,sourceId:'regular-B'})).ok);
 assert.ok(!((await f.handle('state',null,signal,owner)).value.scopes.includes(beta)));
 assert.equal(f.metrics().surfaceReads,0);
});