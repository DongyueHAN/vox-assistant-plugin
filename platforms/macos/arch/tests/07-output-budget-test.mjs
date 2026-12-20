import assert from 'node:assert/strict';
import {speakThroughDsh} from '../plugin/voice/dsh-route.mjs';
const route={provider:'fixture',model:'mock'}, ctl=new AbortController();
const calls=[];
const llm={async *stream(config){
  calls.push(config);
  for(let i=0;i<1200;i++)yield {type:'text-delta',index:0,text:'甲'};
  yield {type:'finish',reason:{kind:'stop'}};
}};
const received=[];
const spoken=await speakThroughDsh(llm,route,'普通聊天',ctl.signal,frag=>received.push(frag));
assert.equal(calls[0].maxTokens,360);assert.equal(spoken.length,239);
received.length=0;
const typed=await speakThroughDsh(llm,route,'普通文字',ctl.signal,frag=>received.push(frag),[{user:'旧的文字问候',assistant:'乙'.repeat(250),source:'typed'}],'typed');
assert.equal(calls[1].maxTokens,1500);assert.ok(typed.length>=1199);assert.equal(received.join(''),typed);
const sample=received.map(text=>JSON.stringify({type:'delta',text})+'\n').join('');
assert.ok(Buffer.byteLength(sample)>32768&&Buffer.byteLength(sample)<96*1024);
await assert.rejects(speakThroughDsh(llm,route,'普通聊天',ctl.signal,()=>{},[{user:'旧问答',assistant:'乙'.repeat(250),source:'voice'}]),/dsh-route/);
console.log('PASS: separate 240/1200 caps and provider token budgets, fully fragmented typed stream, no oversized voice replay');
