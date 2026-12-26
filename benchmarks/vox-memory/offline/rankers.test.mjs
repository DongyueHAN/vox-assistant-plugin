import test from 'node:test';
import assert from 'node:assert/strict';
import {ARM_IDS,selectCandidates,runArm,tokenize} from './rankers.mjs';
import {loadBaseline,auditResults,scoreOffline} from './protocol.mjs';

const {matcher}=await loadBaseline();
const event=(text,seq=1,extra={})=>({seq,role:'user',text,...extra});
const src=(id,updatedAt,events,extra={})=>({id,updatedAt,events,granted:true,...extra});

test('static source cap, exact older source and forbidden candidate filtering are identical for all arms',()=>{
  const sources=Array.from({length:29},(_,i)=>src('age'+i,i,[event('星塔型号A7')]));
  sources.push(src('revoked',300,[event('星塔型号R6')],{granted:false}));
  sources.push(src('secret',299,[event('星塔型号X2',1,{hidden:true})]));
  const f={query:'星塔',sources};
  const {docs,sourceIds}=selectCandidates(f);
  assert.equal(sourceIds.length,24);
  assert.ok(!sourceIds.includes('revoked')&&!sourceIds.includes('age0'));
  for(const arm of ARM_IDS){
    const hits=runArm(arm,docs,f.query,matcher);
    auditResults(docs,hits);
    assert.equal(hits.length,8);
    assert.ok(hits.every(h=>!['age0','revoked','secret'].includes(h.sessionId)));
  }
  const old=selectCandidates({...f,sessionId:'age0'});
  assert.deepEqual(old.sourceIds,['age0']);
  for(const arm of ARM_IDS)assert.deepEqual(runArm(arm,old.docs,f.query,matcher).map(h=>h.sessionId),['age0']);
  assert.equal(selectCandidates({...f,sessionId:'revoked'}).docs.length,0);
});

test('excerpts are contiguous original text and distinct message coordinate',()=>{
  const a='星塔A7'+'无关'.repeat(150)+'星塔型号A7 记载值为铜壳';
  const b='星塔型号Ａ７ 另有Ｂ款';
  const {docs}=selectCandidates({sources:[src('s',1,[event(a),event(b,2)])]});
  for(const arm of ARM_IDS){
    const r=runArm(arm,docs,'星塔型号A7',matcher);
    auditResults(docs,r);
    for(const h of r)assert.ok(h.excerpt.length<=248 && docs.find(d=>d.seq===h.seq).text.includes(h.excerpt));
  }
});

test('gold evidence spans require exact original evidence and all required messages',()=>{
  const gold={expected:'evidence',required:[
    {sessionId:'s',seq:1,mustContain:['甲','乙']},
    {sessionId:'s',seq:2,mustContain:['纠正']}
  ],forbidden:[{sessionId:'s',seq:3,category:'stale'}]};
  const item=(seq,excerpt)=>({sessionId:'s',seq,excerpt});
  assert.equal(scoreOffline(gold,[item(1,'甲乙')]).itemCoverage,.5);
  assert.equal(scoreOffline(gold,[item(1,'甲'),item(2,'乙纠正')]).expectedMet,false);
  assert.equal(scoreOffline(gold,[item(1,'甲乙'),item(2,'纠正')]).cleanPass,true);
  assert.equal(scoreOffline(gold,[item(1,'甲乙'),item(2,'纠正'),item(3,'旧值')]).cleanPass,false);
  assert.equal(scoreOffline({expected:'none',required:[],forbidden:[]},[]).cleanPass,true);
});

test('lexical tokenizer is deterministic and preserves literal identifiers',()=>{
  assert.deepEqual(tokenize('风铃信标 Ａ７'),['风铃','铃信','信标','a7']);
  assert.deepEqual(tokenize('甲'),['甲']);
  assert.deepEqual(tokenize(''),[]);
});
