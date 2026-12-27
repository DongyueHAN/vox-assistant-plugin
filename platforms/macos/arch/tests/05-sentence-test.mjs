import assert from 'node:assert/strict';
import {sentenceParts,spoken} from '../plugin/voice/model.mjs';
const text='甲'.repeat(90)+'12.34倍；'+'乙'.repeat(92)+'a\u0301；访问 https://test.invalid/a?x=1!b 然后继续。GPT-6.3 也保留。';
for(const size of [1,2,3,17,60,500]){
  let tail='', parts=[];
  for(let i=0;i<text.length;i+=size){
    const step=sentenceParts(tail+text.slice(i,i+size),false,2);
    tail=step.buffer;parts.push(...step.parts);
  }
  while(tail){const step=sentenceParts(tail,true,1);parts.push(...step.parts);tail=step.buffer;}
  assert.equal(parts.join(''),text);
  for(const token of ['12.34','a\u0301','https://test.invalid/a?x=1!b','GPT-6.3'])
    assert.ok(parts.some(p=>p.includes(token)), JSON.stringify({size,token,parts}));
}
const s=sentenceParts('好。可以。还行。好吧。剩下的文字',false,2);
assert.equal(s.parts.length,2);assert.ok(s.buffer.includes('剩下的文字'));
assert.deepEqual(sentenceParts('一个没有句号的结尾',false).parts,[]);
assert.deepEqual(sentenceParts('一个没有句号的结尾',true).parts,['一个没有句号的结尾']);
assert.equal(spoken('https://test.invalid/a。说完了'),'。说完了');
assert.throws(()=>sentenceParts('甲'.repeat(4097)),/tts-text-budget/);
console.log('PASS: six streaming chunk widths preserve raw text and atomic tokens/marks; bounded prefetch and one tail');
