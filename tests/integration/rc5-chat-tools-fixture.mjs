// Real native Agent loop + installed DeepSeek Messages adapter, local SSE peer.
// No external endpoint, account or daily profile.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {writeFileSync,readFileSync} from 'node:fs';
import {join,basename} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {CompanionBridge} from '../../packages/dsh-companion/src/bridge.js';

import {memoryDomainSpec} from '../../packages/dsh-memory/src/dsh/schema.js';
export const inject=['storageDomain','agents','agentPresets','llm','agentDefaultModel','sessionController','connection','connection.authentication','workspaceRegistry','sessionQuery','configEditor'];
export function apply(ctx){
 const home=process.env.DSH_HOME,phase=process.env.VOX_PROOF_PHASE;
 if(!home||!basename(home).startsWith('vox-rc5-chat-tools-proof-')||process.env.VOX_CHAT_TOOLS_PROOF!=='1')throw Error('isolated native tool proof only');
 const nonce=randomUUID(),guestNonce=randomUUID(),guest=ctx.connection.createPeer({principal:{kind:'guest'},interactions:'none'}),origin='http://127.0.0.1:'+process.env.VOX_PROOF_PORT;
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){
  const value=req.headers.get?.('x-vox-proof')??req.headers['x-vox-proof'];
  return value===nonce?ctx.connection.browserPeer:value===guestNonce?guest:undefined;
 }}));
 async function rpcResult(method,payload={},auth=nonce){
  const r=await fetch(origin+'/vox-memory/'+method,{method:'POST',headers:{'content-type':'application/json','origin':origin,'x-vox-proof':auth},body:JSON.stringify({type:'client-request',method,payload,rpcId:randomUUID()})});
  if(r.status===403)return {ok:false,error:{code:'FORBIDDEN'}};assert.equal(r.status,200);return (await r.json()).result;
 }
 async function rpc(method,payload={}){const result=await rpcResult(method,payload);assert.ok(result?.ok,JSON.stringify(result));return result.value;}
 const provider='vox-native-tool-proof',model='deepseek-flash',route={provider,model};
 const memoryToken='TOOLMEMORYALPHA',historyToken='TOOLHISTORYALPHA',memoryText='Synthetic private fact '+memoryToken,historyText='Synthetic ordinary history '+historyToken;
 const tools=['vox_memory_search','vox_history_search'];
 const ordinary=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:12000}),xiaozi=new CompanionBridge(ctx,{timeoutMs:12000}),chat=new CompanionBridge(ctx,{presetId:'chat',timeoutMs:12000});
 let script=null,serverError,posts=0;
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
     s.advertised=names.filter(n=>tools.includes(n));s.activeNames=names;if(s.chatMode)assert.ok(names.every(n=>['web_search','web_fetch',...tools].includes(n)),'unexpected nonallowed registry tool');
     const visiblePrompt=[JSON.stringify(request.system??''),...messages.filter(m=>m.role==='system'||m.role==='user').flatMap(m=>wireBlocks(m).filter(b=>b.type==='text').map(b=>b.text))].join('\n');
     s.memoryInjected=visiblePrompt.includes(memoryText);s.unavailableToolMention=tools.some(n=>visiblePrompt.includes(n));s.omitted=/active Vox Memory item\(s\) did not fit in this context/u.test(visiblePrompt);
     const agent=ctx.agents.get(s.agentId),activeTool=agent.ctx.tools.get('vox_history_search',agent);
     s.providerTool={exists:!!activeTool,sameAsBefore:activeTool===s.beforeTool};
     if(s.wantTools||s.forge){
      if(!s.forge)assert.deepEqual(new Set(s.advertised),new Set(tools),'real wire request did not advertise both Vox tools');
      if(!s.forge)assert.ok(request.tools.find(t=>t.name==='vox_history_search')?.input_schema?.properties?.sessionId,'wire history tool schema missing exact ID');
      s.calls=[{type:'tool_use',id:'toolu_'+randomUUID().replaceAll('-',''),name:tools[0],input:{query:memoryToken,kind:'fact',limit:8}},
       {type:'tool_use',id:'toolu_'+randomUUID().replaceAll('-',''),name:tools[1],input:{query:historyToken,sessionId:s.source}}];
      s.stage='awaiting-results';sse(res,s.calls,'tool_use');return;
     }
     assert.deepEqual(s.advertised,[],'disabled ordinary/source-only/restricted chat advertised active private tools');
     if(s.restrictedChat){assert.equal(s.memoryInjected,true,'native restricted chat lost private context');assert.equal(s.unavailableToolMention,false,'restricted chat prompt instructs unavailable tool');if(s.expectOmitted)assert.equal(s.omitted,true,'fixture did not exceed real injection cap');}
     s.stage='done';sse(res,[{type:'text',text:'SYNTHETIC_NO_PRIVATE_TOOLS'}],'end_turn');return;
    }
    if(s.stage==='awaiting-results'&&ownResult.length){
     s.results=ownResult.map(r=>({name:s.calls.find(c=>c.id===r.tool_use_id)?.name,isError:r.is_error===true,content:JSON.stringify(r.content)}));
     s.stage='done';sse(res,[{type:'text',text:'SYNTHETIC_TOOL_RESULT_RECEIVED'}],'end_turn');return;
    }
   }
   sse(res,[{type:'text',text:'Synthetic title or answer'}],'end_turn');
  }catch(e){serverError=e;try{res.destroy()}catch{}}
 });
 async function run(){
  if(phase==='seed-v4'){
   assert.equal(ctx.configEditor.entries().some(e=>e.options.id==='vox-memory-local'),false);
   const {chattoolconfig,couplings,scopeupgrade,...v4tables}=memoryDomainSpec.tables;
   const domain=await ctx.storageDomain.open({name:'vox_memory',version:4,compatibleVersions:[1,2,3],layout:'per-record',tables:v4tables});
   try{const record={id:'mem_fixture_v4',schemaVersion:1,scope:'workspace:legacy-v4',kind:'fact',state:'active',revision:1,text:'Synthetic prior v4 memory',source:{kind:'user',actor:'fixture-v4'},promptEligible:true,candidateId:null,writeId:null,validFrom:1,validTo:null,createdAt:1,updatedAt:1};await domain.table('records').put(record.id,record);await domain.table('revisions').put(record.id+'__00000001',record);}finally{await domain.close()}
   return {passed:true,phase,priorDomainVersion:4,tables:Object.keys(v4tables),localHttpPosts:0,cases:[]};
  }
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const endpoint='http://127.0.0.1:'+server.address().port;
  const {DeepSeekAdapter,resolveAdapterOptions}=await import(process.env.VOX_PROTOCOL_MODULE);
  const options=resolveAdapterOptions({baseURL:endpoint,thinking:'disabled',streamIdleTimeoutMs:2000});
  const adapter=new DeepSeekAdapter({providerName:'Vox local native-tool fixture',options:()=>options,
   resolveAuth:async(_connection,url)=>{assert.ok(url.startsWith(endpoint));return{headers:{authorization:'Bearer SYNTHETIC_ONLY'}}},
   resolveUserId:()=>nonce,prepareExtensions:request=>ctx.get('deepseekLlmApiExtensions')?.prepare(request)??Promise.resolve({fields:{},accept:async()=>{}}),
   resolveHeaders:request=>ctx.get('deepseekLlmApiExtensions')?.headers(request)??{}});
  const prepare=adapter.prepareCall.bind(adapter);
  adapter.prepareCall=async(...args)=>{const result=await prepare(...args);return {...result,async *stream(options){try{yield*result.stream(options)}catch(e){serverError??=e;throw e}}}};
  ctx.effect(()=>ctx.llm.registerAdapter([provider],adapter));assert.equal(ctx.agentDefaultModel.currentSelection().provider,provider);
  const make=async b=>(await b.createConversation({route,unique:true})).sessionId;
  const action=(type,fields)=>rpc('action',{type,...fields});
  const savedPath=join(home,'native-tool-ids.json');
  const setReceiver=(id,enabled)=>action('set-receiver',{sessionId:id,scope:'personal',enabled});
  const reopen=async id=>{const a=await ctx.sessionController.resolveAgent(id);assert.ok(a.agent);return a.agent};
  const ask=async(b,id,text)=>{await b.ask({sessionId:id,text,waitForIdle:true});await sleep(60)};
  const caseEvidence=[];
  async function scriptedCase(bridge,id,source,label,wantTools,restrictedChat=false,expectOmitted=false,forge=false){
   const marker='LOCAL_TOOL_QUESTION_'+label+'_'+randomUUID().slice(0,8);
   const a=ctx.agents.get(id),priorSeq=a.session.snapshotEvents().at(-1)?.seq??-1;
   const s={marker,question:'What were the two details? '+marker,agentId:id,source,wantTools,restrictedChat,expectOmitted,forge,chatMode:bridge===chat,stage:'initial',results:[],advertised:[],preSteps:[],wireShapes:[],beforeTool:a.ctx.tools.get('vox_history_search',a),
    before:{toolsProxyStable:a.ctx.tools===a.ctx.tools,promptProxyStable:a.ctx.systemPrompt===a.ctx.systemPrompt}};script=s;
   try{await ask(bridge,id,s.question)}catch(e){throw Error('Native ask failed in '+label+': '+String(e.message)+'; loopback '+String(serverError?.message??''))}
   finally{script=null}
   if(serverError)throw serverError;
   const nativeTail=a.session.snapshotEvents().filter(e=>e.seq>priorSeq);
   if(s.stage!=='done'&&!forge)throw Error('Native loop did not reach results: '+JSON.stringify({label,stage:s.stage,preSteps:s.preSteps,before:s.before,providerTool:s.providerTool,wireShapes:s.wireShapes,events:nativeTail.map(e=>({type:e.type,data:['tool/result','turn/end'].includes(e.type)?e.data:undefined})).slice(-15)}));
   const eventResults=a.session.snapshotEvents().filter(e=>e.seq>priorSeq&&e.type==='tool/result');
   const evidence={label,activeNames:s.activeNames,advertised:s.advertised,providerResults:s.results.map(r=>({name:r.name,isError:r.isError,content:r.content.slice(0,480)})),nativeToolEvents:eventResults.length,memoryInjected:s.memoryInjected,unavailableToolMention:s.unavailableToolMention,omitted:s.omitted,before:s.before,preSteps:s.preSteps,providerTool:s.providerTool};
   caseEvidence.push(evidence);
   if(forge){const errors=eventResults.map(e=>e.data);evidence.forgedCurrentRegistryAbsent=s.providerTool?.exists===false;evidence.forgedErrors=errors.map(e=>e.error?.code??e.message?.content?.[0]?.text);evidence.passed=eventResults.length>=2&&s.providerTool?.exists===false&&errors.every(e=>!JSON.stringify(e).includes(memoryText)&&!JSON.stringify(e).includes(historyText)&&/unknown tool|UNKNOWN_TOOL|not found|not available/i.test(JSON.stringify(e)));}else if(wantTools){
    // Genuine wire correlation and native Session event, not lookup/execute
    // called directly by this fixture. Capture wrong results rather than
    // aborting before the other enabled preset is exercised.
    const mem=s.results.find(r=>r.name===tools[0]),hist=s.results.find(r=>r.name===tools[1]);
    evidence.passed=s.results.length===2&&eventResults.length>=2&&!mem?.isError&&!hist?.isError&&mem?.content.includes(memoryToken)&&hist?.content.includes(historyText)&&hist?.content.includes(source)&&s.providerTool?.sameAsBefore===true&&s.preSteps.every(p=>p.toolSameAsBefore&&p.toolExists);
   }else evidence.passed=s.results.length===0&&eventResults.length===0&&s.advertised.length===0;
   return evidence;
  }
  const row=()=>{const matches=ctx.configEditor.entries().filter(e=>e.options.id==='preset-chat');assert.equal(matches.length,1);return matches[0]};
  const cfg=()=>structuredClone(row().options.config);
  const allowed=c=>{assert.equal(c.id,'chat');const found=c.plugins.filter(p=>p.id==='tool-registry-native'&&p.name==='@deepseek-ai/dsh-tool-registry-native');assert.equal(found.length,1);return found[0].config.allow};
  const edit=fn=>ctx.configEditor.edit(row(),(current,inherited)=>fn(current,inherited));
  const status=()=>rpc('chat-tools-status',{});
  const configure=(enabled,expectedRevision)=>action('configure-chat-tools',{enabled,expectedRevision,confirm:true});
  const requestConfigure=(enabled,expectedRevision)=>rpcResult('action',{type:'configure-chat-tools',enabled,expectedRevision,confirm:true});
  const setConfig=async enabled=>{const s=await status();assert.equal(typeof s.revision,'string');assert.equal(s.available,true);await configure(enabled,s.revision);const next=await status();assert.equal(next.available,true);assert.equal(next.enabled,enabled);return next};
  const checkEnabled=async()=>{assert.ok(tools.every(n=>allowed(cfg()).includes(n)));assert.ok(!(await ctx.agentPresets.resolve('chat')).broken)};
  const checkpoint=JSON.parse(phase==='exercise'?'{}':readFileSync(savedPath,'utf8'));
  let source=checkpoint.source,old=checkpoint.old,fresh=checkpoint.fresh;
  const observations={};
  if(phase==='exercise'){
   const migrated=await rpc('state');assert.equal(migrated.schemaVersion,6);assert.ok(migrated.records.some(r=>r.id==='mem_fixture_v4'&&r.scope==='personal'&&r.originScope==='workspace:legacy-v4'&&r.text==='Synthetic prior v4 memory'&&r.revision===1));observations.v4RecordPreserved=true;
   const before=cfg();assert.deepEqual(allowed(before),['web_search','web_fetch']);
   await edit(c=>({...c,description:'Synthetic user customized chat description'}));const baseline=cfg();
   const initial=await status();assert.equal(initial.available,true);assert.equal(initial.enabled,false);assert.equal(initial.profile,'voxproof');assert.deepEqual(initial.uncertain,[]);assert.equal(initial.restartRequired,true);const initialConfig=cfg();
   for(const [method,payload] of [['chat-tools-status',{}],['action',{type:'configure-chat-tools',enabled:true,expectedRevision:initial.revision,confirm:true}]]){
    const denied=await rpcResult(method,payload,guestNonce);assert.equal(denied.ok,false);assert.equal(denied.error?.code,'FORBIDDEN');
   }
   const unconfirmed=await rpcResult('action',{type:'configure-chat-tools',enabled:true,expectedRevision:initial.revision});assert.equal(unconfirmed.ok,false);assert.deepEqual(cfg(),initialConfig);observations.guestDenied=true;observations.missingConfirmationDenied=true;
   source=await make(ordinary);await ask(ordinary,source,historyText);await action('set-source',{sessionId:source,scope:'personal',enabled:true});await action('add',{scope:'personal',kind:'fact',text:memoryText});
   const handle=await ctx.agents.create({sessionId:randomUUID(),meta:{cwd:home,agentPreset:'chat'},agentOptions:route,setup:async agentCtx=>{await ctx.agentPresets.mount(agentCtx,'chat')}});
   old=handle.agent.id;await setReceiver(old,true);
   await scriptedCase(chat,old,source,'old-baseline',false,true);
   const oldAgent=ctx.agents.get(old);const active=await setConfig(true);assert.deepEqual(new Set(active.owned),new Set(tools));const enabled=cfg(),expected=structuredClone(baseline);allowed(expected).push(...tools);assert.deepEqual(enabled,expected);await checkEnabled();observations.onlyNamesChanged=true;
   const stale=await requestConfigure(false,initial.revision);assert.equal(stale.ok,false);assert.deepEqual(cfg(),enabled);observations.staleRevisionRejected=true;
   await setConfig(true);assert.deepEqual(cfg(),enabled);observations.enableIdempotent=true;
   assert.equal(ctx.agents.get(old),oldAgent);await scriptedCase(chat,old,source,'old-live-retained',false,true);
   fresh=await make(chat);await setReceiver(fresh,true);await scriptedCase(chat,fresh,source,'new-chat-after-edit',true);
   await setReceiver(fresh,false);await scriptedCase(chat,fresh,source,'new-chat-receiver-off',false);
   const offFresh=await make(chat);await scriptedCase(chat,offFresh,source,'fresh-ordinary-off-forged',false,false,false,true);
   await setReceiver(fresh,true);await scriptedCase(chat,fresh,source,'new-chat-receiver-on',true);
   await handle.dispose();assert.equal(ctx.agents.get(old),undefined);await reopen(old);assert.notEqual(ctx.agents.get(old),oldAgent);await scriptedCase(chat,old,source,'old-chat-reopened',true);
   const standard=await make(ordinary),native=await make(xiaozi);await setReceiver(standard,true);
   await scriptedCase(ordinary,standard,source,'standard-overlay-unaffected',true);
   await scriptedCase(xiaozi,native,source,'native-xiaozi-unaffected',true);
   writeFileSync(savedPath,JSON.stringify({source,old,fresh,standard,native,baseline,enabled}));
  }else if(phase==='restart'){
   assert.deepEqual(cfg(),checkpoint.enabled);await checkEnabled();await reopen(old);await reopen(fresh);
   await scriptedCase(chat,old,source,'restarted-old-chat',true);await scriptedCase(chat,fresh,source,'restarted-new-chat',true);
   await edit(c=>({...c,description:'Changed user setting while enabled'}));const changed=cfg();
   await setConfig(false);
   const removed=cfg(),expected=structuredClone(changed);for(const n of tools){const arr=allowed(expected);arr.splice(arr.indexOf(n),1)}assert.deepEqual(removed,expected);assert.deepEqual(allowed(removed),['web_search','web_fetch']);
   assert.equal(removed.description,'Changed user setting while enabled');observations.surgicalRestore=true;
   await setConfig(false);assert.deepEqual(cfg(),removed);observations.disableIdempotent=true;
   await scriptedCase(chat,fresh,source,'retained-live-chat-after-restore',true);
   const after=await make(chat);await setReceiver(after,true);await scriptedCase(chat,after,source,'new-chat-after-removal',false,true);
   // An operator already allowed one of our names before the plugin enable.
   // On restore only the plugin-managed addition may be removed.
   await edit(c=>{allowed(c).push(tools[0]);return c});const preexisting=cfg();
   const managed=await setConfig(true);assert.deepEqual(managed.owned,[tools[1]]);await checkEnabled();await setConfig(false);
   assert.deepEqual(cfg(),preexisting);observations.preexistingPreserved=true;
   await edit(c=>{const a=allowed(c);a.splice(a.indexOf(tools[0]),1);return c});assert.deepEqual(cfg(),removed);
   await setConfig(true);await checkEnabled();writeFileSync(savedPath,JSON.stringify({...checkpoint,enabled:cfg(),removed}));const memoryRow=ctx.configEditor.entries().find(e=>e.options.id==='vox-memory-local');assert.ok(memoryRow);await ctx.configEditor.remove(memoryRow);
  }else if(phase==='unloaded'){
   assert.deepEqual(cfg(),checkpoint.enabled);await reopen(old);await scriptedCase(chat,old,source,'chat-memory-plugin-absent',false,false,false,true);
   const freshWithoutPlugin=await make(chat);await scriptedCase(chat,freshWithoutPlugin,source,'new-chat-memory-plugin-absent',false);observations.allowStillConfigured=allowed(cfg());assert.equal(ctx.configEditor.entries().some(e=>e.options.id==='vox-memory-local'),false);await ctx.configEditor.insert({id:'vox-memory-local',name:new URL('../../packages/dsh-memory/index.js',import.meta.url).href,config:{}});
  }else if(phase==='cleanup'){
   assert.deepEqual(cfg(),checkpoint.enabled);const ownershipBefore=await status();assert.deepEqual(new Set(ownershipBefore.owned),new Set(tools));assert.equal((await rpcResult('action',{type:'wipe',scope:'personal',confirmText:'DELETE'})).ok,false);await action('wipe',{scope:'personal',scopeContract:6,confirmText:'DELETE'});const ownershipAfter=await status();assert.deepEqual(ownershipAfter.owned,ownershipBefore.owned);assert.equal(ownershipAfter.revision,ownershipBefore.revision);assert.deepEqual(cfg(),checkpoint.enabled);const postWipe=await rpc('state');assert.ok(!postWipe.records.some(r=>r.scope==='personal'));assert.ok(!postWipe.records.some(r=>r.id==='mem_fixture_v4'));observations.memoryWipePreservesConfigOwnership=true;await action('add',{scope:'personal',kind:'fact',text:memoryText});await setConfig(false);assert.deepEqual(cfg(),checkpoint.removed);const next=await make(chat);await setReceiver(next,true);await scriptedCase(chat,next,source,'final-cleanup-chat',false,true);
  }else if(phase==='home-refusal'||phase==='launch-refusal'){
   const before=cfg();const file=ctx.configEditor.documentPath,profileBefore=readFileSync(file,'utf8');const s=await status();
   assert.equal(s.available,false);assert.equal(s.canEnable,false);const response=await requestConfigure(true,s.revision);assert.ok(!response.ok,'non-profile setting unexpectedly writable');
   assert.deepEqual(cfg(),before);assert.equal(readFileSync(file,'utf8'),profileBefore);observations.refusal={phase,status:s,result:response};
  }
  const failed=caseEvidence.filter(c=>!c.passed).map(c=>({label:c.label,advertised:c.advertised,providerResults:c.providerResults,nativeToolEvents:c.nativeToolEvents}));
  return {passed:failed.length===0,phase,realAdapter:'RC.5 DeepSeek Messages',localHttpPosts:posts,cases:caseEvidence.map(({label,activeNames,advertised,nativeToolEvents,passed,forgedCurrentRegistryAbsent,forgedErrors})=>({label,activeNames,advertised,nativeToolEvents,passed,forgedCurrentRegistryAbsent,forgedErrors})),observations,failed};
 }
 const timer=setTimeout(async()=>{try{writeFileSync(join(home,phase+'.json'),JSON.stringify(await run()))}catch(e){writeFileSync(join(home,phase+'.json'),JSON.stringify({error:String(e.stack??e)}))}finally{server.closeAllConnections();server.close()}},950);
 ctx.effect(()=>()=>clearTimeout(timer));
}
