// Synthetic fixtures ONLY; never install in a real profile.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync,readFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {CompanionBridge} from '../../packages/dsh-companion/src/bridge.js';
import {memoryDomainSpec} from '../../packages/dsh-memory/src/dsh/schema.js';
import {createMemoryEngine} from '../../packages/dsh-memory/src/core/index.js';
export const inject=['storageDomain','agents','agentPresets','llm','agentDefaultModel','sessionController','connection','connection.authentication','sessionQuery','workspaceRegistry'];
export function apply(ctx){
 const home=process.env.DSH_HOME;if(!home||!basename(home).startsWith('vox-rc5-memory-proof-')||process.env.VOX_LOCAL_MEMORY_PROOF!=='1')throw Error('isolated memory proof only');
 const nonce=randomUUID(), requests=[];let hostTitles=0,manual=0;
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){
   const val=req.headers.get?.('x-vox-proof')??req.headers['x-vox-proof'];
   return val===nonce?ctx.connection.browserPeer:undefined;
 }}));
 const adapter={
  providerInfo:id=>({id,name:'Vox local proof'}),listModels:async provider=>[{provider,id:'mock',name:'mock',inputModalities:['text']}],
  resolveModel:async(provider,id)=>({provider,id,name:'mock',inputModalities:['text'],contextWindow:128000}),
  async prepareCall(provider,model){return{model:await this.resolveModel(provider,model),stream:o=>adapter.stream(o)}},
  providerRetryPolicy:()=>undefined,
  async *stream(o){let text='完成';const sys=JSON.stringify(o.system??'');if(sys.includes('Organize only')){
   manual++;const data=JSON.parse(o.messages.at(-1).content[0].text);assert.equal(data.length,2);
   const ref=r=>({id:r.id,revision:r.revision});text=JSON.stringify({operations:[{op:'merge',keep:ref(data[0]),remove:[ref(data[1])]}],unresolved:[]});
  }else if(o.messages?.some(m=>m.source?.kind==='dsh-session-title-llm'))hostTitles++;else requests.push({system:JSON.stringify(o.messages??[])+' '+sys,tools:(o.tools??[]).map(t=>t.name)});
  yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text};
  yield {type:'block-end',index:0,block:{type:'text',text}};yield {type:'finish',reason:{kind:'stop'}};
 }};
 ctx.effect(()=>ctx.llm.registerAdapter(['vox-proof'],adapter));
 async function rpcResult(method,payload={}){const url='http://127.0.0.1:'+process.env.VOX_PROOF_PORT;
  const response=await fetch(url+'/vox-memory/'+method,{method:'POST',headers:{'content-type':'application/json','origin':url,'x-vox-proof':nonce},body:JSON.stringify({type:'client-request',method,payload,rpcId:randomUUID()})});
  if(!response.ok)throw Error('Host RPC status '+response.status+' '+method);const {result}=await response.json();
  return result;}
 async function rpc(method,payload={}){const result=await rpcResult(method,payload);assert.ok(result?.ok,JSON.stringify(result));return result.value;}
 async function run(){
  const phase=process.env.VOX_PROOF_PHASE;
  if(phase==='seed-v1'){
   const {records,revisions,candidates,writes,bindings}=memoryDomainSpec.tables;
   const domain=await ctx.storageDomain.open({name:'vox_memory',version:1,layout:'per-record',tables:{records,revisions,candidates,writes,bindings}});
   const record={id:'mem_fixture_v1',schemaVersion:1,scope:'workspace:legacy',kind:'fact',state:'retracted',revision:1,text:'既有合成数据',source:{kind:'user',actor:'fixture-v1'},promptEligible:false,candidateId:null,writeId:null,validFrom:1,validTo:2,createdAt:1,updatedAt:2};
   await domain.table('records').put(record.id,record);await domain.table('revisions').put(record.id+'__00000001',record);await domain.close();
   return {passed:true,phase,version:1};
  }
  if(phase==='queued-fixture'||phase==='queued-restart')return queuedProof(phase);
  const legacy=state=>state.inactive.find(r=>r.id==='mem_fixture_v1');
  if(phase==='restart'){
   const state=await rpc('state');assert.equal(legacy(state).text,'既有合成数据');
   assert.equal(state.records.length,1);assert.equal(state.records[0].revision,2);assert.equal(state.grants.length,0);
   const previous=JSON.parse(readFileSync(join(home,'request-proof.json'),'utf8'));
   const url='http://127.0.0.1:'+process.env.VOX_PROOF_PORT;
   const response=await fetch(url+'/vox-memory/action',{method:'POST',headers:{'content-type':'application/json',origin:url,'x-vox-proof':nonce},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'action',payload:previous})});
   assert.equal((await response.json()).result.error.code,'ALREADY_REQUESTED');assert.equal(manual,0);
   return {passed:true,phase,recordsSurvived:true,v1RecordPreserved:true,replayModelCalls:manual};
  }
  if(phase==='preset-switch'||phase==='preset-restart')return presetProof(phase);
  const xb=new CompanionBridge(ctx,{timeoutMs:9000}),ob=new CompanionBridge(ctx,{presetId:'vox-ordinary-proof',timeoutMs:9000});
  const create=async b=>(await b.createConversation({unique:true,route:{provider:'vox-proof',model:'mock'}})).sessionId;
  const ask=async(b,sessionId,text)=>{await b.ask({sessionId,text,waitForIdle:true});await sleep(70)};
  const x=await create(xb),o=await create(ob);await ask(xb,x,'我喜欢无糖茶');
  let state=await rpc('state');assert.equal(state.records.length,1);assert.equal(state.records[0].source.sessionId,x);
  assert.equal(state.records[0].kind,'preference');assert.equal(state.records[0].source.quote,'我喜欢无糖茶');
  await ask(ob,o,'我喜欢纸质地图');assert.ok(!requests.at(-1).system.includes('无糖茶'));
  assert.ok(!requests.at(-1).tools.some(t=>t?.startsWith('vox_')));assert.equal((await rpc('state')).records.length,1);
  const nativeBefore=JSON.stringify((await ctx.sessionQuery.readSession(o)).events);
  const next=await create(xb);await ask(xb,next,'帮我回顾历史中讨论的纸质地图');assert.ok(requests.at(-1).system.includes('无糖茶'),"Fresh Xiaozi turn did not see prior memory");
  const a=ctx.agents.get(next),tool=a.ctx.tools.get('vox_history_search',a);
  assert.ok(tool,'history tool missing');const search=()=>tool.execute({query:'纸质地图'},{agent:a,signal:new AbortController().signal});
  assert.equal((await search()).results.length,0);
  await rpc('action',{type:'grant-history',scope:'personal',sourceId:o});const matched=(await search()).results;
  assert.equal(matched.length,1);assert.equal(matched[0].sessionId,o);assert.equal(matched[0].excerpt,'我喜欢纸质地图');
  const lexical=[];
  for(const query of ['纸质地图','地图','地图纸质']){
    let indexHits;try{indexHits=(await ctx.sessionQuery.searchEvents({sessionId:o,query,limit:12})).items.length}
    catch(e){if(!String(e.message).includes('search is disabled'))throw e;indexHits='disabled by host'}
    const surfaceHits=(await tool.execute({query},{agent:a,signal:new AbortController().signal})).results.length;
    lexical.push({query,indexHits,surfaceHits});
  }
  await rpc('action',{type:'revoke-history',scope:'personal',sourceId:o});assert.equal((await search()).results.length,0);
  await ask(xb,x,'我喜欢无糖茶');assert.equal((await rpc('state')).records.length,2);assert.equal(manual,0);assert.equal(requests.length,4);
  const payload={type:'organize',scope:'personal',manual:true,requestId:randomUUID(),provider:'vox-proof',model:'mock'};
  assert.equal((await rpc('action',payload)).changed,2);state=await rpc('state');assert.equal(state.records.length,1);assert.equal(state.inactive.length,2);assert.equal(legacy(state).text,'既有合成数据');writeFileSync(join(home,'request-proof.json'),JSON.stringify(payload));assert.equal(manual,1);
  assert.equal(JSON.stringify((await ctx.sessionQuery.readSession(o)).events),nativeBefore);
  return {passed:true,nativeSessions:3,nativeAgentCalls:requests.length,nativeTitleCalls:hostTitles,automaticMemoryCalls:0,manualModelCalls:manual,historyResults:matched.length,lexical,nativeSourceUnchanged:true,provider:'local deterministic mock',memoryProtocol:state.schemaVersion};
 }
 async function presetProof(phase){
  const xb=new CompanionBridge(ctx,{timeoutMs:10000}),standard=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:10000});
  const route={provider:'vox-proof',model:'mock'},proofFile=join(home,'preset-proof.json');
  const find=async text=>(await rpc('state')).records.filter(r=>r.text===text);
  const normalTools=a=>['vox_memory_search','vox_history_search'].every(n=>!a.ctx.tools.get(n,a));
  const privateTools=a=>['vox_memory_search','vox_history_search'].every(n=>!!a.ctx.tools.get(n,a));
  async function fresh(){
   const {sessionId}=await standard.createConversation({route,unique:true}),a=ctx.agents.get(sessionId);
   assert.equal(a.session.header.agentPreset,'standard');assert.equal(ctx.agentPresets.composedPreset(a.ctx),'standard');assert.ok(normalTools(a));
   return a;
  }
  async function select(a,preset){await ctx.agentPresets.select(a,preset);assert.equal(ctx.agentPresets.presetForSession(a.session),preset);assert.equal(ctx.agentPresets.composedPreset(a.ctx),preset);assert.equal(a.session.header.agentPreset,'standard');}
  async function ask(b,a,text){await b.ask({sessionId:a.id,text,waitForIdle:true});await sleep(100)}
  async function reopen(id){const result=await ctx.sessionController.resolveAgent(id);assert.ok(result.agent,'native restore failed');return result.agent}
  if(phase==='preset-switch'){
   // Own the documented AgentHandle capability. The ordinary UI controller
   // returns a bare Agent, so it cannot be disposed by a third-party plugin.
   // This native factory creates the same initial standard Session and its
   // real preset composition; all subsequent select/prompt/restore operations
   // use the host's native controller.
   const initial=await ctx.agents.create({sessionId:randomUUID(),meta:{cwd:home,agentPreset:'standard'},agentOptions:route,
     setup:async agentCtx=>{await ctx.agentPresets.mount(agentCtx,'standard')}});
   const a=initial.agent;assert.equal(a.session.header.agentPreset,'standard');assert.ok(normalTools(a));
   await select(a,'vox-companion');
   // No artificial delay between the native select RPC and actual first turn.
   assert.ok(privateTools(a));await ask(xb,a,'记住：合成切换样本甲');assert.equal((await find('合成切换样本甲')).length,1);
   assert.ok(requests.at(-1).tools.includes('vox_memory_search'),'first native request did not declare search');
   assert.ok(a.session.snapshotEvents().some(e=>e.type==='agent-preset/selected'&&e.data.agentPreset==='vox-companion'));
   const denied=await rpcResult('action',{type:'grant-history',scope:'personal',sourceId:a.id});assert.equal(denied.ok,false);assert.equal(denied.error.code,'HISTORY_DENIED');
   const previous=a.id;await initial.dispose();assert.equal(ctx.agents.get(previous),undefined);
   const restored=await reopen(previous);assert.notEqual(restored,a);assert.equal(restored.session.header.agentPreset,'standard');
   assert.equal(ctx.agentPresets.composedPreset(restored.ctx),'vox-companion');assert.ok(privateTools(restored));
   await ask(xb,restored,'记住：合成恢复样本乙');assert.equal((await find('合成恢复样本乙')).length,1);
   assert.ok(requests.at(-1).system.includes('合成切换样本甲'));assert.ok(requests.at(-1).tools.includes('vox_memory_search'));
   const ui=await fresh();await select(ui,'vox-companion');
   await ask(xb,ui,'记住：原生控制器新建样本');assert.equal((await find('原生控制器新建样本')).length,1);
   assert.ok(requests.at(-1).tools.includes('vox_memory_search'));
   const b=await fresh();await select(b,'vox-companion');assert.ok(privateTools(b));await select(b,'standard');assert.ok(normalTools(b));
   await ask(standard,b,'记住：普通合成样本不得学习');assert.equal((await find('普通合成样本不得学习')).length,0);
   assert.ok(!requests.at(-1).system.includes('合成切换样本甲'));assert.ok(!requests.at(-1).tools.some(t=>t?.startsWith('vox_')));
   await rpc('action',{type:'grant-history',scope:'personal',sourceId:b.id});
   await ask(xb,restored,'帮我回顾历史中合成样本');const history=restored.ctx.tools.get('vox_history_search',restored);
   const hit=await history.execute({query:'普通合成样本'},{agent:restored,signal:new AbortController().signal});
   assert.equal(hit.results.length,1);assert.equal(hit.results[0].sessionId,b.id);
   await rpc('action',{type:'revoke-history',scope:'personal',sourceId:b.id});
   writeFileSync(proofFile,JSON.stringify({switched:previous,bounced:b.id,controllerCreated:ui.id}));
   return {passed:true,phase,header:'standard',effective:'vox-companion',firstAutoWrite:true,controllerCreatedAutoWrite:true,reopenDifferentAgent:true,restoredBothTools:true,secondAutoWrite:true,blankSwitchBackIsolated:true,switchedPrivateSourceDenied:true,switchedReceiverRecall:true,ordinarySourceAuthorized:true,automaticExtraCalls:manual};
  }
  const ids=JSON.parse(readFileSync(proofFile,'utf8')),a=await reopen(ids.switched),b=await reopen(ids.bounced),ui=await reopen(ids.controllerCreated);
  assert.equal(ui.session.header.agentPreset,'standard');assert.equal(ctx.agentPresets.composedPreset(ui.ctx),'vox-companion');assert.ok(privateTools(ui));
  assert.equal(a.session.header.agentPreset,'standard');assert.equal(ctx.agentPresets.composedPreset(a.ctx),'vox-companion');assert.ok(privateTools(a));
  assert.equal(ctx.agentPresets.composedPreset(b.ctx),'standard');assert.ok(normalTools(b));
  await ask(xb,a,'记住：合成重启样本丙');assert.equal((await find('合成重启样本丙')).length,1);
  assert.ok(requests.at(-1).system.includes('合成切换样本甲'));assert.ok(requests.at(-1).system.includes('合成恢复样本乙'));assert.ok(requests.at(-1).tools.includes('vox_memory_search'));
  await ask(standard,b,'记住：重启后普通不得学习');assert.equal((await find('重启后普通不得学习')).length,0);
  assert.ok(!requests.at(-1).system.includes('合成切换样本甲'));assert.ok(!requests.at(-1).tools.some(t=>t?.startsWith('vox_')));
  return {passed:true,phase,coldRestoreBothTools:true,thirdAutoWrite:true,previousFactsVisible:true,ordinaryStillIsolated:true,automaticExtraCalls:manual};
 }
 async function queuedProof(phase){
  const proofFile=join(home,'queued-proof.json'),quote='记住：合成待恢复记录',unseen='记住：合成未排队记录';
  if(phase==='queued-fixture'){
   // Plugin absent deliberately: create real native events, then seed the
   // exact pending write representing the durable pre-restart checkpoint.
   const std=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:9000}),xb=new CompanionBridge(ctx,{timeoutMs:9000});
   const {sessionId}=await std.createConversation({unique:true,route:{provider:'vox-proof',model:'mock'}});
   const a=ctx.agents.get(sessionId);await ctx.agentPresets.select(a,'vox-companion');
   for(const text of [quote,unseen])await xb.ask({sessionId,text,waitForIdle:true});
   await sleep(100);
   const events=a.session.snapshotEvents(),source=events.find(e=>e.type==='user/message'&&e.data.source?.kind==='user'&&e.data.content.some(x=>x.text===quote));
   const turn=events.filter(e=>e.seq<source.seq&&e.type==='turn/start').at(-1).data.turn;
   assert.equal(a.session.header.agentPreset,'standard');assert.ok(events.some(e=>e.type==='turn/end'&&e.data.turn===turn&&e.data.reason.kind==='completed'));
   const domain=await ctx.storageDomain.open(memoryDomainSpec);
   try{
     const tables=Object.fromEntries(Object.keys(memoryDomainSpec.tables).map(n=>[n,domain.table(n)])),engine=createMemoryEngine({tables});
     await engine.bindSession(sessionId,'personal',{source:'preset'});
     const queued=await engine.queueWrite({scope:'personal',kind:'fact',text:'合成待恢复记录',idempotencyKey:sessionId+':'+source.seq+':directive',
      source:{kind:'user',sessionId,seq:source.seq,turn,quote,rule:'explicit-v1',observedAt:source.time}});
     assert.equal(queued.state,'queued');writeFileSync(proofFile,JSON.stringify({sessionId,seq:source.seq,writeId:queued.id}));
   }finally{await domain.close()}
   return {passed:true,phase,realCompletedSource:true,queuedCheckpointOnly:true};
  }
  const saved=JSON.parse(readFileSync(proofFile,'utf8'));let state;
  for(let i=0;i<20;i++){state=await rpc('state');if(state.records.some(r=>r.writeId===saved.writeId))break;await sleep(50)}
  const rows=state.records.filter(r=>r.writeId===saved.writeId);
  assert.equal(rows.length,1);assert.equal(rows[0].source.sessionId,saved.sessionId);assert.equal(rows[0].source.seq,saved.seq);assert.equal(rows[0].text,'合成待恢复记录');
  assert.ok(!state.records.some(r=>r.text==='合成未排队记录'));
  return {passed:true,phase,queuedExactlyOnce:true,sourceSeqPreserved:true,unqueuedNotLearned:true,automaticExtraCalls:manual};
 }
 const t=setTimeout(()=>run().then(result=>writeFileSync(join(home,process.env.VOX_PROOF_PHASE+'.json'),JSON.stringify(result)),e=>writeFileSync(join(home,process.env.VOX_PROOF_PHASE+'.json'),JSON.stringify({error:e.stack??String(e)}))),900);
 ctx.effect(()=>()=>clearTimeout(t));
}
