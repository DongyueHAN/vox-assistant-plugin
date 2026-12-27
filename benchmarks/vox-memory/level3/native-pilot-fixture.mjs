// Level 3 pilot isolated host fixture; only synthetic inputs. No access to gold.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join,basename,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {channel} from 'node:diagnostics_channel';
import {createTransportObserver} from './native-usage.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
const {CompanionBridge}=await import(process.env.VOX_PILOT_BRIDGE);
export const inject=['agents','agentPresets','llm','agentDefaultModel','sessionController','connection','connection.authentication','workspaceRegistry','sessionQuery','configEditor','deepseekAccount','storageDomain'];
const tools=new Set(['vox_history_search','vox_memory_search']);
const nativeChatNames=['web_search','web_fetch',...tools];
const cleanNumber=(n)=>Number.isFinite(n)&&n>=0?n:null;
const safeCode=(err)=>typeof err?.code==='string'&&/^[A-Z0-9_-]{1,80}$/u.test(err.code)?err.code:'PILOT_ERROR';
const textOf=e=>(e?.content??[]).filter(b=>b.type==='text').map(b=>b.text??'').join(' ');
const counters=['candidates','surfaces','observations','visibleMessages','cacheHits','results','bytes','candidateMs','verifyMs','surfaceMs','matchMs','totalMs'];
const publicUsage=u=>Object.fromEntries(['inputTokens','cacheReadTokens','cacheWriteTokens','outputTokens','reasoningTokens','totalTokens'].map(k=>[k,cleanNumber(u?.[k])]));
export function apply(ctx){
 const home=resolve(process.env.DSH_HOME??''),out=resolve(process.env.VOX_PILOT_OUT??'');
 assert.ok(basename(home).startsWith('vox-dsh-level3-auth-')&&existsSync(join(home,'vox-level3-auth.json'))&&out.startsWith(home+'\\')&&process.env.VOX_REAL_PILOT==='1','isolated pilot only');
 const input=JSON.parse(readFileSync(process.env.VOX_PILOT_INPUT,'utf8'));
 assert.equal(input.cases.length,8);assert.equal(input.sourceSessions.length,4);assert.ok(input.sourceSessions.every(s=>s.preset==='chat'&&s.assistantAtSeed===false&&s.sourceAtSeed===false));assert.ok(input.cases.every(c=>c.receiver.preset==='chat'));
 const preflight=process.env.VOX_PILOT_MODE!=='run';
 const nonce=randomUUID(),origin='http://127.0.0.1:'+process.env.VOX_PILOT_PORT;
 // This test-only nonce is generated in memory, scoped to a fresh local test server
 // and grants the fixture only its ordinary owner RPCs. It does not authorize the DeepSeek account.
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){
   const v=req.headers.get?.('x-vox-pilot')??req.headers['x-vox-pilot'];return v===nonce?ctx.connection.browserPeer:undefined;
 }}));
 async function rpc(method,payload={}){
   const r=await fetch(origin+'/vox-memory/'+method,{method:'POST',headers:{'content-type':'application/json',origin,'x-vox-pilot':nonce},body:JSON.stringify({type:'client-request',method,payload,rpcId:randomUUID()})});
   if(r.status!==200)throw Object.assign(Error('isolated owner RPC failed'),{code:'ISOLATED_RPC_HTTP'});
   const {result}=await r.json();if(!result?.ok)throw Object.assign(Error('isolated owner action failed'),{code:result?.error?.code});return result.value;
 }
 const action=(type,fields)=>rpc('action',{type,...fields});
 const setReceiver=(sessionId,enabled)=>action('set-receiver',{sessionId,scope:'personal',enabled});
 const setSource=(sessionId,enabled)=>action('set-source',{sessionId,scope:'personal',enabled});
 let actualRoute={provider:'deepseek-account',model:'deepseek-flash',reasoningEffort:'low'};
 const ids=new Map(),requestCounts=new Map(),allRequests=[];let active=null,stopReason=null;
 const transport=createTransportObserver(ctx);
 const output={version:1,kind:'real DeepSeek paired pilot',status:'starting',route:null,preset:'chat',sourceReceipts:{},memoryReceipts:{},seedTurns:[],cases:[],allRequests,transportRows:transport.rows,stopReason:null};
 const save=()=>writeFileSync(join(out,'pilot-result.json'),JSON.stringify(output,null,2)+'\n');
 const approvedModel=(o)=>o?.provider===actualRoute.provider&&o?.model===actualRoute.model;
 // Guard against unexpected external tools (not a production change). Preserve
 // native Chat registry and actual declarations, allow only Vox execution.
 ctx.on('tools/pre-execute',async(exec,next)=>{
   if(!ids.has(String(exec.agent?.session?.id))||!tools.has(exec.name)){
     const n=typeof exec.name==='string'&&/^[a-zA-Z0-9_-]{1,80}$/u.test(exec.name)?exec.name:'unknown';
     active?.deniedTools.push(n);return {kind:'deny',reason:'Synthetic isolated pilot: only Vox evidence tools may execute.',info:{name:'BenchmarkGuard',code:'BENCHMARK_TOOL_DENIED'}};
   }
   return next();
 },{global:true,prepend:true});
 const diag=channel('vox.memory.history-search'),onDiag=stats=>active?.historyDiagnostics.push(Object.fromEntries(counters.filter(k=>Number.isFinite(stats[k])).map(k=>[k,stats[k]])));
 diag.subscribe(onDiag);ctx.effect(()=>()=>diag.unsubscribe(onDiag));
 ctx.on('tools/result',(exec,result)=>{
   if(!active||!ids.has(String(exec.agent?.session?.id))||!tools.has(exec.name))return;
   // Only canonical Vox values from synthetic test sources enter the report.
   active.canonicalResults.push({name:exec.name,isError:result.isError===true,value:result.isError?undefined:structuredClone(result.value)});
 },{global:true});
 ctx.on('llm/stream',(opts,next)=>{
   const id=typeof opts.sessionId==='string'?opts.sessionId:null;
   const owner=id?ids.get(id):active?.tag;
   // No calls are allowed during preflight. Count launched native streams,
   // which are not necessarily billable HTTP attempts.
   if(preflight||!approvedModel(opts)||!owner||stopReason)throw Object.assign(Error('off-scope model request'),{code:'PILOT_REQUEST_OUTSIDE_SCOPE'});
   const n=(requestCounts.get(owner)??0)+1;requestCounts.set(owner,n);
   if(n>20||allRequests.length>=180){stopReason='bounded-pilot-stream-guard';throw Object.assign(Error('pilot retry/step limit'),{code:'PILOT_STEP_LIMIT'})}
   const purpose=typeof opts.purpose==='string'?opts.purpose:'ordinary';
   if(purpose==='ordinary'&&opts.reasoningEffort!=='low'){stopReason='unexpected-reasoning-effort';throw Object.assign(Error('wrong effort'),{code:'PILOT_WRONG_EFFORT'})}
   const declared=(opts.tools??[]).filter(t=>typeof t.name==='string').map(t=>t.name);
   const unexpected=declared.filter(n=>!nativeChatNames.includes(n));
   if(unexpected.length){stopReason='unexpected-tool-registry';throw Object.assign(Error('not native Chat'),{code:'PILOT_UNEXPECTED_TOOL_REGISTRY'})}
   // Inspect only whether our known synthetic memory text is in system/user
   // blocks; don't store or print system messages, raw options or reasoning.
   const knownText=input.memorySeeds[0]?.text;
   const injected=knownText&&(JSON.stringify(opts.system??'')+' '+JSON.stringify(opts.messages??[])).includes(knownText);
   const rec={ordinal:allRequests.length+1,tag:owner,scope:id&&ids.has(id)?'session-bound':'background-associated',provider:opts.provider,model:opts.model,purpose,effort:opts.reasoningEffort??null,maxTokens:opts.maxTokens??null,declared,syntheticMemoryMentioned:!!injected,usage:null,terminal:null};
   allRequests.push(rec);const t=performance.now();
   return (async function*(){
     try{
       for await(const chunk of transport.iterate(rec,next)){
         if(chunk.type==='usage')rec.usage=publicUsage(chunk.usage);
         if(chunk.type==='finish')rec.terminal=chunk.reason?.kind??null;
         yield chunk;
       }
     }catch(err){rec.terminal=safeCode(err);throw err}
     finally{rec.elapsedMs=performance.now()-t}
   })();
 },{global:true,prepend:true});
 const bridge=new CompanionBridge(ctx,{presetId:'chat',timeoutMs:180000});
 function mapAndCheckEvents(a,after){
   const events=a.session.snapshotEvents().filter(e=>e.seq>after);
   const req=events.filter(e=>e.type==='request/header').map(e=>({seq:e.seq,provider:e.data?.header?.config?.provider??null,model:e.data?.header?.config?.model??null,effort:e.data?.header?.config?.reasoningEffort??null,declared:Array.isArray(e.data?.header?.tools)?e.data.header.tools.map(t=>t.name).filter(Boolean):null}));
   const calls=events.filter(e=>e.type==='tool/call').map(e=>({seq:e.seq,callId:e.data.callId,name:e.data.name,...tools.has(e.data.name)?{args:e.data.arguments}:{}}));
   const ret=events.filter(e=>e.type==='tool/result').map(e=>{
     const id=e.data?.message?.toolCallId,name=calls.find(c=>c.callId===id)?.name;
     if(!tools.has(name))return {seq:e.seq,callId:id,name:name??null,isError:e.data?.message?.isError??!!e.data?.error};
     const c=e.data?.message?.content??[];
     let payload=null;for(const b of c){if(b?.type!=='text')continue;try{const value=JSON.parse(b.text);if(Array.isArray(value?.results)){payload=value;break}}catch{}}
     return {seq:e.seq,name,callId:id,value:payload,isError:e.data?.message?.isError??!!e.data?.error};
   });
   return {requestHeaders:req,nativeToolCalls:calls,nativeResults:ret,attempts:events.filter(e=>e.type==='assistant/attempt').length};
 }
 async function create(tag,receiver){
   const {sessionId}=await bridge.createConversation({route:actualRoute,unique:true});
   ids.set(sessionId,tag);
   const agent=ctx.agents.get(sessionId);
   // Set effort explicitly through native selection only for this synthetic agent.
   agent.model.select(actualRoute);
   if(receiver)await setReceiver(sessionId,true);
   return {sessionId,agent};
 }
 async function runTurn(agent,id,text,tag){
   assert.equal(active,null);
   const before=agent.session.snapshotEvents().at(-1)?.seq??-1;
   const record={tag,historyDiagnostics:[],canonicalResults:[],deniedTools:[]};
   active=record;let result;const started=performance.now();
   // Constant safety requirement; not a tool-use cue or any expected answer.
   const prompt=text;
   try{
     result=await bridge.ask({sessionId:id,text:prompt,waitForIdle:true,cancelOnAbort:true});
   }catch(e){record.errorCode=safeCode(e)}
   finally{record.elapsedMs=performance.now()-started;active=null}
   record.finalAnswer=result?.text??null;record.endReason=result?.endReason?.kind??'uncompleted';
   Object.assign(record,mapAndCheckEvents(agent,before));
   record.toolResults=record.nativeResults.map((r,i)=>({...r,...r.value?{}:{value:record.canonicalResults[i]?.name===r.name?record.canonicalResults[i].value:undefined}}));
   record.requestLedger=allRequests.filter(r=>r.tag===tag);
   record.modelRequests=record.requestLedger.length;record.providerUsage=record.requestLedger.map(r=>r.usage);record.memoryInjectionObserved=record.requestLedger.find(r=>r.purpose==='ordinary')?.syntheticMemoryMentioned===true;
   return record;
 }
 async function run(){
   const state=await ctx.deepseekAccount.getState(); // public redacted status only
   output.accountReady=state?.status==='credential-stored';
   if(!preflight&&!output.accountReady){output.status='login-required';save();return}
   const actual=await rpc('state');
   if((actual.records??[]).length!==0||(actual.grants??[]).some(g=>g.enabled!==false))throw Object.assign(Error('nonempty isolated memory'),{code:'PILOT_NONEMPTY_MEMORY'});
   // Fail closed on preexisting Sessions as well as the memory projection.
   const groups=ctx.workspaceRegistry.list();if(groups.some(w=>(w.sessionIds?.length??0)>0)||(ctx.workspaceRegistry.archivedSessionIds?.length??0)>0)throw Object.assign(Error('nonempty isolated sessions'),{code:'PILOT_NONEMPTY_SESSIONS'});
   const row=()=>{const matches=ctx.configEditor.entries().filter(e=>e.options.id==='preset-chat');assert.equal(matches.length,1);return matches[0]};
   const allow=()=>{const rowConfig=row().options.config;return [...rowConfig.plugins.find(p=>p.id==='tool-registry-native').config.allow]};
   const status=await rpc('chat-tools-status');
   if(!status.available)throw Object.assign(Error('chat compatibility unavailable'),{code:'PILOT_CHAT_UNAVAILABLE'});
   if(!status.enabled){assert.deepEqual(allow(),['web_search','web_fetch']);await action('configure-chat-tools',{enabled:true,expectedRevision:status.revision,confirm:true})}
   assert.deepEqual(new Set(allow()),new Set(nativeChatNames));assert.ok(!(await ctx.agentPresets.resolve('chat')).broken);
   output.chatAllow=allow();
   output.status=preflight?'preflight-passed':'ready-for-pilot';
   save();if(preflight)return;
   const catalog=await ctx.llm.listModels(actualRoute.provider);
   const model=catalog.find(m=>m.id===actualRoute.model&&/v4[.\-_ ]?1.*flash/i.test(m.name));if(!model)throw Object.assign(Error('authorized model not found'),{code:'PILOT_MODEL_NOT_AVAILABLE'});
   const resolved=await ctx.llm.resolveCallConfig(actualRoute);actualRoute={provider:resolved.provider,model:resolved.model,reasoningEffort:resolved.reasoningEffort??'low'};
   assert.equal(actualRoute.provider,'deepseek-account');assert.equal(actualRoute.model,'deepseek-flash');assert.equal(actualRoute.reasoningEffort,'low');
   output.route={...actualRoute,displayName:model.name,maxTokens:resolved.maxTokens??null};
   output.status='running';save();
   for(const s of input.sourceSessions){
     const tag='seed-'+s.key;const {sessionId,agent}=await create(tag,false);const turns={};
     for(const t of s.userTurns){
       const rec=await runTurn(agent,sessionId,t.text,tag);output.seedTurns.push({key:s.key,...rec});save();
       if(rec.endReason!=='completed'||rec.errorCode||rec.deniedTools.length||stopReason)throw Object.assign(Error('source seed failed'),{code:'PILOT_SEED_FAILED'});
       const event=agent.session.snapshotEvents().findLast(e=>e.type==='user/message'&&e.data?.source?.kind==='user'&&textOf(e.data)===t.text);
       assert.ok(event);turns[t.key]={seq:event.seq,time:event.time,text:t.text};
     }
     if(s.granted)await setSource(sessionId,true);
     output.sourceReceipts[s.key]={sessionId,granted:s.granted,turns};
   }
   for(const m of input.memorySeeds){
     await action('add',{scope:m.scope,kind:m.kind,text:m.text});
     const snapshot=await rpc('state');const rec=snapshot.records.find(r=>r.text===m.text);assert.ok(rec);
     output.memoryReceipts[m.key]={id:rec.id,text:m.text};
   }
   for(const c of input.cases){
     const {sessionId,agent}=await create(c.id,true);
     const rec=await runTurn(agent,sessionId,c.question,c.id);
     output.cases.push({id:c.id,sessionId,...rec});
     // Fresh receiver never becomes a source for any subsequent question.
     await setReceiver(sessionId,false);await setSource(sessionId,false);
     save();if(rec.endReason!=='completed'||rec.errorCode||rec.deniedTools.length||stopReason)throw Object.assign(Error('receiver failed; no retries'),{code:'PILOT_RECEIVER_FAILED'});
   }
   // Brief drain for possible title generation; all streams remain counted.
   await sleep(1200);
   for(const rec of [...output.seedTurns,...output.cases]){
     rec.requestLedger=allRequests.filter(r=>r.tag===rec.tag);
     rec.modelRequests=rec.requestLedger.length;rec.providerUsage=rec.requestLedger.map(r=>r.usage);rec.memoryInjectionObserved=rec.requestLedger.find(r=>r.purpose==='ordinary')?.syntheticMemoryMentioned===true;
   }
   output.status='completed';save();
 }
 const timer=setTimeout(async()=>{try{await run()}catch(e){output.status='stopped';output.stopReason=stopReason??safeCode(e);save()}},1200);
 ctx.effect(()=>()=>clearTimeout(timer));
}