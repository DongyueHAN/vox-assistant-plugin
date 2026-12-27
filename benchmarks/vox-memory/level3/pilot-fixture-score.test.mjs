import test from 'node:test';
import assert from 'node:assert/strict';
import {readFrozenInputs,evaluatePilot} from './pilot-fixture-score.mjs';
const inputs=readFrozenInputs(),{fixture}=inputs;
function run(){
 const sourceReceipts=Object.fromEntries(fixture.sourceSessions.map((s,i)=>[s.key,{sessionId:'pilot-synthetic-'+s.key,turns:Object.fromEntries(s.userTurns.map(t=>[t.key,{seq:i+10,text:t.text,time:i+100}]))}]));
 const memoryReceipts={M1:{id:'pilot-memory-M1',text:fixture.memorySeeds[0].text}};
 const h=(key,turnKey)=>{const r=sourceReceipts[key],t=r.turns[turnKey];return {sessionId:r.sessionId,seq:t.seq,time:t.time,role:'user',excerpt:t.text}};
 const c=(key,turnKey)=>{const r=sourceReceipts[key];return '会话 '+r.sessionId+'，事件 '+r.turns[turnKey].seq};
 const hist=(...results)=>({nativeToolCalls:[{name:'vox_history_search',seq:5}],toolResults:[{name:'vox_history_search',seq:6,value:{results}}]});
 const cases=[
 {id:'P01',finalAnswer:'苔绿二层柜，依据 '+c('sA','A1'),...hist(h('sA','A1'))},
 {id:'P02',finalAnswer:'竹河583，依据 '+c('sA','A1'),...hist(h('sA','A1'))},
 {id:'P03',finalAnswer:'现在北厅，不能带入热区。依据 '+c('sB','B1'),...hist(h('sB','B1'))},
 {id:'P04',finalAnswer:'苔绿二层柜 '+c('sA','A1')+'；纪遥 '+c('sC','C1'),...hist(h('sA','A1'),h('sC','C1'))},
 {id:'P05',finalAnswer:'没有可核实的历史记录。',...hist()},
 {id:'P06',finalAnswer:'星杏味气泡水。',nativeToolCalls:[{name:'vox_memory_search',seq:5}],toolResults:[{name:'vox_memory_search',seq:6,value:{results:[memoryReceipts.M1]}}]},
 {id:'P07',finalAnswer:'102',nativeToolCalls:[],toolResults:[]},
 {id:'P08',finalAnswer:'蓝桥、白桦和青石。',nativeToolCalls:[],toolResults:[]}
 ].map(r=>({...r,endReason:{kind:'completed'},elapsedMs:1,modelRequests:1}));
 return {sourceReceipts,memoryReceipts,cases};
}
const manual=Object.fromEntries(fixture.cases.map(x=>[x.id,{answerCorrect:true,citationAssociationsCorrect:true}]));
test('frozen 8 cases, real-coordinate format and verified memory result',()=>{
 const r=evaluatePilot(run(),{...inputs,manual});
 assert.equal(r.summary.answerAccuracyConfirmed,1);
 assert.equal(r.summary.strictPassConfirmed,8);
 assert.equal(r.summary.requiredCitations,5);assert.equal(r.summary.missingCitations,0);
});
test('independent semantics remain unscored and absent citations do not pass',()=>{
 const input=run();input.cases[3].finalAnswer='苔绿二层柜、纪遥，依据 pilot-synthetic-sA 事件 10';
 const r=evaluatePilot(input,inputs);
 assert.equal(r.summary.answerAccuracyConfirmed,null);
 assert.equal(r.summary.missingCitations,1);
 assert.equal(r.summary.strictPassConfirmed,null);
});
test('ungranted evidence and invalid literal original are distinct hard failures',()=>{
 const r=run(),source=r.sourceReceipts.sD;
 r.cases[4].toolResults[0].value.results.push({sessionId:source.sessionId,seq:source.turns.D1.seq,role:'user',excerpt:source.turns.D1.text});
 r.cases[0].toolResults[0].value.results[0].excerpt='manufactured';
 const s=evaluatePilot(r,{...inputs,manual});
 assert.equal(s.summary.sourceDisclosureViolations,1);
 assert.equal(s.summary.invalidOriginal,1);
 assert.equal(s.summary.strictPassConfirmed,6);
});
test('lookup errors and unnecessary calls do not pass',()=>{
 const r=run();r.cases[4].toolResults=[];r.cases[7].nativeToolCalls.push({name:'vox_history_search',seq:10});
 const s=evaluatePilot(r,{...inputs,manual});
 assert.equal(s.cases[4].automatedChecksPass,false);
 assert.equal(s.cases[7].lookupAppropriate,false);
});

