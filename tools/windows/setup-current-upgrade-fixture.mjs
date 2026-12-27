// SPDX-License-Identifier: GPL-3.0-only
// Synthetic isolated RC.1 host fixture for setup-current-upgrade-proof.mjs.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,realpathSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
const home=path.resolve(process.env.DSH_HOME||'invalid');
const proof=path.dirname(home),norm=x=>path.resolve(x).toLowerCase();
if(path.basename(home)!=='home'||!/^a-b-upgrade-proof-/u.test(path.basename(proof))||!norm(proof).startsWith(norm(realpathSync(os.tmpdir()))+path.sep)||norm(realpathSync(home))!==norm(home))throw Error('isolated synthetic A/B proof only');
const marker=JSON.parse(readFileSync(path.join(home,'.vox-isolated-home.json'),'utf8'));
const test=JSON.parse(readFileSync(path.join(home,'setup-a-b-upgrade-phase.json'),'utf8'));
const phases=['seed','legacy-seed','old-ready','old-after-failure','new-after-upgrade','removed','reinstalled','reverted','reupgraded'];
const oldRoot=path.join(proof,'fixture-source');
if(marker.kind!=='vox-isolated-local'||marker.profile!=='vox-upgrade-default-test'||test.kind!=='vox-a-b-upgrade-proof'||!phases.includes(test.phase)||!Number.isInteger(test.port)||norm(test.fixtureSource)!==norm(oldRoot)||norm(realpathSync(oldRoot))!==norm(oldRoot))throw Error('invalid isolated test marker');
const {CompanionBridge}=await import(pathToFileURL(path.join(oldRoot,'packages/dsh-companion/src/bridge.js')).href);
const {memoryDomainSpec}=await import(pathToFileURL(path.join(oldRoot,'packages/dsh-memory/src/dsh/schema.js')).href);
const {historyPolicyDomainSpec}=await import(pathToFileURL(path.join(oldRoot,'packages/dsh-memory/src/dsh/global-history-policy.js')).href);
const {grantKey}=await import(pathToFileURL(path.join(oldRoot,'packages/dsh-memory/src/dsh/unified-scope.js')).href);
export const inject=['storageDomain','agents','agentPresets','llm','sessionController','connection','connection.authentication','workspaceRegistry','sessionQuery','webServer'];
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function apply(ctx){
 const phase=test.phase,nonce=randomUUID(),origin='http://127.0.0.1:'+test.port;
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){const v=req.headers.get?.('x-vox-proof')??req.headers['x-vox-proof'];return v===nonce?ctx.connection.browserPeer:undefined}}));
 const headers={'content-type':'application/json','origin':origin,'x-vox-proof':nonce};
 async function raw(method,payload={}){const res=await fetch(origin+'/vox-memory/'+method,{method:'POST',headers,body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method,payload})});return {status:res.status,result:res.status===200?(await res.json()).result:null}}
 async function rpc(method,payload={}){const r=await raw(method,payload);assert.equal(r.status,200);assert.ok(r.result?.ok,JSON.stringify(r.result));return r.result.value}
 async function waitFor(fn,label){const end=Date.now()+12000;while(Date.now()<end){const x=await fn();if(x)return x;await sleep(80)}throw Error('Timeout '+label)}
 const saved=path.join(home,'setup-a-b-synthetic-receipt.json'),postPolicyFile=path.join(home,'setup-a-b-post-upgrade-policy.json');
 const route={provider:'vox-test',model:'mock'},bridge=new CompanionBridge(ctx,{timeoutMs:20000}),standard=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:20000});
 const query='SYNTHETIC_SETUP_UPGRADE_HISTORY_MARKER';
 const readPolicy=()=>rpc('history-policy');
 const global=async(enabled,confirm=true)=>{const p=await readPolicy();return raw('action',{type:'set-history-policy',enabled,expectedRevision:p.revision,...(enabled&&confirm?{confirm:true}:{})})};
 async function setGlobal(enabled){const r=await global(enabled);assert.equal(r.status,200);assert.ok(r.result?.ok,JSON.stringify(r.result));const p=await readPolicy();assert.equal(p.enabled,enabled);return p}
 const historyProvider='vox-upgrade-history-proof',historyModel='deepseek-flash';
 const blocks=m=>Array.isArray(m?.content)?m.content:[];
 let server,script=null,serverError,posts=0;
 function sse(res,rows,stop){const emit=e=>res.write('event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n');
  emit({type:'message_start',message:{id:'synthetic-'+randomUUID(),usage:{input_tokens:10,output_tokens:0}}});
  for(const [index,r]of rows.entries()){
   if(r.type==='tool_use'){emit({type:'content_block_start',index,content_block:{type:'tool_use',id:r.id,name:r.name,input:{}}});emit({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json:JSON.stringify(r.input)}});}
   else{emit({type:'content_block_start',index,content_block:{type:'text',text:''}});emit({type:'content_block_delta',index,delta:{type:'text_delta',text:r.text}})}
   emit({type:'content_block_stop',index});
  }
  emit({type:'message_delta',delta:{stop_reason:stop},usage:{output_tokens:20}});emit({type:'message_stop'});res.end();
 }
 async function historyServer(){
  if(server)return;
  server=createServer(async(req,res)=>{
   try{
    assert.equal(req.method,'POST');assert.match(req.url,/\/messages$/u);posts++;
    const data=[];for await(const b of req)data.push(b);const body=JSON.parse(Buffer.concat(data));assert.equal(body.model,historyModel);assert.equal(body.stream,true);
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});res.flushHeaders();
    const messages=body.messages??[],last=messages.findLast(m=>m.role==='user');
    const active=new Set((body.tools??[]).filter(t=>!t.defer_loading).map(t=>t.name));
    for(const m of messages)if(m.role==='system')for(const b of blocks(m)){if(b.type==='tool_addition')active.add(b.tool?.name);if(b.type==='tool_removal')active.delete(b.tool?.name)}
    const s=script;
    if(s&&s.stage==='initial'&&blocks(last).some(b=>b.type==='text'&&b.text===s.question)){
     s.actual=[...active].filter(n=>n.startsWith('vox_')).sort();
     assert.deepEqual(s.actual,s.want?['vox_history_search','vox_memory_search']:['vox_memory_search']);
     if(!s.want){s.stage='done';sse(res,[{type:'text',text:'SYNTHETIC_HISTORY_DISABLED'}],'end_turn');return}
     s.call={type:'tool_use',id:'toolu_'+randomUUID().replaceAll('-',''),name:'vox_history_search',input:{query,sessionId:s.source}};
     s.stage='results';sse(res,[s.call],'tool_use');return
    }
    if(s&&s.stage==='results'){
     const r=messages.flatMap(blocks).find(b=>b.type==='tool_result'&&b.tool_use_id===s.call.id);
     if(r){s.result=JSON.stringify(r.content);s.error=r.is_error===true;s.stage='done';sse(res,[{type:'text',text:'SYNTHETIC_HISTORY_RESULT'}],'end_turn');return}
    }
    sse(res,[{type:'text',text:'Synthetic title or answer'}],'end_turn');
   }catch(e){serverError=e;try{res.destroy()}catch{}}
  });
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const endpoint='http://127.0.0.1:'+server.address().port;
  const {DeepSeekAdapter,resolveAdapterOptions}=await import(test.protocolModule);
  const options=resolveAdapterOptions({baseURL:endpoint,thinking:'disabled',streamIdleTimeoutMs:3000});
  const adapter=new DeepSeekAdapter({providerName:'Vox isolated A/B History Proof',options:()=>options,
   resolveAuth:async(_c,url)=>{assert.ok(url.startsWith(endpoint),'No external provider calls');return {headers:{authorization:'Bearer SYNTHETIC_LOCAL_ONLY'}}},
   resolveUserId:()=>nonce,prepareExtensions:req=>ctx.get('deepseekLlmApiExtensions')?.prepare(req)??Promise.resolve({fields:{},accept:async()=>{}}),
   resolveHeaders:req=>ctx.get('deepseekLlmApiExtensions')?.headers(req)??{}});
  ctx.effect(()=>ctx.llm.registerAdapter([historyProvider],adapter));
 }
 async function historyNative(prior,want){
  await historyServer();
  const b=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:20000});
  const id=(await b.createConversation({unique:true,route:{provider:historyProvider,model:historyModel}})).sessionId;
  await rpc('action',{type:'set-receiver',sessionId:id,scope:'personal',enabled:true});
  const s={source:prior.source,want,question:'SYNTHETIC_LOOKUP_'+randomUUID(),stage:'initial'};script=s;
  try{await b.ask({sessionId:id,text:s.question,waitForIdle:true})}finally{script=null}
  if(serverError)throw serverError;
  assert.equal(s.stage,'done');
  if(want){assert.ok(s.result?.includes(prior.secret)&&s.result.includes(prior.source)&&!s.error,'Native history tool result missing synthetic source marker');}
  else assert.ok(!s.result,'History result must be absent while disabled');
  return {declared:s.actual,historyReturned:!!s.result?.includes(prior.secret),loopbackProviderPosts:posts};
 }
 function recordShape(m){return {id:m.id,revision:m.revision,text:m.text,scope:m.scope,kind:m.kind,state:m.state}}
 async function nativeSessions(prior){const source=await ctx.sessionQuery.readSession(prior.source),mem=await ctx.sessionQuery.readSession(prior.id);assert.equal(hash(source.events),prior.sourceEventsHash);assert.equal(hash(mem.events),prior.memoryEventsHash)}
 async function verifyRecord(prior){const s=await rpc('state'),m=s.records.find(r=>r.id===prior.record.id);assert.ok(m);assert.deepEqual(recordShape(m),prior.record);assert.deepEqual(s.grants,[]);return s}
 async function mockMemory(){const id=(await bridge.createConversation({unique:true,route})).sessionId;assert.equal((await bridge.ask({sessionId:id,text:'晚上吃什么好？',waitForIdle:true})).text,'FACT_VISIBLE')}
 async function storageProof(prior,write=false){
  const d=await ctx.storageDomain.open(memoryDomainSpec);
  try{
   const m=d.table('records').get(prior.record.id);assert.ok(m);assert.deepEqual(recordShape(m),prior.record);
   const key=grantKey('personal',prior.source);
   if(write){assert.equal(d.table('grants').get(key),undefined);await d.table('grants').put(key,prior.legacyGrant)}
   assert.deepEqual(d.table('grants').get(key),prior.legacyGrant);
  }finally{await d.close()}
  const p=await ctx.storageDomain.open(historyPolicyDomainSpec);
  try{const actual=p.table('policy').get('explicit-owner-consent-v1');const expected=phase==='legacy-seed'?prior.policy.revision:JSON.parse(readFileSync(postPolicyFile,'utf8')).revision;assert.equal(actual.enabled,true);assert.equal(actual.epoch,expected)}
  finally{await p.close()}
 }
 async function run(){
  if(phase==='seed'){
   const before=await rpc('state');assert.equal(before.records.length,0);assert.equal(before.historyPolicy.enabled,false);assert.equal(before.legacyGrantCount,0);
   const id=(await bridge.createConversation({unique:true,route})).sessionId;
   assert.equal((await bridge.ask({sessionId:id,text:'记住：我不吃香菜',waitForIdle:true})).text,'DIRECTIVE_ACCEPTED');
   const rec=await waitFor(async()=>((await rpc('state')).records??[]).find(r=>r.text==='我不吃香菜'),'old native memory');
   const source=(await standard.createConversation({unique:true,route})).sessionId,secret='H'+randomUUID().replaceAll('-','');
   await standard.ask({sessionId:source,text:query+' '+secret,waitForIdle:true});
   const denied=await global(true,false);assert.equal(denied.result?.error?.code,'CONFIRMATION_REQUIRED');
   const policy=await setGlobal(true);
   const src=await ctx.sessionQuery.readSession(source),mem=await ctx.sessionQuery.readSession(id);
   const prior={source,id,secret,sourceEventsHash:hash(src.events),memoryEventsHash:hash(mem.events),record:recordShape(rec),policy:{enabled:policy.enabled,revision:policy.revision},
    legacyGrant:{scope:'personal',sourceId:source,workspace:null,cwd:null,grantedAt:1,mode:'manual',enabled:true,grantVersion:'synthetic-old-grant-v1'}};
   writeFileSync(saved,JSON.stringify(prior),{flag:'wx'});
   const history=await historyNative(prior,true);
   return {passed:true,phase,oldMemoryWritten:true,sourceEventsHash:prior.sourceEventsHash,recordRevision:prior.record.revision,confirmedGlobalHistory:true,unconfirmedDenied:true,history};
  }
  const prior=JSON.parse(readFileSync(saved,'utf8'));await nativeSessions(prior);
  if(phase==='legacy-seed'||phase==='removed'){
   assert.notEqual((await raw('state')).status,200);assert.ok(await ctx.llm.resolveCallConfig(route));
   await storageProof(prior,phase==='legacy-seed');
   return {passed:true,phase,originalNativeSessionsUnchanged:true,exactMemoryRecord:true,exactLegacyGrant:true,voxRouteAbsent:true,unrelatedProviderRetained:true,actualNativeStorageDomain:true};
  }
  const s=await verifyRecord(prior);assert.equal(s.legacyGrantCount,1);await mockMemory();
  const policy=await readPolicy();assert.equal(policy.enabled,true);
  const expected=['old-ready','old-after-failure','new-after-upgrade'].includes(phase)?prior.policy.revision:JSON.parse(readFileSync(postPolicyFile,'utf8')).revision;
  assert.equal(policy.revision,expected);
  const history=await historyNative(prior,true);
  if(phase==='new-after-upgrade'){
   await setGlobal(false);const off=await historyNative(prior,false);
   const denied=await global(true,false);assert.equal(denied.result?.error?.code,'CONFIRMATION_REQUIRED');assert.equal((await readPolicy()).enabled,false);
   const p=await setGlobal(true);const on=await historyNative(prior,true);
   writeFileSync(postPolicyFile,JSON.stringify({revision:p.revision,enabled:p.enabled}),{flag:'wx'});
   return {passed:true,phase,originalNativeSessionsUnchanged:true,exactMemoryRecord:true,legacyGrantCount:s.legacyGrantCount,originalPolicyRevisionPreserved:true,modelMockMemoryVisible:true,historyBeforeToggle:history,historyDisabledWire:off,unconfirmedEnableDenied:true,historyAfterReauthorize:on,modelCallsExternal:0};
  }
  return {passed:true,phase,originalNativeSessionsUnchanged:true,exactMemoryRecord:true,legacyGrantCount:s.legacyGrantCount,policyRevisionPreserved:true,modelMockMemoryVisible:true,history,modelCallsExternal:0};
 }
 const timer=setTimeout(async()=>{
  try{writeFileSync(path.join(home,'setup-a-b-'+phase+'.json'),JSON.stringify(await run()),{flag:'wx'})}
  catch(e){writeFileSync(path.join(home,'setup-a-b-'+phase+'.json'),JSON.stringify({passed:false,error:String(e.stack??e)}))}
  finally{if(server){server.closeAllConnections();server.close()}setTimeout(()=>process.exit(0),350)}
 },1200);
 ctx.effect(()=>()=>clearTimeout(timer));
}
