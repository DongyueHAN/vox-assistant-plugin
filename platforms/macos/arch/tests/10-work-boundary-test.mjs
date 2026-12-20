import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {privateWorkIntent,speakThroughDsh} from '../plugin/voice/dsh-route.mjs';
import {parsePurplePendingCommand} from '../plugin/voice/pending-intent.mjs';
import {parsePurpleWorkCommand} from '../plugin/voice/work-intent.mjs';
const js=readFileSync(new URL('../plugin/lib/client.js',import.meta.url),'utf8');
const a=js.indexOf('const purpleWorkGroupScope='),b=js.indexOf('const purpleWorkGroupDefs',a);
const c=js.indexOf('function parsePurplePendingCommand(text){');
const d=js.indexOf('// Consume only the already-authorized native projections.',c);
assert.ok(a>=0&&b>a&&c>=0&&d>c);
const render=vm.runInNewContext(js.slice(c,d)+'\n'+js.slice(a,b)+
 '\n({work:parsePurpleWorkCommand,pending:parsePurplePendingCommand,typing:createPurplePendingCommands,speaking:createPurpleSpokenQueue})',
 {setTimeout,clearTimeout});
const renderer=render.work;
let modelCalls=0;
const provider={stream(){modelCalls++;throw Error('not tested')}};
const route={provider:'fixture',model:'mock'};
const blocked=['今天有什么做完了','我现在还有哪些活没干完','Give me today’s work summary','今天的日报并且发给他','Give me the team work summary','统计今天完成的活','把项目做的事情汇总一下','列一下我的工作','帮我把手头的活捋一遍','Which tasks are waiting for me to approve?'];
for(const text of blocked){
 assert.equal(privateWorkIntent(text),true,text);
 assert.equal(JSON.stringify(renderer(text)),JSON.stringify(parsePurpleWorkCommand(text)));
 await assert.rejects(speakThroughDsh(provider,route,text,new AbortController().signal,()=>{}),/dsh-route/);
}
// Shared smoke: preserve supported recaps; clarify when the queried scope
// itself is missing or unsupported; ordinary subjects do not inherit it.
for(const [text,expected] of [
 ['今天做了的事情',{kind:'report'}],
 ['今天有哪些事情做完了',{kind:'report'}],
 ['查我的进度',{kind:'overview'}],
 ['小紫，进展怎么样',{kind:'blocked',reason:'clarify'}],
 ['不用查进度',{kind:'blocked',reason:'action'}],
 ['昨天有哪些事情做完了',{kind:'blocked',reason:'date'}],
 ['昨天有哪些事情做完了再帮我发给同事',{kind:'blocked',reason:'action'}],
 ['统计昨天完成了哪些工作再帮我发给同事',{kind:'blocked',reason:'action'}],
 ['还有哪些'.repeat(25)+'任务还在跑吗尾',{kind:'blocked',reason:'unsupported'}]
]){
 assert.deepEqual(parsePurpleWorkCommand(text),expected,text);
 assert.equal(JSON.stringify(renderer(text)),JSON.stringify(expected),text);
 assert.equal(privateWorkIntent(text),true,text);
}
for(const text of ['今天天气怎么样','今天我去跑步了','How do I cook rice?','大家聊聊你喜欢的声音吧','小紫，比赛现在进行到哪一步了？','任务进行中']){
 assert.equal(parsePurpleWorkCommand(text),null,text);
 assert.equal(JSON.stringify(renderer(text)),'null',text);
 assert.equal(privateWorkIntent(text),false,text);
}
// Run the actual generated direct UI entry points as well as the server
// parser. Fail closed without reading a view even if an old voice host sent
// a local pending request that the current renderer does not authorize.
{
 let reads=0;
 const channel={readPending(){reads++;return {phase:'ready',pending:[]};},
   openVerified(){assert.fail('scope denial does not navigate');}};
 const typed=render.typing(channel),spoken=render.speaking(channel);
 for(const text of ['查全组待办','告诉我整个小组昨天遗留的待办','查全组待审核',
   '查整个小组的待确认','查他人待审批','查全组有哪些待办','查待办有哪些是全组的',
   '请列出团队里所有待办','查等待全组确认的待办']){
   const expected={kind:'blocked',reason:'scope'};
   assert.deepEqual(parsePurplePendingCommand(text),expected,text);
   assert.equal(JSON.stringify(render.pending(text)),JSON.stringify(expected),text);
   assert.equal(privateWorkIntent(text),true,text);
   assert.match(typed(text).headline,/不能查全组或他人/u,text);
   assert.match(spoken.begin(text).text,/不能查全组或他人/u,text);
 }
 assert.equal(reads,0);
 for(const text of ['查我的待办','报昨天遗留的待办','查我组装机器的待办','查所有人工登记的待办']){
   assert.deepEqual(parsePurplePendingCommand(text),{kind:'list'},text);
   assert.equal(render.pending(text).kind,'list',text);
   assert.equal(typed(text).kind,'list',text);
   assert.match(spoken.begin(text).text,/没有会话等你处理/u,text);
 }
 assert.equal(reads,8);
 spoken.reset();
}
const unscopedShare='统计昨天做完了什么再帮我发给同事';
const localShare=parsePurpleWorkCommand(unscopedShare);
assert.equal(localShare.kind,'blocked');
assert.equal(localShare.reason,'action');
assert.match(localShare.localNotice,/不能代你转发.*本机/u);
assert.equal(JSON.stringify(renderer(unscopedShare)),JSON.stringify(localShare));
await assert.rejects(speakThroughDsh(provider,route,unscopedShare,new AbortController().signal,()=>{}),/dsh-route/);
for(const text of ['统计昨天做完了什么','统计昨天做完了什么再发给我自己',
  '统计昨天做完了什么，不过不要发给同事。','统计昨天做完了哪些数学题，再帮我发给同学。']){
 assert.equal(parsePurpleWorkCommand(text),null,text);
 assert.equal(privateWorkIntent(text),false,text);
}
assert.equal(modelCalls,0);
assert.equal(typeof renderer('今天有什么做完了').kind,'string');
console.log('PASS: common local work variants never reach model; renderer/host parity; personal ordinary counterexamples remain chat');
