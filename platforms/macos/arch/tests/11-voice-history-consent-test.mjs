
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {readFileSync} from 'node:fs';
import {registerDshModelHost,speakThroughDsh} from '../plugin/voice/dsh-route.mjs';
import {VOICE_HISTORY_SCOPE} from '../plugin/voice/service.mjs';
import {createSafeVoiceJournal} from '../plugin/voice/safe-journal.mjs';
import {WebSocketServer} from '../plugin/vendor/ws/wrapper.mjs';

const route={provider:'fixture',model:'regular'},other={...route,model:'other'};
const legacy={user:'old untyped provenance',assistant:'legacy reply'};
const mismatch={user:'warm source mismatch',assistant:'mislabeled slot',source:'typed'};
const voiceInText={user:'voice canary in typed slot',assistant:'mislabeled slot',source:'voice'};
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const seed={
  purplevoicehistory:new Map([['typed.'+id(1),{...route,source:'typed',time:1,...legacy}]]),
  purplevoicewarm:new Map([['recent',[{...route,pairs:[legacy,voiceInText],voicePairs:[mismatch]}]]])
};
const fakeContext={workspaceRegistry:{archivedSessionIds:[]},
  sessionQuery:{readSession(){assert.fail('model context must not read original sessions');}},
  storageDomain:{async open(spec){
    const records=seed[spec.name]??=new Map(),tableSpec=Object.values(spec.tables)[0];
    for(const [key,value] of records)records.set(key,tableSpec.valueSchema.parse(value));
    return {table:()=>({get:key=>records.get(key),entries:()=>records.entries(),async put(key,value){
      records.set(key,tableSpec.valueSchema.parse(value));
    }}),async close(){}};
  }}
};
const signal=new AbortController().signal;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const journal=createSafeVoiceJournal(fakeContext,{clock:()=>2});
assert.deepEqual(await journal.recent(route,'typed'),[]);
assert.deepEqual(await journal.recent(route,'voice'),[]);
assert.deepEqual(await journal.recent(route,'unexpected'),[]);
assert.equal((await journal.typedStatus(id(1),route)).user,legacy.user);
assert.equal((await journal.timeline()).rows[0].user,legacy.user);
for(let i=0;i<4;i++)await journal.save(route,{user:'voice history '+i,assistant:'voice reply '+i});
await journal.save(other,{user:'other route voice',assistant:'other route reply'});
for(let i=0;i<4;i++)await journal.saveTyped(id(2+i),route,'typed history '+i,'typed reply '+i,signal);
await journal.saveTyped(id(10),other,'other route typed','other typed reply',signal);
await journal.save(route,{user:'voice history 4',assistant:'voice reply 4'});
const voice=await journal.recent(route,'voice');
assert.deepEqual(voice.map(pair=>pair.source),['voice','voice','voice']);
assert.deepEqual(voice.map(pair=>pair.user),['voice history 2','voice history 3','voice history 4']);
assert.deepEqual((await journal.recent(route,'typed')).map(pair=>pair.user),['typed history 1','typed history 2','typed history 3']);
assert.deepEqual((await journal.recent(other,'voice')).map(pair=>pair.user),['other route voice']);

const requests=[],workers=new Map(),routes=new Map();
const llm={listProviders:()=>[{id:route.provider,name:'synthetic'}],async prepareCall(config){
  return{config,async *stream(message){
    requests.push(message.messages);yield {type:'text-delta',text:'Good.',index:0};
    yield {type:'finish',reason:{kind:'stop'}};
  }};
}};
// Direct model boundary must also fail closed; its checks cannot rely solely on cache structure.
for(const [mode,pairs] of [['voice',[legacy,mismatch]],['typed',[legacy,voiceInText]]]){
  for(const pair of pairs)await assert.rejects(speakThroughDsh(llm,route,'new text',signal,()=>{},[pair],mode),/dsh-route/);
}
assert.equal(requests.length,0);

const journalAccess={...journal,async recent(selection,mode){
  const selected=await journal.recent(selection,mode);
  // Simulate a bad upstream cache/cache version. The live model adapter is
  // responsible for rejecting provenance errors, not just relying on storage.
  return [...selected,legacy,mode==='voice'?mismatch:voiceInText];
}};
const app=registerDshModelHost({
  register(spec){assert.equal(spec.auth,'required');routes.set(spec.path,spec.handler);return()=>routes.delete(spec.path)},
  registerUpgrade(spec){assert.equal(spec.auth,'required');routes.set(spec.path,spec.handler);return()=>routes.delete(spec.path)}
},llm,{journal:journalAccess,mediaConfig:()=>({
  health:()=>null,wakeHealth:()=>null,asr:{role:'asr'},tts:{role:'tts'},kws:{role:'wake'}
}),voiceOptions:{
  createHistory(){assert.fail('synthetic fixture must not write plaintext history');},
  startWorker(conf,out){
    workers.set(conf.role,out);
    queueMicrotask(()=>out({t:'ready'}));
    return {
      close(){workers.delete(conf.role)},
      send(m){if(m.t==='say')queueMicrotask(()=>{
        out({t:'pcm',turn:m.turn,piece:m.piece,pcm:'FwAWABUA'});
        out({t:'done',turn:m.turn,piece:m.piece});
      });return true;}
    };
  }
}});
function connect(){
  const mount=WebSocketServer.prototype.handleUpgrade;
  const ws=new EventEmitter();
  Object.assign(ws,{readyState:1,bufferedAmount:0,messages:[],send(m,opt){if(!opt?.binary)this.messages.push(JSON.parse(m))},
    ping(){},terminate(){this.readyState=3},close(){this.readyState=3}});
  WebSocketServer.prototype.handleUpgrade=(_req,_socket,_head,accept)=>accept(ws);
  try{
    routes.get('/dsh-purple-live/v1/call')({headers:{host:'127.0.0.1',origin:'http://127.0.0.1'},
      socket:{remoteAddress:'127.0.0.1'}},{},Buffer.alloc(0),{principal:{kind:'owner'}});
  }finally{WebSocketServer.prototype.handleUpgrade=mount}
  const msg=payload=>ws.emit('message',Buffer.from(JSON.stringify(payload)),false);
  return {ws,msg};
}
async function sendTyped(text){
  async function command(name,intent,body){
    const path='/dsh-purple-live/v1/dsh/'+name;
    const req=Readable.from([JSON.stringify(body)]);
    Object.assign(req,{method:'POST',url:path,socket:{remoteAddress:'127.0.0.1'},headers:{host:'localhost:8899',
      origin:'http://localhost:8899','content-type':'application/json','x-purple-intent':intent}});
    const res=Object.assign(new EventEmitter(),{writeHead(status){this.status=status;this.headersSent=true;},
      end(raw){this.body=JSON.parse(raw);this.writableEnded=true;}});
    await routes.get(path)(req,res,{principal:{kind:'owner'}});
    assert.equal(res.status,200);return res.body;
  }
  const {requestId}=await command('typed-lease','prepare-typed',{...route,consent:true});
  const result=await command('typed','send-typed',{...route,text,requestId,consent:true});
  assert.equal(result.row.user,text);
}
const modelSelection={mode:'model',...route,consent:true,memory:true,journal:true};
try{
  for(const t of ['start','arm']){
    for(const scope of [undefined,'mixed-v0','typed-only-v1']){
      const client=connect();client.msg({t,...modelSelection,historyScope:scope});
      assert.equal(client.ws.messages.at(-1)?.code,'dsh-history-consent');
      assert.equal(workers.size,0,'stale scope must fail before starting mic-related workers');
      assert.equal(requests.length,0);
    }
  }
  const armed=connect();armed.msg({t:'arm',...modelSelection,historyScope:VOICE_HISTORY_SCOPE});
  await tick();assert.equal(armed.ws.messages.at(-1).wake,true);
  assert.equal(requests.length,0,'arm only starts local KWS standby');
  armed.msg({t:'stop'});

  const manual=connect();manual.msg({t:'start',...modelSelection,history:false,historyScope:VOICE_HISTORY_SCOPE});
  await tick();assert.equal(manual.ws.messages.at(-1).t,'ready');
  workers.get('asr')({t:'onset'});workers.get('asr')({t:'final',text:'Now input from voice.'});
  await tick();await tick();assert.equal(requests.length,1);
  assert.deepEqual(requests[0].filter(msg=>msg.role==='user').map(msg=>msg.content[0].text),
    ['voice history 2','voice history 3','voice history 4','Now input from voice.']);
  assert.ok(requests[0].every(msg=>msg.content.every(block=>block.type==='text')));
  assert.doesNotMatch(JSON.stringify(requests[0]),/old untyped|warm source mismatch|other route|typed history/);
  manual.msg({t:'stop'});

  await sendTyped('Now input from typed.');
  assert.equal(requests.length,2);
  assert.deepEqual(requests[1].filter(msg=>msg.role==='user').map(msg=>msg.content[0].text),
    ['typed history 1','typed history 2','typed history 3','Now input from typed.']);
  assert.ok(requests[1].every(msg=>msg.content.every(block=>block.type==='text')));
  assert.doesNotMatch(JSON.stringify(requests[1]),/old untyped|other route|voice history|voice canary/);
  const records=(await journal.timeline()).rows;
  assert.equal(records.find(row=>row.key==='typed.'+id(1))?.user,legacy.user);
  assert.ok(records.some(row=>row.source==='voice'&&row.user==='voice history 4'));
}finally{app.dispose();await journal.close()}

// Fake DOM for the actual renderer consent controller; never launch DSH.
const src=readFileSync(new URL('../renderer-src/20-widget-and-work-state.jsfrag',import.meta.url),'utf8');
const i=src.indexOf('(function(g){\n\'use strict\';\n// The old single-utterance preference');
const j=src.indexOf('})(globalThis);',i);
assert.ok(i>=0&&j>i);
const data=new Map([['voxPurple.continuousVoiceNotice.v062',JSON.stringify(route)],['unrelatedHistory','untouched']]);
const storage={getItem:k=>data.get(k),removeItem:k=>data.delete(k),setItem:(k,v)=>data.set(k,v)};
const nodes=new Map();
const node=token=>{
  if(!nodes.has(token))nodes.set(token,{append(){},after(){},setAttribute(){},focus(){},scrollIntoView(){},addEventListener(){}});
  return nodes.get(token);
};
const g={},doc={createElement:()=>node('new')},box={querySelector:node,addEventListener(){}};
const controller=new Function('g','document','localStorage',src.slice(i,j)+'})(g);return g.VoxPurpleManualConsent;')(g,doc,storage);
const ui=controller.mount(box,node('settings'));
const start=node('[data-live=start]'),next=node('[data-vp-manual=continue]');
const click=currentTarget=>({type:'click',isTrusted:true,currentTarget});
assert.ok(!data.has('voxPurple.continuousVoiceNotice.v062'));
assert.equal(data.get('unrelatedHistory'),'untouched');
let consent;
assert.deepEqual(ui.authorize(click(start),route,'Mock',(event,ticket)=>{
  consent=ui.authorize(event,route,'Mock',null,ticket);
}),{pending:true});
next.onclick(click(next));assert.equal(consent.historyScope,VOICE_HISTORY_SCOPE);
ui.remember(route);assert.equal(ui.authorize(click(start),route,'Mock',null).historyScope,VOICE_HISTORY_SCOPE);
assert.equal(ui.authorize(click(start),route,'Mock',null,{route}).error.length>0,true);
assert.deepEqual(ui.authorize(click(start),other,'Mock',()=>{}),{pending:true});

console.log('PASS: legacy consent and untagged/cross-mode/cross-route context denied, both adapters replay only their own verified source, journals preserved');
