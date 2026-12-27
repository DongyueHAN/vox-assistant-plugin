import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join,basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import {CompanionBridge} from '../../src/bridge.js';
import {createVoiceOptions} from '../../src/voice-host.js';
import {createTransportObserver} from '../../../../benchmarks/vox-memory/level3/native-usage.mjs';
export const inject=['agents','agentPresets','llm','sessionController','sessionPersistence','deepseekAccount'];
const out=process.env.VOX_REAL_NATIVE_PROOF;
assert.ok(out&&basename(out).startsWith('vox-native-real-'));
const route={provider:'deepseek-account',model:'deepseek-flash',reasoningEffort:'low'};
export function apply(ctx){
 const report={passed:false,phase:'account',route,cases:[],requests:[],toolProposals:[],transport:[]};
 const write=()=>fs.writeFileSync(join(out,'result.json'),JSON.stringify(report,null,2));
 const transport=createTransportObserver(ctx);
 let current=null;
 ctx.on('llm/stream',(opts,next)=>{
  assert.ok(current,'no model outside frozen synthetic turn');assert.equal(opts.provider,route.provider);assert.equal(opts.model,route.model);assert.equal(opts.reasoningEffort,route.reasoningEffort);
  assert.equal(opts.purpose??'ordinary','ordinary');
  assert.ok(report.requests.length<16,'bounded real stream guard');
  const rec={ordinal:report.requests.length+1,tag:current.tag,provider:opts.provider,model:opts.model,reasoningEffort:opts.reasoningEffort,purpose:opts.purpose??'ordinary',usage:null};report.requests.push(rec);
  const t=performance.now();
  return(async function*(){try{for await(const k of transport.iterate(rec,next)){if(k.type==='usage')rec.usage=Object.fromEntries(['inputTokens','outputTokens','totalTokens','cacheReadTokens','cacheWriteTokens','reasoningTokens'].filter(f=>Number.isFinite(k.usage?.[f])).map(f=>[f,k.usage[f]]));if(k.type==='finish')rec.finish=k.reason?.kind??null;yield k}}finally{rec.elapsedMs=Math.round(performance.now()-t)}})()
 },{global:true,prepend:true});
 ctx.on('tools/pre-execute',async(exec)=>{report.toolProposals.push({tag:current?.tag??null,name:exec.name});return {kind:'deny',reason:'Synthetic continuity test does not need external tools.',info:{name:'BenchmarkGuard',code:'SYNTHETIC_ONLY'}}},{global:true,prepend:true});
 const bridge=new CompanionBridge(ctx,{timeoutMs:30000}),voice=createVoiceOptions(bridge,{env:{},startup:{speechStream:'live'},turnMs:30000});
 const presets=[['standard','霁云7638'],['chat','杏舟5216']];
 const safeCode=e=>typeof e?.code==='string'&&/^[A-Z0-9_-]{1,100}$/iu.test(e.code)?e.code:e?.name??'ERROR';
 async function run(){
  if((await ctx.deepseekAccount.getState())?.status!=='credential-stored'){report.code='LOGIN_REQUIRED';return}
  const model=(await ctx.llm.listModels(route.provider)).find(m=>m.id===route.model&&/v4[.\-_ ]?1.*flash/i.test(m.name));assert.ok(model);
  report.displayName=model.name;
  assert.equal((await ctx.sessionPersistence.list()).length,0);
  for (const [preset,marker] of presets){
   report.phase='native-'+preset;
   const created=await ctx.sessionController.create({cwd:out,agentPreset:preset,sessionId:randomUUID()}),id=String(created.sessionId),agent=ctx.agents.get(id);agent.model.select(route);
   const confirmed={sessionId:id,isCurrent:()=>true,onCreated(v){return this.sessionId===v}};
   assert.equal((await voice.validateNativeSession(id,new AbortController().signal)).sessionId,id);
   const caseRecord={preset,nativeId:id,routePreserved:true,turns:[]};report.cases.push(caseRecord);
   for(const [i,text] of ['纯虚构语音连续性验收，本会话标记为'+marker+'。不需要工具，不保存长期记忆，只回复“收到”。','上一轮我说的虚构标记是什么？只输出编号，不使用工具。'].entries()){
    const tag=preset+'-'+(i+1),parts=[],c=new AbortController();current={tag};
    const start=performance.now();
    const answer=await voice.reply({nativeSession:confirmed},[text],c.signal,(piece)=>parts.push(piece),[],'voice');
    const elapsedMs=Math.round(performance.now()-start);
    current=null;await agent.whenIdle();
    const observed=agent.session.snapshotEvents().filter(e=>e.type==='user/message'&&e.data?.source?.kind==='user').at(-1);
    const end=agent.session.snapshotEvents().filter(e=>e.type==='turn/end').at(-1);
    assert.ok(observed?.data?.source?.rpcId?.startsWith('vox-spoken-'));
    assert.equal(end?.data?.reason?.kind,'completed');
    assert.equal(confirmed.sessionId,id);assert.equal(agent.model.current().provider,route.provider);assert.equal(agent.model.current().model,route.model);assert.equal(agent.model.current().reasoningEffort,route.reasoningEffort);
    assert.equal(parts.join(''),answer);
    const expected=i===0?'收到':marker;const passed=answer.replace(/\s/g,'').includes(expected);
    caseRecord.turns.push({turn:i+1,prompt:text,answer,expected,passed,nativeUserSeq:observed.seq,nativeEndSeq:end.seq,spokeTextFragments:parts.length,elapsedMs});
   }
   assert.equal(agent.session.snapshotEvents().filter(e=>e.type==='user/message'&&e.data?.source?.kind==='user').length,2);
  }
  const ids=(await ctx.sessionPersistence.list()).map(s=>s.header.id).sort();
  assert.deepEqual(ids,report.cases.map(c=>c.nativeId).sort());report.nativeSessions=ids.length;
  report.transport=transport.rows;
  report.actualPosts=report.transport.filter(r=>r.bodySent&&r.response&&r.statusClass===2).length;
  report.passed=report.cases.length===2&&report.cases.every(c=>c.turns.length===2&&c.turns.every(t=>t.passed))&&report.actualPosts>=4&&report.toolProposals.length===0;report.phase='completed';
 }
 const timer=setTimeout(()=>run().catch(e=>{report.code=safeCode(e)}).finally(()=>{report.transport=transport.rows;write()}),800);
 ctx.effect(()=>()=>clearTimeout(timer));
}
