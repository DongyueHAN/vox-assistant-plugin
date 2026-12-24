import assert from 'node:assert/strict';
import test from 'node:test';
import {turnCompletion} from '../src/turn-completion.js';
import {createCompletionEdges,ringCompletionOnce,playPinnedCompletion} from '../scripts/completion-renderer.mjs';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
let n=0;
const event=(type,data,append=false)=>({type,data,seq:n++,...append?{surfaceOp:'append'}:{}});
const turn=t=>event('turn/start',{turn:t}),human=(kind='user',rpcId='normal')=>event('user/message',{source:{kind,rpcId}},true);
const end=(t,kind)=>event('turn/end',{turn:t,reason:{kind}});
test('success cursor: no mid-step, retries or failed/aborted assistants; no prompt retention',()=>{
 let s=turnCompletion.init();const go=(...rows)=>{for(const r of rows)s=turnCompletion.apply(s,r);return turnCompletion.wire.view(s)};
 assert.equal(go(turn(1),human(),event('assistant/message',{}),event('tool/call',{}),event('step/end',{})),-1);
 assert.equal(go(event('assistant/attempt',{}),event('step/start',{}),event('assistant/message',{})),-1);
 const final=end(1,'completed');assert.equal(go(final),final.seq);const prev=final.seq;
 for(const [t,reason] of [[2,'aborted'],[3,'error'],[4,'interrupted']])assert.equal(go(turn(t),human(),end(t,reason)),prev);
 assert.equal(go(turn(5),human('system'),end(5,'completed')),prev);
 assert.equal(go(turn(6),human('user','vox-spoken-voice'),end(6,'completed')),prev);
 assert.equal(go(turn(7),human('retry'),end(6,'completed')),prev);assert.ok(go(end(7,'completed'))>prev);
 assert.equal(JSON.stringify(s).includes('normal'),false);
});
test('only live visible cursor advances fire: reload/reconnect, permissions, cold hydration, active session changes',()=>{
 const events=createCompletionEdges(),a=(n)=>({id:'a',turnCursor:n}),b=(n)=>({id:'b',turnCursor:n});
 const send=(rows,phase=true)=>events(rows,phase).map(x=>x.sessionId);
 assert.deepEqual(send([a(20),b(-1)]),[]);assert.deepEqual(send([b(-1),a(20)]),[]);
 assert.deepEqual(send([b(2),a(22)]),['b','a']);assert.deepEqual(send([a(20),b(2)]),[]);
 assert.deepEqual(send([a(22),b(2)]),[]);
 assert.deepEqual(send([a(23),b(2)],false),[]);assert.deepEqual(send([a(23),b(2)]),[]);
 assert.deepEqual(send([a(24)]),['a']);assert.deepEqual(send([b(20),a(24)]),[]);
 assert.deepEqual(send([a(undefined),b(20)]),[]);assert.deepEqual(send([a(28),b(20)]),[]);
});
test('shipped Mac and Windows inboxes distinguish one successful turn from passive goal/idle: no historical chime',()=>{
 const code=readFileSync(new URL('../client.js',import.meta.url),'utf8');
 const chunks=[...code.matchAll(/\/\/ A full, permission-filtered snapshot owns the inbox\.[\s\S]*?g\.VoxPurpleReminders = \{createInbox\};\s*\}\)\(globalThis\);/g)];
 assert.equal(chunks.length,2);
 for(const [raw] of chunks){const sandbox={};runInNewContext(raw,sandbox);const frames=[];
  const inbox=sandbox.VoxPurpleReminders.createInbox(f=>frames.push(f));
  const sample=(cursor,running=false,phase='ready',completionId=null)=>inbox.accept({phase,sessions:[{id:'a',title:'Test',turnCursor:cursor,running,completionId,pending:[]}]});
  sample(10);sample(10,true);sample(10,false);assert.ok(!frames.some(f=>f.sound||f.bubble));
  sample(11);let f=frames.at(-1);assert.equal(f.sound,'turn');assert.equal(f.bubble.native,true);
  inbox.dismiss(f.bubble.key);sample(11);assert.equal(frames.at(-1).bubble,null);assert.equal(frames.filter(f=>f.sound==='turn').length,1);
  sample(12,false,'unverified');sample(12);assert.equal(frames.filter(f=>f.sound==='turn').length,1);
  sample(12,false,'ready','goal:1');assert.equal(frames.at(-1).sound,false);assert.equal(frames.at(-1).bubble.kind,'complete');
 }
});

test('two same-origin renderers share one audible receipt; mute or blocked autoplay must not claim it',async()=>{
  let saved=null,tail=Promise.resolve(),rung=0;
  const env={crypto:globalThis.crypto,navigator:{locks:{request(_key,f){const p=tail.then(f);tail=p.catch(()=>{});return p}}},
    localStorage:{getItem:()=>saved,setItem:(_k,v)=>{saved=v}}};
  const key='fake-session-for-test:success:18',ring=async()=>{rung++;return true};
  assert.equal(await ringCompletionOnce(key,()=>false,env),false);
  await Promise.all([ringCompletionOnce(key,ring,env),ringCompletionOnce(key,ring,env)]);
  assert.equal(rung,1);assert.ok(!saved.includes('fake-session-for-test'));await ringCompletionOnce(key+'1',ring,env);assert.equal(rung,2);
});
test('explicit local cue selects the existing fixed PCM only; default or missing audio uses the original bell',()=>{
 let scheduled=0,disconnected=0,done=0,src;
 const audio={destination:{},createBuffer(_ch,len,hz){assert.equal(hz,24000);return {getChannelData:()=>new Float32Array(len)}},
   createBufferSource(){return src={connect(){},disconnect(){disconnected++},start(){scheduled++}}}};
 const bytes=Buffer.alloc(12000).toString('base64'),cues=['',bytes,''];
 assert.equal(playPinnedCompletion(audio,cues,-1,()=>{}),false);
 assert.equal(playPinnedCompletion(audio,cues,0,()=>{}),false);
 assert.ok(playPinnedCompletion(audio,cues,1,()=>{done++}));assert.equal(scheduled,1);src.onended();assert.deepEqual([done,disconnected],[1,1]);
});
