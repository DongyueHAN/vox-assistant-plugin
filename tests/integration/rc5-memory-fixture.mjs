// Synthetic fixtures ONLY; never install in a real profile.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync,readFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {CompanionBridge} from '../../packages/dsh-companion/src/bridge.js';
import {memoryDomainSpec} from '../../packages/dsh-memory/src/dsh/schema.js';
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
 async function rpc(method,payload={}){const url='http://127.0.0.1:'+process.env.VOX_PROOF_PORT;
  const response=await fetch(url+'/vox-memory/'+method,{method:'POST',headers:{'content-type':'application/json','origin':url,'x-vox-proof':nonce},body:JSON.stringify({type:'client-request',method,payload,rpcId:randomUUID()})});
  if(!response.ok)throw Error('Host RPC status '+response.status+' '+method);const {result}=await response.json();
  assert.ok(result?.ok,JSON.stringify(result));return result.value;}
 async function run(){
  const phase=process.env.VOX_PROOF_PHASE;
  if(phase==='seed-v1'){
   const {records,revisions,candidates,writes,bindings}=memoryDomainSpec.tables;
   const domain=await ctx.storageDomain.open({name:'vox_memory',version:1,layout:'per-record',tables:{records,revisions,candidates,writes,bindings}});
   const record={id:'mem_fixture_v1',schemaVersion:1,scope:'workspace:legacy',kind:'fact',state:'retracted',revision:1,text:'既有合成数据',source:{kind:'user',actor:'fixture-v1'},promptEligible:false,candidateId:null,writeId:null,validFrom:1,validTo:2,createdAt:1,updatedAt:2};
   await domain.table('records').put(record.id,record);await domain.table('revisions').put(record.id+'__00000001',record);await domain.close();
   return {passed:true,phase,version:1};
  }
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
 const t=setTimeout(()=>run().then(result=>writeFileSync(join(home,process.env.VOX_PROOF_PHASE+'.json'),JSON.stringify(result)),e=>writeFileSync(join(home,process.env.VOX_PROOF_PHASE+'.json'),JSON.stringify({error:e.stack??String(e)}))),900);
 ctx.effect(()=>()=>clearTimeout(t));
}
