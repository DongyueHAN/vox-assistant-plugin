// Safety contraction regression; separate from original v1 development fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareHistoryMatch,historyMatch} from '../src/core/search.js';
import {createHistoryAccess,historyTool} from '../src/dsh/recall.js';
import {memoryTable} from './helpers.mjs';
const match=(q,body)=>historyMatch(prepareHistoryMatch(q),body);
const user=(seq,text,other={})=>({seq,time:seq,type:'user/message',data:{source:{kind:'user',principal:{kind:'owner'}},content:[{type:'text',text}],...other}});
const asst=(seq,text)=>({seq,time:seq,type:'assistant/message',data:{message:{content:[{type:'text',text}]}}});
async function search(events,q){
 const source={header:{id:'source',agentPreset:'standard',cwd:'/synthetic'},inheritedEventCount:0,snapshotEvents:()=>events};
 const agent={id:'receive',session:{snapshotEvents:()=>[user(1,'请检索合成记录。')]}};
 const query={async observeSession(){return {header:source.header,events,inheritedEventCount:0,cursor:100,[Symbol.dispose](){}}},
  async readSurface(){return {session:source.header,events,inheritedEventCount:0,capturedThroughSeq:100}}};
 const ws={archivedSessionIds:[],list:()=>[{id:'synthetic',sessionIds:['source','receive']}]};
 const access=createHistoryAccess({grants:memoryTable(),query:()=>query,workspace:()=>ws,receiverOf:a=>a===agent});
 await access.allow('personal','source');
 return (await historyTool(access,agent,'personal',()=>true).execute({query:q},{signal:new AbortController().signal})).results;
}
test('do not transfer a distant pronoun field from a different subject',async()=>{
 const body='甲设备入库。'+'这段仅用于说明排班。'.repeat(60)+'乙设备返修。其编号 B123。';
 const r=await search([user(1,body)],'甲设备 编号');
 assert.ok(r.every(h=>!h.excerpt.includes('B123')));
 assert.ok(r.every(h=>h.excerpt.length<=248&&body.includes(h.excerpt)));
 const single='霜弦尺是此次虚构道具。'+'这段只用于测试长度，不说明物品属性。'.repeat(28)+'其编号是 QXH429。';
 const incomplete=await search([user(1,single)],'霜弦尺 编号');
 assert.ok(incomplete.every(h=>!h.excerpt.includes('QXH429')));
 // Incompleteness is deliberate: no guarantee of coreference at that distance.
});
test('do not attach a value correction across an assistant turn, any hidden boundary or turn marker',async()=>{
 const cases=[
  [user(1,'甲盒红色。'),asst(2,'乙盒也红吗？'),user(3,'更正：不是红色，而是蓝色。')],
  [user(1,'甲盒红色。'),asst(2,'已收到。'),user(3,'更正上一条：现在是蓝色。')],
  [user(1,'甲盒红色。'),{type:'system/message',hidden:true},user(3,'更正上一条：现在是蓝色。')],
  [user(1,'甲盒红色。'),{type:'turn/end'},user(3,'更正上一条：现在是蓝色。')],
  [user(1,'甲盒红色。'),user(2,'秘密中间项。',{hidden:true}),user(3,'更正上一条：现在是蓝色。')],
  [user(1,'甲盒红色。'),user(2,'顾客说话。',{source:{kind:'user',principal:{kind:'guest'}}}),user(3,'更正上一条：现在是蓝色。')],
  [user(1,'甲盒红色。'),user(2,'更正：不是红色，而是蓝色。')],
 ];
 for(const events of cases){
  const r=await search(events,'甲盒');assert.deepEqual(r.map(h=>h.seq),[1]);
 }
 const explicit=[user(1,'甲盒红色。'),user(2,'更正上一条：现在是蓝色。')];
 const good=await search(explicit,'甲盒');assert.equal(good.length,2);
 assert.equal(good.find(h=>h.seq===2).contextOfSeq,1);
 const direct=[user(1,'甲盒红色。'),asst(2,'乙盒也红吗？'),user(3,'甲盒更正为蓝色。')];
 const independentlyMatched=await search(direct,'甲盒');
 assert.deepEqual(independentlyMatched.map(h=>h.seq).sort((a,b)=>a-b),[1,3]);
 assert.equal(independentlyMatched.find(h=>h.seq===3).contextKind,undefined);
});
test('a location predicate must retain the exact independently matched subject occurrence',()=>{
 const b='陶鸟，纸灯放在东柜。'+'。'.repeat(350)+'陶鸟之前一直已经被放在西柜。';
 const h=match('陶鸟 位置',b);
 assert.ok(h?.excerpt.includes('陶鸟之前一直已经被放在西柜'));
 assert.ok(!h.excerpt.includes('纸灯放在东柜'));
 const neg='陶鸟，纸灯放在东柜。'+'。'.repeat(350)+'陶鸟是展品。';
 assert.equal(match('陶鸟 位置',neg),null);
});
