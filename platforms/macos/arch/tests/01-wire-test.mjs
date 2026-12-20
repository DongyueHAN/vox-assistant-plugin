import assert from 'node:assert/strict';
import {fitsVoiceText} from '../plugin/voice/text-budget.mjs';
import {EventEmitter} from 'node:events';
import {makeVoiceService} from '../plugin/voice/service.mjs';
import {WebSocketServer} from '../plugin/vendor/ws/wrapper.mjs';
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(sense=false,manualTts=false){
  let client, asr, tts, writes=[];
  const service=makeVoiceService({
    configure:()=>({health:()=>null,model:'synthetic',asr:sense?{role:'asr',native:true,args:['sense']}:{role:'asr'},tts:{role:'tts'}}),
    configureWake:()=>({wakeHealth:()=>null,kws:{role:'wake'}}),
    startWorker(config,out){
      const worker={out,write:()=>true,send(m){if(m.t==='say'){this.last=m;if(!manualTts)queueMicrotask(()=>{
        out({t:'pcm',turn:m.turn,piece:m.piece,pcm:'FwAWABUA'});
        out({t:'done',turn:m.turn,piece:m.piece});
      })} return true},close(){}};
      if(config.role==='asr')asr=worker;
      if(config.role==='tts')tts=worker;
      queueMicrotask(()=>out({t:'ready'}));
      return worker;
    },
    createHistory:()=>({add(role,value){writes.push({role,value})},close(){}}),
    reply:async(_c,_h,_s,emit)=>{emit('好的。','好的。');return '好的。'},
  });
  const open=WebSocketServer.prototype.handleUpgrade;
  WebSocketServer.prototype.handleUpgrade=function(_req,_socket,_head,callback){
    client=new EventEmitter();
    Object.assign(client,{readyState:1,bufferedAmount:0,messages:[],frames:[],send(m,opt){(opt?.binary?this.frames:this.messages).push(opt?.binary?m:JSON.parse(m))},ping(){},terminate(){this.readyState=3},close(){this.readyState=3}});
    callback(client);
  };
  try{
    service.upgrade({headers:{host:'127.0.0.1',origin:'http://127.0.0.1'},socket:{remoteAddress:'127.0.0.1'}},{},Buffer.alloc(0),{principal:{kind:'owner'}});
  }finally{WebSocketServer.prototype.handleUpgrade=open}
  return {client,writes,asrEvent:e=>asr.out(e),bye:()=>service.dispose(),msg:m=>client.emit('message',Buffer.from(JSON.stringify(m)),false),
    speak:text=>{asr.out({t:'onset'});asr.out({t:'final',text})},get tts(){return tts}};
}
const f=fixture();
try{
  f.msg({t:'start',protocol:1});await tick();
  const {epoch}=f.client.messages.find(m=>m.t==='hello');
  assert.ok(epoch);
  f.msg({t:'stop',epoch:'before-reconnect'});assert.equal(f.client.readyState,1);
  f.speak('测试一句');await tick();await tick();
  const done=f.client.messages.find(m=>m.t==='finished');
  assert.ok(done, JSON.stringify(f.client.messages));
  const thinking=f.client.messages.find(m=>m.t==='thinking');
  assert.equal(thinking.captureId,1);
  assert.equal(f.client.frames[0].readUInt32BE(4),done.playbackId);
  f.msg({t:'played',turn:done.turn,playbackId:done.playbackId+1,epoch});
  assert.equal(f.writes.filter(m=>m.role==='assistant').length,0);
  f.msg({t:'played',turn:done.turn,playbackId:done.playbackId,epoch:'previous'});
  assert.equal(f.writes.filter(m=>m.role==='assistant').length,0);
  f.msg({t:'played',turn:done.turn,playbackId:done.playbackId,epoch});
  f.msg({t:'played',turn:done.turn,playbackId:done.playbackId,epoch});
  assert.equal(f.writes.filter(m=>m.role==='assistant').length,1);
  f.msg({t:'stop',epoch});assert.equal(f.client.readyState,3);
}finally{f.bye()}
const legacy=fixture();
try{
  legacy.msg({t:'start'});await tick();
  assert.ok(!legacy.client.messages.some(m=>m.t==='hello'));
  legacy.speak('测试旧接口');await tick();await tick();
  const end=legacy.client.messages.find(m=>m.t==='finished');
  assert.equal(legacy.client.frames[0].length,10);
  legacy.msg({t:'played',turn:end.turn});
  assert.equal(legacy.writes.filter(m=>m.role==='assistant').length,1);
}finally{legacy.bye()}
console.log('PASS: isolated synthetic voice protocol epoch, separate input/playback, wrong ACK ignored, duplicate ACK ignored, old wire supported');


assert.equal(fitsVoiceText('甲'.repeat(1999)+'𠮷'),true);
assert.equal(fitsVoiceText('甲'.repeat(1999)+'𠮷家'),false);
assert.equal(fitsVoiceText('甲'+'\ud842'),false);
const g=fixture(true);
try{
  g.msg({t:'start',protocol:1});await tick();
  g.asrEvent({t:'onset',senseId:1});
  g.asrEvent({t:'final',senseId:1,text:'缺端点的话'});
  g.asrEvent({t:'onset',senseId:2});
  g.asrEvent({t:'endpoint',senseId:2,quietMs:576});
  g.asrEvent({t:'final',senseId:2,text:'我不是十八点到。',reason:'unverified-boundary'});
  assert.ok(g.client.messages.some(m=>m.t==='sense-review'&&m.text==='我不是十八点到。'));
  assert.equal(g.writes.length,0);
  g.asrEvent({t:'onset',senseId:3});
  g.asrEvent({t:'endpoint',senseId:3,quietMs:576});
  const complete='甲'.repeat(1999)+'𠮷';
  g.asrEvent({t:'final',senseId:3,text:complete});
  assert.equal(g.client.messages.find(m=>m.t==='heard')?.text,complete);
  assert.equal(g.writes[0]?.value,complete);
  await tick();await tick();
  const done=g.client.messages.find(m=>m.t==='finished');
  g.msg({t:'played',epoch:done.epoch,playbackId:done.playbackId,turn:done.turn});
  g.asrEvent({t:'onset',senseId:4});
  g.asrEvent({t:'endpoint',senseId:4,quietMs:576});
  g.asrEvent({t:'final',senseId:4,text:complete+'家'});
  assert.ok(g.client.messages.some(m=>m.code==='too-long'));
  assert.equal(g.client.messages.filter(m=>m.t==='heard').length,1);
}finally{g.bye()}
console.log('PASS: Unicode scalar boundary, malformed event leaves no capture row, uncertain cut requires local review, oversized final not sent');

const congested=fixture();
try{
  congested.msg({t:'start',protocol:1});await tick();
  congested.client.bufferedAmount=97000;
  congested.speak('模拟堵塞');await tick();await tick();
  assert.equal(congested.client.frames.length,0);
  assert.ok(congested.client.messages.some(m=>m.code==='playback-overload'));
  assert.ok(!congested.client.messages.some(m=>m.t==='finished'));
  assert.equal(congested.client.readyState,1);
  assert.equal(congested.writes.filter(m=>m.role==='assistant').length,0);
}finally{congested.bye()}
const flush=fixture(false,true);
try{
  flush.msg({t:'start',protocol:1});await tick();
  flush.speak('旧一轮');await tick();
  const first=flush.tts.last;
  flush.speak('新一轮');await tick();
  assert.equal(flush.tts.last.turn,first.turn);
  flush.tts.out({t:'error',turn:first.turn,piece:first.piece});
  const next=flush.tts.last;
  assert.notEqual(next.turn,first.turn);
  flush.tts.out({t:'done',turn:first.turn,piece:first.piece});
  flush.tts.out({t:'pcm',turn:first.turn,piece:first.piece,pcm:'FwAWABUA'});
  assert.equal(flush.client.frames.length,0);
  flush.tts.out({t:'pcm',turn:next.turn,piece:next.piece,pcm:'FwAWABUA'});
  flush.tts.out({t:'done',turn:next.turn,piece:next.piece});
  assert.equal(flush.client.frames.length,1);
  assert.equal(flush.client.messages.find(m=>m.t==='finished').turn,next.turn);
}finally{flush.bye()}
console.log('PASS: congested PCM turn discarded without history; TTS tagged error releases cancelled slot; old PCM/done fenced');
