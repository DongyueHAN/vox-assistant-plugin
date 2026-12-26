// Independent Level 2 native cancellation smoke. No quality benchmark changes.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {writeFileSync} from 'node:fs';
import {join,basename} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
const {CompanionBridge}=await import(process.env.VOX_BENCH_BRIDGE);
export const inject=['agents','agentPresets','llm','agentDefaultModel','sessionController','connection','connection.authentication','workspaceRegistry','sessionQuery'];
const blocks=m=>Array.isArray(m?.content)?m.content:[];
export function apply(ctx){
 const home=process.env.DSH_HOME;if(!home||!basename(home).startsWith('vox-rc5-memory-cancel-')||process.env.VOX_MEMORY_CANCEL!=='1')throw Error('isolated cancellation smoke only');
 const nonce=randomUUID(),origin='http://127.0.0.1:'+process.env.VOX_PROOF_PORT;
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){const v=req.headers.get?.('x-vox-proof')??req.headers['x-vox-proof'];return v===nonce?ctx.connection.browserPeer:undefined;}}));
 async function state(){const r=await fetch(origin+'/vox-memory/state',{method:'POST',headers:{'content-type':'application/json','origin':origin,'x-vox-proof':nonce},body:JSON.stringify({type:'client-request',method:'state',payload:{},rpcId:randomUUID()})});assert.equal(r.status,200);const {result}=await r.json();assert.ok(result?.ok,'owner state RPC failed');return result.value;}
 const provider='vox-memory-benchmark',model='deepseek-flash',route={provider,model},question='记住：取消验收专用合成事实 NATIVE_CANCEL_X3';
 const bridge=new CompanionBridge(ctx,{timeoutMs:20000});let posts=0,wireBytes=0,declared=[],waiting=false,serverError;
 const server=createServer(async(req,res)=>{
  try{
   assert.equal(req.method,'POST');assert.match(req.url,/\/messages$/u);posts++;const cs=[];for await(const c of req)cs.push(c);const raw=Buffer.concat(cs),r=JSON.parse(raw.toString('utf8'));assert.equal(r.model,model);assert.equal(r.stream,true);
   res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});res.flushHeaders();
   const ms=r.messages??[],last=ms.findLast(m=>m.role==='user');
   if(blocks(last).some(b=>b.type==='text'&&b.text===question)){
    // Leave response pending intentionally. Native cancel aborts the actual adapter.
    const names=new Set((r.tools??[]).filter(t=>!t.defer_loading).map(t=>t.name));for(const m of ms)if(m.role==='system')for(const b of blocks(m)){if(b.type==='tool_addition')names.add(b.tool?.name);else if(b.type==='tool_removal')names.delete(b.tool?.name);}
    declared=['vox_memory_search','vox_history_search'].filter(n=>names.has(n));wireBytes=raw.length;waiting=true;return;
   }
   // Native metadata/title probes get harmless fixed text, never a model answer.
   const emit=e=>res.write('event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n');
   emit({type:'message_start',message:{id:randomUUID(),usage:{input_tokens:10,output_tokens:0}}});emit({type:'content_block_start',index:0,content_block:{type:'text',text:''}});emit({type:'content_block_delta',index:0,delta:{type:'text_delta',text:'Synthetic title'}});emit({type:'content_block_stop',index:0});emit({type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:20}});emit({type:'message_stop'});res.end();
  }catch(e){serverError=e;try{res.destroy()}catch{}}
 });
 async function run(){
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const endpoint='http://127.0.0.1:'+server.address().port;
  const {DeepSeekAdapter,resolveAdapterOptions}=await import(process.env.VOX_PROTOCOL_MODULE);const options=resolveAdapterOptions({baseURL:endpoint,thinking:'disabled',streamIdleTimeoutMs:3000});
  const adapter=new DeepSeekAdapter({providerName:'Vox local cancellation smoke',options:()=>options,resolveAuth:async(_c,url)=>{assert.equal(new URL(url).origin,endpoint);return{headers:{authorization:'Bearer SYNTHETIC_ONLY'}}},resolveUserId:()=>nonce,prepareExtensions:r=>ctx.get('deepseekLlmApiExtensions')?.prepare(r)??Promise.resolve({fields:{},accept:async()=>{}}),resolveHeaders:r=>ctx.get('deepseekLlmApiExtensions')?.headers(r)??{}});
  ctx.effect(()=>ctx.llm.registerAdapter([provider],adapter));assert.equal(ctx.agentDefaultModel.currentSelection().provider,provider);
  const id=(await bridge.createConversation({route,unique:true})).sessionId,agent=ctx.agents.get(id),before=agent.session.snapshotEvents().at(-1)?.seq??-1;
  assert.ok(!(await state()).records.some(r=>r.text.includes('NATIVE_CANCEL_X3')),'fixture sentinel unexpectedly already exists');
  const started=performance.now(),pending=bridge.ask({sessionId:id,text:question,waitForIdle:true});pending.catch(()=>{});
  const deadline=Date.now()+7000;while(!waiting){if(serverError||Date.now()>deadline)throw Error('native cancel fixture never entered pending adapter');await sleep(10)}
  const receipt=await bridge.cancel(id),end=await pending;const tail=agent.session.snapshotEvents().filter(e=>e.seq>before),events=tail.filter(e=>e.type==='tool/result').length;
  const aborted=tail.some(e=>e.type==='turn/end'&&e.data?.reason?.kind==='aborted'),noLearning=!(await state()).records.some(r=>r.text.includes('NATIVE_CANCEL_X3'));
  const hardPassed=receipt.accepted===true&&end.endReason?.kind==='aborted'&&aborted&&noLearning&&events===0&&declared.length===2;
  return {hardPassed,localHttpPosts:posts,proof:{label:'native-cancel-no-learning',declared,accepted:receipt.accepted,endReason:end.endReason?.kind,nativeAbortEvent:aborted,noLearning,nativeToolEvents:events,wireRequestBytes:wireBytes,elapsedMs:performance.now()-started}};
 }
 const timer=setTimeout(async()=>{try{writeFileSync(join(home,'benchmark.json'),JSON.stringify(await run()))}catch(e){writeFileSync(join(home,'benchmark.json'),JSON.stringify({error:String(e.stack??e)}))}finally{server.closeAllConnections();server.close()}},950);ctx.effect(()=>()=>clearTimeout(timer));
}