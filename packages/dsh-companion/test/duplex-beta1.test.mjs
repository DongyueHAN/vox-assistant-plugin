import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {registerHooks} from 'node:module';
import {mkdtempSync,writeFileSync,rmSync,rmdirSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {createVoiceSnapshot,pcmInputVolume} from '../src/voice-snapshot.js';
import {duplexWorker} from '../voice/duplex/worker.mjs';
const wsModule='data:text/javascript,'+encodeURIComponent(`
export const WebSocket={OPEN:1};
export class WebSocketServer {handleUpgrade(_r,s,_h,fn){fn(s.fixtureWs)} close(){}}
`);
const hooks=registerHooks({resolve(spec,ctx,next){
 if(spec==='../vendor/ws/wrapper.mjs'&&ctx.parentURL?.endsWith('/voice/service.mjs'))return {url:wsModule,shortCircuit:true};
 return next(spec,ctx);
}});
const {registerDshModelHost}=await import('../voice/dsh-route.mjs');
hooks.deregister();
const owner={principal:{kind:'owner'}},origin='http://127.0.0.1:19225';
const location=realpathSync(mkdtempSync(join(tmpdir(),'vox-beta1-dict-')));
// Pure synthetic dictionary shape: no real model, no network, no original personal assets.
const words=Array.from({length:100000},(_,i)=>{let word='zfixture';for(let n=0;n<4;n++){word+=String.fromCharCode(97+i%26);i=Math.floor(i/26)}return word}).concat([...'abcdefghijklmnopqrstuvwxyz']);
const dict=join(location,'words.txt');writeFileSync(dict,words.join('\n'));
test.after(()=>{if(realpathSync(location)===location&&location.includes('vox-beta1-dict-'))rmSync(dict);if(realpathSync(location)===location&&location.includes('vox-beta1-dict-'))rmdirSync(location)});
const frame=Buffer.alloc(1024);for(let i=0;i<frame.length;i+=2)frame.writeInt16LE(4096,i);
const zero=Buffer.alloc(1024);
const waitFor=async(fn,ms=2500)=>{const end=performance.now()+ms;for(;;){const v=fn();if(v)return v;if(performance.now()>end)assert.fail('timeout: '+fn.toString());await sleep(3)}};
function fixture({quietMs=110,duplex=true,nativeReply,allow=true,validateNativeSession=async sessionId=>({sessionId}),admitVoice,llm,historyFactory,journal}={}){
 const upgrades=new Map(),workers=[],replies=[],states=[],wireMessages=[],ws=new EventEmitter();
 const asr=()=>workers.findLast(w=>w.role==='asr'),tts=()=>workers.findLast(w=>w.role==='tts'),kws=()=>workers.findLast(w=>w.role==='kws');
 const startWorker=(conf,event,fault)=>{
  const w={role:conf.role,closed:false,events:[],event,fault,
    send(packet){w.events.push(packet);return !w.closed},close(){w.closed=true}};workers.push(w);
  queueMicrotask(()=>{if(!w.closed)event({t:'ready'})});return w;
 };
 const config={asr:{role:'asr',native:true,args:['sense']},tts:{role:'tts'},kws:{role:'kws'},health:()=>null,wakeHealth:()=>null,englishWordsPath:dict};
 const host=registerDshModelHost({register(){return()=>{}},registerUpgrade({path,handler}){upgrades.set(path,handler);return()=>upgrades.delete(path)}},llm??{
  listProviders:()=>[{id:'test',name:'Test'}],stream(){assert.fail('private fallback should not be invoked')}
 },{mediaConfig:()=>({...config}),admitVoice,journal,nativeReply: nativeReply??(async (config,history,signal,write)=>{
  const binding=config.nativeSession;
  assert.ok(binding?.isCurrent());assert.equal(binding.onCreated(binding.sessionId??'session-synthetic'),true);
  const row={history,signal,write};replies.push(row);
  return new Promise((resolve,reject)=>{row.resolve=resolve;signal.addEventListener('abort',()=>reject(Error('model-request')),{once:true})});
 }),voiceOptions:{startWorker,validateNativeSession,...(historyFactory?{createHistory:historyFactory}:{}),duplexOptions:()=>duplex?{smart:true}:null,
  startDuplex(start,config,receive,fault){receive({t:'duplex-mode',mode:'natural'});return start(config,receive,fault)},
  wakeQuietMs:quietMs,modelGateFrames:3,wakeCooldownMs:0,pingOK:true,turnMs:15000,beatMs:20000,startupMs:4000}});
 const off=host.subscribeVoiceSnapshot(s=>states.push(s));
 Object.assign(ws,{readyState:1,bufferedAmount:0,send(data,binary){wireMessages.push(typeof data==='string'?JSON.parse(data):{t:'pcm'})},
  close(code){ws.closeCode=code;ws.terminate()},terminate(){if(ws.readyState===3)return;ws.readyState=3;ws.emit('close')},ping(){}});
 const sock={fixtureWs:ws,end(v){sock.rejection=v}};
 const request={headers:{host:new URL(origin).host,origin,'sec-fetch-site':'same-origin'},socket:{remoteAddress:'127.0.0.1'}};
 upgrades.values().next().value(request,sock,Buffer.alloc(0),allow?owner:{principal:{kind:'guest'}});
 const send=payload=>{const hello=wireMessages.find(m=>m.t==='hello');ws.emit('message',Buffer.from(JSON.stringify({...payload,...(hello?{epoch:hello.epoch}:{})})),false)};
 const pcm=(data=frame)=>ws.emit('message',data,true);
 const initial=(t,rest={})=>send({t,protocol:1,mode:'native',consent:true,sessionId:null,duplex:'natural',...rest});
 const utter=async(id,text)=>{pcm();asr().event({t:'onset',senseId:id});asr().event({t:'endpoint',senseId:id,quietMs:700});asr().event({t:'final',senseId:id,text});await sleep(2)};
 return {ws,host,workers,replies,wireMessages,states,asr,tts,kws,send,pcm,initial,utter,
  snapshot:()=>host.readVoiceSnapshot(),dispose(){off();host.dispose();ws.terminate()}};
}
test('atomic snapshot schema, independent speaking flags and throttled bounded levels',async()=>{
 const store=createVoiceSnapshot({interval:20}),values=[];const off=store.subscribe(s=>values.push(s));
 store.update({connected:true,epoch:'test-owner',mode:'manual',phase:'listening',micActive:true,userSpeaking:true,assistantSpeaking:true,thinking:true,inputVolume:.5,outputVolume:.4,transcript:'not allowed'});
 const s=values.at(-1);assert.equal(s.userSpeaking,true);assert.equal(s.assistantSpeaking,true);assert.equal(s.thinking,true);assert.equal(Object.hasOwn(s,'transcript'),false);assert.ok(Object.isFrozen(s));
 for(let i=0;i<10;i++)store.update({inputVolume:i/10,outputVolume:99});
 assert.equal(values.length,2);await sleep(30);assert.equal(values.at(-1).outputVolume,1);assert.equal(values.at(-1).inputVolume,.9);
 store.update({paused:true});assert.equal(values.at(-1).outputVolume,0);assert.equal(values.at(-1).assistantSpeaking,true);
 store.update({micActive:false});assert.equal(values.at(-1).inputVolume,0);assert.equal(values.at(-1).userSpeaking,false);
 store.update({connected:false});assert.equal(values.at(-1).epoch,null);assert.equal(values.at(-1).assistantSpeaking,false);
 const n=values.length;off();store.dispose();assert.equal(values.length,n);
 assert.equal(pcmInputVolume(frame),.125);
});
test('owner native wake starts only KWS, gates old wake audio, invokes real service natural turn and rearms after ACK',async()=>{
 const f=fixture();try{
  f.initial('arm');await waitFor(()=>f.snapshot().wake==='standby');
  assert.equal(f.workers.length,1);assert.equal(f.workers[0].role,'kws');assert.equal(f.replies.length,0);
  f.pcm();f.kws().event({t:'wake',from:1});
  await waitFor(()=>f.asr()&&f.tts());
  assert.equal(f.snapshot().wake,'warming');assert.equal(f.snapshot().duplex,'natural');
  // Voice before the fresh quiet boundary may never reach ASR.
  f.pcm();f.pcm();assert.equal(f.asr().events.length,0);
  f.pcm(zero);f.pcm(zero);f.pcm(zero);
  await waitFor(()=>f.snapshot().wake==='dialogue');
  assert.equal(f.asr().events.some(e=>e.t==='replay'),false);
  await f.utter(1,'请检查项目代码好吗？');await waitFor(()=>f.replies.length===1);
  assert.equal(f.replies[0].history[0],'请检查项目代码好吗？');assert.equal(f.snapshot().sessionId,'session-synthetic');
  assert.equal(f.wireMessages.filter(e=>e.t==='native-bound').length,1);
  const {write,resolve}=f.replies[0];write('合成回答。','合成回答。');resolve('合成回答。');
  const say=await waitFor(()=>f.tts().events.find(e=>e.t==='say'));
  f.tts().event({t:'pcm',turn:say.turn,piece:say.piece,pcm:Buffer.alloc(480,1).toString('base64')});f.tts().event({t:'done',turn:say.turn,piece:say.piece});
  const done=await waitFor(()=>f.wireMessages.find(e=>e.t==='finished'));
  f.send({t:'played',turn:done.turn,playbackId:done.playbackId-1});await sleep(8);assert.equal(f.snapshot().assistantSpeaking,true);
  f.send({t:'played',turn:done.turn,playbackId:done.playbackId});await waitFor(()=>f.snapshot().wake==='standby');
  assert.equal(f.snapshot().duplex,'classic');assert.equal(f.snapshot().userSpeaking,false);assert.equal(f.snapshot().assistantSpeaking,false);
  assert.equal(f.replies.length,1);assert.equal(f.workers.filter(w=>w.role==='kws').length,2);
  assert.equal(f.snapshot().sessionId,'session-synthetic');
 }finally{f.dispose()}
});
test('native active turn has independent VAD/playing flags and valid volume, detach never issues ordinary interrupt',async()=>{
 const f=fixture({quietMs:1000});try{
  f.initial('start',{sessionId:'existing-session'});await waitFor(()=>f.snapshot().phase==='listening');
  await f.utter(1,'你好？');await waitFor(()=>f.replies.length===1);
  const reply=f.replies[0];reply.write('这是正在播放的合成测试回答，用于观察语音状态。下一部分仍在生成','这是正在播放的合成测试回答，用于观察语音状态。下一部分仍在生成');
  // The real two-piece buffer waits until it can produce a complete piece.
  const say=await waitFor(()=>f.tts().events.find(e=>e.t==='say'));
  f.tts().event({t:'pcm',turn:say.turn,piece:say.piece,pcm:Buffer.alloc(480,1).toString('base64')});
  await waitFor(()=>f.snapshot().assistantSpeaking);
  const id=f.snapshot().playbackId,turn=f.snapshot().turn;
  f.pcm();f.send({t:'voice-level',turn,playbackId:id+1,micActive:true,outputVolume:.99});
  assert.equal(f.snapshot().outputVolume,0);
  f.send({t:'voice-level',turn,playbackId:id,micActive:true,outputVolume:.4});await waitFor(()=>f.snapshot().outputVolume===.4);
  assert.equal(f.snapshot().inputVolume,.125);assert.equal(f.snapshot().thinking,true);
  f.asr().event({t:'onset',senseId:2});
  assert.equal(f.snapshot().userSpeaking,true);assert.equal(f.snapshot().assistantSpeaking,true);
  assert.equal(f.snapshot().paused,true);assert.equal(f.snapshot().outputVolume,0);
  f.asr().event({t:'endpoint',senseId:2,quietMs:700});f.asr().event({t:'final',senseId:2,text:'嗯'});
  assert.equal(reply.signal.aborted,false);assert.equal(f.snapshot().paused,false);
  assert.equal(f.replies.length,1);
  f.send({t:'detach'});await waitFor(()=>reply.signal.aborted);
  assert.equal(reply.signal.reason.code,'VOICE_DETACHED');assert.equal(f.snapshot().connected,false);assert.equal(f.snapshot().sessionId,null);
  assert.equal(f.snapshot().inputVolume,0);assert.equal(f.snapshot().outputVolume,0);
  reply.write('不应晚到','不应晚到');assert.equal(f.wireMessages.some(m=>m.text==='不应晚到'),false);
 }finally{f.dispose()}
});
test('explicit cancel uses ordinary bound-turn cancellation; unauthorized wake fails before worker startup',async()=>{
 const denied=fixture();try{denied.initial('arm',{consent:false});await waitFor(()=>denied.ws.readyState===3);assert.equal(denied.workers.length,0);assert.equal(denied.replies.length,0)}finally{denied.dispose()}
 const f=fixture();try{
  f.initial('start');await waitFor(()=>f.snapshot().phase==='listening');await f.utter(1,'测试？');await waitFor(()=>f.replies.length===1);
  f.send({t:'cancel',turn:f.snapshot().turn});
  await waitFor(()=>f.replies[0].signal.aborted);assert.notEqual(f.replies[0].signal.reason?.code,'VOICE_DETACHED');assert.equal(f.snapshot().connected,true);
 }finally{f.dispose()}
});
test('actual duplex wrapper allows bounded startup replay plus twelve live frames, and fails closed on thirteenth/oversize',()=>{
 const events=[],forwarded=[];let nativeEmit,child,kills=0,closed=false;
 const spawn=()=>{child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.kill=()=>{kills++};child.stdin.on('data',()=>{});return child};
 const start=(_c,emit)=>{nativeEmit=emit;return {send:p=>{forwarded.push(p);return true},close(){closed=true}}};
 const worker=duplexWorker(start,{},m=>events.push(m),()=>assert.fail('fault'),{python:'fake',worker:'fake',models:'fake',smart:true},()=>({}),spawn);
 try{
  nativeEmit({t:'ready'});child.stdout.write(JSON.stringify({t:'ready'})+'\n');
  assert.equal(events.at(-1).t,'ready');
  assert.equal(worker.send({t:'replay',pcm:Buffer.alloc(250*1024).toString('base64')}),true);
  for(let seq=1;seq<=262;seq++)nativeEmit({t:'frame',seq,senseId:1,pcm:zero.toString('base64'),quietMs:700,p:0,rms:0});
  assert.equal(events.some(e=>e.mode==='classic'),false);
  nativeEmit({t:'frame',seq:263,senseId:1,pcm:zero.toString('base64'),quietMs:700,p:0,rms:0});
  assert.ok(events.some(e=>e.mode==='classic'&&e.reason==='backlog'));assert.ok(kills>=1);
 }finally{worker.close();assert.equal(closed,true)}
});

test('selected existing Session verifies before opening workers; mismatch and detach during validation fail closed',async()=>{
 let release,signal,validations=0;
 const f=fixture({validateNativeSession:(id,s,current)=>{validations++;signal=s;assert.equal(id,'trusted-existing');assert.ok(current());return new Promise(resolve=>{release=resolve})}});
 try{f.initial('start',{sessionId:'trusted-existing'});await waitFor(()=>release);assert.equal(f.workers.length,0);assert.equal(f.snapshot().sessionId,null);
  release({sessionId:'trusted-existing'});await waitFor(()=>f.snapshot().phase==='listening');assert.equal(f.snapshot().sessionId,'trusted-existing');assert.equal(validations,1);assert.equal(f.replies.length,0);
 }finally{f.dispose()}
 const mismatch=fixture({validateNativeSession:async()=>({sessionId:'another-session'})});
 try{mismatch.initial('arm',{sessionId:'trusted-existing'});await waitFor(()=>mismatch.ws.readyState===3);assert.equal(mismatch.workers.length,0);assert.equal(mismatch.snapshot().sessionId,null)}finally{mismatch.dispose()}
 let late;
 const detached=fixture({validateNativeSession:(_id,s)=>{signal=s;return new Promise(resolve=>{late=resolve})}});
 try{detached.initial('start',{sessionId:'trusted-existing'});await waitFor(()=>late);detached.send({t:'detach'});assert.ok(signal.aborted);late({sessionId:'trusted-existing'});await sleep(5);assert.equal(detached.workers.length,0);assert.equal(detached.snapshot().connected,false)}finally{detached.dispose()}
});
test('classic fallback is explicit and cue requires matching receipt; no extra native tasks on standby',async()=>{
 const f=fixture({duplex:false});
 try{f.initial('arm',{cue:true});await waitFor(()=>f.snapshot().wake==='standby');assert.equal(f.replies.length,0);f.pcm();f.kws().event({t:'wake',from:1});await waitFor(()=>f.asr()&&f.tts());
  for(let i=0;i<3;i++)f.pcm(zero);const cue=await waitFor(()=>f.wireMessages.find(e=>e.t==='wake-cue'));assert.equal(f.snapshot().wake,'warming');
  assert.ok(f.wireMessages.some(e=>e.t==='duplex-mode'&&e.mode==='classic'));assert.equal(f.snapshot().duplex,'classic');
  f.send({t:'cue-done',id:cue.id+1});await sleep(5);assert.equal(f.snapshot().wake,'warming');assert.equal(f.replies.length,0);
  f.send({t:'cue-done',id:cue.id});await waitFor(()=>f.snapshot().wake==='dialogue');await waitFor(()=>f.snapshot().wake==='standby');
  assert.equal(f.replies.length,0);assert.equal(f.snapshot().assistantSpeaking,false);
 }finally{f.dispose()}
});

const leaseA='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const leaseB='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
test('voice view admission rejects competing native and legacy starts before any worker or validation',async()=>{
 let calls=0;const claims=[];
 const admitVoice=claim=>{calls++;claims.push(claim);return claim.viewLease===leaseA};
 for(const m of [
  {t:'start',protocol:1,mode:'native',consent:true,sessionId:'existing',duplex:'natural'},
  {t:'arm',protocol:1,mode:'native',consent:true,sessionId:'existing',viewLease:leaseB,duplex:'natural'},
  {t:'start',protocol:1,mode:'model',provider:'test',model:'test',consent:true,duplex:'classic',history:false},
  {t:'arm',protocol:1,mode:'model',provider:'test',model:'test',consent:true,duplex:'natural'},
 ]){
  const f=fixture({admitVoice,validateNativeSession:async()=>assert.fail('validator may not run for denied view')});
  try{f.send(m);await waitFor(()=>f.ws.readyState===3);assert.equal(f.workers.length,0);assert.equal(f.replies.length,0);
   assert.ok(f.wireMessages.some(e=>e.t==='error'&&e.code==='voice-view-conflict'));assert.equal(f.host.activeVoice(),false);
  }finally{f.dispose()}
 }
 assert.equal(calls,4);assert.ok(claims.every(c=>Object.isFrozen(c)&&!('provider' in c)&&!('model' in c)&&!('sessionId' in c)));
 const malformed=fixture({admitVoice:()=>assert.fail('malformed lease may not reach callback')});
 try{malformed.initial('start',{viewLease:'short'});await waitFor(()=>malformed.ws.readyState===3);assert.equal(malformed.workers.length,0)}finally{malformed.dispose()}
});
test('optional view admission rejects throw or async misuse; default accepts absent or valid lease',async()=>{
 for(const checker of [()=>{throw Error('synthetic');},async()=>true]){
  const f=fixture({admitVoice:checker});
  try{f.initial('arm',{viewLease:leaseA});await waitFor(()=>f.ws.readyState===3);assert.equal(f.workers.length,0)}finally{f.dispose()}
 }
 const f=fixture();try{f.initial('start',{viewLease:leaseA});await waitFor(()=>f.snapshot().phase==='listening');assert.equal(f.host.activeVoice(),true);assert.equal(f.replies.length,0);assert.equal(Object.hasOwn(f.snapshot(),'viewLease'),false)}finally{f.dispose()}
});
test('lease lost across selected Session validation or wake standby cannot open audio workers',async()=>{
 let ok=true,release;
 const f=fixture({admitVoice:()=>ok,validateNativeSession:id=>new Promise(resolve=>{release=()=>resolve({sessionId:id})})});
 try{f.initial('start',{sessionId:'known',viewLease:leaseA});await waitFor(()=>release);assert.equal(f.workers.length,0);ok=false;release();await waitFor(()=>f.ws.readyState===3);assert.equal(f.workers.length,0);assert.equal(f.wireMessages.some(e=>e.t==='native-bound'),false)}finally{f.dispose()}
 ok=true;
 const w=fixture({admitVoice:()=>ok});try{w.initial('arm',{viewLease:leaseA});await waitFor(()=>w.snapshot().wake==='standby');assert.equal(w.workers.length,1);ok=false;w.pcm();w.kws().event({t:'wake',from:1});await waitFor(()=>w.ws.readyState===3);assert.equal(w.workers.length,1);assert.equal(w.workers[0].closed,true);assert.equal(w.replies.length,0)}finally{w.dispose()}
});
test('exact current lease detaches only its native voice, never ordinary cancellation or stale owner',async()=>{
 const f=fixture({admitVoice:claim=>claim.viewLease===leaseA});
 try{f.initial('start',{viewLease:leaseA});await waitFor(()=>f.snapshot().phase==='listening');await f.utter(1,'测试？');await waitFor(()=>f.replies.length===1);
  assert.equal(f.host.detachViewLease(leaseB),false);assert.equal(f.host.detachViewLease(null),false);assert.equal(f.replies[0].signal.aborted,false);
  assert.equal(f.host.detachViewLease(leaseA),true);assert.equal(f.replies[0].signal.aborted,true);assert.equal(f.replies[0].signal.reason.code,'VOICE_DETACHED');
  assert.equal(f.host.activeVoice(),false);assert.equal(Object.hasOwn(f.snapshot(),'viewLease'),false);assert.equal(f.host.detachViewLease(leaseA),false);
 }finally{f.dispose()}
 const legacy=fixture();try{legacy.send({t:'start',protocol:1,mode:'model',provider:'test',model:'test',consent:true,history:false});await waitFor(()=>legacy.snapshot().phase==='listening');assert.equal(legacy.host.detachViewLease(leaseA),false);assert.equal(legacy.host.activeVoice(),true)}finally{legacy.dispose()}
});

test('private single-turn stays on direct model-only route with no native Session, history or journal',async()=>{
 let direct=0,native=0,histories=0,historyWrites=0,journalReads=0,journalWrites=0;
 const requests=[];
 const llm={listProviders:()=>[{id:'test',name:'Test'}],async *stream(request){direct++;requests.push(request);
   yield {type:'text-delta',index:0,text:'这是独立语音测试。'};
   yield {type:'finish',reason:{kind:'stop'}};
 }};
 const f=fixture({llm,nativeReply:async()=>{native++;assert.fail('private mode must not invoke nativeReply')},
   historyFactory:()=>{histories++;return{add(){historyWrites++},close(){}}},
   journal:{recent:async()=>{journalReads++;return[]},save:async()=>{journalWrites++}}});
 try{
  f.send({t:'start',protocol:1,mode:'model',provider:'test',model:'test',consent:true,duplex:'classic',history:false});
  await waitFor(()=>f.snapshot().phase==='listening');
  assert.equal(direct,0);assert.equal(native,0);assert.equal(f.snapshot().sessionId,null);
  await f.utter(1,'今天天气怎么样？');
  const say=await waitFor(()=>f.tts().events.find(e=>e.t==='say'));
  assert.equal(direct,1);assert.equal(native,0);assert.equal(requests.length,1);
  assert.deepEqual(requests[0].messages,[{role:'user',content:[{type:'text',text:'今天天气怎么样？'}]}]);
  assert.equal(requests[0].provider,'test');assert.equal(requests[0].model,'test');
  f.tts().event({t:'pcm',turn:say.turn,piece:say.piece,pcm:Buffer.alloc(480,1).toString('base64')});
  f.tts().event({t:'done',turn:say.turn,piece:say.piece});
  const done=await waitFor(()=>f.wireMessages.find(e=>e.t==='finished'));
  f.send({t:'played',turn:done.turn,playbackId:done.playbackId});
  await waitFor(()=>!f.snapshot().assistantSpeaking);await sleep(35);
  assert.equal(f.wireMessages.filter(e=>e.t==='heard').length,1);assert.equal(direct,1);assert.equal(native,0);
  assert.equal(f.wireMessages.some(e=>e.t==='native-bound'),false);assert.equal(f.snapshot().sessionId,null);
  assert.deepEqual([histories,historyWrites,journalReads,journalWrites],[0,0,0,0]);
 }finally{f.dispose()}
});
