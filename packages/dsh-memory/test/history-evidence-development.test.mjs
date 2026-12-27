import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareHistoryMatch,historyMatch} from '../src/core/search.js';
import {createHistoryAccess,historyTool} from '../src/dsh/recall.js';
import {memoryTable} from './helpers.mjs';

const match=(q,body)=>historyMatch(prepareHistoryMatch(q),body);
test('closed property predicates require a separate literal subject and preserve strict unknown anchors',()=>{
 const positives=[
  ['陶鸟 位置','陶鸟藏在北侧玻璃柜。','北侧玻璃柜'],
  ['陶鸟放在哪里','陶鸟收在北侧玻璃柜。','北侧玻璃柜'],
  ['红砖箱 数量','红砖箱共有七箱。','七箱'],
  ['测绘灯 负责人','由顾乔负责测绘灯。','顾乔'],
  ['测绘灯 负责人','测绘灯由顾乔负责。','顾乔'],
  ['杏釉盘 适用','杏釉盘仅用于演练。','仅用于演练'],
 ];
 for(const [q,b,proof] of positives)assert.ok(match(q,b)?.excerpt.includes(proof),q);
 for(const [q,b] of [
  ['陶鸟 位置','陶鸟和纸灯放在门口。'],
  ['陶鸟 位置','两样道具是陶鸟与纸灯。纸灯放在门边。'],
  ['陶鸟 位置','陶鸟是礼物，纸灯放在门边。'],
  ['陶鸟 碧竹88','陶鸟藏在北侧玻璃柜。'],
  ['陶鸟 测试位置','陶鸟藏在北侧玻璃柜。'],
  ['位置','陶鸟藏在北侧玻璃柜。'],
  ['红砖箱 数量','红砖箱与纸袋共有七件。'],
  ['红砖箱 数量 7','红砖箱共有七箱。'],
  ['数量','红砖箱共有七箱。'],
  ['测绘灯 负责人','由顾乔负责库存。测绘灯已经调试。'],
  ['负责人','由顾乔负责测绘灯。'],
  ['杏釉盘 适用','杏釉盘与红砖箱。红砖箱仅用于演练。'],
 ])assert.equal(match(q,b),null,q+' | '+b);
});
test('use the existing 248-char limit while preserving qualifiers and late compact correction',()=>{
 const fixtures=[
  ['云弦仪','前置说明（本条已经撤销）'+'详'.repeat(75)+'云弦仪编号为竹杉7482。',['已经撤销','竹杉7482']],
  ['云弦仪','。'.repeat(450)+'旧值禁止使用：'+'详'.repeat(55)+'云弦仪编号为竹杉7482。'+'。'.repeat(400),['旧值禁止使用','竹杉7482']],
  ['云弦仪 序列号','。'.repeat(450)+'云弦仪，'+'详'.repeat(180)+'序列号经过两轮人工核对以及版本确认之后仍然记录为竹杉7482。'+'。'.repeat(400),['云弦仪','竹杉7482']],
  ['榆纹尺 状态','榆纹尺状态记录。'+'核查表。'.repeat(120)+'榆纹尺状态：已作废，不能再用。',['榆纹尺状态','已作废','不能再用']],
 ];
 for(const [q,b,wants] of fixtures){
  const h=match(q,b);assert.ok(h&&h.excerpt.length<=248&&b.includes(h.excerpt));
  for(const v of wants)assert.ok(h.excerpt.includes(v),v);
 }
});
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
test('explicit local follow-ups yield independent attributable events, not synthetic facts',async()=>{
 const cases=[
  [[user(1,'纸缝针标识旧版为竹903。'),user(2,'更正上一条，那是旧版；现在使用砂209。')],'纸缝针 标识',2,'砂209'],
  [[user(1,'杏釉盘仅用于演练。'),user(2,'补充上一项：仅限在干燥室，不得用于潮湿区。')],'杏釉盘 适用',2,'不得用于潮湿区'],
 ];
 for(const [events,q,seq,v] of cases){
  const r=await search(events,q),original=r.find(x=>x.seq===1),follow=r.find(x=>x.seq===seq);
  assert.ok(original&&follow&&follow.excerpt.includes(v));assert.equal(follow.contextOfSeq,1);
  assert.equal(follow.contextKind,'explicit-followup');assert.equal(follow.role,'user');
  assert.equal(follow.excerpt,events.find(e=>e.seq===seq).data.content[0].text);
 }
 for(const events of [
  [user(1,'澄镜匣原计划放在甲格。'),user(2,'纸灯现在放在乙格。')],
  [user(1,'澄镜匣原计划放在甲格。'),user(2,'更正：不是丙格，而是乙格。')],
  [user(1,'澄镜匣与纸灯原计划放在甲格。'),user(2,'更正上一条：现在在乙格。')],
  [user(1,'澄镜匣原计划放在甲格。'),user(2,'秘密中间项。',{hidden:true}),user(3,'更正上一条：现在在乙格。')],
  [user(1,'澄镜匣原计划放在甲格。'),user(2,'其他所有者说话。',{source:{kind:'user',principal:{kind:'guest'}}}),user(3,'更正上一条：现在在乙格。')],
  [user(1,'澄镜匣原计划放在甲格。'),asst(2,'纸灯放在别处。'),user(3,'更正上一条：现在在乙格。')],
 ]){
  const r=await search(events,'澄镜匣');assert.deepEqual(r.map(h=>h.seq),[1]);
 }
});
