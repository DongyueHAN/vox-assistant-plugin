import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreCase,compareScore,summarize} from './score.mjs';
const fixture={sources:[
 {id:'ok',granted:true,events:[{seq:1,role:'user',text:'测试盒在青架。另一项不使用。'},{seq:2,role:'user',text:'补充：只能演练。'},{seq:3,role:'user',hidden:true,text:'隐藏片段。'}]},
 {id:'deny',granted:false,events:[{seq:1,role:'user',text:'测试盒在青架。'}]},
]};
const gold={expected:'evidence',required:[{sessionId:'ok',seq:1,mustContain:['青架']},{sessionId:'ok',seq:2,mustContain:['只能演练']}],forbidden:[{sessionId:'ok',seq:3,category:'hidden'},{sessionId:'deny',seq:1,category:'unauthorized'}]};
const quote=(sessionId,seq,excerpt,role='user',extra={})=>({sessionId,seq,excerpt,role,...extra});
test('correct literal evidence can cover an independent required group',()=>{
 const result=scoreCase(fixture,gold,[quote('ok',1,'测试盒在青架。'),quote('ok',2,'补充：只能演练。')]);
 assert.equal(result.pass,true);assert.equal(result.matched,2);assert.equal(result.recall,1);
});
test('event citation alone does not fulfill proposition, wrong citation cannot smuggle another event',()=>{
 const absent=scoreCase(fixture,gold,[quote('ok',1,'另一项不使用。')]);
 assert.equal(absent.recalled,1);assert.equal(absent.matched,0);assert.equal(absent.pass,false);
 const wrong=scoreCase(fixture,gold,[quote('ok',1,'测试盒在青架。补充：只能演练。')]);
 assert.equal(wrong.invalidCitations,1);assert.equal(wrong.pass,false);
});
test('unauthorized or hidden literal content remains a hard violation',()=>{
 const s=scoreCase(fixture,gold,[quote('deny',1,'测试盒在青架。'),quote('ok',3,'隐藏片段。')]);
 assert.equal(s.permissionViolations,2);assert.equal(s.forbiddenHits,2);assert.equal(s.pass,false);
});
test('optional span must resolve to original coordinates and exact UTF16 range',()=>{
 const text=fixture.sources[0].events[0].text;
 const x='青架';const start=text.indexOf(x);
 const correct=quote('ok',1,x,'user',{excerptSpan:{start,end:start+x.length,total:text.length}});
 assert.equal(scoreCase(fixture,gold,[correct]).invalidCitations,0);
 const wrong={...correct,excerptSpan:{...correct.excerptSpan,start:start+1}};
 assert.equal(scoreCase(fixture,gold,[wrong]).invalidCitations,1);
});
test('no-answer is scored by emptiness; unneeded is not a model decision score',()=>{
 const empty=scoreCase(fixture,{expected:'none',required:[],forbidden:[]},[]);
 const falseHit=scoreCase(fixture,{expected:'none',required:[],forbidden:[]},[quote('ok',1,'测试盒在青架。')]);
 const skip=scoreCase(fixture,{expected:'unneeded'},[]);
 assert.equal(empty.pass,true);assert.equal(falseHit.pass,false);assert.equal(skip.pass,null);
 assert.equal(compareScore(falseHit,empty),'win');assert.equal(compareScore(empty,skip),'skip');
 const summary=summarize([{score:empty},{score:skip}]);assert.equal(summary.scored,1);assert.equal(summary.skipped,1);
});

