import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join,basename} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {CompanionBridge} from '../../src/bridge.js';
import {createVoiceOptions} from '../../src/voice-host.js';
export const inject=['agents','agentPresets','llm','sessionController','sessionPersistence'];
const home=process.env.VOX_BIND_PROOF;
if(!home||!basename(home).startsWith('vox-native-binding-'))throw Error('isolation required');
const receipt={passed:false,cases:[],requests:[]};writeFileSync(join(home,'import.marker'),'loaded');
function text(x){return typeof x==='string'?x:JSON.stringify(x)}
async function eventually(fn){for(let i=0;i<200;i++){if(fn())return;await sleep(25)}throw Error('expected native event did not occur')}
function gate(){let release;const promise=new Promise(r=>release=r);return {promise,release}}
export function apply(ctx){writeFileSync(join(home,'apply.marker'),'applied');try{
const bridge=new CompanionBridge(ctx,{timeoutMs:10000}),voice=createVoiceOptions(bridge,{env:{},startup:{speechStream:'live'},turnMs:10000});
const suspended=new Map();
const llm={providerInfo:id=>({id,name:'Binding fixture'}),listModels:async provider=>['mock','alternate'].map(id=>({provider,id,name:id,inputModalities:['text']})),resolveModel:async(provider,id)=>({provider,id,name:id,inputModalities:['text'],contextWindow:128000}),
async prepareCall(provider,model){return{model:await this.resolveModel(provider,model),stream:opts=>llm.stream(opts)}},providerRetryPolicy:()=>undefined,
async *stream(opts){
 const messages=text(opts.messages),model=opts.model??null;
 const matches=[...suspended.keys()].filter(key=>messages.includes(key));
 const hold=matches.at(-1);
 receipt.requests.push({model:typeof model==='string'?model:null,hasSeed:messages.includes('CONTINUITY_SEED'),hasLegacyPoison:messages.includes('ACK_POISON'),hold:hold??null});
 yield {type:'block-start',index:0,blockType:'reasoning'};
 yield {type:'reasoning-delta',index:0,text:'HIDDEN_FIXTURE'};
 yield {type:'block-end',index:0,block:{type:'reasoning',text:'HIDDEN_FIXTURE'}};
 yield {type:'block-start',index:1,blockType:'text'};
 yield {type:'text-delta',index:1,text:'Voice first.'};
 if(hold)await Promise.race([suspended.get(hold).promise,sleep(4000)]);
 yield {type:'text-delta',index:1,text:' Voice final.'};
 yield {type:'block-end',index:1,block:{type:'text',text:'Voice first. Voice final.'}};
 yield {type:'finish',reason:{kind:'stop'}};
}};
ctx.effect(()=>ctx.llm.registerAdapter(['bind-fixture'],llm));
const binding=id=>({sessionId:id,isCurrent(){return this.open!==false},onCreated(id){if(this.sessionId!==null&&this.sessionId!==id)return false;this.sessionId=id;return true}});
async function utter(b,q,ctrl=new AbortController(),parts=[]){return voice.reply({nativeSession:b,route:{provider:'DO_NOT_SELECT',model:'DO_NOT_SELECT'}},[q],ctrl.signal,(fragment)=>parts.push(fragment),[{user:'ACK_POISON',assistant:'ACK_POISON'}],'voice')}
const pause=key=>{const g=gate();suspended.set(key,g);return g};
const findPrompt=(a,t)=>a.session.snapshotEvents().some(e=>e.type==='user/message'&&text(e.data).includes(t));
const endReason=(a)=>a.session.snapshotEvents().filter(e=>e.type==='turn/end').at(-1)?.data?.reason?.kind;
async function run(){
 writeFileSync(join(home,'stage.marker'),'started');
 for(const preset of ['standard','chat','vox-companion']){
  writeFileSync(join(home,'stage.marker'),'creating '+preset);
  const created=await ctx.sessionController.create({cwd:home,agentPreset:preset,sessionId:randomUUID()}),id=String(created.sessionId),a=ctx.agents.get(id);
  writeFileSync(join(home,'stage.marker'),'created '+preset);
  a.model.select({provider:'bind-fixture',model:'alternate'});
  const b=binding(id);await utter(b,'CONTINUITY_SEED '+preset);
  await a.whenIdle();
  const n=(await ctx.sessionPersistence.list()).length;
  writeFileSync(join(home,'stage.marker'),'uttered '+preset);
  await utter(b,'second continuity '+preset);await a.whenIdle();
  assert.equal(b.sessionId,id);assert.equal((await ctx.sessionPersistence.list()).length,n);assert.equal(a.model.current().model,'alternate');assert.ok(findPrompt(a,'CONTINUITY_SEED')&&findPrompt(a,'second continuity'));
  const reqs=receipt.requests.slice(-2);assert.equal(reqs.at(-1).hasSeed,true);assert.ok(reqs.every(r=>!r.hasLegacyPoison));
  const ev=a.session.snapshotEvents().filter(e=>e.type==='user/message'&&e.data.source?.kind==='user');assert.equal(ev.length,2);assert.ok(ev.every(e=>e.data.source?.rpcId?.startsWith('vox-spoken-')));
  receipt.cases.push({preset,continuity:true,modelPreserved:true,additionalSessions:0,voiceRequests:2});
 }
 const n=(await ctx.sessionPersistence.list()).length,b=binding(null);await utter(b,'new native');
 assert.ok(b.sessionId);const fresh=ctx.agents.get(b.sessionId);await fresh.whenIdle();assert.equal((await ctx.sessionPersistence.list()).length,n+1);await utter(b,'same native');await fresh.whenIdle();assert.equal((await ctx.sessionPersistence.list()).length,n+1);receipt.cases.push({freshCreatedExactlyOnce:true});
 const missing=binding('missing-'+randomUUID());await assert.rejects(()=>utter(missing,'never'));
 assert.equal((await ctx.sessionPersistence.list()).length,n+1);receipt.cases.push({missingNoFallback:true});
 // Use separate native sessions for ownership cases so prior synthetic
 // barrier tokens in earlier context cannot hold a later step.
 async function chat(){const c=await ctx.sessionController.create({cwd:home,agentPreset:'chat',sessionId:randomUUID()});return {b:binding(String(c.sessionId)),a:ctx.agents.get(c.sessionId)}}
 const d=await chat(),hold=pause('DETACH_HOLD'),ctrl=new AbortController(),parts=[];
 const p=utter(d.b,'DETACH_HOLD',ctrl,parts);p.catch(()=>{});await eventually(()=>parts.length>0);ctrl.abort({code:'VOICE_DETACHED'});await assert.rejects(p);assert.equal(d.a.status,'running');hold.release();await d.a.whenIdle();assert.equal(endReason(d.a),'completed');assert.equal(parts.join(''),'Voice first.');suspended.delete('DETACH_HOLD');receipt.cases.push({detachNativeCompleted:true,lateSpeech:false});
 const i=await chat(),h=pause('INTERRUPT_HOLD'),abort=new AbortController(),lines=[];
 const p2=utter(i.b,'INTERRUPT_HOLD',abort,lines);p2.catch(()=>{});await eventually(()=>lines.length>0);abort.abort('interrupt');await assert.rejects(p2);h.release();await i.a.whenIdle();assert.notEqual(endReason(i.a),'completed');suspended.delete('INTERRUPT_HOLD');receipt.cases.push({explicitInterruptNativeEnd:endReason(i.a)});
 const f=await chat(),other=pause('FOREIGN_HOLD');await ctx.sessionController.prompt({sessionId:f.a.id,requestId:'foreign-'+randomUUID(),mode:'queue',content:[{type:'text',text:'FOREIGN_HOLD'}]},new AbortController().signal);await eventually(()=>f.a.status==='running'&&findPrompt(f.a,'FOREIGN_HOLD'));await assert.rejects(()=>utter(f.b,'NO_STEAL'));assert.equal(f.a.status,'running');assert.equal(findPrompt(f.a,'NO_STEAL'),false);other.release();await f.a.whenIdle();assert.equal(endReason(f.a),'completed');receipt.cases.push({foreignWorkPreserved:true});
 const mixed=await chat(),mixedHold=pause('MIXED_HOLD'),mixedAbort=new AbortController(),mixedParts=[];
 const pm=utter(mixed.b,'MIXED_HOLD',mixedAbort,mixedParts);pm.catch(()=>{});
 await eventually(()=>mixedParts.length>0);
 await ctx.sessionController.prompt({sessionId:mixed.a.id,requestId:'foreign-steer-'+randomUUID(),mode:'steer',content:[{type:'text',text:'FOREIGN_STEER'}]},new AbortController().signal);
 mixedAbort.abort('interrupt');await assert.rejects(pm);
 mixedHold.release();await mixed.a.whenIdle();
 assert.equal(endReason(mixed.a),'completed');assert.ok(findPrompt(mixed.a,'FOREIGN_STEER'));
 suspended.delete('MIXED_HOLD');receipt.cases.push({foreignSteerPreserved:true});
 receipt.passed=true;
}
const timer=setTimeout(()=>run().catch(e=>{receipt.error=String(e.stack??e)}).finally(()=>writeFileSync(join(home,'result.json'),JSON.stringify(receipt))),700);
ctx.effect(()=>()=>clearTimeout(timer));
}catch(e){receipt.error=String(e.stack??e);writeFileSync(join(home,'result.json'),JSON.stringify(receipt));throw e}
}
