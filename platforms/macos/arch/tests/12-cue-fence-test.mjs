// Emulate only the clock, audio tracks, and MessagePort/WS surfaces. Execute
// the production renderer teardown and cue functions, not a reimplementation.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const src=readFileSync(new URL('../renderer-src/10-media-session.jsfrag',import.meta.url),'utf8');
function excerpt(from,to){
  const start=src.indexOf(from),end=src.indexOf(to,start+from.length);
  assert.ok(start>=0&&end>start,from);
  return src.slice(start,end);
}
const transport=excerpt('  function stop(message','  function keepWorkVisible(')
  +excerpt('  function cancelCue(','  function paintWakeOpen(');
const receiver=excerpt('      run.input.port.onmessage=','      clearTimeout(run.pending);if(run.wake)');
const bind=new vm.Script(
  'let current=null,pendingQueue=null,chooser=null,disposed=false,unwatchWork=null;\n'
  +transport+'\n'
  +'({mount(run){current=run;'+receiver+';return run.input.port.onmessage},'
  +'resume(run){restartAfterCue(run,run.cue)},isActive:()=>!!current})');

function fixture(){
  let now=0,seq=0,readbackCancels=0;
  const tasks=new Map(), messages=[];
  const ui=bind.runInNewContext({
    ArrayBuffer,pendingQueue:null,cancelPurpleVoiceReadback(){readbackCancels++},clearSenseReview(){},cancelAnimationFrame(){},onMouth(){},
    paint(phase,message){messages.push([phase,message])},paintWakeOpen(){},
    setTimeout(fn,n){const id=++seq;tasks.set(id,{fn,at:now+n});return id},
    clearTimeout(id){tasks.delete(id)}
  });
  const tick=n=>{
    const end=now+n;
    for(;;){
      const next=[...tasks].filter(([,item])=>item.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
      if(!next)break;
      tasks.delete(next[0]);now=next[1].at;next[1].fn();
    }
    now=end;
  };
  function create({cueId=1,portFailure=false}={}){
    const posted=[],sent=[],pcm=[],released=[];
    const run={
      wake:true,cue:{id:cueId,node:null,resuming:false},epoch:'synthetic',sources:new Set(),
      releaseMediaGuards:Object.assign(()=>released.push('guard'),{fresh:()=>true}),
      input:{disconnect:()=>released.push('worklet'),port:{
        postMessage(m){if(portFailure)throw Error('test port failure');posted.push(m)}
      }},
      stream:{getTracks:()=>[{stop:()=>released.push('mic')}]},
      context:{state:'running',close:async()=>released.push('context')},
      socket:{readyState:1,bufferedAmount:0,
        send(m){if(m instanceof ArrayBuffer)pcm.push(m);else sent.push(JSON.parse(m))},
        close(){this.readyState=3;released.push('socket')}}
    };
    const dispatch=ui.mount(run);
    return {run,posted,sent,pcm,released,
      receive:data=>dispatch({data}),resume:()=>ui.resume(run),
      ack:(id=cueId)=>dispatch({data:{t:'cue-resumed',id}})};
  }
  return {create,tick,messages,isActive:ui.isActive,readbackCancels:()=>readbackCancels};
}

{
  const f=fixture(),a=f.create({cueId:12});
  const stale=new ArrayBuffer(1024),fresh=new ArrayBuffer(1024);
  a.receive(stale);a.ack(); // no resume request yet
  assert.equal(a.sent.length,0);
  a.resume();assert.equal(a.posted.length,1);
  assert.equal(a.posted[0].t,'cue-resume');
  a.receive(stale);a.ack(11);f.tick(15);
  assert.equal(a.pcm.length,0);assert.equal(a.sent.length,0);
  a.ack();
  assert.deepEqual(a.sent,[{id:12,t:'cue-done',epoch:'synthetic'}]);
  assert.equal(a.posted.length,1); // no second reset after a verified ACK
  a.receive(fresh);a.ack();f.tick(120);
  assert.deepEqual(a.pcm,[fresh]);assert.equal(a.sent.length,1);assert.equal(f.isActive(),true);
  assert.equal(f.readbackCancels(),0);
}
{
  const f=fixture(),a=f.create();
  const stale=new ArrayBuffer(1024);
  a.resume();f.tick(74);a.receive(stale);
  assert.equal(f.isActive(),true);assert.equal(a.pcm.length,0);
  f.tick(1);
  assert.equal(f.isActive(),false);
  assert.deepEqual(a.sent,[{t:'stop',epoch:'synthetic'}]);
  assert.ok(a.released.includes('mic')&&a.released.includes('socket'));
  assert.equal(f.readbackCancels(),1);
  assert.equal(a.posted.length,1);
  assert.match(f.messages[0][1],/麦克风已关闭/);
  a.ack();a.receive(stale);
  assert.equal(a.pcm.length,0);
  // A new call can reuse cue id 1. A delayed callback from the old port
  // must not release the new call, or write to either call's connection.
  const b=f.create();
  b.resume();a.ack();a.receive(stale);
  assert.equal(b.sent.length,0);assert.equal(b.pcm.length,0);
  b.ack();const fresh=new ArrayBuffer(1024);b.receive(fresh);
  assert.deepEqual(b.sent,[{id:1,t:'cue-done',epoch:'synthetic'}]);
  assert.deepEqual(b.pcm,[fresh]);assert.equal(a.sent.length,1);
}
for(const mode of ['missing','port-failure']){
  const f=fixture(),a=f.create({portFailure:mode==='port-failure'});
  if(mode==='missing')a.run.input=null;
  a.resume();f.tick(150);a.ack();a.receive(new ArrayBuffer(1024));
  assert.equal(f.isActive(),false,mode);
  assert.deepEqual(a.sent,[{t:'stop',epoch:'synthetic'}]);
  assert.equal(a.pcm.length,0);assert.equal(f.readbackCancels(),1,mode);
}
console.log('PASS: exact cue ACK, stale/missing ACK closes without old PCM, next call accepts only its own ACK, missing/failed port closes safely');
