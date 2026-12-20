// Run from repository root (verified on Node v24.14.0):
//   node platforms/macos/arch/tests/23-voice-liveness-fixture-test.mjs
// The default (and --assert-contract) enforces the repaired contract.
// --characterize-baseline runs only the original gap probes for older source.
// "played" is a renderer protocol ACK, not proof any sound left a speaker.
// This runs the production host service with deterministic fake clock, worker,
// authenticated upgrade, journal and PCM. No renderer/audio device or provider.
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import test from 'node:test';
import {makeVoiceService, VOICE_HISTORY_SCOPE} from '../plugin/voice/service.mjs';
import {wire} from '../plugin/voice/wire-contract.mjs';
import {WebSocketServer} from '../plugin/vendor/ws/wrapper.mjs';



const SECOND = 1_000;
const FRAME_MS = 32; // Production input contract: 512 samples at 16,000 Hz.
const DECODER_AFTER_ENDPOINT_MS = 12 * SECOND; // Existing service timeout.
const NATIVE_CAPTURE_MAX_MS = 120 * SECOND; // sense.rs: 3,750 active frames.
const LOST_ONSET_BOUND_MS = 125 * SECOND; // Native cap + 5 s of onset slack.
const LOST_PLAYED_BOUND_MS = 30 * SECOND; // Broad liveness gate for the original probe.
const V1_RECEIPT_MS=17 * SECOND,LEGACY_RECEIPT_MS=56_192;
const PCM_FRAME = Buffer.alloc(1024);
const MOCK_PCM = Buffer.alloc(wire.maxPcmBytes).toString('base64');
const ROUTE = {provider:'fixture',model:'mock'};
const TEXT = '请复述十八分钟，不是八分钟。';
const ANSWER = '十八分钟，不是八分钟。';
const settle = () => new Promise(resolve => setImmediate(resolve));

async function fixture(t, {wake=false,legacy=false,outputFrames=1}={}) {
  const epochZero=1700000000000;let stalledClock=0;
  t.mock.timers.enable({apis:['setTimeout','setInterval','Date'],now:epochZero});
  t.mock.method(performance,'now',()=>Date.now()-epochZero+stalledClock);
  const messages=[], frames=[], requests=[], saved=[], workers=new Map(), ttsWorkers=[];
  const ws=Object.assign(new EventEmitter(),{
    readyState:1,bufferedAmount:0,pingCount:0,
    send(payload,opt) {
      if(opt?.binary) frames.push({turn:payload.readUInt32BE(0),playbackId:legacy?null:payload.readUInt32BE(4),
        bytes:payload.length-(legacy?wire.legacyHeaderBytes:wire.headerBytes)});
      else messages.push(JSON.parse(payload));
    },
    ping() { ++this.pingCount;this.emit('pong'); }, // Ensure heartbeat can't mask the gap.
    terminate() { this.readyState=3; },
    close() { this.readyState=3; }
  });
  const journal={
    async recent(){return [];},
    async save(_route,pair){saved.push(pair);}
  };
  const config=()=>({
    route:ROUTE,routeActive:()=>true,health:()=>null,wakeHealth:()=>null,
    model:ROUTE.model,asr:{role:'asr',native:true,args:['sense']},
    tts:{role:'tts'},kws:{role:'kws'},journal,memory:true
  });
  const service=makeVoiceService({
    configureSession:config,configureWake:config,
    createHistory(){assert.fail('fixture must not write plaintext history');},
    startWorker(conf,emit) {
      const worker={closed:false,packets:0,playing:false,emit,cancels:0,jobs:[],
        close(){this.closed=true;},
        send(m){
          if(m.pcm){++this.packets;this.playing=m.playing===true;}
          if(m.t==='cancel')++this.cancels;
          if(m.t==='say')queueMicrotask(()=>{
            this.jobs.push(m);
            const {turn,piece}=m;
            for(let i=0;i<outputFrames;i++)emit({t:'pcm',turn,piece,pcm:MOCK_PCM});
            if(this!==ttsWorkers[0])emit({t:'done',turn,piece});
          });
          return !this.closed;
        }
      };
      workers.set(conf.role,worker);
      if(conf.role==='tts')ttsWorkers.push(worker);
      queueMicrotask(()=>emit({t:'ready'}));
      return worker;
    },
    async reply(_config,history,signal,feed){
      assert.equal(signal.aborted,false);
      requests.push(...history);
      feed(ANSWER,ANSWER);
      return ANSWER;
    }
  });
  t.after(()=>service.dispose());
  const mount=WebSocketServer.prototype.handleUpgrade;
  WebSocketServer.prototype.handleUpgrade=(_req,_socket,_head,accept)=>accept(ws);
  try {
    service.upgrade({headers:{origin:'http://127.0.0.1',host:'127.0.0.1'},
      socket:{remoteAddress:'127.0.0.1'}},{},Buffer.alloc(0),{principal:{kind:'owner'}});
  } finally {
    WebSocketServer.prototype.handleUpgrade=mount;
  }
  const last=kind=>messages.findLast(e=>e.t===kind);
  const send=(m,base=false)=>ws.emit('message',Buffer.from(JSON.stringify({
    ...(!base&&!legacy?{epoch:last('hello').epoch}:{}),...m
  })),false);
  const advance=ms=>t.mock.timers.tick(ms);
  const packet=()=>ws.emit('message',PCM_FRAME,true);
  const captureFor=ms=>{
    for(let left=ms;left>0;left-=FRAME_MS){
      advance(Math.min(FRAME_MS,left));
      if(service.active())packet();
    }
  };
  const ack=({turn,playbackId},extra)=>send({t:'played',turn,...(legacy?{}:{playbackId}),...extra});
  const begin=(id=1)=>workers.get('asr').emit({t:'onset',senseId:id});
  const endpoint=(id=1)=>workers.get('asr').emit({t:'endpoint',senseId:id,quietMs:576});
  const finalize=(id=1,text=TEXT)=>workers.get('asr').emit({t:'final',senseId:id,text});
  const finish=async()=>{begin();endpoint();finalize();await settle();return last('finished');};
  send({t:wake?'arm':'start',...(legacy?{}:{protocol:wire.version}),mode:'model',...ROUTE,
    consent:true,memory:true,journal:true,historyScope:VOICE_HISTORY_SCOPE,...(!wake?{history:false}:{})},true);
  await settle();
  assert.ok(last('ready'));
  if(wake){
    assert.equal(last('ready').wake,true);
    packet();
    workers.get('kws').emit({t:'wake',from:1});
    await settle();
    // Current explicit model wake gate: 12 new quiet 32ms frames, never a replay.
    for(let i=0;i<12;i++){advance(FRAME_MS);packet();}
    assert.ok(last('wake-ready'));
  }
  const elapseWithoutRunningTimers=ms=>{stalledClock+=ms;};
  return {service,ws,messages,frames,requests,saved,workers,last,packet,advance,captureFor,
    ack,begin,endpoint,finalize,finish,send,elapseWithoutRunningTimers,ttsWorkers};
}

async function voice(f,n){
 f.begin(n);f.endpoint(n);f.finalize(n);await settle();
}
function workerEvent(worker,job,t,extra={}){
 worker.emit({t,turn:job.turn,piece:job.piece,...extra});
}
test('first cancellation owns deadline; later barge-in cannot postpone latest audible transport',async t=>{
 const f=await fixture(t);
 await voice(f,1);
 const original=f.ttsWorkers[0], old=original.jobs[0];
 assert.ok(old);assert.equal(f.frames.length,1);
 f.advance(100);await voice(f,2);
 assert.equal(original.cancels,1);
 f.advance(5000);await voice(f,3);
 f.advance(999);await settle();
 assert.equal(original.closed,false);assert.equal(f.frames.length,1);
 f.advance(1);await settle();
 assert.equal(original.closed,true,'worker must be recovered at first absolute deadline');
 assert.equal(f.ttsWorkers.length,2);
 await settle();
 const now=f.ttsWorkers[1], latest=now.jobs[0], num=f.frames.length;
 assert.ok(latest);assert.notEqual(latest.turn,old.turn);
 assert.equal(num,2);assert.equal(f.frames.at(-1).turn,latest.turn);
 assert.equal(f.requests.length,3,'no automatic provider repeat');
 workerEvent(original,old,'pcm',{pcm:MOCK_PCM});
 workerEvent(original,old,'done',{aborted:true});
 workerEvent(original,old,'error',{code:'old'});
 await settle();
 assert.equal(f.frames.length,num);
 assert.equal(f.last('finished').turn,latest.turn);
 assert.equal(f.saved.length,0);
 f.ack(f.last('finished'));await settle();assert.equal(f.saved.length,1);
});
test('matching cancel terminal releases slot before deadline and cancels the watchdog',async t=>{
 const f=await fixture(t);
 await voice(f,1);const w=f.ttsWorkers[0], old=w.jobs[0];
 f.advance(10);await voice(f,2); assert.equal(w.cancels,1);
 workerEvent(w,{...old,piece:old.piece+1},'done',{aborted:true});
 await settle();assert.equal(w.jobs.length,1);
 workerEvent(w,old,'done',{aborted:true});
 await settle();assert.equal(w.jobs.length,2);assert.equal(f.frames.length,2);
 f.advance(6001);await settle();assert.equal(w.closed,false);assert.equal(f.ttsWorkers.length,1);
 assert.equal(f.requests.length,2);
});
test('armed model voice closes at first missed cancel deadline; never silently restarts authority',async t=>{
 const f=await fixture(t,{wake:true});
 await voice(f,1);const w=f.ttsWorkers[0], old=w.jobs[0];assert.ok(old);
 f.advance(100);await voice(f,2);assert.equal(w.cancels,1);
 f.advance(5000);await voice(f,3);
 f.advance(1000);await settle();
 assert.equal(w.closed,true);assert.equal(f.service.active(),false);
 assert.equal(f.last('error')?.code,'tts-timeout');
 assert.equal(f.ttsWorkers.length,1);assert.equal(f.saved.length,0);
 workerEvent(w,old,'pcm',{pcm:MOCK_PCM}); await settle();
 assert.equal(f.frames.length,1);assert.equal(f.requests.length,3);
});

test('the same old job receives only one cancel through repeatedly completed input',async t=>{
 const f=await fixture(t);await voice(f,1);const w=f.ttsWorkers[0];
 f.advance(50);await voice(f,2);
 f.advance(100);await voice(f,3);
 f.advance(100);await voice(f,4);
 assert.equal(w.cancels,1);assert.equal(f.requests.length,4);assert.equal(f.frames.length,1);
});
