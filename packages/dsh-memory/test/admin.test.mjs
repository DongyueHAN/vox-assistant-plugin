import test from 'node:test';
import assert from 'node:assert/strict';
import {createMemoryEngine, PERSONAL_SCOPE, workspaceScope} from '../src/core/index.js';
import {createMemoryAdmin} from '../src/dsh/admin.js';
import {memoryTables, source} from './helpers.mjs';

const owner = {principal: {kind: 'owner'}};
const operator = {principal: {kind: 'api'}};
const signal = new AbortController().signal;

async function setup() {
  const tables = memoryTables();
  let serial = 0;
  const engine = createMemoryEngine({
    tables,
    clock: () => 1_800_000_000_000 + serial++,
    ids: {memory: () => `mem_ui_${serial}`},
  });
  return {engine, handle: createMemoryAdmin({engine}), tables};
}

test('the manager RPC is owner-only and exposes scopes, previews, records, and pending proposals', async () => {
  const {engine, handle} = await setup();
  await engine.remember({scope: PERSONAL_SCOPE, text: '我不吃香菜', source: source()});
  await engine.remember({scope: PERSONAL_SCOPE, text: '发布日是周五', source: source()});
  await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, text: '我喜欢无糖茶', source: source(), idempotencyKey: 'ui-pending',
  });
  const state = await handle('state', null, signal, owner);
  assert.equal(state.ok, true);
  assert.ok(state.value.scopes.includes(PERSONAL_SCOPE));
  assert.deepEqual(state.value.scopes,[PERSONAL_SCOPE]);
  assert.equal(state.value.records.length, 2);
  assert.equal(state.value.candidates.length, 1);
  assert.match(state.value.previews[PERSONAL_SCOPE], /我不吃香菜/u);
  assert.match(state.value.previews[PERSONAL_SCOPE], /发布日是周五/u);
  const denied = await handle('state', null, signal, operator);
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, 'FORBIDDEN');
});

test('confirm, reject, correct, retract, and forget from the manager use the same engine rules', async () => {
  const {engine, handle} = await setup();
  const record = await engine.remember({scope: PERSONAL_SCOPE, text: '旧的我喜欢甜茶', source: source()});
  const candidate = await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, text: '现在我喜欢无糖茶', targetId: record.id,
    source: source(), idempotencyKey: 'ui-confirm',
  });
  assert.equal((await handle('action', {type: 'confirm', scope:PERSONAL_SCOPE,id: candidate.id}, signal, owner)).ok, true);
  let state = await handle('state', null, signal, owner);
  assert.equal(state.value.candidates.length, 0);
  assert.match(state.value.previews[PERSONAL_SCOPE], /现在我喜欢无糖茶/u);
  assert.doesNotMatch(state.value.previews[PERSONAL_SCOPE], /旧的我喜欢甜茶/u);

  assert.equal((await handle('action', {type: 'correct', expected:{scope:PERSONAL_SCOPE,revision:2},id: record.id, text: '  保留内部\n空白  '}, signal, owner)).ok, true);
  state = await handle('state', null, signal, owner);
  assert.equal(state.value.records[0].text, '保留内部\n空白');

  assert.equal((await handle('action', {type: 'retract', expected:{scope:PERSONAL_SCOPE,revision:3},id: record.id}, signal, owner)).ok, true);
  state = await handle('state', null, signal, owner);
  assert.equal(state.value.records.length, 0);
  assert.equal(state.value.previews[PERSONAL_SCOPE], '');
  assert.equal((await handle('action', {type: 'forget', expected:{scope:PERSONAL_SCOPE,revision:4},id: record.id}, signal, owner)).ok, true);
  assert.equal((await engine.history(record.id).catch((error) => error.code)), 'NOT_FOUND');
});

test('reject leaves a candidate inactive and unknown proposals return a stable error', async () => {
  const {engine, handle} = await setup();
  const candidate = await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, text: '我不吃香菜', source: source(), idempotencyKey: 'ui-reject',
  });
  assert.equal((await handle('action', {type: 'reject', scope:PERSONAL_SCOPE,id: candidate.id}, signal, owner)).ok, true);
  assert.equal((await engine.listCandidates({state: 'pending'})).length, 0);
  assert.equal((await engine.list()).length, 0);
  const missing = await handle('action', {type: 'confirm', scope:PERSONAL_SCOPE,id: 'cand_missing'}, signal, owner);
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'NOT_FOUND');
});

test('adding facts or explicit instructions is scoped, and wipe requires the literal confirmation', async () => {
  const {handle} = await setup();
  assert.equal((await handle('action', {type: 'add', scope: PERSONAL_SCOPE, text: '我喜欢无糖茶', kind: 'preference'}, signal, owner)).ok, true);
  assert.equal((await handle('action', {type: 'instruction', scope: PERSONAL_SCOPE, text: '回答尽量简短'}, signal, owner)).ok, true);
  let state = await handle('state', null, signal, owner);
  assert.match(state.value.previews[PERSONAL_SCOPE], /### Stored facts and preferences/u);
  assert.match(state.value.previews[PERSONAL_SCOPE], /### User-enabled instructions/u);
  assert.match(state.value.previews[PERSONAL_SCOPE], /回答尽量简短/u);
  assert.equal((await handle('action', {type: 'add', scope: 'elsewhere', text: 'x'}, signal, owner)).error.code, 'INVALID_SCOPE');
  const refused = await handle('action', {type: 'wipe', scope: PERSONAL_SCOPE, confirmText: 'delete'}, signal, owner);
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'CONFIRMATION_REQUIRED');
  assert.equal((await handle('action', {type: 'wipe', scope: PERSONAL_SCOPE, scopeContract:6,confirmText: 'DELETE'}, signal, owner)).ok, true);
  state = await handle('state', null, signal, owner);
  assert.equal(state.value.records.length, 0);
  assert.equal(state.value.previews[PERSONAL_SCOPE], '');
});

test('a non-owner cannot mutate even with a valid candidate id', async () => {
  const {engine, handle} = await setup();
  const candidate = await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, text: '不要记住我', source: source(), idempotencyKey: 'non-owner',
  });
  const denied = await handle('action', {type: 'confirm', scope:PERSONAL_SCOPE,id: candidate.id}, signal, operator);
  assert.equal(denied.ok, false);
  assert.equal((await engine.listCandidates()).find((item) => item.id === candidate.id).state, 'pending');
});

test('Chat root configuration requires owner, explicit confirmation and current revision; memory wipe preserves ownership',async()=>{
  const {engine,tables}=await setup(),calls=[];
  const revision='a'.repeat(64);
  const status={available:true,enabled:false,revision,owned:[],allowed:[],state:'disabled',canEnable:true,canRestore:false};
  const chatTools={
    status(s){calls.push(['status',s]);return status;},
    change(input,s){calls.push(['change',input,s]);return {...status,enabled:input.enabled,message:'合成确认'};},
  };
  const handle=createMemoryAdmin({engine,chatTools});
  const payload={type:'configure-chat-tools',enabled:true,expectedRevision:revision,confirm:true};
  assert.equal((await handle('chat-tools-status',{},signal,operator)).error.code,'FORBIDDEN');
  assert.equal((await handle('action',payload,signal,operator)).error.code,'FORBIDDEN');
  assert.equal((await handle('action',{...payload,confirm:false},signal,owner)).error.code,'CONFIRMATION_REQUIRED');
  assert.equal((await handle('action',{...payload,expectedRevision:'bad'},signal,owner)).error.code,'REVISION_REQUIRED');
  assert.equal((await handle('action',{...payload,enabled:'true'},signal,owner)).error.code,'INVALID_INPUT');
  assert.deepEqual(calls,[]);
  assert.deepEqual((await handle('chat-tools-status',{},signal,owner)).value,status);
  assert.equal((await handle('action',payload,signal,owner)).ok,true);
  assert.deepEqual(calls,[['status',signal],['change',{enabled:true,expectedRevision:revision},signal]]);
  const receipt={owned:['vox_memory_search']};
  await tables.chattoolconfig.put('current',receipt);
  await engine.remember({scope:PERSONAL_SCOPE,text:'合成待删除记录',source:source()});
  assert.equal((await handle('action',{type:'wipe',scope:PERSONAL_SCOPE,scopeContract:6,confirmText:'DELETE'},signal,owner)).ok,true);
  assert.deepEqual(tables.chattoolconfig.get('current'),receipt);
  assert.equal((await engine.list()).length,0);
});

test('owner-only session controls validate each independently and old grants share the same callback',async()=>{
  const {engine}=await setup(),calls=[];
  const workspace=PERSONAL_SCOPE;
  await engine.bindSession('bound-x',workspace,{source:'user'});
  const handle=createMemoryAdmin({
    engine,
    sessionControls:(id,s)=>{calls.push(['controls',id,s]);return{sessionId:id,exists:true}},
    listListeners:s=>{calls.push(['listeners',s]);return{items:[],name:'合成监听'}},
    setSource:(id,scope,enabled,s)=>{calls.push(['source',id,scope,enabled,s]);return{enabled}},
    setReceiver:(id,enabled,scope,s)=>{calls.push(['receiver',id,enabled,scope,s]);return{enabled}},
    renameListeners:name=>{calls.push(['rename',name]);return{name}},
  });
  const actions=[
    {type:'set-source',sessionId:'session-a',scope:workspace,enabled:true},
    {type:'set-receiver',sessionId:'session-a',enabled:false},
    {type:'rename-listeners',name:'合成名称'},
    {type:'grant-history',sourceId:'session-a',scope:workspace},
    {type:'revoke-history',sourceId:'session-a',scope:workspace},
  ];
  for(const payload of actions)assert.equal((await handle('action',payload,signal,operator)).error.code,'FORBIDDEN');
  for(const endpoint of ['session-controls','list-listeners'])assert.equal((await handle(endpoint,{sessionId:'session-a'},signal,operator)).error.code,'FORBIDDEN');
  const cancelled=AbortSignal.abort();
  assert.equal((await handle('action',actions[0],cancelled,owner)).error.code,'ABORTED');
  for(const payload of [
    {...actions[0],scope:undefined},{...actions[0],scope:'workspace:%ZZ'},
    {...actions[0],scope:'workspace:'},{...actions[0],scope:'workspace:%00'},
    {...actions[0],enabled:'true'},{...actions[0],sessionId:'s/1'},
    {...actions[1],scope:null},{...actions[1],enabled:1},{...actions[1],sessionId:''},
    {...actions[2],name:'\nname'},{...actions[2],name:'  '},{...actions[2],name:'X'.repeat(81)},
  ])assert.equal((await handle('action',payload,signal,owner)).ok,false,JSON.stringify(payload));
  assert.equal((await handle('session-controls',{sessionId:'s/1'},signal,owner)).error.code,'INVALID_INPUT');
  assert.deepEqual(calls,[]);
  assert.equal((await handle('session-controls',{sessionId:'session-a'},signal,owner)).value.exists,true);
  assert.equal((await handle('list-listeners',null,signal,owner)).value.name,'合成监听');
  for(const payload of actions){const r=await handle('action',payload,signal,owner);if(payload.type==='rename-listeners')assert.equal(r.error.code,'NOT_SUPPORTED');else assert.equal(r.ok,true);}
  assert.deepEqual(calls,[
    ['controls','session-a',signal],['listeners',signal],
    ['source','session-a',workspace,true,signal],['receiver','session-a',false,undefined,signal],
    ['source','session-a',workspace,true,signal],['source','session-a',workspace,false,signal],
  ]);
  // The new controls are explicit; choosing a scope need not create a memory
  // or bind a native Session, and enabling source never enables receiver.
  assert.deepEqual(await engine.list(),[]);
  assert.deepEqual((await engine.listBindings()).map(b=>b.sessionId),['bound-x']);
});

test('owner state merges metadata-derived defaults and legacy grants without resurrecting a revoked source',async()=>{
  const {engine}=await setup(),workspace=PERSONAL_SCOPE,newWorkspace=PERSONAL_SCOPE;
  const old={scope:workspace,sourceId:'old',workspace:'A',cwd:'/fixture',grantedAt:1};
  const revoked={scope:'personal',sourceId:'revoked',workspace:null,cwd:'/fixture',grantedAt:2,mode:'manual',enabled:true,grantVersion:'old'};
  const tombstone={...revoked,enabled:false,grantVersion:'new'};
  const implicit={scope:newWorkspace,sourceId:'xiaozi',workspace:'B',cwd:'/fixture-b',grantedAt:3,mode:'default',enabled:true};
  const stale={...old,sourceId:'stale',grantedAt:4};
  let stored=[old,revoked,stale],all=stored,reads=0;
  const historyAccess={list:()=>stored,all:()=>all};
  const organizer={target:()=>null,status:()=>({active:false})};
  const sessionCatalog={describe:(_bindings,gs)=>({grantAvailability:gs.map(g=>({scope:g.scope,sourceId:g.sourceId}))})};
  const handle=createMemoryAdmin({engine,historyAccess,organizer,sessionCatalog,effectiveGrants:async()=>{
    reads++;
    // Simulate a stale list response after another authenticated request disabled the source.
    stored=[old,stale];all=[old,stale,tombstone];
    return [old,revoked,implicit];
  }});
  assert.equal((await handle('organization-status',{scope:workspace},signal,owner)).ok,true);
  assert.equal(reads,0,'polling organization must not enumerate Session metadata');
  assert.equal((await handle('state',null,signal,operator)).error.code,'FORBIDDEN');
  assert.equal(reads,0);
  const state=await handle('state',null,signal,owner);
  assert.equal(state.ok,true);
  assert.equal(reads,1);
  assert.equal(state.value.schemaVersion,6);
  assert.equal(state.value.grantsMetadataUnavailable,false);
  assert.deepEqual(state.value.grants,[old,stale,implicit]);
  assert.deepEqual(state.value.grantAvailability.map(g=>[g.sourceId,g.effective]),[['old',true],['stale',false],['xiaozi',true]]);
  assert.match(state.value.grantAvailability[1].reason,/核查/u);
  assert.ok(state.value.scopes.includes(workspace));
  assert.ok(state.value.scopes.includes(newWorkspace));
  const fallback=createMemoryAdmin({engine,historyAccess,effectiveGrants:async()=>{throw Error('no metadata')}});
  const safe=await fallback('state',null,signal,owner);
  assert.equal(safe.ok,true);assert.equal(safe.value.grantsMetadataUnavailable,true);
  assert.deepEqual(safe.value.grants,[old,stale]);
});
