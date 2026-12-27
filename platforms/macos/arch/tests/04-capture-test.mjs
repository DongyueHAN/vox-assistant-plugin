// Run the actual registered worklet in a controlled VM. No devices or audio apps.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const RATE=16000,FRAME=512;
const code=readFileSync(new URL('../plugin/voice/input.js',import.meta.url),'utf8');
function open(sampleRate){
  let Processor;
  let seen=0;
  const events=[], frames=[];
  class AudioWorkletProcessor{
    constructor(){
      this.port={postMessage(value,transfer){
        if(ArrayBuffer.isView(value))assert.fail('must transfer the frame buffer, not a view');
        if(transfer){
          assert.deepEqual(Array.from(transfer),[value]);
          const frame=structuredClone(value,{transfer:[value]});
          assert.equal(frame.byteLength,FRAME*2);
          assert.equal(value.byteLength,0);
          frames.push({at:seen,pcm:new Int16Array(frame)});
        }else events.push({at:seen,...value});
      }};
    }
  }
  runInNewContext(code,{sampleRate,AudioWorkletProcessor,registerProcessor(name,P){
    assert.equal(name,'vox-purple-capture');
    assert.equal(Processor,undefined);Processor=P;
  }});
  assert.ok(Processor);
  const processor=new Processor();
  return {frames,events,
    control(data){processor.port.onmessage({data})},
    send(channels=[]){seen+=channels[0]?.length||0;assert.equal(processor.process([channels]),true)},
    pcm(){return frames.flatMap(({pcm})=>Array.from(pcm))}
  };
}
function feed(w,channels,sizes=[128]){
  for(let i=0,k=0;i<channels[0].length;k++){
    const end=Math.min(channels[0].length,i+sizes[k%sizes.length]);
    w.send(channels.map(ch=>ch.subarray(i,end)));
    i=end;
  }
}
function tone(rate,hz,len=Math.floor(rate*0.437),gain=.5){
  return Float32Array.from({length:len},(_,i)=>gain*Math.sin(2*Math.PI*hz*i/rate));
}
function gainAt(rate,hz){
  const w=open(rate);
  feed(w,[tone(rate,hz)]);
  const pcm=w.pcm().slice(FRAME);
  return Math.sqrt(pcm.reduce((s,v)=>s+(v/32768)**2,0)/pcm.length)/(.5/Math.sqrt(2));
}

for(const rate of [8000,16000,44100,48000,96000,192000]){
  test(rate+' Hz preserves 16 kHz mono frames and first packet phase',()=>{
    const w=open(rate);
    const perFrame=FRAME*rate/RATE;
    const count=Math.ceil(perFrame*5.25);
    w.send();
    feed(w,[new Float32Array(count).fill(.25)]);
    assert.equal(w.frames.length,5);
    for(let frame=1;frame<=5;frame++){
      const {at,pcm}=w.frames[frame-1];
      assert.ok(at>=perFrame*frame-1&&at<perFrame*frame+129);
      if(frame>=2)assert.ok(pcm.every(x=>x===8192));
    }
  });
}

for(const rate of [44100,48000,96000,192000]){
  test(rate+' Hz preserves useful speech band and suppresses folded tones',()=>{
    const low=gainAt(rate,1000), mid=gainAt(rate,4000), high=gainAt(rate,6000);
    assert.ok(low>.95&&low<1.02,low);
    assert.ok(mid>.84&&mid<1.02,mid);
    assert.ok(high>.70&&high<1.02,high);
    for(const hz of [8250,9000,10000,12000,18000]){
      const gain=gainAt(rate,hz);
      assert.ok(gain<.008,'folded '+hz+' Hz at '+rate+' Hz: '+gain);
    }
  });
}

test('resampling and filtering do not depend on callback quantum boundaries',()=>{
  for(const rate of [44100,48000,96000]){
    const a=open(rate),b=open(rate);
    const x=tone(rate,1793,Math.floor(rate*.29)), y=tone(rate,4371,x.length,.15);
    feed(a,[x,y]);feed(b,[x,y],[1,17,127,257,33]);
    assert.deepEqual(a.pcm(),b.pcm());
  }
});

test('stereo cancellation, non-finite samples and PCM clipping',()=>{
  const rate=48000,w=open(rate),x=tone(rate,1475,rate*.16);
  const y=Float32Array.from(x,x=>-x);
  feed(w,[x,y]);
  assert.ok(w.pcm().length>0&&w.pcm().every(v=>v===0));
  const bad=open(rate),v=new Float32Array(rate*.16).fill(Infinity);
  feed(bad,[v],[31]);
  assert.ok(bad.pcm().every(z=>z===0));
  const pos=open(rate),neg=open(rate);
  feed(pos,[new Float32Array(2048).fill(2)]);feed(neg,[new Float32Array(2048).fill(-2)]);
  assert.equal(pos.frames[0].pcm[200],32767);
  assert.equal(neg.frames[0].pcm[200],-32768);
});

test('cue barriers clear partial packets and filter history; stale cue messages do not release or re-pause input',()=>{
  const w=open(48000),short=new Float32Array(300).fill(.8);
  w.send([short]);assert.equal(w.frames.length,0);
  w.control({t:'cue-pause',id:4});
  w.send([new Float32Array(1700).fill(1)]);
  w.control({t:'cue-resume',id:3});
  w.send([new Float32Array(1600).fill(.4)]);
  assert.equal(w.frames.length,0);
  assert.equal(w.events.length,0);
  w.control({t:'cue-resume',id:4});
  w.control({t:'cue-pause',id:4});
  w.control({t:'cue-pause',id:3});
  assert.deepEqual(w.events.map(({t,id})=>({t,id})),[{t:'cue-resumed',id:4}]);
  feed(w,[new Float32Array(1536)]);
  assert.equal(w.frames.length,1);
  assert.ok(w.frames[0].at>w.events[0].at);
  assert.ok(w.frames[0].pcm.every(z=>z===0));
  w.control({t:'cue-resume',id:4});assert.equal(w.events.length,1);
});

test('filter impulse peak adds approximately 1 ms, not another packet of delay',()=>{
  for(const rate of [44100,48000,96000]){
    const w=open(rate), x=new Float32Array(Math.round(rate*.16));
    const impulse=Math.floor(rate*.045);
    x[impulse]=.5;feed(w,[x]);
    const pcm=w.pcm();let i=0;
    for(let n=1;n<pcm.length;n++)if(Math.abs(pcm[n])>Math.abs(pcm[i]))i=n;
    const lag=1000*(i/RATE-impulse/rate);
    assert.ok(lag>.8&&lag<1.2,lag);
  }
});
