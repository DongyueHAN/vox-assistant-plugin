import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync,readFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import {createServer} from 'node:http';
import {setTimeout as sleep} from 'node:timers/promises';
import {memoryDomainSpec} from '../../packages/dsh-memory/src/dsh/schema.js';
export const inject=['storageDomain','llm','agentDefaultModel','connection','connection.authentication'];
export function apply(ctx){
 const home=process.env.DSH_HOME,phase=process.env.VOX_PROOF_PHASE;
 if(!home||!basename(home).startsWith('vox-rc5-organize-proof-')||process.env.VOX_ORGANIZE_PROOF!=='1')throw Error('isolated proof only');
 const nonce=randomUUID(),origin='http://127.0.0.1:'+process.env.VOX_PROOF_PORT;
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){
  const value=req.headers.get?.('x-vox-proof')??req.headers['x-vox-proof'];
  return value===nonce?ctx.connection.browserPeer:undefined;
 }}));
 async function rpc(method,payload={},signal){
  const r=await fetch(origin+'/vox-memory/'+method,{method:'POST',headers:{'content-type':'application/json','origin':origin,'x-vox-proof':nonce},signal,body:JSON.stringify({type:'client-request',method,payload,rpcId:randomUUID()})});
  assert.equal(r.status,200);return (await r.json()).result;
 }
 async function ok(method,payload={}){const result=await rpc(method,payload);assert.ok(result?.ok,JSON.stringify(result));return result.value}
 const metadata=join(home,'proof-run-ids.json'),scope='personal',provider='vox-protocol-proof',model='deepseek-flash';
 const status=async id=>(await ok('organization-status',{scope,requestId:id})).runs[0];
 const waitStatus=async(id,phases)=>{for(let i=0;i<60;i++){const row=await status(id);if(row&&phases.includes(row.phase))return row;await sleep(40)}throw Error('Expected durable stage not observed: '+phases.join('/'))};
 let mode='success',calls=0,requests=[],release,serverError,arrived;
 const gate=()=>{let resolve;const wait=new Promise(ok=>resolve=ok);return{wait,resolve}};
 const ref=r=>({id:r.id,revision:r.revision});
 function sse(res,plan,stop='end_turn'){
  const emit=event=>res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n');
  emit({type:'message_start',message:{id:'synthetic',usage:{input_tokens:10,output_tokens:0}}});
  // Deliberately include a reasoning block despite requested thinking=off,
  // to prove the actual adapter translates it separately from visible text.
  emit({type:'content_block_start',index:0,content_block:{type:'thinking',thinking:''}});
  emit({type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:'SYNTHETIC_REASONING_NOT_JSON'}});
  emit({type:'content_block_stop',index:0});
  emit({type:'content_block_start',index:1,content_block:{type:'text',text:''}});
  const body=typeof plan==='string'?plan:'```json\n'+JSON.stringify(plan)+'\n```';
  emit({type:'content_block_delta',index:1,delta:{type:'text_delta',text:body.slice(0,Math.floor(body.length/2))}});
  emit({type:'content_block_delta',index:1,delta:{type:'text_delta',text:body.slice(Math.floor(body.length/2))}});
  emit({type:'content_block_stop',index:1});
  emit({type:'message_delta',delta:{stop_reason:stop},usage:{output_tokens:20}});emit({type:'message_stop'});res.end();
 }
 const server=createServer(async(req,res)=>{
  try{
   assert.equal(req.method,'POST');assert.match(req.url,/\/messages$/u);calls++;
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const request=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   assert.equal(request.model,model);assert.equal(request.thinking.type,'disabled');assert.equal(request.tools,undefined);
   assert.equal(request.stream,true);assert.equal(request.messages.length,1);assert.equal(request.messages[0].role,'user');
   const data=JSON.parse(request.messages[0].content[0].text);
   requests.push({thinking:request.thinking.type,onlyScopedData:data.every(r=>Object.keys(r).sort().join(',')==='id,kind,revision,text,validFrom'),hasSource:JSON.stringify(request.messages).includes('source.quote'),aliases:data.every((r,i)=>r.id==='r'+(i+1))});
   arrived?.resolve();
   if(mode==='provider'){res.writeHead(429,{'content-type':'application/json'});res.end(JSON.stringify({type:'error',error:{type:'rate_limit_error',message:'SYNTHETIC_RAW_PROVIDER_SECRET'}}));return}
   res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});res.flushHeaders();
   if(mode==='timeout'||mode==='cancel')return; // adapter idle watchdog / RPC abort own socket
   if(mode==='success'){
    await release.wait;
    const get=t=>data.filter(r=>r.text===t).map(ref);
    const [a,a2]=get('合成项目编号是ALPHA-100'),[b,b2]=get('合成项目编号是BETA-200'),[c]=get('合成项目编号是GAMMA-300'),[qualified]=get('本次部署合成项目编号是GAMMA-300');
    const [tea]=get('我喜欢无糖茶'),[preference]=get('我偏好无糖茶');
    const conflict=refs=>({refs,reason:'SYNTHETIC_FREE_TEXT_CONFLICT'});
    sse(res,{operations:[{op:'merge',keep:a2,remove:[a]},{op:'merge',keep:tea,remove:[preference]}],
      unresolved:[conflict([a2,b,c,a2]),conflict([a,b2,c]),conflict([a,a2]),conflict([c,qualified])]});
   }else if(mode==='unsafe-merge'){
    const a=data.find(r=>r.text==='合成项目编号是ALPHA-100'),b=data.find(r=>r.text==='合成项目编号是BETA-200');
    sse(res,{operations:[{op:'merge',keep:ref(a),remove:[ref(b)]}],unresolved:[]});
   }else if(mode==='bad')sse(res,'invalid plan: {}');
   else if(mode==='nested')sse(res,{plan:{operations:[],unresolved:[]}});
   else if(mode==='unknown')sse(res,{operations:[{op:'merge',keep:{id:'r999',revision:1},remove:[ref(data[0])]}],unresolved:[]});
   else if(mode==='stale')sse(res,{operations:[],unresolved:[{refs:[ref(data[0]),{id:data[1].id,revision:data[1].revision+1}],reason:'old revision'}]});
   else if(mode==='overlap')sse(res,{operations:[{op:'merge',keep:ref(data[0]),remove:[ref(data[1])]},{op:'merge',keep:ref(data[0]),remove:[ref(data[2])]}],unresolved:[]});
   else if(mode==='evidence')sse(res,{operations:[{op:'correct',target:ref(data[0]),evidence:ref(data[1]),text:'SYNTHETIC_UNSUPPORTED_CONTENT'}],unresolved:[]});
   else if(mode==='operation')sse(res,{operations:[{op:'write',path:'SYNTHETIC_DISALLOWED_PATH'}],unresolved:[]});
   else if(mode==='truncated')sse(res,{operations:[],unresolved:[]},'max_tokens');
   else sse(res,{operations:[],unresolved:[]});
  }catch(e){serverError=e;try{res.destroy()}catch{}}
 });
 async function run(){
  if(phase==='seed-v2'){
   const {runs,maintenance,grants,receivers,listenerprefs,chattoolconfig,couplings,scopeupgrade,...rest}=memoryDomainSpec.tables;
   // Actual v2 domain: no independent receiver/preferences tables and only
   // the original five fields on history grants (no v4 mode or enable flag).
   const oldGrant=grants.valueSchema.pick({scope:true,sourceId:true,workspace:true,cwd:true,grantedAt:true}).strict();
   const legacySpec={...memoryDomainSpec,version:2,compatibleVersions:[1],tables:{...rest,grants:{valueSchema:oldGrant},runs:{valueSchema:runs.valueSchema.options[1]},maintenance:{valueSchema:maintenance.valueSchema.omit({receipt:true})}}};
   const domain=await ctx.storageDomain.open(legacySpec);const legacy=randomUUID();
   await domain.table('runs').put(legacy,{scope,startedAt:1});await domain.close();
   writeFileSync(metadata,JSON.stringify({legacy}));
   return {passed:true,phase,legacyVersion:2};
  }
  const saved=JSON.parse(readFileSync(metadata,'utf8'));
  const legacy=await status(saved.legacy);assert.equal(legacy.phase,'unknown');assert.equal(legacy.code,'LEGACY_UNKNOWN');assert.equal(legacy.dispatch,'unknown');
  if(phase==='restart'){
   for(const [id,code] of saved.outcomes){const row=await status(id);assert.equal(row.code,code);assert.ok(['succeeded','failed','unknown','interrupted'].includes(row.phase))}
   const was=await status(saved.success);assert.equal(was.changed,6);assert.equal(was.unresolved.length,2);
   assert.equal((await ok('state')).records.length,5);
   const recent=await ok('organization-status',{scope});
   assert.equal(recent.active,false);assert.equal(recent.activeRequestId,null);assert.equal(recent.runs.length,10);
   assert.ok(recent.runs.every(r=>r.scope===scope&&r.phase==='failed'));assert.deepEqual(recent.attention,[]);
   assert.deepEqual((await ok('organization-status',{scope,requestId:saved.legacy})).attention,[]);
   const duplicate=await rpc('action',{type:'organize',manual:true,scope,scopeContract:6,provider,model,requestId:saved.success});assert.equal(duplicate.error.code,'ALREADY_REQUESTED');
   return {passed:true,phase,ledgerSurvived:true,recentHistoryNotActive:true,legacyStillUnknown:true,duplicateNoDispatch:calls===0,activeRecords:5};
  }
  // The same actual DeepSeek Messages adapter used by the account provider,
  // but with a synthetic route, synthetic auth and a loopback-only endpoint.
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const endpoint='http://127.0.0.1:'+server.address().port;
  const {DeepSeekAdapter,resolveAdapterOptions}=await import(process.env.VOX_PROTOCOL_MODULE);
  const options=resolveAdapterOptions({baseURL:endpoint,thinking:'enabled',reasoningEffort:'high',streamIdleTimeoutMs:1800});
  const adapter=new DeepSeekAdapter({providerName:'Vox protocol fixture',options:()=>options,
   resolveAuth:async(_connection,url)=>{assert.ok(url.startsWith(endpoint));return{headers:{authorization:'Bearer SYNTHETIC_ONLY'}}},
   resolveUserId:()=>nonce,prepareExtensions:request=>ctx.get('deepseekLlmApiExtensions')?.prepare(request)??Promise.resolve({fields:{},accept:async()=>{}}),
   resolveHeaders:request=>ctx.get('deepseekLlmApiExtensions')?.headers(request)??{}});
  const prepare=adapter.prepareCall.bind(adapter);
  adapter.prepareCall=async(...args)=>{
    const result=await prepare(...args);
    return {...result,async *stream(options){try{yield*result.stream(options)}catch(e){serverError=e;throw e}}};
  };
  ctx.effect(()=>ctx.llm.registerAdapter([provider],adapter));
  assert.equal(ctx.agentDefaultModel.currentSelection().provider,provider);
  for(const text of ['合成项目编号是ALPHA-100','合成项目编号是ALPHA-100','合成项目编号是BETA-200','合成项目编号是BETA-200','合成项目编号是GAMMA-300','本次部署合成项目编号是GAMMA-300','我喜欢无糖茶','我偏好无糖茶'])
   await ok('action',{type:'add',scope,kind:'fact',text});
  const payload=()=>({type:'organize',manual:true,scope,scopeContract:6,provider,model,requestId:randomUUID()});
  const staleClient=payload();delete staleClient.scopeContract;
  const rejected=await rpc('action',staleClient);assert.equal(rejected.ok,false);assert.equal(calls,0,'a stale pre-merge client must not submit expanded memory to the model');
  release=gate();arrived=gate();const p=payload(),run=rpc('action',p);
  await Promise.race([arrived.wait,run.then(r=>{throw Error('Request settled before reaching the local protocol peer: '+JSON.stringify(r)+'; synthetic adapter diagnostic: '+String(serverError?.code??'')+' '+String(serverError?.message??'')+' cause '+String(serverError?.cause?.message??''))}),sleep(8000).then(()=>{throw Error('No local protocol request arrived')})]);const active=await waitStatus(p.requestId,['calling']);assert.equal(active.dispatch,'attempted');
  const live=await ok('organization-status',{scope});assert.equal(live.active,true);assert.equal(live.activeRequestId,p.requestId);
  assert.equal(live.runs.find(r=>r.requestId===p.requestId).phase,'calling');assert.deepEqual(live.attention,[]);
  const blocked=await rpc('action',payload());assert.equal(blocked.error.code,'ALREADY_REQUESTED');assert.equal(calls,1);release.resolve();
  const done=await run;assert.ok(done.ok,JSON.stringify(done));assert.equal(done.value.changed,6);assert.equal(done.value.unresolved.length,2);assert.equal((await status(p.requestId)).phase,'succeeded');
  const state=await ok('state'),activeIds=new Set(state.records.map(r=>r.id));assert.equal(activeIds.size,5);
  assert.ok(done.value.unresolved.every(c=>c.ids.every(id=>activeIds.has(id)&&!/^r[0-9]+$/u.test(id))));
  assert.equal(done.value.unresolved[0].ids.length,3);assert.equal(done.value.unresolved[1].ids.length,2);
  assert.ok(state.inactive.length===3&&state.inactive.every(r=>r.revision===2));
  const outcome=[[p.requestId,null]],before=JSON.stringify(state.records);
  mode='unsafe-merge';const unsafe=payload(),unsafeAnswer=await rpc('action',unsafe);
  assert.ok(unsafeAnswer.ok);assert.equal(unsafeAnswer.value.changed,0);assert.equal(unsafeAnswer.value.unresolved.length,1);
  assert.equal(JSON.stringify((await ok('state')).records),before);outcome.push([unsafe.requestId,null]);
  for(const [next,expected] of [['bad','JSON_PARSE'],['nested','PLAN_SHAPE'],['unknown','PLAN_REFERENCE'],['stale','PLAN_REFERENCE'],['overlap','PLAN_OVERLAP'],['evidence','PLAN_EVIDENCE'],['operation','PLAN_OPERATION'],['truncated','MAX_TOKENS'],['timeout','TIMEOUT'],['provider','RATE_LIMITED']]){
   mode=next;const request=payload(),count=calls;
   const result=await rpc('action',request);assert.equal(result.ok,false,JSON.stringify(result));assert.equal(calls,count+1);
   const durable=await status(request.requestId);assert.equal(durable.phase,'failed');
   if(expected)assert.equal(durable.code,expected);
   assert.equal(durable.code,result.error.code);assert.doesNotMatch(JSON.stringify(durable),/SYNTHETIC_RAW_PROVIDER_SECRET|SYNTHETIC_REASONING_NOT_JSON|SYNTHETIC_UNSUPPORTED_CONTENT|SYNTHETIC_DISALLOWED_PATH/);
   outcome.push([request.requestId,durable.code]);
   assert.equal(JSON.stringify((await ok('state')).records),before);
  }
  mode='cancel';arrived=gate();const cancelled=payload(),controller=new AbortController();
  const abandoned=rpc('action',cancelled,controller.signal).catch(()=>null);await Promise.race([arrived.wait,sleep(6000).then(()=>{throw Error('Cancel request never reached local protocol peer')})]);controller.abort();await abandoned;
  const cancellation=await waitStatus(cancelled.requestId,['failed']);assert.equal(cancellation.code,'REQUEST_CANCELLED');
  outcome.push([cancelled.requestId,cancellation.code]);
  assert.equal(JSON.stringify((await ok('state')).records),before);
  const duplicate=await rpc('action',p);assert.equal(duplicate.error.code,'ALREADY_REQUESTED');
  assert.equal(calls,13);assert.ok(requests.every(r=>r.onlyScopedData&&r.aliases&&!r.hasSource&&r.thinking==='disabled'));if(serverError instanceof assert.AssertionError)throw serverError;
  writeFileSync(metadata,JSON.stringify({...saved,success:p.requestId,outcomes:outcome}));
  return {passed:true,phase,realAdapter:'RC.5 DeepSeek Messages',localHttpPosts:calls,thinkingDisabled:true,fencedJsonAccepted:true,changed:6,unresolved:2,activeRecords:5,mixedConflictRepresentativeMapped:true,shortSnapshotAliases:true,unsafeMergeKeptUnresolved:true,preciseValidationDiagnostics:true,badAndTruncatedRejected:true,idleTimeoutAndRpcCancel:true,providerFailureCode:outcome.at(-2)[1],duplicateBlocked:true,rawProviderContentNotStored:true};
 }
 const timer=setTimeout(async()=>{try{writeFileSync(join(home,phase+'.json'),JSON.stringify(await run()))}catch(e){writeFileSync(join(home,phase+'.json'),JSON.stringify({error:String(e.stack??e)}))}finally{server.closeAllConnections();server.close()}},950);
 ctx.effect(()=>()=>clearTimeout(timer));
}
