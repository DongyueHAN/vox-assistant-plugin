// Real native Agent loop + installed DeepSeek Messages adapter, local SSE peer.
// No external endpoint, account or daily profile.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {channel} from 'node:diagnostics_channel';
import {createServer} from 'node:http';
import {writeFileSync,readFileSync} from 'node:fs';
import {join,basename} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {CompanionBridge} from '../../packages/dsh-companion/src/bridge.js';

export const inject=['agents','agentPresets','llm','agentDefaultModel','sessionController','connection','connection.authentication','workspaceRegistry','sessionQuery'];
export function apply(ctx){
 const home=process.env.DSH_HOME,phase=process.env.VOX_PROOF_PHASE;
 if(!home||!basename(home).startsWith('vox-rc5-native-tool-proof-')||process.env.VOX_NATIVE_TOOL_PROOF!=='1')throw Error('isolated native tool proof only');
 const nonce=randomUUID(),origin='http://127.0.0.1:'+process.env.VOX_PROOF_PORT;
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){
  const value=req.headers.get?.('x-vox-proof')??req.headers['x-vox-proof'];
  return value===nonce?ctx.connection.browserPeer:undefined;
 }}));
 async function rpc(method,payload={}){
  const r=await fetch(origin+'/vox-memory/'+method,{method:'POST',headers:{'content-type':'application/json','origin':origin,'x-vox-proof':nonce},body:JSON.stringify({type:'client-request',method,payload,rpcId:randomUUID()})});
  assert.equal(r.status,200);const {result}=await r.json();assert.ok(result?.ok,JSON.stringify(result));return result.value;
 }
 const provider='vox-native-tool-proof',model='deepseek-flash',route={provider,model};
 // Random test values never appear in any receiver's question. A matching answer alone
 // is not the criterion: require a correlated on-wire result carrying the source ID.
 const markerFile=join(home,'test-markers.json');
 const serials=phase==='exercise'?{memory:randomUUID(),history:randomUUID()}:JSON.parse(readFileSync(markerFile,'utf8'));
 if(phase==='exercise')writeFileSync(markerFile,JSON.stringify(serials));
 const memoryToken='Z6M'+serials.memory.replaceAll('-',''),historyToken='山茶路标 序列号';
 const memoryText='Synthetic private fact '+memoryToken,historyText='本次合成正文的物件名叫山茶路标，它的序列号是 '+serials.history+'。';
 const tools=['vox_memory_search','vox_history_search'];
 const ordinary=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:12000}),xiaozi=new CompanionBridge(ctx,{timeoutMs:12000}),chat=new CompanionBridge(ctx,{presetId:'chat',timeoutMs:12000});
 let script=null,serverError,posts=0;
 const diagnostics=channel('vox.memory.history-search'),observe=stats=>{if(script)script.historyStats.push(stats)};
 diagnostics.subscribe(observe);ctx.effect(()=>()=>diagnostics.unsubscribe(observe));
 ctx.on('agent/pre-step',async ({agent,step},next)=>{
  const s=script;if(!s||agent.id!==s.agentId)return next();
  const inspect=()=>({step,toolsProxyStable:agent.ctx.tools===agent.ctx.tools,promptProxyStable:agent.ctx.systemPrompt===agent.ctx.systemPrompt,toolSameAsBefore:agent.ctx.tools.get('vox_history_search',agent)===s.beforeTool,toolExists:!!agent.ctx.tools.get('vox_history_search',agent)});
  s.preSteps.push({when:'before',...inspect()});try{return await next()}finally{s.preSteps.push({when:'after',...inspect()})}
 });
 const wireBlocks=msg=>(Array.isArray(msg?.content)?msg.content:[]);
 function sse(res,blocks,stop){
  const emit=event=>res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n');
  emit({type:'message_start',message:{id:'synthetic-'+randomUUID(),usage:{input_tokens:10,output_tokens:0}}});
  for(const [index,b] of blocks.entries()){
   if(b.type==='tool_use'){
    emit({type:'content_block_start',index,content_block:{type:'tool_use',id:b.id,name:b.name,input:{}}});
    emit({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json:JSON.stringify(b.input)}});
   }else{
    emit({type:'content_block_start',index,content_block:{type:'text',text:''}});
    emit({type:'content_block_delta',index,delta:{type:'text_delta',text:b.text}});
   }
   emit({type:'content_block_stop',index});
  }
  emit({type:'message_delta',delta:{stop_reason:stop},usage:{output_tokens:20}});
  emit({type:'message_stop'});res.end();
 }
 const server=createServer(async(req,res)=>{
  try{
   assert.equal(req.method,'POST');assert.match(req.url,/\/messages$/u);posts++;
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const request=JSON.parse(Buffer.concat(chunks).toString('utf8'));assert.equal(request.model,model);assert.equal(request.stream,true);
   res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});res.flushHeaders();
   const messages=request.messages??[],last=messages.findLast(m=>m.role==='user');
   // The real Messages adapter can keep prior definitions via defer_loading
   // and express their effective visibility by system tool_addition/removal.
   const activeNames=new Set((request.tools??[]).filter(t=>!t.defer_loading).map(t=>t.name));
   for(const m of messages)if(m.role==='system')for(const b of wireBlocks(m)){
    if(b.type==='tool_addition')activeNames.add(b.tool?.name);else if(b.type==='tool_removal')activeNames.delete(b.tool?.name);
   }
   const names=[...activeNames];
   const s=script;
   if(s){
    // Distinct synthetic question marker and model-visible tools distinguish
    // agent steps from unrelated native title-generation RPCs.
    const ownPrompt=wireBlocks(last).some(b=>b.type==='text'&&b.text===s.question)&&last?.role==='user';
    const ownResult=messages.flatMap(wireBlocks).filter(b=>b.type==='tool_result'&&s.calls?.some(c=>c.id===b.tool_use_id));
    s.wireShapes.push({stage:s.stage,roles:messages.map(m=>m.role),blocks:messages.map(m=>wireBlocks(m).map(b=>({type:b.type,id:b.tool_use_id??b.id,isError:b.is_error??null})))});
    if(s.stage==='initial'&&ownPrompt){
     s.advertised=names.filter(n=>tools.includes(n));
     const visiblePrompt=[JSON.stringify(request.system??''),...messages.filter(m=>m.role==='system'||m.role==='user').flatMap(m=>wireBlocks(m).filter(b=>b.type==='text').map(b=>b.text))].join('\n');
     s.memoryInjected=visiblePrompt.includes(memoryText);s.unavailableToolMention=tools.some(n=>visiblePrompt.includes(n));s.omitted=/active Vox Memory item\(s\) did not fit in this context/u.test(visiblePrompt);
     const agent=ctx.agents.get(s.agentId),activeTool=agent.ctx.tools.get('vox_history_search',agent);
     s.providerTool={exists:!!activeTool,sameAsBefore:activeTool===s.beforeTool};
     if(s.wantTools){
      assert.deepEqual(new Set(s.advertised),new Set(tools),'real wire request did not advertise both Vox tools');
      assert.ok(request.tools.find(t=>t.name==='vox_history_search')?.input_schema?.properties?.sessionId,'wire history tool schema missing exact ID');
      s.calls=[{type:'tool_use',id:'toolu_'+randomUUID().replaceAll('-',''),name:tools[0],input:{query:memoryToken,kind:'fact',limit:8}},
       {type:'tool_use',id:'toolu_'+randomUUID().replaceAll('-',''),name:tools[1],input:{query:historyToken,sessionId:s.source}}];
      s.bytes.push(Buffer.byteLength(JSON.stringify(request)));s.wireAt=performance.now();s.stage='awaiting-results';sse(res,s.calls,'tool_use');return;
     }
     assert.deepEqual(s.advertised,[],'disabled ordinary/source-only/restricted chat advertised active private tools');
     if(s.restrictedChat){assert.equal(s.memoryInjected,true,'native restricted chat lost private context');assert.equal(s.unavailableToolMention,false,'restricted chat prompt instructs unavailable tool');if(s.expectOmitted)assert.equal(s.omitted,true,'fixture did not exceed real injection cap');}
     s.stage='done';sse(res,[{type:'text',text:'SYNTHETIC_NO_PRIVATE_TOOLS'}],'end_turn');return;
    }
    if(s.stage==='awaiting-results'&&ownResult.length){
     s.bytes.push(Buffer.byteLength(JSON.stringify(request)));s.roundtripMs=Math.round(performance.now()-s.wireAt);s.results=ownResult.map(r=>({name:s.calls.find(c=>c.id===r.tool_use_id)?.name,isError:r.is_error===true,content:JSON.stringify(r.content)}));
     if(s.repeat){
      const again={...s.calls[1],id:'toolu_'+randomUUID().replaceAll('-','')};s.calls.push(again);
      s.stage='awaiting-repeat';sse(res,[again],'tool_use');return;
     }
     s.stage='done';sse(res,[{type:'text',text:'SYNTHETIC_TOOL_RESULT_RECEIVED'}],'end_turn');return;
    }
    if(s.stage==='awaiting-repeat'&&ownResult.some(b=>b.tool_use_id===s.calls[2].id)){
     const r=ownResult.find(b=>b.tool_use_id===s.calls[2].id);s.bytes.push(Buffer.byteLength(JSON.stringify(request)));
     assert.equal(r.is_error===true,false);assert.ok(JSON.stringify(r.content).includes(historyText));
     s.stage='done';sse(res,[{type:'text',text:'SYNTHETIC_TOOL_RESULT_RECEIVED'}],'end_turn');return;
    }
   }
   sse(res,[{type:'text',text:'Synthetic title or answer'}],'end_turn');
  }catch(e){serverError=e;try{res.destroy()}catch{}}
 });
 async function run(){
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const endpoint='http://127.0.0.1:'+server.address().port;
  const {DeepSeekAdapter,resolveAdapterOptions}=await import(process.env.VOX_PROTOCOL_MODULE);
  const options=resolveAdapterOptions({baseURL:endpoint,thinking:'disabled',streamIdleTimeoutMs:2000});
  const adapter=new DeepSeekAdapter({providerName:'Vox local native-tool fixture',options:()=>options,
   resolveAuth:async(_connection,url)=>{assert.ok(url.startsWith(endpoint));return{headers:{authorization:'Bearer SYNTHETIC_ONLY'}}},
   resolveUserId:()=>nonce,prepareExtensions:request=>ctx.get('deepseekLlmApiExtensions')?.prepare(request)??Promise.resolve({fields:{},accept:async()=>{}}),
   resolveHeaders:request=>ctx.get('deepseekLlmApiExtensions')?.headers(request)??{}});
  const prepare=adapter.prepareCall.bind(adapter);
  adapter.prepareCall=async(...args)=>{const result=await prepare(...args);return {...result,async *stream(options){try{yield*result.stream(options)}catch(e){serverError=e;throw e}}}};
  ctx.effect(()=>ctx.llm.registerAdapter([provider],adapter));assert.equal(ctx.agentDefaultModel.currentSelection().provider,provider);
  const make=async b=>(await b.createConversation({route,unique:true})).sessionId;
  const action=(type,fields)=>rpc('action',{type,...fields});
  const savedPath=join(home,'native-tool-ids.json');
  const setReceiver=(id,enabled)=>action('set-receiver',{sessionId:id,scope:'personal',enabled});
  const reopen=async id=>{const a=await ctx.sessionController.resolveAgent(id);assert.ok(a.agent);return a.agent};
  const ask=async(b,id,text)=>{await b.ask({sessionId:id,text,waitForIdle:true});await sleep(60)};
  const caseEvidence=[];
  async function scriptedCase(bridge,id,source,label,wantTools,restrictedChat=false,expectOmitted=false,sourceGranted=true){
   const marker='LOCAL_TOOL_QUESTION_'+label+'_'+randomUUID().slice(0,8);
   const a=ctx.agents.get(id),priorSeq=a.session.snapshotEvents().at(-1)?.seq??-1;
   const started=performance.now();const s={bytes:[],historyStats:[],repeat:label==='standard-overlay-exercise'&&sourceGranted,marker,question:'What were the two details? '+marker,agentId:id,source,wantTools,restrictedChat,expectOmitted,stage:'initial',results:[],advertised:[],preSteps:[],wireShapes:[],beforeTool:a.ctx.tools.get('vox_history_search',a),
    before:{toolsProxyStable:a.ctx.tools===a.ctx.tools,promptProxyStable:a.ctx.systemPrompt===a.ctx.systemPrompt}};script=s;
   try{await ask(bridge,id,s.question)}catch(e){throw Error('Native ask failed in '+label+': '+String(e.message)+'; loopback '+String(serverError?.message??''))}
   finally{script=null}
   if(serverError)throw serverError;
   const nativeTail=a.session.snapshotEvents().filter(e=>e.seq>priorSeq);
   if(s.stage!=='done')throw Error('Native loop did not reach results: '+JSON.stringify({label,stage:s.stage,preSteps:s.preSteps,before:s.before,providerTool:s.providerTool,wireShapes:s.wireShapes,events:nativeTail.map(e=>({type:e.type,data:['tool/result','turn/end'].includes(e.type)?e.data:undefined})).slice(-15)}));
   const eventResults=a.session.snapshotEvents().filter(e=>e.seq>priorSeq&&e.type==='tool/result');
   const evidence={label,historyStats:s.historyStats,elapsedMs:Math.round(performance.now()-started),loopbackModelPosts:s.bytes.length||1,loopbackToolRoundtripMs:s.roundtripMs,wireRequestBytes:s.bytes,advertised:s.advertised,providerResults:s.results.map(r=>({name:r.name,isError:r.isError,content:r.content.slice(0,480)})),nativeToolEvents:eventResults.length,memoryInjected:s.memoryInjected,unavailableToolMention:s.unavailableToolMention,omitted:s.omitted,before:s.before,preSteps:s.preSteps,providerTool:s.providerTool};
   caseEvidence.push(evidence);
   if(wantTools){assert.equal(s.historyStats.length,s.repeat?2:1);assert.ok(s.historyStats.every(x=>sourceGranted?x.results>=1:x.results===0));
    if(s.repeat){assert.equal(s.historyStats[1].cacheHits,1,'real same-turn repeat missed native cursor cache');assert.equal(s.historyStats[1].surfaces,0)}
   }
   if(wantTools){
    // Genuine wire correlation and native Session event, not lookup/execute
    // called directly by this fixture. Capture wrong results rather than
    // aborting before the other enabled preset is exercised.
    const mem=s.results.find(r=>r.name===tools[0]),hist=s.results.find(r=>r.name===tools[1]);
    const hasAuthorizedHistory=hist?.content.includes(serials.history)&&hist?.content.includes(source);
     const expectedHistory=sourceGranted?hasAuthorizedHistory:!hasAuthorizedHistory&&!hist?.content.includes(serials.history)&&/results/.test(hist?.content??'');
     evidence.passed=s.results.length===2&&eventResults.length>=2&&!mem?.isError&&!hist?.isError&&mem?.content.includes(memoryToken)&&expectedHistory&&s.providerTool?.sameAsBefore===true&&s.preSteps.every(p=>p.toolSameAsBefore&&p.toolExists);
   }else evidence.passed=s.results.length===0&&eventResults.length===0&&s.advertised.length===0;
   return evidence;
  }
  let source,standard,native,restricted;
  if(phase==='exercise'){
   source=await make(ordinary);standard=await make(ordinary);native=await make(xiaozi);restricted=await make(chat);
   await ask(ordinary,source,historyText);
   await action('add',{scope:'personal',kind:'fact',text:memoryText});
   // A completely fresh ordinary receiver has never seen either marker.
   const off=await scriptedCase(ordinary,standard,source,'fresh-both-off',false);assert.equal(off.memoryInjected,false);
   await setReceiver(standard,true);await setReceiver(restricted,true);
   const ungranted=await scriptedCase(ordinary,standard,source,'ungranted-source-can-not-return-body',true,false,false,false);assert.equal(ungranted.passed,true);
   await action('set-source',{sessionId:source,scope:'personal',enabled:true});
  }else{
   ({source,standard,native,restricted}=JSON.parse(readFileSync(savedPath,'utf8')));
   await reopen(standard);await reopen(native);await reopen(source);await reopen(restricted);
  }
  assert.equal(ctx.agentPresets.composedPreset(ctx.agents.get(standard).ctx),'standard');assert.equal(ctx.agentPresets.composedPreset(ctx.agents.get(native).ctx),'vox-companion');
  for(const sessionId of [standard,native]){const c=await rpc('session-controls',{sessionId});assert.equal(c.receiver.enabled,true);assert.equal(c.source.enabled,true);assert.equal(c.receiver.search.known,true);assert.equal(c.receiver.search.memory,true);assert.equal(c.receiver.search.history,true);}
  await scriptedCase(ordinary,standard,source,'standard-overlay-'+phase,true);
  await scriptedCase(xiaozi,native,source,'native-xiaozi-'+phase,true);
  const sourceOnly=await scriptedCase(ordinary,source,source,'ordinary-source-only-'+phase,false);assert.equal(sourceOnly.memoryInjected,false);
  assert.equal(ctx.agentPresets.composedPreset(ctx.agents.get(restricted).ctx),'chat');
  await scriptedCase(chat,restricted,source,'native-restricted-chat-'+phase,false,true,phase==='restart');
  const learned='合成受限聊天样本'+phase;
  await ask(chat,restricted,'记住：'+learned);assert.ok((await rpc('state')).records.some(r=>r.text===learned),'restricted chat owner directive not learned');
  const chatControl=await rpc('session-controls',{sessionId:restricted});assert.equal(chatControl.receiver.enabled,true);assert.equal(chatControl.source.enabled,true);assert.deepEqual(chatControl.receiver.search,{known:true,memory:false,history:false,program:false});
  if(phase==='exercise'){
   for(let i=0;i<5;i++)await action('add',{scope:'personal',kind:'fact',text:'Synthetic omitted record '+i+' '+('ABCDEFGHIJKL'.repeat(65))});
   await scriptedCase(chat,restricted,source,'native-restricted-chat-cap-omission',false,true,true);
   const afterOmission='合成受限聊天截断后学习';await ask(chat,restricted,'记住：'+afterOmission);assert.ok((await rpc('state')).records.some(r=>r.text===afterOmission));
  }
  await setReceiver(standard,false);await scriptedCase(ordinary,standard,source,'ordinary-receiver-off-'+phase,false);await setReceiver(standard,true);
  if(phase==='exercise')writeFileSync(savedPath,JSON.stringify({source,standard,native,restricted}));
  const failed=caseEvidence.filter(c=>!c.passed).map(c=>({label:c.label,advertised:c.advertised,providerResults:c.providerResults,nativeToolEvents:c.nativeToolEvents}));
  return {passed:failed.length===0,phase,realAdapter:'RC.5 DeepSeek Messages',localHttpPosts:posts,cases:caseEvidence,failed};
 }
 const timer=setTimeout(async()=>{try{writeFileSync(join(home,phase+'.json'),JSON.stringify(await run()))}catch(e){writeFileSync(join(home,phase+'.json'),JSON.stringify({error:String(e.stack??e)}))}finally{server.closeAllConnections();server.close()}},950);
 ctx.effect(()=>()=>clearTimeout(timer));
}
