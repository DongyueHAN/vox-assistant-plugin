import test from 'node:test';
import assert from 'node:assert/strict';
import {createHistoryAccess,historyTool} from '../src/dsh/recall.js';
import {recordedPreset,ordinaryObservation} from '../src/dsh/preset.js';
import {stableId} from '../src/core/model.js';
import {memoryTables} from './helpers.mjs';

const P='personal', A='workspace:A', B='workspace:B', signal=new AbortController().signal;
const key=(scope,id)=>stableId('grant',JSON.stringify([scope,id]));
const event=(seq,type,data)=>({seq,time:seq,type,data});
const user=(seq,text,principal={kind:'owner'})=>event(seq,'user/message',{source:{kind:'user',principal},content:[{type:'text',text}]});
const assistant=(seq,text)=>event(seq,'assistant/message',{message:{content:[{type:'text',text}]}});
function fixture(){
 const {grants}=memoryTables(),records=new Map(),bindings=new Map(),privateScopes=new Map(),reads=[],observed=[],listed=[];
 const groups=[{id:'A',sessionIds:['receiver']},{id:'B',sessionIds:[]}],ws={list:()=>groups,archivedSessionIds:[]};
 let receive=true;
 const ask=user(1,'我喜欢什么？'),receiverEvents=[ask],agent={id:'receiver',session:{header:{id:'receiver',agentPreset:'standard',cwd:'/fixture/A'},snapshotEvents:()=>receiverEvents}};
 const add=(id,{preset='standard',scope,group='A',updatedAt=1,events=[],view}={})=>{
  const h={id,agentPreset:preset,cwd:'/fixture/'+group};
  const r={h,events,updatedAt,view:view??[user(1,'合成关键词 '+id),assistant(2,'合成关键词 回答')]};
  records.set(id,r);groups.find(g=>g.id===group)?.sessionIds.push(id);
  if(scope)bindings.set(id,{sessionId:id,scope,createdAt:updatedAt,updatedAt});
  return r;
 };
 const query={async observeSession(id){
  observed.push(id);const r=records.get(id);
  if(!r)throw Object.assign(Error('not found'),{code:'SESSION_QUERY_SESSION_NOT_FOUND'});
  return {header:r.h,events:r.events,inheritedEventCount:0,[Symbol.dispose](){}};
 },async readSurface(id){
  reads.push(id);const r=records.get(id);if(!r)throw Error('not found');
  return {session:r.h,inheritedEventCount:0,events:r.view};
 }};
 const create=()=>createHistoryAccess({
  grants,query:()=>query,workspace:()=>ws,clock:()=>123,
  presetOf:a=>recordedPreset(a.session.header,a.session.snapshotEvents()),
  bindingOf:id=>bindings.get(id),listBindings:()=>[...bindings.values()],
  privateScopeOf(id,obs){
   if(privateScopes.has(id))return privateScopes.get(id);
   return ordinaryObservation(obs)?null:bindings.get(id)?.scope;
  },
  receiverOf:a=>a===agent&&receive,
  listSessionMetadata:async()=>{
   listed.push(true);
   return [...records].map(([id,r])=>({id,preset:Object.hasOwn(r,'metadataPreset')?r.metadataPreset:recordedPreset(r.h,r.events),cwd:r.h.cwd,updatedAt:r.updatedAt,exists:true}));
  },
 });
 const access=create();
 const meta=id=>{const r=records.get(id);return r?{id,preset:recordedPreset(r.h,r.events),cwd:r.h.cwd,updatedAt:r.updatedAt,exists:true,privateScope:privateScopes.get(id)}:{exists:false}};
 const live=id=>{const r=records.get(id);return {id,session:{header:r.h,snapshotEvents:()=>r.events}}};
 const search=(scope=P,args={},a=access)=>a.search(agent,scope,{query:'合成关键词',...args},signal);
 return {grants,records,bindings,privateScopes,reads,observed,listed,groups,ws,ask,receiverEvents,agent,add,query,access,create,meta,live,search,enableReceive:v=>{receive=v}};
}

test('persistent natural-question permission, exact source filtering, legacy manual grant, explicit no history and receiver gate',async()=>{
 const f=fixture();f.add('ordinary-a');f.add('ordinary-b');
 await f.grants.put(key(P,'ordinary-a'),{scope:P,sourceId:'ordinary-a',workspace:'A',cwd:'/fixture/A',grantedAt:1});
 assert.deepEqual((await f.search(P,{sessionId:'ordinary-b'})).results,[]);
 assert.equal(f.observed.length,0);assert.equal(f.reads.length,0);
 assert.equal((await f.search(P,{sessionId:'ordinary-a'})).results.length,2);
 assert.ok(f.reads.every(id=>id==='ordinary-a'));
 const old=f.access.statusFor('ordinary-a',f.meta('ordinary-a'));assert.deepEqual(old.scopes,[P]);assert.equal(old.grants[0].mode,'manual');
 // Natural Chinese, direct formatting instructions, and English questions
 // are not dependent on any hardcoded positive "recall" trigger.
 for(const text of ['我之前喜欢什么','我想知道合成关键词','不要用列表，直接告诉我','What did we decide?']){
  f.ask.data.content[0].text=text;assert.equal((await f.search(P,{sessionId:'ordinary-a'})).results.length,2,text);
 }
 for(const text of ['不要查历史，直接回答','别搜索之前的会话','不用参考聊天记录','Please do not look up history']){
  f.ask.data.content[0].text=text;await assert.rejects(f.search(P,{sessionId:'ordinary-a'}),e=>e.code==='HISTORY_DENIED',text);
 }
 f.ask.data.content[0].text='合成问题';f.enableReceive(false);
 await assert.rejects(f.search(P,{sessionId:'ordinary-a'}),e=>e.code==='HISTORY_DENIED');
 f.enableReceive(true);f.ask.data.source.principal={kind:'guest'};
 await assert.rejects(f.search(P,{sessionId:'ordinary-a'}),e=>e.code==='HISTORY_DENIED');
 f.ask.data.source.principal={kind:'owner'};
 const tool=historyTool(f.access,f.agent,P,()=>true);
 assert.ok(tool.parameters.properties.sessionId);assert.deepEqual(tool.parameters.required,['query']);
 await assert.rejects(f.search(P,{sessionId:'https://synthetic.invalid'}),e=>e.code==='INVALID_INPUT');
});

test('Xiaozi default source is same-scope only, archived cold lookup pins metadata, and OFF persists across process recreation',async()=>{
 const f=fixture();f.add('native-xiaozi',{preset:'vox-companion',scope:P,updatedAt:99});
 f.add('workspace-xiaozi',{preset:'vox-companion',scope:A});f.add('overlay',{preset:'standard',scope:P});
 f.privateScopes.set('overlay',P);
 f.add('unbound-xiaozi',{preset:'vox-companion'});
 f.ws.archivedSessionIds.push('native-xiaozi');
 const status=f.access.statusFor('native-xiaozi',f.meta('native-xiaozi'),f.bindings.get('native-xiaozi'));
 assert.deepEqual(status.scopes,[P]);assert.equal(status.defaulted,true);assert.equal(status.grants[0].grantedAt,99);
 assert.equal(f.grants.size,0);assert.equal(f.observed.length,0);assert.equal(f.reads.length,0);
 assert.equal(f.access.statusFor('overlay',f.meta('overlay')).enabled,false);
 assert.equal((await f.search(P,{sessionId:'overlay'})).results.length,0);
 assert.equal(f.reads.length,0);
 assert.equal((await f.search(P,{sessionId:'workspace-xiaozi'})).results.length,0);
 assert.equal((await f.search(P,{sessionId:'unbound-xiaozi'})).results.length,0);
 assert.equal((await f.search(P,{sessionId:'native-xiaozi'})).results.length,2);
 const pinned=f.access.list().find(g=>g.sourceId==='native-xiaozi');
 assert.equal(pinned.mode,'default');assert.equal(pinned.workspace,'A');assert.equal(pinned.cwd,'/fixture/A');
 f.groups[0].sessionIds=f.groups[0].sessionIds.filter(id=>id!=='native-xiaozi');f.groups[1].sessionIds.push('native-xiaozi');
 assert.equal((await f.search(P,{sessionId:'native-xiaozi'})).results.length,0);
 f.groups[1].sessionIds=f.groups[1].sessionIds.filter(id=>id!=='native-xiaozi');f.groups[0].sessionIds.push('native-xiaozi');
 assert.equal((await f.search(P,{sessionId:'native-xiaozi'})).results.length,2);
 f.ws.archivedSessionIds.push('receiver');assert.equal((await f.search(P,{sessionId:'native-xiaozi'})).results.length,0);
 f.ws.archivedSessionIds.pop();
 const count=f.observed.length;await f.access.revoke(P,'native-xiaozi');assert.equal(f.observed.length,count);
 assert.equal(f.access.list().length,0);assert.equal(f.access.all().find(g=>g.sourceId==='native-xiaozi').enabled,false);
 const reopened=f.create();assert.equal(reopened.statusFor('native-xiaozi',f.meta('native-xiaozi')).enabled,false);
 assert.equal(await reopened.ensureDefault(f.live('native-xiaozi'),P),null);
 assert.equal((await f.search(P,{sessionId:'native-xiaozi'},reopened)).results.length,0);
 await assert.rejects(reopened.allow(A,'native-xiaozi'),e=>e.code==='HISTORY_DENIED');
 await reopened.allow(P,'native-xiaozi');assert.equal(reopened.list()[0].mode,'manual');
 assert.equal((await f.search(P,{sessionId:'native-xiaozi'},reopened)).results.length,2);
});

test('default source cannot revive from a blank preset switch, explicit source remains independent of receiver role, including prior overlay scope',async()=>{
 const f=fixture();const bounce=f.add('bounce',{preset:'vox-companion',scope:P});f.add('overlay',{scope:A});f.add('source-only');
 assert.ok(await f.access.ensureDefault(f.live('bounce'),P));
 assert.equal((await f.search(P,{sessionId:'bounce'})).results.length,2);
 bounce.events.push(event(1,'agent-preset/selected',{agentPreset:'standard'}));
 assert.equal(f.access.statusFor('bounce',f.meta('bounce')).enabled,false);
 assert.equal((await f.search(P,{sessionId:'bounce'})).results.length,0);
 await f.access.allow(P,'bounce');assert.equal((await f.search(P,{sessionId:'bounce'})).results.length,2);
 assert.equal(f.access.statusFor('source-only',f.meta('source-only')).enabled,false);
 await f.access.allow(P,'source-only');assert.equal((await f.search(P,{sessionId:'source-only'})).results.length,2);
 // Existing ordinary authorization is not silently widened across an overlay.
 await f.access.allow(P,'overlay');f.privateScopes.set('overlay',A);
 assert.equal(f.access.statusFor('overlay',f.meta('overlay')).enabled,false);
 assert.equal((await f.search(P,{sessionId:'overlay'})).results.length,0);
 await assert.rejects(f.access.allow(P,'overlay'),e=>e.code==='HISTORY_DENIED');
 await f.access.allow(A,'overlay');assert.equal((await f.search(A,{sessionId:'overlay'})).results.length,2);
 assert.equal((await f.search(P,{sessionId:'overlay'})).results.length,0);
});

test('explicit OFF forbids implicit defaults after blank scope rebinding, while an explicit grant for the new exact scope remains independent',async()=>{
 const f=fixture();
 f.add('blank',{preset:'vox-companion',scope:P});
 assert.ok(await f.access.ensureDefault(f.live('blank'),P));
 await f.access.revoke(P,'blank');
 f.bindings.get('blank').scope=A;
 assert.equal(f.access.statusFor('blank',f.meta('blank')).enabled,false);
 assert.equal(await f.access.ensureDefault(f.live('blank'),A),null);
 assert.equal((await f.search(A,{sessionId:'blank'})).results.length,0);
 await f.access.allow(A,'blank');
 assert.equal(f.access.statusFor('blank',f.meta('blank')).grants[0].mode,'manual');
 assert.equal((await f.search(A,{sessionId:'blank'})).results.length,2);
 assert.equal((await f.search(P,{sessionId:'blank'})).results.length,0);
 assert.equal(f.access.all().find(g=>g.scope===P).enabled,false);
});
test('cold default disabled before any observation and source deletion stay independent of revocation',async()=>{
 const f=fixture();f.add('cold',{preset:'vox-companion',scope:P});
 await f.access.revoke(P,'cold');assert.equal(f.observed.length,0);
 const again=f.create();assert.equal((await f.search(P,{sessionId:'cold'},again)).results.length,0);
 assert.equal(f.observed.length,0);assert.equal(again.statusFor('cold',f.meta('cold')).enabled,false);
 await again.allow(P,'cold');assert.equal((await f.search(P,{sessionId:'cold'},again)).results.length,2);
 f.records.delete('cold');assert.equal((await f.search(P,{sessionId:'cold'},again)).results.length,0);
 assert.equal(again.list().length,1);assert.equal(again.statusFor('cold',f.meta('cold')).enabled,false);
 await again.revoke(P,'cold');assert.equal(again.list().length,0);assert.equal(again.all().length,1);
});

test('before/after and final checks discard in-flight results on same-time revoke/regrant, receiver exit, new owner turn, or source role/visibility change',async()=>{
 for(const mutation of ['revision','receiver','turn','preset','visibility']){
  const f=fixture(),r=f.add('ordinary');await f.access.allow(P,'ordinary');
  const original=f.query.readSurface;
  f.query.readSurface=async id=>{
   const body=await original(id);
   if(mutation==='revision'){await f.access.revoke(P,id);await f.access.allow(P,id)}
   if(mutation==='receiver')f.enableReceive(false);
   if(mutation==='turn')f.receiverEvents.push(user(2,'另一个问题'));
   if(mutation==='preset')r.events.push(event(2,'agent-preset/selected',{agentPreset:'vox-companion'}));
   if(mutation==='visibility')r.h.private=true;
   return body;
  };
  assert.deepEqual((await f.search(P,{sessionId:'ordinary'})).results,[],mutation);
 }
});

test('cold preset cache miss is only a bounded discovery hint and unknown private UI state fails closed',async()=>{
 const f=fixture(),cold=f.add('legacy-cold',{preset:'vox-companion',scope:P});cold.metadataPreset=null;
 assert.equal(f.access.statusFor('legacy-cold',{...f.meta('legacy-cold'),privateUnknown:true}).enabled,false);
 assert.equal(f.reads.length,0);assert.equal(f.grants.size,0);
 assert.equal((await f.search()).results[0].sessionId,'legacy-cold');
 assert.equal(f.access.list()[0].mode,'default');
});
test('revocation fences new and in-flight reads before the tombstone storage resolves',async()=>{
 const f=fixture();f.add('ordinary');await f.access.allow(P,'ordinary');
 const put=f.grants.put.bind(f.grants);
 let reached,release;
 const entered=new Promise(ok=>reached=ok),blocked=new Promise(ok=>release=ok);
 f.grants.put=async(k,g)=>{if(g.enabled===false){reached();await blocked}return put(k,g)};
 const revoking=f.access.revoke(P,'ordinary');await entered;
 assert.equal(f.access.statusFor('ordinary',f.meta('ordinary')).enabled,false);
 assert.deepEqual((await f.search(P,{sessionId:'ordinary'})).results,[]);assert.equal(f.reads.length,0);
 release();await revoking;
 assert.equal(f.access.all()[0].enabled,false);
});
test('latest-source bounded search leaves older authorized Xiaozi reachable by exact ID; UI metadata does not read or authorize',async()=>{
 const f=fixture();
 for(let i=1;i<=30;i++)f.add('x-'+i,{preset:'vox-companion',scope:P,updatedAt:i,view:[user(1,i===1?'合成关键词':'其他内容')]});
 const virtual=f.access.statusFor('x-1',f.meta('x-1'));assert.ok(virtual.enabled);assert.equal(f.grants.size,0);assert.equal(f.observed.length,0);
 assert.deepEqual((await f.search()).results,[]);assert.equal(f.reads.length,24);assert.ok(!f.reads.includes('x-1'));
 assert.equal((await f.search(P,{sessionId:'x-1'})).results[0].sessionId,'x-1');
 assert.equal(f.reads.at(-1),'x-1');
});

test('visible excerpts exclude hidden/reasoning/tool/prompt and guest text; derived/private/nonowner sources remain rejected',async()=>{
 const f=fixture(),r=f.add('ordinary',{view:[
  user(1,'合成关键词 owner'),
  event(2,'assistant/message',{message:{content:[{type:'reasoning',text:'合成关键词 HIDDEN_REASONING'},{type:'text',text:'合成关键词 human-visible'},{type:'text',visibility:'hidden',text:'合成关键词 HIDDEN_TEXT'}]}}),
  event(3,'tool/result',{content:[{type:'text',text:'合成关键词 TOOL'}]}),
  event(4,'system/prompt',{content:[{type:'text',text:'合成关键词 PROMPT'}]}),
  user(5,'合成关键词 GUEST',{kind:'guest'}),assistant(6,'合成关键词 GUEST_REPLY'),
 ]});
 await f.access.allow(P,'ordinary');
 const result=(await f.search(P,{sessionId:'ordinary'})).results;
 assert.equal(result.length,2);assert.doesNotMatch(JSON.stringify(result),/HIDDEN|TOOL|PROMPT|GUEST/);
 r.h.origin='child';await assert.rejects(f.access.allow(P,'ordinary'),e=>e.code==='HISTORY_DENIED');assert.equal((await f.search(P,{sessionId:'ordinary'})).results.length,0);
 delete r.h.origin;r.h.visibility='hidden';await assert.rejects(f.access.allow(P,'ordinary'),e=>e.code==='HISTORY_DENIED');
});