import assert from 'node:assert/strict';
import {createSafeVoiceJournal} from '../plugin/voice/safe-journal.mjs';
const stores=new Map();
let allow;const gate=new Promise(r=>allow=r);
let coldStarted=false;
const ctx={
 storageDomain:{async open(def){
  if(!stores.has(def.name))stores.set(def.name,new Map());
  const domain=stores.get(def.name);
  return {async close(){},table(name){
    if(!domain.has(name))domain.set(name,new Map());
    const data=domain.get(name);const parse=def.tables[name].valueSchema.parse;
    return {get:key=>data.get(key),entries:()=>data.entries(),async put(key,v){data.set(key,parse(v));}};
  }};
 }},
 workspaceRegistry:{archivedSessionIds:[]},
 sessionQuery:{async readSession(){coldStarted=true;await gate;return {session:{id:'native.session',cwd:'/tmp/purple-voice-workspace'},events:[]}}},
};
stores.set('purplevoice',new Map([['links',new Map([['voice',{sessionId:'native.session',tag:'11111111-1111-1111-1111-111111111111'}]])]]));
const journal=createSafeVoiceJournal(ctx);
const route={provider:'fixture',model:'fake-model'};
const cold=journal.timeline();
await new Promise(r=>setImmediate(r));assert.ok(coldStarted);
assert.deepEqual(await journal.recent(route),[]);
for(let i=0;i<5;i++)await journal.save(route,{user:'ask '+i,assistant:'answer '+i});
assert.deepEqual((await journal.recent(route,'voice')).map(r=>r.user),['ask 2','ask 3','ask 4']);
assert.deepEqual(await journal.recent(route,'typed'),[]);
assert.deepEqual(await journal.recent({provider:'other',model:'fake-model'}),[]);
for(let i=0;i<12;i++)await journal.save({provider:'fixture',model:'new'+i},{user:'u',assistant:'a'});
assert.deepEqual(await journal.recent(route),[]);
allow();await cold;await journal.close();
const reopened=createSafeVoiceJournal(ctx);
assert.deepEqual(await reopened.recent({provider:'fixture',model:'new11'},'voice'),[{user:'u',assistant:'a',source:'voice'}]);
await reopened.close();
console.log('PASS: blocked cold timeline cannot block hot lookup or saves; recent-three, route isolation, 12-route bound and restart');
