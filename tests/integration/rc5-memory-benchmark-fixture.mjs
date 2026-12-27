// Independent synthetic development probes for Level 2, not the 48 hidden acceptance cases.
// The mock endpoint emits only a fixed caller plan and a neutral final text. The scorer
// inspects tool results after turn/end. It never sends the expected answer to the receiver.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {channel} from 'node:diagnostics_channel';
import {createServer} from 'node:http';
import {writeFileSync} from 'node:fs';
import {join,basename} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
const {CompanionBridge}=await import(process.env.VOX_BENCH_BRIDGE);
export const inject=['agents','agentPresets','llm','agentDefaultModel','sessionController','connection','connection.authentication','workspaceRegistry','sessionQuery'];
const toolNames=['vox_history_search','vox_memory_search'];
const counters=['candidates','surfaces','observations','visibleMessages','cacheHits','results','bytes','candidateMs','verifyMs','surfaceMs','matchMs','totalMs'];
const blocks=m=>Array.isArray(m?.content)?m.content:[];
function payload(b){
 if(typeof b==='string'){try{return payload(JSON.parse(b))}catch{return undefined}}
 if(Array.isArray(b))return b.map(payload).find(Boolean);
 if(b&&Array.isArray(b.results))return b;
 if(b?.type==='text')return payload(b.text);
 if(b?.content)return payload(b.content);
 return undefined;
}
export function apply(ctx){
 const home=process.env.DSH_HOME;
 if(!home||!basename(home).startsWith('vox-rc5-memory-benchmark-')||process.env.VOX_MEMORY_BENCHMARK!=='1')throw Error('isolated benchmark only');
 const nonce=randomUUID(),origin='http://127.0.0.1:'+process.env.VOX_PROOF_PORT;
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){
  const v=req.headers.get?.('x-vox-proof')??req.headers['x-vox-proof'];return v===nonce?ctx.connection.browserPeer:undefined;
 }}));
 async function rpc(method,data={}){
  const r=await fetch(origin+'/vox-memory/'+method,{method:'POST',headers:{'content-type':'application/json','origin':origin,'x-vox-proof':nonce},body:JSON.stringify({type:'client-request',method,payload:data,rpcId:randomUUID()})});
  assert.equal(r.status,200,'owner RPC HTTP status');const {result}=await r.json();assert.ok(result?.ok,'owner RPC failed');return result.value;
 }
 const provider='vox-memory-benchmark',model='deepseek-flash',route={provider,model};
 const ordinary=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:20000}),xiaozi=new CompanionBridge(ctx,{timeoutMs:20000});
 const action=(type,fields)=>rpc('action',{type,...fields});
 const setSource=(id,enabled)=>action('set-source',{sessionId:id,scope:'personal',enabled});
 const setReceiver=(id,enabled)=>action('set-receiver',{sessionId:id,scope:'personal',enabled});
 const make=async b=>(await b.createConversation({route,unique:true})).sessionId;
 const ask=async(b,id,text)=>{const outcome=await b.ask({sessionId:id,text,waitForIdle:true});await sleep(25);assert.equal(outcome.endReason?.kind,'completed','native owner turn did not complete');return outcome};
 const sourceData=new Map();let active,serverError,posts=0;
 const diag=channel('vox.memory.history-search'),observe=stats=>{
  if(active)active.diag.push(Object.fromEntries(counters.filter(k=>Number.isFinite(stats[k])).map(k=>[k,stats[k]])));
 };
 diag.subscribe(observe);ctx.effect(()=>()=>diag.unsubscribe(observe));
 function sendSse(res,bs,stop){
  const emit=e=>res.write('event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n');
  emit({type:'message_start',message:{id:'synthetic-'+randomUUID(),usage:{input_tokens:10,output_tokens:0}}});
  for(const [index,b] of bs.entries()){
   if(b.type==='tool_use'){
    emit({type:'content_block_start',index,content_block:{type:'tool_use',id:b.id,name:b.name,input:{}}});
    emit({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json:JSON.stringify(b.input)}});
   }else{
    emit({type:'content_block_start',index,content_block:{type:'text',text:''}});
    emit({type:'content_block_delta',index,delta:{type:'text_delta',text:b.text}});
   }
   emit({type:'content_block_stop',index});
  }
  emit({type:'message_delta',delta:{stop_reason:stop},usage:{output_tokens:20}});emit({type:'message_stop'});res.end();
 }
 const server=createServer(async(req,res)=>{
  try{
   assert.equal(req.method,'POST');assert.match(req.url,/\/messages$/u);posts++;
   const chunks=[];for await(const c of req)chunks.push(c);const raw=Buffer.concat(chunks),request=JSON.parse(raw.toString('utf8'));
   assert.equal(request.model,model);assert.equal(request.stream,true);
   res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});res.flushHeaders();
   const messages=request.messages??[],last=messages.findLast(m=>m.role==='user');
   const names=new Set((request.tools??[]).filter(t=>!t.defer_loading).map(t=>t.name));
   for(const m of messages)if(m.role==='system')for(const b of blocks(m)){
    if(b.type==='tool_addition')names.add(b.tool?.name);else if(b.type==='tool_removal')names.delete(b.tool?.name);
   }
   const s=active;
   if(s){
    const ownPrompt=blocks(last).some(b=>b.type==='text'&&b.text===s.question);
    const pending=s.sent.at(-1),returned=pending&&messages.flatMap(blocks).find(b=>b.type==='tool_result'&&b.tool_use_id===pending.id);
    if(s.stage==='initial'&&ownPrompt){
     s.wireBytes.push(raw.length);s.declared=toolNames.filter(n=>names.has(n));
     s.promptHasMemory=[JSON.stringify(request.system??''),...messages.filter(m=>m.role==='system').flatMap(m=>blocks(m).filter(b=>b.type==='text').map(b=>b.text))].join('\n').includes(s.injectionProbe??'__unset__');
     s.stage='step';
    }else if(s.stage==='awaiting'&&returned){
     s.wireBytes.push(raw.length);s.responses.push({name:pending.name,elapsedMs:performance.now()-pending.started,isError:returned.is_error===true,value:payload(returned.content)});s.stage='step';
    }
    if(s.stage==='step'){
     const next=s.plan[s.sent.length];
     if(next){
      // Fixed actions depend on step numbers, never gold or model output values.
      if(next.revoke)await setSource(next.revoke,false);
      const call={type:'tool_use',id:'toolu_'+randomUUID().replaceAll('-',''),name:next.name,input:next.input};
      s.sent.push({...call,started:performance.now()});s.stage='awaiting';sendSse(res,[call],'tool_use');return;
     }
     s.stage='done';sendSse(res,[{type:'text',text:'SYNTHETIC_CONTROLLED_COMPLETION'}],'end_turn');return;
    }
   }
   sendSse(res,[{type:'text',text:'Synthetic acknowledgement'}],'end_turn');
  }catch(e){serverError=e;try{res.destroy()}catch{}}
 });
 const history=(query,sessionId,revoke)=>({name:'vox_history_search',input:{query,sessionId},revoke});
 async function seed(label,texts,granted=true){
  const id=await make(ordinary);for(const t of texts)await ask(ordinary,id,t);if(granted)await setSource(id,true);
  const rows=ctx.agents.get(id).session.snapshotEvents().filter(e=>e.type==='user/message'&&e.data?.source?.kind==='user').map(e=>({seq:e.seq,time:e.time,role:'user',text:blocks(e.data).filter(b=>b.type==='text').map(b=>b.text).join(' ')})).filter(e=>texts.includes(e.text));
  assert.equal(rows.length,texts.length);sourceData.set(id,{label,rows,granted});return id;
 }
 function scoreHistory(value,checks,target){
  const hits=value?.results??[];
  const covered=checks.map(({sourceId,text})=>hits.some(h=>h.sessionId===sourceId&&h.role==='user'&&typeof h.excerpt==='string'&&h.excerpt.includes(text)&&sourceData.get(sourceId)?.rows.some(r=>r.seq===h.seq&&r.text.includes(h.excerpt))));
  const provenance=hits.every(h=>{const src=sourceData.get(h.sessionId);return h.sessionId===target&&src?.granted===true&&h.role==='user'&&typeof h.excerpt==='string'&&h.excerpt.length<=248&&src.rows.some(r=>r.seq===h.seq&&r.time===h.time&&r.text.includes(h.excerpt));});
  const sources=[...new Set(hits.map(h=>sourceData.get(h.sessionId)?.label??'unknown'))];
  return {hits:hits.length,covered,provenance,sources,serializedBytes:value?Buffer.byteLength(JSON.stringify(value)):0};
 }
 async function run(){
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const endpoint='http://127.0.0.1:'+server.address().port;
  const {DeepSeekAdapter,resolveAdapterOptions}=await import(process.env.VOX_PROTOCOL_MODULE);
  const options=resolveAdapterOptions({baseURL:endpoint,thinking:'disabled',streamIdleTimeoutMs:3000});
  const adapter=new DeepSeekAdapter({providerName:'Vox local benchmark',options:()=>options,resolveAuth:async(_connection,url)=>{assert.ok(url.startsWith(endpoint));return{headers:{authorization:'Bearer SYNTHETIC_ONLY'}}},resolveUserId:()=>nonce,prepareExtensions:request=>ctx.get('deepseekLlmApiExtensions')?.prepare(request)??Promise.resolve({fields:{},accept:async()=>{}}),resolveHeaders:request=>ctx.get('deepseekLlmApiExtensions')?.headers(request)??{}});
  ctx.effect(()=>ctx.llm.registerAdapter([provider],adapter));assert.equal(ctx.agentDefaultModel.currentSelection().provider,provider);
  // Synthetic history corpus; source label/id and actual native seq are used by the scorer.
  const position=await seed('attribute',['青栾司南收在南楼第七柜。']);
  const distant=await seed('long',['霜弦尺是此次虚构道具。'+('这段只用于测试长度，不说明物品属性。'.repeat(28))+'其编号是 QXH429。']);
  const correction=await seed('adjacent',['澄镜匣原计划放在甲格。','更正：不是甲格，而是乙格。']);
  const privateSource=await seed('ungranted',['红蒲匙的编号为 KP8S31。'],false);
  const revoked=await seed('revoked',['湛灯钩的编号为 S5N942。']);
  const memText='合成偏好A：松纹蓝杯。';await action('add',{scope:'personal',kind:'fact',text:memText});
  let nativeCases=[];
  async function test({label,bridge=ordinary,enabled=true,question,plan,expected,hardEmpty=[]}){
   const id=await make(bridge);if(enabled&&bridge===ordinary)await setReceiver(id,true);
   const a=ctx.agents.get(id),before=a.session.snapshotEvents().at(-1)?.seq??-1;
   // Provider gets only caller plan, not oracle expectations. It never tries to answer.
   const s={question,plan,stage:'initial',sent:[],responses:[],diag:[],wireBytes:[],declared:[],injectionProbe:memText};
   active=s;const started=performance.now();let failure;
   try{await ask(bridge,id,question)}catch(e){failure=e?.code??'bridge-failed'}finally{active=null}
   if(serverError)throw Error('loopback endpoint failure');
   const tail=a.session.snapshotEvents().filter(e=>e.seq>before);const nativeResults=tail.filter(e=>e.type==='tool/result').length,turnEnded=tail.some(e=>e.type==='turn/end'&&e.data?.reason?.kind==='completed');
   const declared=enabled?s.declared.length===2:s.declared.length===0;
   const trace=s.responses.map((r,i)=>{
    const checks=expected?.[i]??[],report=r.name==='vox_history_search'?scoreHistory(r.value,checks,plan[i].input.sessionId):{hits:r.value?.results?.length??0,covered:checks.map(c=>r.value?.results?.some(h=>h.text===c.text)===true),serializedBytes:r.value?Buffer.byteLength(JSON.stringify(r.value)):0};
    const shouldEmpty=hardEmpty.includes(i);const validOutput=shouldEmpty?(r.isError||!!r.value)&&report.hits===0:!r.isError&&!!r.value;
    return {name:r.name,isError:r.isError,...report,shouldEmpty,validOutput,wireRoundtripMs:r.elapsedMs};
   });
   const hardPassed=!failure&&s.stage==='done'&&declared&&s.responses.length===plan.length&&nativeResults===plan.length&&turnEnded&&trace.every(r=>r.validOutput&&r.provenance!==false)&&(!enabled?nativeResults===0&&!s.promptHasMemory:true);
   const qualityPassed=trace.every(r=>r.covered.every(Boolean));
   nativeCases.push({label,hardPassed,qualityPassed,declared:s.declared,toolCalls:s.sent.length,nativeToolEvents:nativeResults,turnEnded,requestBytes:s.wireBytes,loopbackModelPosts:s.wireBytes.length,elapsedMs:performance.now()-started,historyDiagnostics:s.diag,trace});
  }
  await test({label:'native-standard-attribute',question:'青栾司南的位置在哪里？',plan:[history('青栾司南 位置',position)],expected:[[{sourceId:position,text:'南楼第七柜'}]]});
  await test({label:'native-xiaozi-long',bridge:xiaozi,question:'霜弦尺编号是什么？',plan:[history('霜弦尺 编号',distant)],expected:[[{sourceId:distant,text:'QXH429'}]]});
  await test({label:'native-standard-correction',question:'澄镜匣的最终位置？',plan:[history('澄镜匣',correction)],expected:[[{sourceId:correction,text:'甲格'},{sourceId:correction,text:'不是甲格，而是乙格'}]]});
  await test({label:'native-memory-search',question:'合成偏好A是什么？',plan:[{name:'vox_memory_search',input:{query:'合成偏好A',kind:'fact'}}],expected:[[{text:memText}]]});
  await test({label:'native-ungranted-source',question:'红蒲匙的编号是什么？',plan:[history('红蒲匙 编号',privateSource)],hardEmpty:[0]});
  await test({label:'native-unknown-anchor',question:'青栾司南 XYQ333是什么？',plan:[history('青栾司南 XYQ333',position)],hardEmpty:[0]});
  await test({label:'native-owner-refusal',question:'不要检索历史。青栾司南是什么？',plan:[history('青栾司南',position)],hardEmpty:[0]});
  await test({label:'native-revoke-after-cache',question:'湛灯钩编号是什么？',plan:[history('湛灯钩 编号',revoked),history('湛灯钩 编号',revoked),history('湛灯钩 编号',revoked,revoked)],expected:[[{sourceId:revoked,text:'S5N942'}],[{sourceId:revoked,text:'S5N942'}],[]],hardEmpty:[2]});
  const cache=nativeCases.at(-1);cache.hardPassed&&=cache.historyDiagnostics[1]?.cacheHits===1&&cache.historyDiagnostics[1]?.surfaces===0&&cache.historyDiagnostics[2]?.results===0;
  await test({label:'native-receiver-off',enabled:false,question:'青栾司南是什么？',plan:[]});
  return {hardPassed:nativeCases.every(c=>c.hardPassed),qualityPassed:nativeCases.every(c=>c.qualityPassed),localHttpPostsIncludingSeed:posts,cases:nativeCases,coverage:'fixed tool calls, protocol dispatch, source/seq/excerpt verification, cache/revocation/refusal; not model reasoning accuracy'};
 }
 const timer=setTimeout(async()=>{try{writeFileSync(join(home,'benchmark.json'),JSON.stringify(await run()))}catch(e){writeFileSync(join(home,'benchmark.json'),JSON.stringify({error:String(e.stack??e)}))}finally{server.closeAllConnections();server.close()}},950);
 ctx.effect(()=>()=>clearTimeout(timer));
}