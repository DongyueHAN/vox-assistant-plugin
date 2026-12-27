// Actual native Agent loop + installed official Messages adapter. Loopback only.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {writeFileSync,readFileSync} from 'node:fs';
import {join,basename} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {CompanionBridge} from '../../packages/dsh-companion/src/bridge.js';
import {memoryDomainSpec} from '../../packages/dsh-memory/src/dsh/schema.js';
import {grantKey} from '../../packages/dsh-memory/src/dsh/unified-scope.js';
import {revisionKey} from '../../packages/dsh-memory/src/core/model.js';
export const inject=['storageDomain','agents','agentPresets','llm','agentDefaultModel','sessionController','connection','connection.authentication','workspaceRegistry','sessionQuery','configEditor'];
export function apply(ctx){
 const home=process.env.DSH_HOME,phase=process.env.VOX_PROOF_PHASE;
 if(!home||!basename(home).startsWith('vox-global-native-proof-')||process.env.VOX_GLOBAL_HISTORY_PROOF!=='1')throw Error('isolated proof only');
 const nonce=randomUUID(),guestNonce=randomUUID(),guest=ctx.connection.createPeer({principal:{kind:'guest'},interactions:'none'}),origin='http://127.0.0.1:'+process.env.VOX_PROOF_PORT;
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){const v=req.headers.get?.('x-vox-proof')??req.headers['x-vox-proof'];return v===nonce?ctx.connection.browserPeer:v===guestNonce?guest:undefined}}));
 async function rpcResult(method,payload={},auth=nonce){
  const r=await fetch(origin+'/vox-memory/'+method,{method:'POST',headers:{'content-type':'application/json','origin':origin,'x-vox-proof':auth},body:JSON.stringify({type:'client-request',method,payload,rpcId:randomUUID()})});
  if(r.status===403)return {ok:false,error:{code:'FORBIDDEN'}};assert.equal(r.status,200);return (await r.json()).result;
 }
 async function rpc(method,payload={}){const result=await rpcResult(method,payload);assert.ok(result?.ok,JSON.stringify(result));return result.value;}
 const provider='vox-global-proof',model='deepseek-flash',route={provider,model};
 const markerFile=join(home,'markers.json'),idFile=join(home,'ids.json');
 const markers=phase==='seed'?{m:'M'+randomUUID().replaceAll('-',''),secret:'H'+randomUUID().replaceAll('-','')}:JSON.parse(readFileSync(markerFile,'utf8'));
 if(phase==='seed')writeFileSync(markerFile,JSON.stringify(markers));
 const historyQuery='SYNTHETIC_HISTORY_BEACON',historyText=historyQuery+' '+markers.secret,memoryText='Synthetic memory '+markers.m;
 const oldGrant={scope:'personal',sourceId:'legacy-not-in-catalog',workspace:null,cwd:null,grantedAt:1,enabled:true,mode:'manual',grantVersion:'legacy-version'};
 let script=null,serverError,posts=0;
 const blocks=m=>Array.isArray(m?.content)?m.content:[];
 function sse(res,rows,stop){const emit=e=>res.write('event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n');
  emit({type:'message_start',message:{id:'synthetic-'+randomUUID(),usage:{input_tokens:10,output_tokens:0}}});
  for(const [index,r]of rows.entries()){
   if(r.type==='tool_use'){
    emit({type:'content_block_start',index,content_block:{type:'tool_use',id:r.id,name:r.name,input:{}}});
    emit({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json:JSON.stringify(r.input)}});
   }else{emit({type:'content_block_start',index,content_block:{type:'text',text:''}});emit({type:'content_block_delta',index,delta:{type:'text_delta',text:r.text}})}
   emit({type:'content_block_stop',index});
  }
  emit({type:'message_delta',delta:{stop_reason:stop},usage:{output_tokens:20}});emit({type:'message_stop'});res.end();
 }
 const global=async enabled=>{const h=await rpc('history-policy');return rpc('action',{type:'set-history-policy',enabled,expectedRevision:h.revision,...(enabled?{confirm:true}:{})})};
 const server=createServer(async(req,res)=>{
  try{
   assert.equal(req.method,'POST');assert.match(req.url,/\/messages$/u);posts++;
   const data=[];for await(const b of req)data.push(b);const body=JSON.parse(Buffer.concat(data));assert.equal(body.model,model);assert.equal(body.stream,true);
   res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});res.flushHeaders();
   const messages=body.messages??[],last=messages.findLast(m=>m.role==='user');
   const active=new Set((body.tools??[]).filter(t=>!t.defer_loading).map(t=>t.name));
   for(const m of messages)if(m.role==='system')for(const b of blocks(m)){if(b.type==='tool_addition')active.add(b.tool?.name);if(b.type==='tool_removal')active.delete(b.tool?.name)}
   const s=script;
   if(s&&s.stage==='initial'&&blocks(last).some(b=>b.type==='text'&&b.text===s.question)){
    s.names=[...active].filter(n=>n.startsWith('vox_')).sort();
    assert.deepEqual(s.names,[...(s.declared??[])].sort(),s.label+' wire declarations');
    if(s.chat)assert.ok([...active].every(n=>['web_search','web_fetch','vox_memory_search','vox_history_search'].includes(n)),s.label+' native chat root widened');
    s.memoryInjected=[JSON.stringify(body.system??''),...messages.filter(m=>m.role==='system').flatMap(m=>blocks(m).filter(b=>b.type==='text').map(b=>b.text))].join('\n').includes(markers.m);
    if(!s.invoke.length){s.stage='done';sse(res,[{type:'text',text:'SYNTHETIC_NO_CALL'}],'end_turn');return}
    s.calls=s.invoke.map(name=>({type:'tool_use',id:'toolu_'+randomUUID().replaceAll('-',''),name,input:name==='vox_memory_search'?{query:markers.m,kind:'fact',limit:8}:{query:historyQuery,sessionId:s.source}}));
    s.stage='results';
    if(s.revoke){await global(false);s.revoked=true;}
    sse(res,s.calls,'tool_use');return;
   }
   if(s&&s.stage==='results'){
    const found=messages.flatMap(blocks).filter(b=>b.type==='tool_result'&&s.calls.some(c=>c.id===b.tool_use_id));
    if(found.length){s.results=found.map(b=>({name:s.calls.find(c=>c.id===b.tool_use_id).name,error:b.is_error===true,content:JSON.stringify(b.content)}));s.stage='done';sse(res,[{type:'text',text:'SYNTHETIC_RESULT'}],'end_turn');return}
   }
   sse(res,[{type:'text',text:'Synthetic answer or title'}],'end_turn');
  }catch(error){serverError=error;try{res.destroy()}catch{}}
 });
 async function run(){
  if(phase==='seed'){
   const domain=await ctx.storageDomain.open(memoryDomainSpec);
   try{
    const rec={schemaVersion:1,id:'memory-global-fixture',scope:'personal',kind:'fact',state:'active',revision:1,text:memoryText,promptEligible:true,validFrom:1,validTo:null,source:{kind:'user',actor:'fixture'},candidateId:null,writeId:null,createdAt:1,updatedAt:1};
    await domain.table('records').put(rec.id,rec);await domain.table('revisions').put(revisionKey(rec.id,1),rec);
    await domain.table('grants').put(grantKey('personal',oldGrant.sourceId),oldGrant);
    await domain.table('scopeupgrade').put('unified-v6',{version:6,phase:'ready',reviewSessionIds:[],dismissed:false});
   }finally{await domain.close()}
   return {passed:true,phase,oldDomainVersion:memoryDomainSpec.version};
  }
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const endpoint='http://127.0.0.1:'+server.address().port;
  const {DeepSeekAdapter,resolveAdapterOptions}=await import(process.env.VOX_PROTOCOL_MODULE);
  const options=resolveAdapterOptions({baseURL:endpoint,thinking:'disabled',streamIdleTimeoutMs:3000});
  const adapter=new DeepSeekAdapter({providerName:'Vox Global Fixture',options:()=>options,
   resolveAuth:async(_c,url)=>{assert.ok(url.startsWith(endpoint));return {headers:{authorization:'Bearer SYNTHETIC_ONLY'}}},
   resolveUserId:()=>nonce,prepareExtensions:req=>ctx.get('deepseekLlmApiExtensions')?.prepare(req)??Promise.resolve({fields:{},accept:async()=>{}}),
   resolveHeaders:req=>ctx.get('deepseekLlmApiExtensions')?.headers(req)??{}});
  ctx.effect(()=>ctx.llm.registerAdapter([provider],adapter));assert.equal(ctx.agentDefaultModel.currentSelection().provider,provider);
  const standard=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:20000}),chat=new CompanionBridge(ctx,{presetId:'chat',timeoutMs:20000});
  const make=async b=>(await b.createConversation({route,unique:true})).sessionId;
  const ask=async(b,id,text)=>{await b.ask({sessionId:id,text,waitForIdle:true});await sleep(50)};
  const receiver=(id,enabled)=>rpc('action',{type:'set-receiver',sessionId:id,scope:'personal',enabled});
  const VMem='vox_memory_search',VHist='vox_history_search',evidence=[];
  async function runCase(b,id,source,label,{declared=[],invoke=[],wantHistory=false,wantMemory=false,revoke=false}={}){
   const agent=ctx.agents.get(id),prior=agent.session.snapshotEvents().at(-1)?.seq??-1;
   const s={source,label,declared,invoke,wantHistory,wantMemory,revoke,chat:b===chat,stage:'initial',question:'SYNTHETIC_QUERY_'+label+'_'+randomUUID(),results:[]};
   script=s;try{await ask(b,id,s.question)}catch(error){if(!revoke&&!invoke.includes(VHist)||wantHistory)throw error;s.askError=error.message}
   finally{script=null}
   if(serverError)throw serverError;
   const resultEvents=agent.session.snapshotEvents().filter(e=>e.seq>prior&&e.type==='tool/result');
   assert.deepEqual(s.names,[...declared].sort());
   const memory=s.results.find(r=>r.name===VMem),history=s.results.find(r=>r.name===VHist),nativeResults=JSON.stringify(resultEvents);
   // Some native unknown-tool paths complete without model consuming the error.
   if(wantMemory){assert.ok(memory?.content.includes(markers.m)&&!memory.error,label+' memory tool result')}
   if(wantHistory){assert.ok(history?.content.includes(markers.secret)&&history.content.includes(source)&&!history.error,label+' history tool result '+JSON.stringify(s.results))}
   if(invoke.includes(VHist)&&!wantHistory){assert.ok(!nativeResults.includes(markers.secret)&&!history?.content.includes(markers.secret),label+' history leaked');
    assert.ok(history?.error||/unknown tool|UNKNOWN_TOOL|not available|unavailable|History access changed|History unavailable|权限已变化/i.test(nativeResults),label+' missing deny event '+nativeResults)}
   evidence.push({label,declared:s.names,historyReturned:!!history?.content.includes(markers.secret),memoryReturned:!!memory?.content.includes(markers.m),historyDenied:invoke.includes(VHist)&&!wantHistory,revoked:s.revoked===true,nativeToolEvents:resultEvents.length,stage:s.stage});
  }
  let source,std,ch;
  if(phase==='exercise'){
   const old=await rpc('state');assert.equal(old.historyPolicy.enabled,false);assert.equal(old.legacyGrantCount,1);assert.equal(old.grants.length,0);assert.ok(old.records.some(r=>r.text===memoryText));
   assert.equal((await rpcResult('action',{type:'set-history-policy',enabled:true,confirm:true,expectedRevision:old.historyPolicy.revision},guestNonce)).error.code,'FORBIDDEN');
   assert.equal((await rpcResult('action',{type:'set-history-policy',enabled:true,expectedRevision:old.historyPolicy.revision})).error.code,'CONFIRMATION_REQUIRED');
   source=await make(standard);std=await make(standard);await ask(standard,source,historyText);await receiver(std,true);
   await runCase(standard,std,source,'standard-global-off',{declared:[VMem],invoke:[VMem,VHist],wantMemory:true});
   await global(true);await runCase(standard,std,source,'standard-global-on',{declared:[VMem,VHist],invoke:[VMem,VHist],wantHistory:true,wantMemory:true});
   await runCase(standard,std,source,'standard-revoke-after-wire',{declared:[VMem,VHist],invoke:[VHist],revoke:true});
   assert.equal((await rpc('history-policy')).enabled,false);
   await global(true);
   // The actual original native Chat root remains untouched until user-like explicit compatibility confirmation.
   const restricted=await make(chat);await receiver(restricted,true);await runCase(chat,restricted,source,'chat-native-restricted',{declared:[],invoke:[]});
   const c=await rpc('chat-tools-status');assert.ok(c.canEnable,JSON.stringify(c));await rpc('action',{type:'configure-chat-tools',enabled:true,confirm:true,expectedRevision:c.revision});
   ch=await make(chat);await receiver(ch,true);
   await runCase(chat,ch,source,'chat-global-on',{declared:[VMem,VHist],invoke:[VMem,VHist],wantHistory:true,wantMemory:true});
   await global(false);await runCase(chat,ch,source,'chat-global-off',{declared:[VMem],invoke:[VMem,VHist],wantMemory:true});
   await global(true);writeFileSync(idFile,JSON.stringify({source,std,ch}));
  }else{
   ({source,std,ch}=JSON.parse(readFileSync(idFile,'utf8')));for(const id of [source,std,ch]){const r=await ctx.sessionController.resolveAgent(id);assert.ok(r.agent)}
   assert.equal((await rpc('history-policy')).enabled,true);assert.equal((await rpc('state')).legacyGrantCount,1);
   await runCase(standard,std,source,'restart-standard-on',{declared:[VMem,VHist],invoke:[VHist],wantHistory:true});
   await runCase(chat,ch,source,'restart-chat-on',{declared:[VMem,VHist],invoke:[VHist],wantHistory:true});
   await global(false);await runCase(standard,std,source,'restart-standard-off',{declared:[VMem],invoke:[VMem,VHist],wantMemory:true});
  }
  assert.equal((await rpc('state')).legacyGrantCount,1);assert.equal((await rpc('state')).grants.length,0);
  return {passed:true,phase,modelCallsExternal:0,localHttpPosts:posts,cases:evidence};
 }
 const timer=setTimeout(async()=>{try{writeFileSync(join(home,phase+'.json'),JSON.stringify(await run()))}catch(error){writeFileSync(join(home,phase+'.json'),JSON.stringify({error:String(error.stack??error)}))}finally{server.closeAllConnections();server.close()}},900);
 ctx.effect(()=>()=>clearTimeout(timer));
}
