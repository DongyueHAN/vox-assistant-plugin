// Synthetic fixtures ONLY; never install in a real profile.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync,readFileSync,mkdirSync} from 'node:fs';
import {basename,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {CompanionBridge} from '../../packages/dsh-companion/src/bridge.js';
import {memoryDomainSpec} from '../../packages/dsh-memory/src/dsh/schema.js';
import {createMemoryEngine} from '../../packages/dsh-memory/src/core/index.js';
import {stableId} from '../../packages/dsh-memory/src/core/model.js';
export const inject=['storageDomain','agents','agentPresets','llm','agentDefaultModel','sessionController','connection','connection.authentication','sessionQuery','workspaceRegistry'];
export function apply(ctx){
 const home=process.env.DSH_HOME;if(!home||!basename(home).startsWith('vox-rc5-memory-proof-')||process.env.VOX_LOCAL_MEMORY_PROOF!=='1')throw Error('isolated memory proof only');
 const nonce=randomUUID(), guestNonce=randomUUID(), requests=[];let hostTitles=0,manual=0,pauseRequest=null;
 const guest=ctx.connection.createPeer({principal:{kind:'guest'},interactions:'none'});
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){
   const val=req.headers.get?.('x-vox-proof')??req.headers['x-vox-proof'];
   return val===nonce?ctx.connection.browserPeer:val===guestNonce?guest:undefined;
 }}));
 const adapter={
  providerInfo:id=>({id,name:'Vox local proof'}),listModels:async provider=>[{provider,id:'mock',name:'mock',inputModalities:['text']}],
  resolveModel:async(provider,id)=>({provider,id,name:'mock',inputModalities:['text'],contextWindow:128000}),
  async prepareCall(provider,model){return{model:await this.resolveModel(provider,model),stream:o=>adapter.stream(o)}},
  providerRetryPolicy:()=>undefined,
  async *stream(o){let text='完成';const sys=JSON.stringify(o.system??'');if(sys.includes('Organize only')){
   manual++;const data=JSON.parse(o.messages.at(-1).content[0].text);assert.equal(data.length,2);
   const ref=r=>({id:r.id,revision:r.revision});text=JSON.stringify({operations:[{op:'merge',keep:ref(data[0]),remove:[ref(data[1])]}],unresolved:[]});
  }else if(o.messages?.some(m=>m.source?.kind==='dsh-session-title-llm'))hostTitles++;else{
   const request={system:JSON.stringify(o.messages??[])+' '+sys,tools:(o.tools??[]).map(t=>t.name)};requests.push(request);
   if(pauseRequest&&request.system.includes(pauseRequest.marker)){const pending=pauseRequest;pauseRequest=null;pending.enter();await pending.gate;}
  }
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
  if(phase==='ui-fixture'){
   // Exactly two synthetic rows. Create an ordinary nonempty Session with
   // the local adapter so the native Web settings shell has a normal surface.
   const std=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:9000});
   const uiDir=join(home,'ui-workspace');mkdirSync(uiDir,{recursive:true});
   const workspace=await ctx.workspaceRegistry.create(uiDir,'合成界面工作区');
   const {sessionId}=await ctx.sessionController.create({workspaceId:workspace.id,agentPreset:'standard',sessionId:randomUUID()});
   await std.ask({sessionId,text:'合成浏览器测试会话',waitForIdle:true});
   await ctx.sessionController.rename({sessionId,title:'合成监听测试普通会话'});
   const {sessionId:blankSessionId}=await ctx.sessionController.create({workspaceId:workspace.id,agentPreset:'standard',sessionId:randomUUID()});
   await rpc('action',{type:'add',scope:'personal',kind:'fact',text:'合成编辑第二条'});await sleep(30);
   await rpc('action',{type:'add',scope:'personal',kind:'fact',text:'合成编辑第一条'});
   return {passed:true,phase,sessionId,blankSessionId,workspaceId:workspace.id,workspaceScope:'workspace:'+encodeURIComponent(workspace.id)};
  }
  if(phase==='seed-v3-grant')return seedLegacyGrant();
  if(phase==='seed-v5')return seedV5();
  if(phase==='migrated-v5'||phase==='migrated-v5-restart')return migratedV5Proof();
  if(phase==='controls'||phase==='controls-restart')return controlsProof(phase);
  if(phase==='queued-fixture'||phase==='queued-restart')return queuedProof(phase);
  if(phase==='catalog-archive'||phase==='catalog-restart')return catalogProof(phase);
  const legacy=state=>state.inactive.find(r=>r.id==='mem_fixture_v1');
  if(phase==='restart'){
   const state=await rpc('state');assert.equal(legacy(state).text,'既有合成数据');assert.equal(state.schemaVersion,6);assert.equal(legacy(state).scope,'personal');assert.equal(legacy(state).originScope,'workspace:legacy');
   assert.equal(state.records.length,1);assert.equal(state.records[0].revision,2);
   const legacyGrant=JSON.parse(readFileSync(join(home,'legacy-grant-proof.json'),'utf8'));
   assert.ok(state.grants.some(g=>g.sourceId===legacyGrant.id&&g.scope==='personal'));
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
  assert.ok(tool,'history tool missing');const search=()=>tool.execute({sessionId:o,query:'纸质地图'},{agent:a,signal:new AbortController().signal});
  assert.equal((await search()).results.length,0);
  await rpc('action',{type:'grant-history',scope:'personal',sourceId:o});const matched=(await search()).results;
  assert.equal(matched.length,1);assert.equal(matched[0].sessionId,o);assert.equal(matched[0].excerpt,'我喜欢纸质地图');
  const lexical=[];
  for(const query of ['纸质地图','地图','地图纸质']){
    let indexHits;try{indexHits=(await ctx.sessionQuery.searchEvents({sessionId:o,query,limit:12})).items.length}
    catch(e){if(!String(e.message).includes('search is disabled'))throw e;indexHits='disabled by host'}
    const surfaceHits=(await tool.execute({sessionId:o,query},{agent:a,signal:new AbortController().signal})).results.length;
    lexical.push({query,indexHits,surfaceHits});
  }
  await rpc('action',{type:'revoke-history',scope:'personal',sourceId:o});assert.equal((await search()).results.length,0);
  await ask(xb,x,'我喜欢无糖茶');assert.equal((await rpc('state')).records.length,2);assert.equal(manual,0);assert.equal(requests.length,4);
  const payload={type:'organize',scope:'personal',scopeContract:6,manual:true,requestId:randomUUID(),provider:'vox-proof',model:'mock'};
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
   const sameScope=await rpc('session-controls',{sessionId:a.id});assert.equal(sameScope.source.enabled,true);assert.ok(sameScope.source.scopes.includes('personal'));
   const denied=await rpcResult('action',{type:'grant-history',scope:'workspace:other',sourceId:a.id});assert.equal(denied.ok,false);
   const previous=a.id;await initial.dispose();assert.equal(ctx.agents.get(previous),undefined);
   const restored=await reopen(previous);assert.notEqual(restored,a);assert.equal(restored.session.header.agentPreset,'standard');
   assert.equal(ctx.agentPresets.composedPreset(restored.ctx),'vox-companion');assert.ok(privateTools(restored));
   await ask(xb,restored,'记住：合成恢复样本乙');assert.equal((await find('合成恢复样本乙')).length,1);
   assert.ok(requests.at(-1).system.includes('合成切换样本甲'));assert.ok(requests.at(-1).tools.includes('vox_memory_search'));
   const ui=await fresh();await select(ui,'vox-companion');
   await ask(xb,ui,'记住：原生控制器新建样本');assert.equal((await find('原生控制器新建样本')).length,1);
   assert.ok(requests.at(-1).tools.includes('vox_memory_search'));
   const b=await fresh();await select(b,'vox-companion');assert.ok(privateTools(b));
   let settledControl;for(let i=0;i<20;i++){settledControl=await rpc('session-controls',{sessionId:b.id});if(settledControl.source.enabled)break;await sleep(50)}
   assert.equal(settledControl.source.enabled,true,JSON.stringify(settledControl));
   await select(b,'standard');assert.ok(normalTools(b));assert.equal((await rpc('session-controls',{sessionId:b.id})).source.enabled,false);
   await ask(standard,b,'记住：普通合成样本不得学习');assert.equal((await find('普通合成样本不得学习')).length,0);
   assert.ok(!requests.at(-1).system.includes('合成切换样本甲'));assert.ok(!requests.at(-1).tools.some(t=>t?.startsWith('vox_')));
   await rpc('action',{type:'grant-history',scope:'personal',sourceId:b.id});
   await ask(xb,restored,'帮我回顾历史中合成样本');const history=restored.ctx.tools.get('vox_history_search',restored);
   const hit=await history.execute({query:'普通合成样本'},{agent:restored,signal:new AbortController().signal});
   assert.equal(hit.results.length,1);assert.equal(hit.results[0].sessionId,b.id);
   await rpc('action',{type:'revoke-history',scope:'personal',sourceId:b.id});
   writeFileSync(proofFile,JSON.stringify({switched:previous,bounced:b.id,controllerCreated:ui.id}));
   return {passed:true,phase,header:'standard',effective:'vox-companion',firstAutoWrite:true,controllerCreatedAutoWrite:true,reopenDifferentAgent:true,restoredBothTools:true,secondAutoWrite:true,blankSwitchBackIsolated:true,obsoleteScopePayloadDenied:true,switchedReceiverRecall:true,ordinarySourceAuthorized:true,automaticExtraCalls:manual};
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
 async function catalogProof(phase){
  const proofFile=join(home,'catalog-proof.json'),route={provider:'vox-proof',model:'mock'};
  const xb=new CompanionBridge(ctx,{timeoutMs:10000}),std=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:10000});
  const ask=async(b,id,text)=>{await b.ask({sessionId:id,text,waitForIdle:true});await sleep(100)};
  const catalog=(purpose,scope,query='')=>rpc('session-catalog',{purpose,scope,query});
  const action=(type,scope,extra={})=>rpc('action',{type,scope,...extra});
  const search=(id,query)=>{const a=ctx.agents.get(id);assert.ok(a);const tool=a.ctx.tools.get('vox_history_search',a);assert.ok(tool);return tool.execute({query},{agent:a,signal:new AbortController().signal})};
  // Never put the answer itself into a second (now authorized) assistant source.
  const token=phase==='catalog-restart'?JSON.parse(readFileSync(proofFile,'utf8')).token:'ARCHIVE'+randomUUID().replaceAll('-','');
  if(phase==='catalog-restart'){
   const data=JSON.parse(readFileSync(proofFile,'utf8')),state=await rpc('state');
   assert.ok(state.bindings.some(b=>b.sessionId===data.xDefault&&b.scope==='personal'&&b.source==='preset'));
   assert.ok(state.bindingAvailability.some(b=>b.sessionId===data.xDefault&&b.archived));
   assert.ok(state.bindings.some(b=>b.sessionId===data.xManual&&b.scope==='personal'&&b.source==='preset'));
   assert.ok(state.grants.some(g=>g.scope==='personal'&&g.sourceId===data.ordinary));
   const row=(await catalog('history','personal','合成归档普通标题')).items.find(r=>r.id===data.ordinary);
   assert.ok(row,'persisted archived catalog entry');assert.equal(row.archived,true);assert.equal(row.workspaceId,data.workspaceA);
   const a=await ctx.sessionController.resolveAgent(data.xManual);assert.ok(a.agent);
   await ask(xb,data.xManual,'帮我回顾历史中的合成归档历史标识');
   assert.equal((await search(data.xManual,token)).results[0].sessionId,data.ordinary);
   const current=(await rpc('state')).records;assert.ok(current.some(r=>r.scope==='personal'&&r.text==='清空后新合成样本'));
   assert.ok(!current.some(r=>r.text==='合成工作区事实'||r.text==='合成乙工作区事实'),'a wiped memory was resurrected after restart');
   return {passed:true,phase,archivedColdHistorySurvived:true,oldBindingSurvived:true,grantsSurvived:true,newMemorySurvived:true,manualModelCalls:manual};
  }
  const dirA=join(home,'catalog-workspace-a'),dirB=join(home,'catalog-workspace-b');
  mkdirSync(dirA,{recursive:true});mkdirSync(dirB,{recursive:true});
  const wa=await ctx.workspaceRegistry.create(dirA,'合成甲工作区'),wb=await ctx.workspaceRegistry.create(dirB,'合成乙工作区');
  const scopeA='workspace:'+encodeURIComponent(wa.id),scopeB='workspace:'+encodeURIComponent(wb.id);
  const native=async(w,preset,title)=>{
   const {sessionId}=await ctx.sessionController.create({workspaceId:w.id,agentPreset:preset,sessionId:randomUUID()});
   await ctx.sessionController.rename({sessionId,title});return sessionId;
  };
  // Own the factory lease to prove the archived ordinary source is cold,
  // without destroying or reviving any user Session.
  const handle=await ctx.agents.create({sessionId:randomUUID(),meta:{cwd:dirA,agentPreset:'standard'},agentOptions:route,
   setup:async agentCtx=>{await ctx.agentPresets.mount(agentCtx,'standard')}});
  const ordinary=handle.agent.id;await wa.attachSession(ordinary);
  await ctx.sessionController.rename({sessionId:ordinary,title:'合成归档普通标题'});
  const other=await native(wb,'standard','合成乙普通标题');
  const xDefault=await native(wa,'vox-companion','合成默认小紫'),xManual=await native(wa,'vox-companion','合成手动小紫'),xOther=await native(wb,'vox-companion','合成乙小紫');
  for(const [sessionId,staleScope] of [[xManual,scopeA],[xOther,scopeB]]){
    assert.equal((await rpcResult('action',{type:'bind-session',scope:staleScope,sessionId})).ok,false,'old workspace selector must not create a new memory partition');
   }
  const initial=await rpc('state');
  assert.deepEqual(initial.scopes,['personal']);assert.ok(ctx.workspaceRegistry.list().find(w=>w.id===wa.id).sessionIds.includes(xManual));
  assert.ok(initial.bindings.some(b=>b.sessionId===xDefault&&b.source==='preset'&&b.scope==='personal'));
  assert.ok(initial.bindings.some(b=>b.sessionId===xManual&&b.source==='preset'&&b.scope==='personal'));
  const picker=(await catalog('history','personal','合成归档普通标题')).items.find(r=>r.id===ordinary);
  assert.ok(picker?.selectable);assert.equal(picker.workspaceTitle,'合成甲工作区');
  assert.equal((await catalog('history','personal','合成默认小紫')).items.find(r=>r.id===xDefault).selectable,false);
  assert.equal((await catalog('history','personal','合成乙普通标题')).items.find(r=>r.id===other).selectable,true);
  assert.ok((await catalog('binding','personal','合成默认小紫')).items.find(r=>r.id===xDefault).selectable);
  assert.ok(!(await rpc('state')).grants.some(g=>g.sourceId===ordinary));
  const denied=async(scope,sourceId,phrase)=>{
   const r=await rpcResult('action',{type:'grant-history',scope,sourceId});
   assert.equal(r.ok,false);assert.ok(r.error.message.includes(phrase),JSON.stringify(r.error));
  };
  await denied(scopeA,ordinary,'');await denied(scopeB,other,'');
  await denied('personal','https://wrong.invalid','格式');await denied('personal',randomUUID(),'没有找到');
  await ask(std,ordinary,'记住：'+token);await ask(std,other,'合成乙普通历史');
  const {sessionId:child}=await ctx.sessionController.fork({sessionId:ordinary,origin:'side'});
  await denied('personal',child,'子会话');
  await ask(xb,xDefault,'我喜欢喝什么');
  assert.ok(!(await rpc('state')).records.some(r=>r.source.sessionId===xDefault&&r.text==='我喜欢喝什么'));
  await ask(xb,xDefault,'记住：合成个人旧样本');
  await ask(xb,xManual,'记住：合成工作区事实');
  await ask(xb,xOther,'记住：合成乙工作区事实');
  const wrongBind=await rpcResult('action',{type:'bind-session',scope:scopeA,sessionId:xDefault});
  assert.equal(wrongBind.ok,false);
  await ask(xb,xManual,'帮我回顾历史中的合成归档历史标识');
  assert.equal((await search(xManual,token)).results.length,0);
  await action('grant-history','personal',{sourceId:ordinary});
  assert.equal((await search(xManual,token)).results[0].sessionId,ordinary);
  const nativeBefore=JSON.stringify((await ctx.sessionQuery.readSession(ordinary)).events);
  await ctx.workspaceRegistry.archiveSession(ordinary);
  if(ctx.agents.get(ordinary))await handle.dispose();
  assert.equal(ctx.agents.get(ordinary),undefined);assert.ok(wa.sessionIds.includes(ordinary));assert.ok(ctx.workspaceRegistry.archivedSessionIds.includes(ordinary));
  const observation=await ctx.sessionQuery.observeSession(ordinary,{projectionMode:'all'});
  try{assert.equal(observation.source,'prepared')}finally{observation[Symbol.dispose]()}
  const archived=(await catalog('history','personal','合成归档普通标题')).items.find(r=>r.id===ordinary);
  assert.ok(archived?.selectable);assert.equal(archived.archived,true);assert.equal(archived.workspaceId,wa.id);
  assert.equal((await search(xManual,token)).results[0].sessionId,ordinary);
  // A still archived source with missing original membership cannot read.
  await wa.detachSession(ordinary);assert.equal((await search(xManual,token)).results.length,0);
  await wa.attachSession(ordinary);assert.equal((await search(xManual,token)).results[0].sessionId,ordinary);
  // A granted archived source is available from a different native workspace;
  // this does not change its original membership or source identity.
  await ask(xb,xOther,'请查询之前的归档测试编号');assert.equal((await search(xOther,token)).results[0].sessionId,ordinary);
  const before=await rpc('state');assert.ok(before.records.some(r=>r.text==='合成工作区事实'&&r.scope==='personal'));
  for(const stale of [{scope:'personal'},{scope:scopeA,scopeContract:6}]){
   assert.equal((await rpcResult('action',{type:'wipe',confirmText:'DELETE',...stale})).ok,false,'pre-unification wipe must not broaden');
   assert.deepEqual((await rpc('state')).records,before.records);
  }
  await action('wipe','personal',{confirmText:'DELETE',scopeContract:6});
  const after=await rpc('state');assert.equal(after.records.length,0);assert.deepEqual(after.scopes,['personal']);
  assert.deepEqual(after.bindings,before.bindings);assert.deepEqual(after.grants,before.grants);
  assert.equal(after.previews.personal,'');assert.ok(after.grants.some(g=>g.scope==='personal'&&g.sourceId===ordinary));
  await ask(xb,xDefault,'记住：清空后新合成样本');
  // Original chat logs remain intact; prove memory isolation in a fresh entry,
  // not by requiring the old native conversation to forget its own messages.
  const xFresh=await native(wa,'vox-companion','合成清空后默认小紫');await ask(xb,xFresh,'请确认现在的新样本');
  assert.ok(requests.at(-1).system.includes('清空后新合成样本'));assert.ok(!requests.at(-1).system.includes('合成个人旧样本'));
  await ctx.workspaceRegistry.archiveSession(xDefault);
  const final=await rpc('state');
  assert.ok(final.bindings.some(b=>b.sessionId===xDefault&&b.source==='preset'&&b.scope==='personal'));
  assert.ok(final.bindingAvailability.some(b=>b.sessionId===xDefault&&b.archived));
  assert.equal(JSON.stringify((await ctx.sessionQuery.readSession(ordinary)).events),nativeBefore);
  writeFileSync(proofFile,JSON.stringify({ordinary,xDefault,xManual,xOther,token,workspaceA:wa.id}));
  return {passed:true,phase,nativeMetadataPicker:true,wrongIdAndRoleDenied:true,nativeDefaultBindingsPreserved:true,obsoleteWorkspaceBindingRejected:true,archivedColdAuthorized:true,workspaceDriftDenied:true,wipePreservedBindingsAndGrants:true,staleWipeDenied:true,crossWorkspaceAuthorized:true,newDirectivesAfterWipe:true,bareQuestionIgnored:true,nativeSourceUnchanged:true,manualModelCalls:manual};
 }
 async function seedLegacyGrant(){
  // Actual v3 table shape, no v4 flags: exact persisted grant must survive
  // alongside the previously seeded v1 record without becoming another scope.
  const std=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:9000});
  const {sessionId:id}=await std.createConversation({unique:true,route:{provider:'vox-proof',model:'mock'}});
  await std.ask({sessionId:id,text:'Legacy fixture ZXLEGACYS3 approved history',waitForIdle:true});await sleep(80);
  const group=ctx.workspaceRegistry.list().find(w=>w.sessionIds.includes(id));
  const h=ctx.agents.get(id).session.header;
  const {records,revisions,candidates,writes,bindings,runs,grants,maintenance,forgotten}=memoryDomainSpec.tables;
  const oldGrant=grants.valueSchema.pick({scope:true,sourceId:true,workspace:true,cwd:true,grantedAt:true}).strict();
  const spec={name:'vox_memory',version:3,compatibleVersions:[1,2],layout:'per-record',tables:{records,revisions,candidates,writes,bindings,runs,grants:{valueSchema:oldGrant},maintenance,forgotten}};
  const domain=await ctx.storageDomain.open(spec);
  try{
   const row={scope:'personal',sourceId:id,workspace:group?.id??null,cwd:h.cwd??null,grantedAt:Date.now()};
   await domain.table('grants').put(stableId('grant',JSON.stringify(['personal',id])),row);
   assert.equal(Object.keys(domain.table('grants').get(stableId('grant',JSON.stringify(['personal',id])))).length,5);
  }finally{await domain.close()}
  writeFileSync(join(home,'legacy-grant-proof.json'),JSON.stringify({id}));
  return {passed:true,phase:'seed-v3-grant',exactLegacySchema:true,realNativeSource:true};
 }
 async function seedV5(){
  // Real v5 artifacts only: v6 tables must not exist before the plugin is upgraded.
  const {couplings,scopeupgrade,...v5tables}=memoryDomainSpec.tables;
  const domain=await ctx.storageDomain.open({name:'vox_memory',version:5,compatibleVersions:[1,2,3,4],layout:'per-record',tables:v5tables});
  const workdir=join(home,'legacy-five');mkdirSync(workdir,{recursive:true});
  const ws=await ctx.workspaceRegistry.create(workdir,'旧版合成工作区'),scope='workspace:'+encodeURIComponent(ws.id);
  const standard=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:9000});
  const positive=randomUUID(),negative=randomUUID(),positiveToken='legacy-allow-'+randomUUID(),negativeToken='legacy-deny-'+randomUUID();
  try{
   for(const [id,on,token] of [[positive,true,positiveToken],[negative,false,negativeToken]]){
    await ctx.sessionController.create({workspaceId:ws.id,agentPreset:'standard',sessionId:id});
    await standard.ask({sessionId:id,text:'旧版普通会话测试正文 '+token,waitForIdle:true});
    const live=ctx.agents.get(id),now=Date.now();
    await domain.table('bindings').put(id,{schemaVersion:1,sessionId:id,scope,source:'user',createdAt:now,updatedAt:now});
    await domain.table('receivers').put(id,{enabled:true,scope,epoch:randomUUID(),fromSeq:0,everEnabled:true,changedAt:now});
    await domain.table('grants').put(stableId('grant',JSON.stringify([scope,id])),{scope,sourceId:id,workspace:ws.id,cwd:live.session.header.cwd??null,grantedAt:now,enabled:on,mode:'manual',grantVersion:randomUUID()});
   }
   const id='fixture_v5_candidate',now=Date.now();await domain.table('candidates').put(id,{schemaVersion:1,id,scope,kind:'preference',text:'合成的待确认事项',targetId:null,state:'pending',source:{kind:'fixture',quote:'合成的待确认事项'},createdAt:now,updatedAt:now,decidedAt:null,memoryId:null});
   await domain.table('listenerprefs').put('listeners',{name:'Old custom fixture name'});
   writeFileSync(join(home,'v5-control-ids.json'),JSON.stringify({positive,negative,positiveToken,negativeToken,scope,workspaceId:ws.id}));
  }finally{await domain.close()}
  return {passed:true,phase:'seed-v5',oldAcceptedAndDeniedGrants:true,oldReceiverOnSourceOff:true};
 }
 async function migratedV5Proof(){
  const ids=JSON.parse(readFileSync(join(home,'v5-control-ids.json'),'utf8'));
  const state=await rpc('state');assert.deepEqual(state.scopes,['personal']);assert.equal(state.schemaVersion,6);
  const c=state.candidates.find(c=>c.id==='fixture_v5_candidate');assert.equal(c.scope,'personal');assert.equal(c.originScope,ids.scope);assert.equal(c.state,'pending');
  const xb=new CompanionBridge(ctx,{timeoutMs:10000});
  const {sessionId:reader}=await xb.createConversation({unique:true,route:{provider:'vox-proof',model:'mock'}});
  await xb.ask({sessionId:reader,text:'之前那条合成测试记录是什么？',waitForIdle:true});
  const nativeReader=ctx.agents.get(reader),tool=nativeReader.ctx.tools.get('vox_history_search',nativeReader);
  for(const [id,on,token] of [[ids.positive,true,ids.positiveToken],[ids.negative,false,ids.negativeToken]]){
   const reopened=await ctx.sessionController.resolveAgent(id);assert.ok(reopened.agent);assert.equal(ctx.agentPresets.composedPreset(reopened.agent.ctx),'standard');
   const ctrl=await rpc('session-controls',{sessionId:id});assert.equal(ctrl.workspaceId,ids.workspaceId);assert.equal(ctrl.receiver.enabled,on);assert.equal(ctrl.source.enabled,on);
   assert.equal(!!reopened.agent.ctx.tools.get('vox_memory_search',reopened.agent),on);
   const hits=(await tool.execute({sessionId:id,query:token},{agent:nativeReader,signal:new AbortController().signal})).results;
   assert.equal(hits.some(h=>h.sessionId===id&&h.excerpt.includes(token)),on);if(!on)assert.equal(hits.length,0);
  }
  assert.equal((await rpc('list-listeners')).name,'小紫监听');
  return {passed:true,phase:process.env.VOX_PROOF_PHASE,v5AcceptedPreserved:true,legacyInvalidPairClosed:true,nativeGroupsPreserved:true,candidateProvenance:true,manualModelCalls:manual};
 }
 async function controlsProof(phase){
  const route={provider:'vox-proof',model:'mock'},proofFile=join(home,'controls-proof.json');
  const xb=new CompanionBridge(ctx,{timeoutMs:10000}),std=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:10000}),ordinaryPreset=new CompanionBridge(ctx,{presetId:'vox-ordinary-proof',timeoutMs:10000});
  const ask=async(bridge,id,text)=>{await bridge.ask({sessionId:id,text,waitForIdle:true});await sleep(100)};
  const action=(type,fields={})=>rpc('action',{type,...fields});
  const controls=id=>rpc('session-controls',{sessionId:id});
  const listeners=()=>rpc('list-listeners');
  const setSource=(id,enabled,scope='personal')=>action('set-source',{sessionId:id,scope,enabled});
  const setReceiver=(id,enabled,scope='personal')=>action('set-receiver',{sessionId:id,enabled,scope});
  const records=async()=> (await rpc('state')).records;
  const found=async text=>(await records()).some(r=>r.text===text);
  const search=async(receiver,source,query)=>{
   const a=ctx.agents.get(receiver);assert.ok(a,'receiver Agent missing');
   const tool=a.ctx.tools.get('vox_history_search',a);assert.ok(tool,'history tool absent');
   return (await tool.execute({sessionId:source,query},{agent:a,signal:new AbortController().signal})).results;
  };
  const scopeId=w=>'workspace:'+encodeURIComponent(w.id);
  const tools=id=>['vox_memory_search','vox_history_search'].map(n=>!!ctx.agents.get(id)?.ctx.tools.get(n,ctx.agents.get(id)));
  const preset=id=>ctx.agentPresets.composedPreset(ctx.agents.get(id)?.ctx);
  const reopen=async id=>{const a=await ctx.sessionController.resolveAgent(id);assert.ok(a.agent,'native restore failed');return a.agent};
  const snapshot=()=>ctx.workspaceRegistry.list().map(w=>({id:w.id,sessionIds:[...w.sessionIds].sort()})).sort((a,b)=>a.id.localeCompare(b.id));
  const sourceStatus=(c,expected)=>assert.equal(c.source.enabled,expected,JSON.stringify(c));
  const receiverStatus=(c,expected)=>assert.equal(c.receiver.enabled,expected,JSON.stringify(c));
  const matches=async(r,s,q)=>{const hits=await search(r,s,q);assert.ok(hits.length>0,JSON.stringify({r,s,q,hits}));assert.ok(hits.every(h=>h.sessionId===s));return hits};
  const notMatched=async(r,s,q)=>assert.deepEqual(await search(r,s,q),[]);
  const sameDomain=(c,scope)=>{assert.equal(c.receiver.scope,scope);assert.ok(c.source.scopes.includes(scope),JSON.stringify(c))};
  if(phase==='controls-restart'){
   const saved=JSON.parse(readFileSync(proofFile,'utf8'));
   const before=await listeners();assert.equal(before.name,'小紫监听');
   const c=await controls(saved.source);sourceStatus(c,true);receiverStatus(c,false);assert.equal(c.archived,true);
   const overlay=await reopen(saved.overlay);assert.equal(overlay.session.header.agentPreset,'standard');assert.equal(preset(saved.overlay),'standard');assert.deepEqual(tools(saved.overlay),[true,true]);
   const restoredOff=await reopen(saved.xSource);sourceStatus(await controls(saved.xSource),false);receiverStatus(await controls(saved.xSource),false);
   assert.equal(preset(saved.xSource),'vox-companion');assert.deepEqual(tools(saved.xSource),[false,false]);assert.ok(restoredOff);
   const disabled=await reopen(saved.disabled);assert.equal(disabled.session.header.agentPreset,'standard');receiverStatus(await controls(saved.disabled),false);assert.deepEqual(tools(saved.disabled),[false,false]);
   const reader=await reopen(saved.reader);assert.ok(reader);
   await ask(xb,saved.reader,'Tell me about ZXLISTEN2.');
   await matches(saved.reader,saved.source,'ZXLISTEN2');
   await notMatched(saved.reader,saved.xSource,'ZXXIAOZI');
   await ask(std,saved.overlay,'记住：恢复标准叠加新样本');assert.ok(await found('恢复标准叠加新样本'));
   assert.ok(!await found('未开启前的合成样本'));assert.ok(!await found('关闭后的合成样本'));assert.ok(!await found('在途关闭合成样本'));
   assert.ok(before.items.some(i=>i.id===saved.source&&i.archived));assert.ok(!before.items.some(i=>i.id===saved.xSource));
   assert.deepEqual(snapshot(),saved.membership);
   return {passed:true,phase,overlayRestoredInStandard:true,ordinarySourceArchivedRetained:true,defaultSourceOffPersisted:true,receiverOffPersisted:true,fixedListName:true,workspaceMembershipPreserved:true,newDirectiveLearned:true,manualModelCalls:manual};
  }
  // Fresh independent workspaces + native standard/composed sessions.
  const dirA=join(home,'controls-a'),dirB=join(home,'controls-b');
  mkdirSync(dirA,{recursive:true});mkdirSync(dirB,{recursive:true});
  const wa=await ctx.workspaceRegistry.create(dirA,'Controls A'),wb=await ctx.workspaceRegistry.create(dirB,'Controls B');
  const scopeA=scopeId(wa),scopeB=scopeId(wb);
  const native=async(w,preset,title)=>{
   const {sessionId}=await ctx.sessionController.create({workspaceId:w.id,agentPreset:preset,sessionId:randomUUID()});
   await ctx.sessionController.rename({sessionId,title});return sessionId;
  };
  // Hold an own native Agent lease so an archived source demonstrably goes cold.
  const handle=await ctx.agents.create({sessionId:randomUUID(),meta:{cwd:dirA,agentPreset:'standard'},agentOptions:route,
   setup:async c=>{await ctx.agentPresets.mount(c,'standard')}});
  const source=handle.agent.id;await wa.attachSession(source);await ctx.sessionController.rename({sessionId:source,title:'Controls ordinary source'});
  const overlay=await native(wa,'standard','Controls standard receiver');
  const disabled=await native(wa,'standard','Controls disabled receiver');
  const other=await native(wb,'standard','Controls foreign');
  const reader=await native(wa,'vox-companion','Controls Xiaozi reader');
  const xSource=await native(wa,'vox-companion','Controls default Xiaozi source');
  const workspaceReader=await native(wa,'vox-companion','Controls workspace reader');
  const foreignReader=await native(wb,'vox-companion','Controls other workspace');
  const customReceiver=await native(wa,'vox-ordinary-proof','Controls custom preset receiver');
  const switcher=await native(wa,'standard','Controls blank switcher');
  // Native groups remain group membership only. No memory binding UI is needed.
  assert.equal((await controls(workspaceReader)).receiver.scope,'personal');
  assert.equal((await controls(foreignReader)).receiver.scope,'personal');
  const beforeMembers=snapshot();
  await action('add',{scope:'personal',kind:'fact',text:'普通源隔离注入 ZXPRIVATESOURCE'});
  // Explicit receiver choices survive ordinary preset recomposition; turning
  // it off is sticky even if the same blank session becomes Xiaozi.
  await setReceiver(switcher,true);await ctx.agentPresets.select(ctx.agents.get(switcher),'vox-ordinary-proof');
  receiverStatus(await controls(switcher),true);sourceStatus(await controls(switcher),true);assert.equal(preset(switcher),'vox-ordinary-proof');
  await setReceiver(switcher,false);await ctx.agentPresets.select(ctx.agents.get(switcher),'vox-companion');
  receiverStatus(await controls(switcher),false);sourceStatus(await controls(switcher),true);
  await setSource(switcher,false);await ctx.agentPresets.select(ctx.agents.get(switcher),'standard');receiverStatus(await controls(switcher),false);sourceStatus(await controls(switcher),false);
  await ctx.agentPresets.select(ctx.agents.get(switcher),'vox-companion');receiverStatus(await controls(switcher),false);sourceStatus(await controls(switcher),false);
  const workspaceControl=await controls(workspaceReader);assert.deepEqual(workspaceControl.source.scopes,['personal']);assert.equal(workspaceControl.receiver.scope,'personal');
  let c=await controls(source);assert.equal(c.preset,'standard');assert.equal(c.workspaceId,wa.id);sourceStatus(c,false);receiverStatus(c,false);
  assert.deepEqual(tools(source),[false,false]);c=await controls(reader);sourceStatus(c,true);receiverStatus(c,true);sameDomain(c,'personal');
  const unknown=await rpcResult('session-controls',{sessionId:randomUUID()});assert.ok(!unknown.ok||unknown.value.exists===false);
  const badId=await rpcResult('action',{type:'set-source',sessionId:randomUUID(),scope:'personal',enabled:true});assert.equal(badId.ok,false);
  // Real non-owner transport principal: separate authenticated Peer, never a
  // browser session or a real user. Transport 403 or plugin FORBIDDEN is valid.
  const url='http://127.0.0.1:'+process.env.VOX_PROOF_PORT;
  for(const [method,payload] of [['session-controls',{sessionId:source}],['list-listeners',{}],['action',{type:'set-source',sessionId:source,scope:'personal',enabled:true}]]){
   const r=await fetch(url+'/vox-memory/'+method,{method:'POST',headers:{'content-type':'application/json',origin:url,'x-vox-proof':guestNonce},body:JSON.stringify({type:'client-request',method,payload,rpcId:randomUUID()})});
   if(r.status===200){const body=await r.json();assert.equal(body.result.ok,false);assert.equal(body.result.error.code,'FORBIDDEN')}else assert.equal(r.status,403);
  }
  sourceStatus(await controls(source),false);
  // Ordinary OFF: even explicit natural memory directive isn't learned.
  await ask(std,source,'记住：普通来源不应写记忆');
  await ask(std,source,'Fixture source ZXLISTEN1');
  await ask(xb,reader,'Tell me about ZXLISTEN1.');
  await notMatched(reader,source,'ZXLISTEN1');
  await setSource(source,true);sourceStatus(await controls(source),true);receiverStatus(await controls(source),false);
  assert.ok((await rpc('state')).grants.some(g=>g.scope==='personal'&&g.sourceId===source));
  await matches(reader,source,'ZXLISTEN1');
  await ask(std,source,'Fixture source ZXLISTEN2');
  assert.deepEqual(tools(source),[false,false]);assert.ok(!requests.at(-1).tools.some(n=>n.startsWith('vox_')));assert.ok(!requests.at(-1).system.includes('ZXPRIVATESOURCE'));
  await matches(reader,source,'ZXLISTEN2');
  assert.ok(!await found('普通来源不应写记忆'));
  assert.ok(!(await records()).some(r=>r.text.includes('ZXLISTEN')));
  // Explicit refusal is still honored, even though natural questions need no
  // special trigger phrase. Then clear the refusal with a later normal turn.
  await ask(xb,reader,'不要查历史，回答 ZXLISTEN1 吗？');
  await assert.rejects(()=>search(reader,source,'ZXLISTEN1'));
  await ask(xb,reader,'What was ZXLISTEN2?');
  await matches(reader,source,'ZXLISTEN2');
  // Settings aliases and per-session controls use one grant, not copies.
  await action('revoke-history',{scope:'personal',sourceId:source});sourceStatus(await controls(source),false);await notMatched(reader,source,'ZXLISTEN1');
  await action('grant-history',{scope:'personal',sourceId:source});sourceStatus(await controls(source),true);await matches(reader,source,'ZXLISTEN1');
  // One grant, two native workspaces. Revocation applies to both receivers.
  await ask(xb,workspaceReader,'What was the test tag?');await matches(workspaceReader,source,'ZXLISTEN1');
  await ask(xb,foreignReader,'What was the test tag?');await matches(foreignReader,source,'ZXLISTEN1');
  await setSource(source,false);await notMatched(reader,source,'ZXLISTEN1');await notMatched(foreignReader,source,'ZXLISTEN1');
  await setSource(source,true);await matches(reader,source,'ZXLISTEN1');await matches(foreignReader,source,'ZXLISTEN1');
  assert.deepEqual((await controls(source)).source.scopes,['personal']);
  // The other workspace's never-authorized ordinary session remains ungranted.
  await ask(std,other,'测试用的灰杉铭牌编号 ACU-UNGRANTED-8035');
  await notMatched(reader,other,'ACU-UNGRANTED-8035');
  const wrong=await rpcResult('action',{type:'set-source',sessionId:other,scope:scopeA,enabled:true});assert.equal(wrong.ok,false);
  // Native Xiaozi is both source and receiver until explicitly disabled.

  await ask(xb,xSource,'Fixture source ZXXIAOZI');
  const xControl=await controls(xSource);sourceStatus(xControl,true);receiverStatus(xControl,true);sameDomain(xControl,'personal');
  await matches(reader,xSource,'ZXXIAOZI');await matches(workspaceReader,xSource,'ZXXIAOZI');
  const readerAgent=ctx.agents.get(reader),registered=readerAgent.ctx.tools.get('vox_history_search',readerAgent);
  assert.ok(registered.parameters?.properties?.sessionId,'model-visible tool schema lacks exact sessionId');
  const allMatches=(await registered.execute({query:'ZXXIAOZI'},{agent:readerAgent,signal:new AbortController().signal})).results;
  assert.ok(allMatches.some(h=>h.sessionId===xSource));
  assert.equal((await rpcResult('action',{type:'set-source',sessionId:xSource,scope:scopeA,enabled:true})).ok,false);
  for(const p of [{type:'set-source',sessionId:xSource,enabled:false},{type:'revoke-history',sourceId:xSource}]){
   const denied=await rpcResult('action',{scope:'personal',...p});assert.equal(denied.ok,false,'assistant ON cannot lose source via either alias');
   receiverStatus(await controls(xSource),true);sourceStatus(await controls(xSource),true);
  }
  await setReceiver(xSource,false);sourceStatus(await controls(xSource),true);await setSource(xSource,false);
  sourceStatus(await controls(xSource),false);receiverStatus(await controls(xSource),false);
  await notMatched(reader,xSource,'ZXXIAOZI');
  assert.deepEqual(tools(xSource),[false,false]);
  // Real persisted v3 ordinary grant remains exact personal. Ungrouped
  // receiver (if source ungrouped) has the original compatible workspace.
  const old=JSON.parse(readFileSync(join(home,'legacy-grant-proof.json'),'utf8'));
  const {sessionId:legacyReader}=await xb.createConversation({unique:true,route});
  await ask(xb,legacyReader,'Tell me about ZXLEGACYS3.');
  const oldControl=await controls(old.id);sourceStatus(oldControl,true);
  assert.deepEqual(oldControl.source.scopes,['personal']);
  await matches(legacyReader,old.id,'ZXLEGACYS3');await matches(workspaceReader,old.id,'ZXLEGACYS3');
  const archivedXiaozi=JSON.parse(readFileSync(join(home,'catalog-proof.json'),'utf8')).xDefault;
  const archivedXControl=await controls(archivedXiaozi);assert.equal(archivedXControl.archived,true);sourceStatus(archivedXControl,true);
  await matches(legacyReader,archivedXiaozi,'清空后新合成样本');
  // Assistant activation also grants the source, without changing native preset
  // and Agent instance; no historical retroactive write.
  await ask(std,overlay,'记住：未开启前的合成样本');assert.ok(!await found('未开启前的合成样本'));
  const sameAgent=ctx.agents.get(overlay);await setReceiver(overlay,true);
  c=await controls(overlay);sourceStatus(c,true);receiverStatus(c,true);assert.equal(c.preset,'standard');
  assert.equal(ctx.agents.get(overlay),sameAgent);assert.equal(preset(overlay),'standard');assert.deepEqual(tools(overlay),[true,true]);
  await ask(std,overlay,'记住：标准叠加未来样本');assert.ok(await found('标准叠加未来样本'));assert.ok(!await found('未开启前的合成样本'));
  assert.ok(requests.at(-1).tools.includes('vox_memory_search'));
  await ask(std,overlay,'Tell me about ZXLISTEN2.');await matches(overlay,source,'ZXLISTEN2');
  const overlayAgent=ctx.agents.get(overlay),staleTool=overlayAgent.ctx.tools.get('vox_history_search',overlayAgent);
  await setReceiver(overlay,false);assert.deepEqual(tools(overlay),[false,false]);receiverStatus(await controls(overlay),false);sourceStatus(await controls(overlay),true);
  await assert.rejects(()=>Promise.resolve().then(()=>staleTool.execute({sessionId:source,query:'ZXLISTEN2'},{agent:overlayAgent,signal:new AbortController().signal})));
  assert.equal((await rpcResult('action',{type:'set-source',sessionId:overlay,scope:scopeA,enabled:true})).ok,false,'obsolete workspace payload must not mutate the unified source grant');
  await setSource(overlay,true);assert.equal((await controls(overlay)).source.scope,'personal');await setSource(overlay,false);
  await action('add',{scope:'personal',kind:'fact',text:'独立开关新注入验证 ZXFRESHCTX'});
  await ask(std,overlay,'记住：关闭后的合成样本');assert.ok(!await found('关闭后的合成样本'));assert.ok(!requests.at(-1).system.includes('ZXFRESHCTX'));
  await setReceiver(overlay,true);await ask(std,overlay,'New question for the restored overlay.');
  assert.ok(requests.at(-1).system.includes('ZXFRESHCTX'));assert.equal(preset(overlay),'standard');
  // Turning the assistant off keeps the source independently available.
  await setReceiver(reader,false);receiverStatus(await controls(reader),false);sourceStatus(await controls(reader),true);assert.equal(preset(reader),'vox-companion');await setReceiver(reader,true);
  // Arbitrary ordinary native conversation preset survives the overlay.
  await setReceiver(customReceiver,true);assert.equal(preset(customReceiver),'vox-ordinary-proof');assert.deepEqual(tools(customReceiver),[true,true]);
  await ask(ordinaryPreset,customReceiver,'记住：其他模式叠加样本');assert.ok(await found('其他模式叠加样本'));
  await setReceiver(customReceiver,false);assert.deepEqual(tools(customReceiver),[false,false]);
  // Disable a live turn after the mock provider has been entered, then let it
  // settle. A queued learning candidate cannot commit based on old eligibility.
  await setReceiver(disabled,true);let release,enter;
  const gate=new Promise(ok=>release=ok),entered=new Promise(ok=>enter=ok);
  pauseRequest={marker:'在途关闭合成样本',enter,gate};
  const inFlight=std.ask({sessionId:disabled,text:'记住：在途关闭合成样本',waitForIdle:true}).catch(e=>e);
  try{
   await Promise.race([entered,sleep(5000).then(()=>{throw Error('mock turn did not pause')})]);
   await setReceiver(disabled,false);receiverStatus(await controls(disabled),false);
  }finally{release();await inFlight;await sleep(120);}
  assert.ok(!await found('在途关闭合成样本'));assert.deepEqual(tools(disabled),[false,false]);
  // Native cancellation with an enabled standard overlay cannot promote its
  // unfinished owner message, and does not modify the preset or preferences.
  let cancelRelease,cancelEnter;const cancelGate=new Promise(ok=>cancelRelease=ok),cancelEntered=new Promise(ok=>cancelEnter=ok);
  pauseRequest={marker:'在途取消合成样本',enter:cancelEnter,gate:cancelGate};
  const cancelTurn=std.ask({sessionId:overlay,text:'记住：在途取消合成样本',waitForIdle:true}).catch(e=>e);
  try{await Promise.race([cancelEntered,sleep(5000).then(()=>{throw Error('cancel fixture did not pause')})]);const nativeCancel=std.cancel(overlay);await sleep(80);cancelRelease();await nativeCancel;}finally{cancelRelease();await cancelTurn;await sleep(120)}
  assert.ok(!await found('在途取消合成样本'));assert.equal(preset(overlay),'standard');receiverStatus(await controls(overlay),true);
  // The fixed list is derived; even a stale rename action cannot touch native groups.
  const membershipBeforeRename=snapshot();assert.equal((await rpcResult('action',{type:'rename-listeners',name:'Synthetic listener rename'})).ok,false);assert.deepEqual(snapshot(),membershipBeforeRename);
  const listed=await listeners();assert.equal(listed.name,'小紫监听');assert.ok(listed.items.some(i=>i.id===source));
  assert.ok(!listed.items.some(i=>i.id===xSource));assert.ok(listed.items.some(i=>i.id===overlay));
  const timestamps=listed.items.map(i=>Number.isFinite(i.updatedAt)?i.updatedAt:Date.parse(i.updatedAt));
  assert.ok(timestamps.every(Number.isFinite));for(let i=1;i<timestamps.length;i++)assert.ok(timestamps[i-1]>=timestamps[i]);
  // The extra ungrouped reader need not change any existing membership.
  for(const w of beforeMembers)assert.ok(w.sessionIds.every(id=>snapshot().find(x=>x.id===w.id)?.sessionIds.includes(id)));
  const sourceEvents=JSON.stringify((await ctx.sessionQuery.readSession(source)).events);
  await ctx.workspaceRegistry.archiveSession(source);if(ctx.agents.get(source))await handle.dispose();assert.equal(ctx.agents.get(source),undefined);
  const observation=await ctx.sessionQuery.observeSession(source,{projectionMode:'all'});try{assert.equal(observation.source,'prepared')}finally{observation[Symbol.dispose]()}
  await matches(reader,source,'ZXLISTEN2');
  const arch=await controls(source);assert.equal(arch.archived,true);sourceStatus(arch,true);assert.ok((await listeners()).items.some(i=>i.id===source&&i.archived));
  await wa.detachSession(source);await notMatched(reader,source,'ZXLISTEN2');await wa.attachSession(source);await matches(reader,source,'ZXLISTEN2');
  assert.equal(JSON.stringify((await ctx.sessionQuery.readSession(source)).events),sourceEvents);
  writeFileSync(proofFile,JSON.stringify({source,overlay,disabled,xSource,reader,membership:snapshot()}));
  assert.equal(manual,0);
  return {passed:true,phase,ownerOnly:true,threeLegalControlStates:true,naturalWithoutTrigger:true,exactSession:true,strictConsentOptOut:true,sharedTruthAliases:true,crossWorkspaceSingleGrant:true,ungrantedSourceDenied:true,xiaoziDefaultSource:true,legacyV3GrantExact:true,sourceOnlyNoLearning:true,standardOverlayPreservesNativeAgent:true,customPresetPreserved:true,offNoWritesOrNewInjection:true,inFlightOffRejectsQueuedLearning:true,virtualRecentSort:true,fixedListName:true,archivedColdNativeLogUnchanged:true,workspaceDriftDenied:true,manualModelCalls:manual};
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
