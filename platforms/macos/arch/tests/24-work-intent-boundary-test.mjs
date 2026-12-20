import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {setImmediate as tick} from 'node:timers/promises';
import {registerDshModelHost} from '../plugin/voice/dsh-route.mjs';
import {VOICE_HISTORY_SCOPE} from '../plugin/voice/service.mjs';
import * as workPolicy from '../plugin/voice/work-intent.mjs';
import {parsePurplePendingCommand} from '../plugin/voice/pending-intent.mjs';
import {WebSocketServer} from '../plugin/vendor/ws/wrapper.mjs';
import {wire} from '../plugin/voice/wire-contract.mjs';

// Only synthetic strings. Real endpoint/WS/renderer handler branches, but
// no HTTP listener, actual DSH, filesystem writes, devices or provider service.
const {parsePurpleWorkCommand,purplePendingListOutsideOwner}=workPolicy;
const prefix='/dsh-purple-live/v1', origin='http://127.0.0.1';
const route={provider:'fixture',model:'selected'};
const owner={principal:{kind:'owner'}};
const localCanary='SYNTHETIC_LOCAL_ONLY_CANARY';
const pairedOrdinary='之前聊过一只花猫。';
const pairedPrivate='只查 DSH 日报：'+localCanary;
const reply='这只是合成回复。';
const textBlock=text=>[{type:'text',text}];
const refusesExternalShare=line=>/(?:不能|不可以|不会|请(?:你)?自己|请(?:你)?自行)/u.test(line)&&/(?:分享|代发|外发|转发|发送|发给)/u.test(line);
const ordinaryMessages=text=>[
  {role:'user',content:textBlock(pairedOrdinary)},
  {role:'assistant',content:textBlock('这是一条合成回忆。'),source:{kind:'model',...route}},
  {role:'user',content:textBlock(text)}
];
const read=name=>readFileSync(new URL('../renderer-src/'+name,import.meta.url),'utf8');
function excerpt(source,start,end){
  const lo=source.indexOf(start),hi=source.indexOf(end,lo+start.length);
  assert.ok(lo>=0&&hi>lo,'missing production fixture seam: '+start);
  return source.slice(lo,hi).trim();
}
const workSource=read('40-workbench-and-chat-ui.jsfrag');
const deliverySource=read('60-chat-delivery-and-view.jsfrag');
const workDefinitions=excerpt(workSource,'const purpleWorkGroupDefs','const purpleWorkCSS');
const sendTextBody=excerpt(deliverySource,'function sendText(event)','async function stopDelivery');
const widgetSource=read('20-widget-and-work-state.jsfrag');
const pendingDefinitions=excerpt(widgetSource,'function parsePurplePendingCommand(text)','const purplePendingCSS');
const speakWorkBody=excerpt(widgetSource,'function summarizePurpleSpokenWork(','function createPurpleWorkbenchChannel(');
const snapshot={
  phase:'ready',scope:'personal-visible',day:'2026-12-18',zone:'UTC',
  sessions:[{key:'work:synthetic',sessionId:'synthetic',title:'合成工程',state:'completed',uncertain:false,latest:localCanary}],
  report:{completed:[{key:'work-done:synthetic',sessionId:'synthetic',state:'completed',uncertain:false}],running:[],waiting:[]}
};
const pending=Object.freeze([{key:'pending:synthetic',sessionId:'synthetic',since:1,title:'合成待处理',kind:'approval',uncertain:false}]);
function renderer(text){
  let reads=0,pendingReads=0,opens=0,deliveries=[],result;
  const channel={readWork(){reads++;return snapshot;},readPending(){pendingReads++;return {phase:'ready',pending};},
    openVerified(){opens++;return false;}};
  const context={
    parsePurpleWorkCommand,purplePendingListOutsideOwner,channel,
    trusted:e=>e?.syntheticClick===true,draftCache:text,action:{current:null},
    deliveryFlight:null,ime:{current:{active:false}},alive:()=>true,
    setDraft(){},setNotice(){},follow:{current:false},textarea:{current:null},
    setLocalResult:v=>{result=v;},historyAccessDenied:false,route,
    deliveries:[],deliveryLimit:12,crypto:{randomUUID:()=> 'fixture-id'},
    beginDelivery:item=>{deliveries.push(item.attempt.text);return true;}
  };
  vm.runInNewContext(workDefinitions+'\n'+pendingDefinitions+'\nconst pendingCommands=createPurplePendingCommands(channel);\nconst workCommands=createPurpleWorkCommands(channel);\n'+sendTextBody+
    '\nsendText({syntheticClick:true});',context);
  return {reads,pendingReads,opens,deliveries,result};
}
function spokenLocal(text,mode,readCounts){
  const channel={readWork(){readCounts.work++;return snapshot;},
    readPending(){readCounts.pending++;return {phase:'ready',pending};},
    openVerified(){assert.fail('no synthetic case should navigate');}};
  return vm.runInNewContext(workDefinitions+'\n'+speakWorkBody+'\n'+pendingDefinitions+
    (mode==='work'?'\nsummarizePurpleSpokenWork(channel,recognition).text;':'\ncreatePurplePendingCommands(channel)(recognition)?.headline;'),
    {parsePurpleWorkCommand,purplePendingListOutsideOwner,channel,recognition:text});
}
function fakeHost({oldChat}={}){
  const handlers=new Map(),model=[],saves=[],reads=[],localProjections=[],workers=[];
  const register=spec=>{assert.equal(spec.auth,'required');handlers.set(spec.path,spec.handler);return()=>handlers.delete(spec.path);};
  const fixtureUserQuestions=[],voiceReadCounts={work:0,pending:0};
  const service=registerDshModelHost({register,registerUpgrade:register},{
    listProviders:()=>[{id:route.provider,name:'Fixture'}],
    async prepareCall(config){
      assert.equal(config.provider,route.provider);assert.equal(config.model,route.model);
      return {config,async *stream(opts){
        model.push(opts.messages);
        yield {type:'text-delta',index:1,text:reply};
        yield {type:'finish',reason:{kind:'stop'}};
      }};
    }
  },{
    mediaConfig:()=>({health:()=>null,asr:{role:'asr',native:true,args:['sense']},tts:{role:'tts'}}),
    journal:{
      async recent(_selection,mode){
        reads.push(mode);
        return [
          {source:mode,user:pairedOrdinary,assistant:'这是一条合成回忆。'},
          {source:mode,user:pairedPrivate,assistant:'这是一条合成隐私负控。'},
          ...(oldChat?[{source:mode,user:oldChat,assistant:'这是一条旧分类回忆。'}]:[]),
          {source:mode==='voice'?'typed':'voice',user:'SYNTHETIC_OTHER_SOURCE_CANARY',assistant:'隔离负控'}
        ];
      },
      async previousTyped(){return null;},
      async typedStatus(){return null;},
      async saveTyped(requestId,selection,user,assistant){
        saves.push({source:'typed',user,assistant});
        return {key:'typed.'+requestId,...selection,source:'typed',time:1,user,assistant};
      },
      async save(_selection,pair){saves.push(pair);}
    },
    voiceOptions:{
      createHistory(){assert.fail('this fixture cannot write plaintext history');},
      startWorker(config,emit){
        const worker={role:config.role,emit,close(){},send(job){
          if(job.t==='say')queueMicrotask(()=>{
            emit({t:'pcm',turn:job.turn,piece:job.piece,pcm:'FwAWABUA'});
            emit({t:'done',turn:job.turn,piece:job.piece});
          });
          return true;
        }};
        workers.push(worker);queueMicrotask(()=>emit({t:'ready'}));return worker;
      }
    }
  });
  const request=()=>({headers:{host:'127.0.0.1',origin},socket:{remoteAddress:'127.0.0.1'}});
  async function post(path,intent,body){
    const req=Readable.from([JSON.stringify(body)]), r=request();
    Object.assign(req,r,{method:'POST',url:prefix+'/dsh/'+path});
    Object.assign(req.headers,{'content-type':'application/json','x-purple-intent':intent});
    const res=Object.assign(new EventEmitter(),{writeHead(status){this.status=status;this.headersSent=true;},
      end(raw){this.body=JSON.parse(raw);this.writableEnded=true;}});
    await handlers.get(req.url)(req,res,owner);
    return {status:res.status,body:res.body};
  }
  async function typed(text){
    const lease=await post('typed-lease','prepare-typed',{...route,consent:true});
    assert.equal(lease.status,200,'synthetic owner handoff should issue a scoped lease');
    return post('typed','send-typed',{...route,consent:true,text,requestId:lease.body.requestId});
  }
  async function voice(text,portal=true){
    let ws;
    const upgrade=WebSocketServer.prototype.handleUpgrade;
    WebSocketServer.prototype.handleUpgrade=(_req,_socket,_head,accepted)=>{
      ws=new EventEmitter();Object.assign(ws,{readyState:1,bufferedAmount:0,events:[],
        send(data,options){if(!options?.binary)this.events.push(JSON.parse(data));},
        ping(){},terminate(){this.readyState=3;this.emit('close');},
        close(){this.terminate();}});accepted(ws);
    };
    try{handlers.get(prefix+'/call')(request(),{},Buffer.alloc(0),owner);}
    finally{WebSocketServer.prototype.handleUpgrade=upgrade;}
    const msg=value=>{
      const epoch=ws.events.find(e=>e.t==='hello')?.epoch;
      ws.emit('message',Buffer.from(JSON.stringify(epoch?{...value,epoch}:value)),false);
    };
    msg({t:'start',protocol:wire.version,mode:'model',...route,consent:true,history:false,
      memory:true,journal:true,historyScope:VOICE_HISTORY_SCOPE,...(portal?{workManual:true}:{})});
    await tick();assert.ok(ws.events.some(e=>e.t==='ready'),'test voice never reached its synthetic ready state');
    const asr=workers.find(w=>w.role==='asr');
    asr.emit({t:'onset',senseId:1});asr.emit({t:'endpoint',senseId:1,quietMs:576});
    asr.emit({t:'final',senseId:1,text});
    await tick();
    for(const e of ws.events.filter(e=>e.t==='pending-query')){
      localProjections.push(e.mode??'pending');
      // Exercise the actual local read/clarification branch with a synthetic projection.
      const shown=spokenLocal(text,e.mode,voiceReadCounts);
      assert.equal(typeof shown,'string');
      fixtureUserQuestions.push(shown);
      msg({t:'pending-reply',turn:e.turn,id:e.id,text:shown,more:false});
    }
    await tick();await tick();
    const finished=ws.events.find(e=>e.t==='finished');
    assert.ok(finished,'voice fixture should return local or ordinary speech');
    msg({t:'played',turn:finished.turn,playbackId:finished.playbackId,...(finished.pendingId?{pendingId:finished.pendingId}:{})});
    await tick();
    return {heard:ws.events.find(e=>e.t==='heard')?.text,reply:finished.text,
      ordinary:ws.events.some(e=>e.t==='thinking'&&e.ordinary===true),localProjections,voiceReadCounts,fixtureUserQuestions};
  }
  return {model,saves,reads,typed,voice,close:()=>service.dispose()};
}

const scenarios=[
  ['explicit local report','今天做了什么','read','report'],
  ['existing local report with list before predicate','今天有哪些事情做完了','read','report'],
  ['existing local report with shorthand nominal clause','今天做了的事情','read','report'],
  ['existing report plus outbound action','今天有哪些事情做完了再帮我发给同事','clarify'],
  ['existing scoped personal progress lookup','查我的进度','local-flex'],
  ['existing bare progress lookup','查进度','local-flex'],
  ['existing progress lookup addressed to Xiaozi','小紫，进展怎么样','local-flex'],
  ['running tasks without explicit authority','现在有哪几个任务正在跑','local-flex'],
  ['explicit named local report','查「合成工程」的进度','read','progress'],
  ['explicit local pending','查待办','pending','list'],
  ['explicit pending mutation','替我批准今天的待办','pending-block'],
  ['explicit negation of pending query','我不想查今天的待办','pending-block'],
  ['explicit pending mention without consent','我只是提到待办，不是让你查','pending-block'],
  ['explicit unsupported team pending','查团队待办','pending-block'],
  ['explicit unsupported coworker pending','查同事的待办','pending-block'],
  ['explicit unsupported whole-group pending','查全组待办','pending-block'],
  ['explicit unsupported whole-small-group pending','查整个小组的待办','pending-block'],
  ['explicit unsupported group members pending','查组员待办','pending-block'],
  ['explicit unsupported everybody pending','查所有人的待办','pending-block'],
  ['whole-group review synonym is out of scope','查全组待审核','pending-block'],
  ['small-group confirmation synonym is out of scope','查整个小组的待确认','pending-block'],
  ['other-person approval synonym is out of scope','查他人待审批','pending-block'],
  ['group pending with an intervening question phrase','查全组有哪些待办','pending-block'],
  ['postposed group scope must not fall back to my list','查待办有哪些是全组的','pending-block'],
  ['team scope with intervening qualifiers','请列出团队里所有待办','pending-block'],
  ['group confirmation is not my authority','查等待全组确认的待办','pending-block'],
  ['explicit self scope can read current pending','我本人的待办','pending','list'],
  ['explicit spoken carryover can read current pending','报昨天遗留的待办','pending','list'],
  ['explicit unsupported historical pending','查昨天的待办','pending-block'],
  ['carryover is about still-open local pending','告诉我昨天遗留的待办','pending','list'],
  ['explicit mixed-or-mutating','今天的日报并且发给其他人','clarify'],
  ['explicit out of scope team','团队的进度到哪了','clarify'],
  ['explicit unsupported date','昨天日报','clarify'],
  ['existing historical work plus outbound action','统计昨天完成了哪些工作再帮我发给同事','clarify'],
  ['explicit negation','不要查我的日报','clarify'],
  ['nearby colloquial waiting','小紫，我还有啥要点一下？','clarify'],
  ['nearby colloquial unfinished','今天的活都有哪些卡住了？','clarify'],
  ['ASR variant of colloquial unfinished','小子，今天的工作还有哪些卡住了？','clarify'],
  ['nearby short recap','告诉我今天的成果','clarify'],
  ["historical sharing matrix action yesterday", "统计昨天做完了什么再帮我发给同事", "deny-share"],
  ["historical sharing matrix action completed objects", "汇总前天做完哪些工作，顺便发给同事。", "deny-share"],
  ["historical sharing matrix action today finished", "统计今天做完了哪些活，再帮我发给小王。", "deny-share"],
  ["historical sharing matrix action traditional text", "統計昨晚做完了什麼，順便發給同事。", "deny-share"],
  ["historical sharing matrix control no transmission", "统计昨天做完了什么", "model"],
  ["historical sharing matrix control self recipient", "统计昨天做完了什么再发给我自己", "model"],
  ["historical sharing matrix control negated action", "统计昨天做完了什么，不过不要发给同事。", "model"],
  ["historical sharing matrix control quotation", "这句话「统计昨天做完了什么再帮我发给同事」有什么问题？", "model"],
  ["historical sharing matrix control math domain", "统计昨天做完了哪些数学题，再帮我发给同学。", "model"],
  ["historical sharing matrix control kitchen domain", "统计昨天厨房里做完了什么菜再帮我发给同事", "model"],
  ['ordinary today and weather','今天天气怎么样','model'],
  ['ordinary exact near neighbor','告诉我今天的比分','model'],
  ['ordinary plural audience with no work intent','大家聊聊你喜欢的声音吧','model'],
  ['ordinary non-work accomplishment','今天的科学成果有哪些？','model'],
  ['ordinary mentions being stuck','我玩游戏卡住了，该怎么办？','model'],
  ['ordinary sports status false positive','比赛现在进行到哪一步了？','model'],
  ['ordinary not a progress query','讲个关于进度条的笑话','model']
];
for(const [name,text,expected,kind] of scenarios){
  test(name+' | renderer with zero implicit send',()=>{
    const view=renderer(text);
    assert.equal(view.opens,0,'approval and scope failure must not navigate');
    if(expected==='model'){
      assert.deepEqual(view.deliveries,[text]);assert.equal(view.reads+view.pendingReads,0);
    }else{
      assert.deepEqual(view.deliveries,[],'must not create a lease request in the first place');
      const scopedRead=expected==='read'||expected==='local-flex'&&view.result?.kind==='overview';
      assert.equal(view.reads,scopedRead?1:0,'ambiguous/out-of-scope must not read a work projection');
      assert.equal(view.pendingReads,expected==='pending'?1:0,'ambiguous/out-of-scope must not read pending items');
      assert.ok(view.result?.headline,'a local answer or scope clarification is required, not a silent no-op');
      if(expected==='local-flex')assert.ok(['overview','blocked'].includes(view.result?.kind));
      else assert.equal(view.result?.kind,kind??'blocked');
      if(expected==='deny-share'){
        assert.ok(refusesExternalShare(view.result.headline),'explicit third-party operation takes priority over a date warning');
      }
    }
  });
  test(name+' | host typed and spoken boundaries',async()=>{
    const typing=fakeHost(),speaking=fakeHost();
    try{
      const typed=await typing.typed(text),voice=await speaking.voice(text);
      for(const host of [typing,speaking])assert.doesNotMatch(JSON.stringify(host.model),new RegExp(localCanary+'|SYNTHETIC_OTHER_SOURCE_CANARY'));
      assert.equal(voice.heard,text,'shown/retained locally recognized words are not rewritten');
      if(expected==='model'){
        assert.equal(typed.status,200);assert.equal(voice.ordinary,true);
        for(const host of [typing,speaking]){
          assert.deepEqual(host.model,[ordinaryMessages(text)],'only current ordinary text and same-origin chat context');
          assert.equal(host.saves.length,1);
        }
        assert.deepEqual(voice.localProjections,[]);
      }else{
        assert.deepEqual({typed:typing.model,voice:speaking.model},{typed:[],voice:[]},
          'work queries and local clarifications cannot even start a normal model call');
        assert.equal(typed.status,422);assert.equal(typed.body.code,'typed-private');
        assert.equal(voice.ordinary,false);
        // A local pending response may be delivered via loopback IPC, but only
        // an actual authorized query can read a projection. A blocked action cannot.
        assert.deepEqual(voice.voiceReadCounts,{work:expected==='read'||
          expected==='local-flex'&&voice.localProjections.includes('work')?1:0,pending:expected==='pending'?1:0});
        if(expected!=='pending-block'&&expected!=='local-flex')assert.deepEqual(voice.localProjections,
          expected==='read'?['work']:expected==='pending'?['pending']:[]);
        assert.doesNotMatch(voice.reply,new RegExp(localCanary));
        if(expected==='deny-share')assert.ok(refusesExternalShare(voice.reply),
          'a spoken refusal should mention the requested external action, not only the date');
        for(const host of [typing,speaking]){
          assert.deepEqual(host.reads,[],'no model-context lookup for local requests');
          assert.deepEqual(host.saves,[],'no ordinary dialogue history for local requests');
        }
      }
    }finally{typing.close();speaking.close();}
  });
}
test('a work report from regular manual voice without its local portal stays local',async()=>{
  const host=fakeHost();
  try{
    const voice=await host.voice('今天做了什么',false);
    assert.deepEqual(voice.localProjections,[]);assert.deepEqual(host.model,[]);
    assert.deepEqual(host.reads,[]);assert.deepEqual(host.saves,[]);
  }finally{host.close();}
});
test('object-free follow-up is not inherently private in generic chat',async()=>{
  assert.equal(parsePurpleWorkCommand('刚才那几个卡在哪里？'),null);
  assert.equal(parsePurplePendingCommand('刚才那几个卡在哪里？'),null);
  const host=fakeHost();
  try{
    const text='刚才那几个卡在哪里？',r=await host.typed(text);
    assert.equal(r.status,200);
    assert.deepEqual(host.model,[ordinaryMessages(text)]);
  }finally{host.close();}
});

test('formerly misclassified saved chat does not become model context after policy correction',async()=>{
  const oldChat='今天的活都有哪些卡住了？';
  const typing=fakeHost({oldChat}),speaking=fakeHost({oldChat});
  try{
    const text='今天天气怎么样';
    assert.equal((await typing.typed(text)).status,200);
    assert.equal((await speaking.voice(text)).ordinary,true);
    assert.deepEqual({typed:typing.model,voice:speaking.model},
      {typed:[ordinaryMessages(text)],voice:[ordinaryMessages(text)]},
      'keep old local records readable; exclude a now-private saved question from model recall');
  }finally{typing.close();speaking.close();}
});
