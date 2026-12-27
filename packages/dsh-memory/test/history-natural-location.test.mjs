import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareHistoryMatch,historyMatch} from '../src/core/search.js';
import {createHistoryAccess,historyTool} from '../src/dsh/recall.js';
import {memoryTable} from './helpers.mjs';
import {channel} from 'node:diagnostics_channel';
const match=(q,body)=>historyMatch(prepareHistoryMatch(q),body);

test('complete natural Chinese location questions and placement retain literal source wording',()=>{
 const b='草陶盒存放在苔绿柜。';
 for(const query of ['草陶盒 存在 哪里','草陶盒 存在 哪儿','草陶盒存在哪里？','草陶盒存在哪儿？','草陶盒存放在哪里？','草陶盒 放置']){
  const h=match(query,b);assert.ok(h,query);assert.equal(h.excerpt,b,query);
 }
 const correction='绢灯台周三暂定放在东厅，周四更正为南厅；当前有效地点是南厅。';
 const h=match('绢灯台 放置',correction);
 assert.equal(h?.excerpt,correction); // preserve both prior value and correction, never infer which value is effective
});

test('natural location alias does not delete unknown, multiple entity or identifier anchors',()=>{
 const b='草陶盒放在柜中，编号X。纸灯是展品。';
 for(const q of ['草陶盒 存在','草陶盒 存在 编号X','草陶盒 纸灯 存在 哪里','草陶盒 纸灯 放置','草陶盒 存在 哪里 99','草陶盒 放置 99','草陶盒 测试放置','存在 哪里','放置','未知命名 存在']){
  assert.equal(match(q,b),null,q);
 }
 assert.deepEqual(prepareHistoryMatch('草陶盒 纸灯 存在 哪里').strict,['草陶盒','纸灯','存在','哪里']);
 assert.ok(prepareHistoryMatch('草陶盒 存在 编号X').strict.includes('存在'));
 assert.ok(prepareHistoryMatch('草陶盒 存在 编号X').strict.includes('x'));
 assert.ok(prepareHistoryMatch('草陶盒 存在 哪里 99').strict.includes('99'));
});

test('local placement predicate cannot match a nearby other subject or select a different predicate occurrence',()=>{
 for(const b of ['草陶盒和纸灯放在东柜。','草陶盒是展品。纸灯存放在东柜。','草陶盒周一纸灯放在东柜。','草陶盒由临时保管员保管。']){
  assert.equal(match('草陶盒 存在 哪里',b),null,b);
  assert.equal(match('草陶盒 放置',b),null,b);
 }
 const actual='草陶盒周一暂定放在西柜。';
 const body='草陶盒，纸灯放在东柜。'+'。'.repeat(350)+actual;
 const h=match('草陶盒 放置',body);
 assert.ok(h?.excerpt.includes(actual));assert.ok(!h.excerpt.includes('东柜'));
 assert.ok(h.excerpt.length<=248&&body.includes(h.excerpt));
});

const user=(seq,text)=>({seq,time:seq,type:'user/message',data:{source:{kind:'user',principal:{kind:'owner'}},content:[{type:'text',text}]}});
test('actual public history tool returns only authorized, source-attributed location evidence',async()=>{
 const rows=[
  ['correct','草陶盒存放在苔绿柜。',true],
  ['name-only','草陶盒由临时保管员纪遥保管。',true],
  ['ungranted','草陶盒存放在秘密北柜。',false],
 ];
 const records=new Map(rows.map(([id,body,granted])=>[id,{header:{id,agentPreset:'standard',cwd:'/synthetic'},events:[user(1,body)],granted}]));
 const agent={id:'receive',session:{snapshotEvents:()=>[user(1,'请检索合成的地点记录。')]}};
 const query={async observeSession(id){const r=records.get(id);return {header:r.header,events:r.events,inheritedEventCount:0,cursor:1,[Symbol.dispose](){}}},
  async readSurface(id){const r=records.get(id);return {session:r.header,events:r.events,inheritedEventCount:0,capturedThroughSeq:1}}};
 const ws={archivedSessionIds:[],list:()=>[{id:'synthetic',sessionIds:[...records.keys(),'receive']}]};
 const access=createHistoryAccess({grants:memoryTable(),query:()=>query,workspace:()=>ws,receiverOf:a=>a===agent});
 const signal=new AbortController().signal;
 for(const [id,r] of records)if(r.granted)await access.allow('personal',id,signal);
 const stats=[],diagnostics=channel('vox.memory.history-search'),onStats=x=>stats.push(x);
 diagnostics.subscribe(onStats);
 try{
  const tool=historyTool(access,agent,'personal',()=>true);
  const first=await tool.execute({query:'草陶盒 存在 哪里'},{signal});
  assert.deepEqual(first.results.map(({sessionId,seq,role,excerpt})=>({sessionId,seq,role,excerpt})),[
    {sessionId:'correct',seq:1,role:'user',excerpt:'草陶盒存放在苔绿柜。'}
  ]);
  assert.equal(stats.at(-1).surfaces,2);assert.ok(!JSON.stringify(first).includes('秘密北柜'));
  const forbidden=await tool.execute({query:'草陶盒 存在 哪里',sessionId:'ungranted'},{signal});
  assert.deepEqual(forbidden.results,[]);
  const repeat=await tool.execute({query:'草陶盒 存在 哪里'},{signal});
  assert.deepEqual(repeat.results,first.results);assert.equal(stats.at(-1).surfaces,0);
  await access.revoke('personal','correct',signal);
  const revoked=await tool.execute({query:'草陶盒 存在 哪里'},{signal});
  assert.deepEqual(revoked.results,[]);
 }finally{diagnostics.unsubscribe(onStats)}
});