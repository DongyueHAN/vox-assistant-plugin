import test from 'node:test';
import assert from 'node:assert/strict';
import {channel} from 'node:diagnostics_channel';
import {memoryTables} from './helpers.mjs';
import {createHistoryAccess,historyTool} from '../src/dsh/recall.js';
import {buildScopedMemoryTools} from '../src/dsh/tools.js';
import {createMemoryEngine} from '../src/core/engine.js';
import {prepareHistoryMatch,historyMatch} from '../src/core/search.js';
import {compileInjection} from '../src/core/prompt.js';

const user=(seq,text)=>({seq,type:'user/message',time:100+seq,data:{source:{kind:'user',principal:{kind:'owner'}},content:[{type:'text',text}]}});
const actor=(id,group)=>({header:{id,cwd:'/synthetic/'+group,agentPreset:'standard'},inheritedEventCount:0});
const signal=new AbortController().signal;
function fixture(){
  const records=new Map(),sessions=new Map(),groups=[{id:'lab',sessionIds:[]},{id:'field',sessionIds:[]}];
  const ws={list:()=>groups,archivedSessionIds:[]};let rawReads=0,permits=0,afterRead;
  const create=(id,w,events=[])=>{
    const s=actor(id,w);s.snapshotEvents=()=>events;const r={session:s,id,events,cursor:10};
    groups.find(g=>g.id===w).sessionIds.push(id);records.set(id,r);sessions.set(id,s);return r;
  };
  const recv=create('receive','field',[user(1,'请查验上次讨论的器件型号。')]);
  const query={
    async observeSession(id){permits++;const r=records.get(id);if(!r)throw Error();return {header:r.session.header,events:r.events,inheritedEventCount:0,cursor:r.cursor,[Symbol.dispose](){}}},
    async readSurface(id){rawReads++;const r=records.get(id);const out={session:{...r.session.header},capturedThroughSeq:r.cursor,events:structuredClone(r.events),inheritedEventCount:0};afterRead?.(r);return out},
  };
  const access=createHistoryAccess({grants:memoryTables().grants,query:()=>query,workspace:()=>ws,receiverOf:a=>a===recv,
    listSessionMetadata:()=>[...records.values()].map(r=>({id:r.id,updatedAt:Number(r.id.split('_')[1])||0,exists:true,preset:'standard'}))});
  const tool=historyTool(access,recv,'personal',()=>true);
  return {create,recv,records,access,ws,counts:()=>[rawReads,permits],hook:f=>{afterRead=f},search:(q,id)=>tool.execute({query:q,...id&&{sessionId:id}},{signal})};
}

test('public tool ranks original, quotes one visible message, bounds excerpts, metadata and result budget',async()=>{
  const f=fixture();
  const name='栈桥浮签',original='板载铭牌：栈桥浮签，设备序列号为槐砂7618。';
  const a=f.create('older','lab',[user(1,'.'.repeat(600)+original+'~'.repeat(500))]);
  f.create('newer','field',[user(9,'栈桥浮签之前提过的序列号是什么？请说明依据。'),user(10,'不相关器件的序列号为314159')]);
  f.create('ungranted','lab',[user(1,'栈桥浮签 序列号 不允许出现')]);
  await f.access.allow('personal','older');await f.access.allow('personal','newer');
  const {results,note}=await f.search(name+' 序列号');
  assert.equal(results[0].sessionId,'older');assert.equal(results[0].role,'user');
  assert.equal(results[0].seq,1);assert.ok(results[0].excerpt.includes(original));assert.ok(results.every(h=>h.excerpt.length<=248));
  assert.doesNotMatch(JSON.stringify(results),/不允许出现|314159/);assert.match(note,/answer now/u);
  assert.equal((await f.search('之前聊过的栈桥浮签，序列号是什么？请说明依据。')).results[0].sessionId,'older');
  // No history match from combining separate messages. Equal-width
  // identifiers still yield the source's ORIGINAL form as evidence.
  assert.deepEqual((await f.search('栈桥浮签 黄尾786')).results,[]);
  const body='𠮷㍿'.repeat(80)+'目标铭牌 ＡＺ３２。';
  assert.ok(historyMatch(prepareHistoryMatch('目标铭牌 AZ32'),body).excerpt.includes('ＡＺ３２'));
  a.session.header.cwd='/changed';assert.deepEqual((await f.search(name,'older')).results,[]);
});
test('same-turn memo uses authoritative scope/revision/cursor and never reuses across active owner changes',async()=>{
  const f=fixture(),src=f.create('probe','lab',[user(1,'合成指针：河砂2941')]);
  await f.access.allow('personal',src.id);
  const event=channel('vox.memory.history-search'),stats=[],onStats=s=>stats.push(s);event.subscribe(onStats);
  try{
    assert.match((await f.search('合成指针',src.id)).results[0].excerpt,/河砂2941/);
    const before=f.counts();await f.search('合成指针',src.id);
    assert.equal(f.counts()[0],before[0]);assert.ok(f.counts()[1]>before[1],'repeated lookup must recheck authoritative permission');
    assert.equal(stats.at(-1).cacheHits,1);assert.equal(stats.at(-1).surfaces,0);
    src.events[0]=user(1,'合成指针：岑麦1437');src.cursor++;
    assert.match((await f.search('合成指针',src.id)).results[0].excerpt,/岑麦1437/);assert.equal(stats.at(-1).surfaces,1);
    f.recv.events.push(user(2,'另一轮合成询问。'));await f.search('合成指针',src.id);assert.equal(stats.at(-1).surfaces,1);
    await f.access.revoke('personal',src.id);
    assert.deepEqual((await f.search('合成指针',src.id)).results,[]);assert.equal(stats.at(-1).surfaces,0);
    await f.access.allow('personal',src.id);await f.search('合成指针',src.id);assert.equal(stats.at(-1).surfaces,1);
    src.session.header.visibility='hidden';
    assert.deepEqual((await f.search('合成指针',src.id)).results,[],'even a cursor-stable cache entry requires current visibility');
    assert.doesNotMatch(JSON.stringify(stats),/合成指针|岑麦|probe|receive/,'metrics may contain counts/times only');
  }finally{event.unsubscribe(onStats)}
});
test('editing source while surface fetch yields stale cut, so no excerpt is returned',async()=>{
  const f=fixture(),src=f.create('editing','lab',[user(1,'测绘盘版本 已过期')]);
  await f.access.allow('personal',src.id);f.hook(r=>{r.cursor++;r.events[0]=user(1,'测绘盘版本 已更新');f.hook(null)});
  assert.deepEqual((await f.search('测绘盘版本',src.id)).results,[]);
  assert.match((await f.search('测绘盘版本',src.id)).results[0].excerpt,/已更新/);
});
test('more than 24 manual grants are durable; untargeted discovery scans at most 24, exact older ID remains usable',async()=>{
  const f=fixture();
  for(let i=1;i<=29;i++){const id='unit_'+i;f.create(id,'lab',[user(1,i===1?'老样本：棕榈泵轴':'普通对照')]);await f.access.allow('personal',id)}
  assert.equal(f.access.list().length,29);
  const result=await f.search('棕榈泵轴');assert.deepEqual(result.results,[]);assert.match(result.note,/24/);
  assert.equal(f.counts()[0],24);assert.ok((await f.search('棕榈泵轴','unit_1')).results.length);
});
test('discovery workspace visits do not grow per grant beyond bounded surface scan',async()=>{
  const f=fixture();
  const addRange=async(a,b)=>{for(let i=a;i<b;i++){const id='unit_'+i;f.create(id,'lab',[user(1,'正文对照')]);await f.access.allow('personal',id)}};
  await addRange(0,40);
  const original=f.ws.list;let lookups=0;f.ws.list=()=>{lookups++;return original()};
  await f.search('冷门未命中代号');const baseline=lookups;assert.ok(baseline>0);
  await addRange(40,240);lookups=0;await f.search('冷门未命中代号');
  assert.ok(lookups<=baseline+3,'source discovery should index metadata once, not call workspace.list once per grant');
});
test('blank active source approval needs a real non-derived live session, not visibility in a cold list',async()=>{
  const f=fixture(),blank=f.create('fresh','lab'),src=await f.access.allowCurrent('personal',blank,signal);
  assert.equal(src.sourceId,blank.id);assert.deepEqual(f.counts(),[0,0]);
  const again=await f.access.allowCurrent('personal',blank,signal);assert.equal(again.grantVersion,src.grantVersion);
  blank.session.header.parentSession='parent';await assert.rejects(f.access.allowCurrent('personal',blank,signal));
  delete blank.session.header.parentSession;f.ws.archivedSessionIds.push(blank.id);await assert.rejects(f.access.allowCurrent('personal',blank,signal));
});
test('memory prompt has a hard cap and memory type is filtered before top-K; returned proof is compact',async()=>{
  const rows=Array.from({length:24},(_,i)=>({id:'test'+i,kind:i%2?'instruction':'fact',text:'海藻'.repeat(50),state:'active',promptEligible:true,validFrom:0,validTo:null,createdAt:i}));
  for(const cap of [0,1,75,100,256,360,500,800]){
    const p=compileInjection(rows,{now:1,maxChars:cap});
    assert.ok(p.text.length<=cap);assert.equal(p.selectedIds.length+p.omitted,rows.length);
    for(const id of p.selectedIds)assert.ok(p.text.includes(id+';'));
  }
  const engine=createMemoryEngine({tables:memoryTables()});
  await engine.remember({scope:'personal',kind:'preference',text:'我喜欢霁蓝偏好项目',source:{kind:'user',sessionId:'synthetic',seq:4,raw:'DO_NOT_RENDER',quote:'霁蓝'.repeat(1000)}});
  await engine.remember({scope:'personal',kind:'fact',text:'霁蓝 霁蓝 霁蓝',source:{kind:'user'}});
  const [t]=buildScopedMemoryTools({engine,scope:'personal'});
  const res=await t.execute({query:'霁蓝',kind:'preference',limit:1},{signal});
  assert.equal(res.results.length,1);assert.equal(res.results[0].kind,'preference');
  assert.equal(res.results[0].source.quoteTruncated,true);assert.doesNotMatch(t.output.render({},res)[0].text,/DO_NOT_RENDER/);
  await assert.rejects(t.execute({query:'a'.repeat(101)},{signal}));
});
