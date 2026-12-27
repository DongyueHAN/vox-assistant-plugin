import test from 'node:test';
import {createVoiceOptions} from '../src/voice-host.js';
import assert from 'node:assert/strict';
import {
  CompanionBridge,
  CompanionBridgeError,
  turnCompleted,
} from '../src/bridge.js';

function fakeAgent({id = 'session-companion', preset = 'vox-companion', reply = '最终回答', busy = false, hang = false} = {}) {
  let seq = 0;
  let idle;
  let resolveIdle = () => {};
  if (busy) {
    idle = new Promise((resolve) => {
      resolveIdle = resolve;
    });
  } else {
    idle = Promise.resolve();
  }
  const events = [];
  const push = (type, data) => {
    seq++;
    events.push({seq, type, data});
  };
  const agent = {
    id,
    status: busy ? 'running' : 'idle',
    ctx: {preset},
    session: {
      id,
      header: {agentPreset: preset},
      get seq() {
        return seq;
      },
      snapshotEvents() {
        return events;
      },
    },
    whenIdle() {
      return idle;
    },
    _setIdle() {
      agent.status = 'idle';
      resolveIdle();
    },
    _run(text, requestId) {
      if (busy) return Promise.resolve();
      agent.status = 'running';
      idle = new Promise((resolve) => {
        resolveIdle = resolve;
      });
      push('turn/start', {turn:1});
      push('user/message',{role:'user',content:[{type:'text',text}],source:{kind:'user',rpcId:requestId}});
      return new Promise((resolve) => {
        setImmediate(() => {
          if (hang) return resolve();
          push('assistant/message', {
            turn: 1, step: 1,
            message: {role: 'assistant', content: [
              {type: 'reasoning', text: '不应被朗读的思考'},
              {type: 'text', text: '先调用工具'},
              {type: 'tool-call', id: 'tool-1', name: 'vox_memory_search', arguments: '{}'},
            ]},
          });
          push('tool/call', {turn: 1, step: 1, callId: 'tool-1', name: 'vox_memory_search', arguments: '{}'});
          push('tool/result', {turn: 1, step: 1, message: {role: 'tool', content: [{type: 'text', text: '工具结果'}]}});
          push('assistant/message', {
            turn: 1, step: 2,
            message: {role: 'assistant', content: [{type: 'text', text: reply}]},
          });
          push('turn/end', {turn: 1, reason: {kind: 'completed'}});
          agent._setIdle();
          resolve();
        });
      });
    },
  };
  return {agent, events, push};
}

function setup(options = {}) {
  const {agent, push} = fakeAgent(options);
  const calls = {create: [], resolve: [], prompt: [], cancel: []};
  const listeners = new Map();
  const ctx = {
    on(name, listener) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(listener);
      return () => {
        const list = listeners.get(name) ?? [];
        const at = list.indexOf(listener);
        if (at !== -1) list.splice(at, 1);
      };
    },
    emit(name, ...args) {
      for (const listener of [...(listeners.get(name) ?? [])]) listener(...args);
    },
    sessionController: {
      async create(request) {
        calls.create.push(request);
        return {sessionId: 'session-created', agentPreset: request.agentPreset};
      },
      async resolveAgent(id) {
        calls.resolve.push(id);
        return {agent};
      },
      async prompt(request, signal) {
        calls.prompt.push({request, signal});
        void agent._run(request.content[0].text, request.requestId);
        return {accepted: true};
      },
      async cancel(request) {
        calls.cancel.push(request);
        return {accepted: true};
      },
    },
    agents: {get: () => agent},
    agentPresets: {composedPreset: (agentCtx) => agentCtx.preset},
  };
  const original = agent._run.bind(agent);
  agent._run = async (...args) => {
    await original(...args);
    if (!options.hang) {
      ctx.emit('session/event', agent.session, {
        type: 'turn/end', seq: agent.session.seq, data: {turn: 1, reason: {kind: 'completed'}},
      });
    }
  };
  return {ctx, agent, push, calls, bridge: new CompanionBridge(ctx, {presetId: 'vox-companion', timeoutMs: 1000})};
}

test('creating a companion conversation always asks the DSH Session controller for the dedicated preset', async () => {
  const {bridge, calls} = setup();
  const created = await bridge.createConversation();
  assert.equal(created.sessionId, 'session-created');
  assert.equal(created.agentPreset, 'vox-companion');
  assert.deepEqual(calls.create, [{agentPreset: 'vox-companion'}]);
});

test('text is admitted as a native DSH prompt and the final committed text ignores reasoning and tool prefaces', async () => {
  const {bridge, calls} = setup({reply: '我记住了'});
  const result = await bridge.ask({sessionId: 'session-companion', text: ' 今天过得怎样？ ', requestId: 'voice-1'});
  assert.equal(calls.prompt.length, 1);
  const prompt = calls.prompt[0].request;
  assert.equal(prompt.sessionId, 'session-companion');
  assert.equal(prompt.requestId, 'voice-1');
  assert.deepEqual(prompt.content, [{type: 'text', text: '今天过得怎样？'}]);
  assert.equal(prompt.mode, 'queue');
  assert.equal(result.text, '我记住了');
  assert.equal(result.requestId, 'voice-1');
  assert.equal(turnCompleted(result), true);
  assert.equal(result.text.includes('思考'), false);
  assert.equal(result.text.includes('工具结果'), false);
  assert.equal(result.text.includes('先调用工具'), false);
});

test('the bridge refuses a work Session, a running companion, and empty input before prompting', async () => {
  const wrong = setup({preset: 'work'});
  await assert.rejects(
    () => wrong.bridge.sendText({sessionId: 'session-companion', text: '你好'}),
    (error) => error instanceof CompanionBridgeError && error.code === 'WRONG_PRESET',
  );
  assert.equal(wrong.calls.prompt.length, 0);

  const busy = setup({busy: true});
  await assert.rejects(
    () => busy.bridge.sendText({sessionId: 'session-companion', text: '你好'}),
    (error) => error instanceof CompanionBridgeError && error.code === 'BUSY',
  );
  assert.equal(busy.calls.prompt.length, 0);

  const normal = setup();
  await assert.rejects(
    () => normal.bridge.sendText({sessionId: 'session-companion', text: '   '}),
    (error) => error instanceof CompanionBridgeError && error.code === 'INVALID_INPUT',
  );
});

test('cancel delegates only for a uniquely owned active native request', async () => {
  const {bridge, calls, agent} = setup({hang:true});
  assert.deepEqual(await bridge.cancel(agent.id), {accepted:false});
  const ctrl=new AbortController();
  const waiting=bridge.ask({sessionId:agent.id,text:'test',signal:ctrl.signal});
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(await bridge.cancel(agent.id), {accepted:true});
  assert.deepEqual(await bridge.cancel(agent.id), {accepted:false});
  ctrl.abort();await assert.rejects(waiting,e=>e.code==='ABORTED');
  assert.deepEqual(calls.cancel,[{sessionId:agent.id}]);
});

test('a hung native turn times out instead of letting the caller speak an old answer', async () => {
  const {bridge} = setup({hang: true});
  await assert.rejects(
    () => bridge.ask({sessionId: 'session-companion', text: '你好', timeoutMs: 25}),
    (error) => error instanceof CompanionBridgeError && error.code === 'TIMEOUT',
  );
});

test('native committed text is emitted before turn/end exactly once; tool prefaces and failed attempts are silent', async () => {
  const f=setup();
  const emitted=[];
  let ended=false;
  const publish=(type,data)=>{
    f.push(type,data);
    f.ctx.emit('session/event',f.agent.session,{type,data,seq:f.agent.session.seq});
  };
  f.agent._run=async(text,requestId)=>{
    f.agent.status='running';
    publish('turn/start',{turn:1});
    publish('user/message',{turn:1,source:{kind:'user',rpcId:requestId},content:[{type:'text',text}]});
    publish('assistant/attempt',{turn:1,step:1,message:{content:[{type:'text',text:'ABANDONED'}]}});
    publish('assistant/message',{turn:1,step:1,message:{content:[{type:'text',text:'TOOL PREFACE'},{type:'tool-call'}]}});
    publish('assistant/message',{turn:1,step:2,message:{content:[{type:'reasoning',text:'HIDDEN'},{type:'text',text:'Final answer'}]}});
    assert.deepEqual(emitted,[['Final answer','Final answer']]);
    assert.equal(ended,false);
    ended=true;f.agent._setIdle();publish('turn/end',{turn:1,reason:{kind:'completed'}});
  };
  const result=await f.bridge.ask({sessionId:f.agent.id,text:'test',onText:(suffix,full)=>emitted.push([suffix,full])});
  assert.equal(result.text,'Final answer');
  assert.equal(emitted.length,1);
});

test('native model selection stays scoped to the new Agent without modifying the profile default', async()=>{
  const f=setup();
  const routes=[];
  f.ctx.llm={async resolveCallConfig(route){routes.push(['validate',route])}};
  f.agent.model={select(route){routes.push(['select',route])}};
  const route={provider:'fixture',model:'exact'};
  f.ctx.sessionController.create=async req=>{f.calls.create.push(req);return {sessionId:f.agent.id,agentPreset:req.agentPreset}};
  await f.bridge.createConversation({route,unique:true});
  assert.ok(f.calls.create[0].sessionId);
  assert.deepEqual(routes,[['validate',route],['select',route]]);
  assert.equal(f.calls.prompt.length,0);
});

test('cancel cannot target an unrelated work Agent', async()=>{
  const f=setup({preset:'work'});
  assert.deepEqual(await f.bridge.cancel(f.agent.id), {accepted:false});
  assert.equal(f.calls.cancel.length,0);
});

test('native abort cancels the owned voice request once and never emits late output', async()=>{
  const f=setup({hang:true});
  const abort=new AbortController();
  let emitted=0;
  const orig=f.ctx.sessionController.cancel;
  f.ctx.sessionController.cancel=async req=>{const result=await orig(req);f.agent._setIdle();return result};
  const waiting=f.bridge.ask({sessionId:f.agent.id,text:'test',signal:abort.signal,cancelOnAbort:true,onText:()=>emitted++});
  await new Promise(resolve=>setImmediate(resolve));
  abort.abort();
  await assert.rejects(()=>waiting,e=>e.code==='ABORTED');
  assert.equal(f.calls.cancel.length,1);
  f.ctx.emit('session/event',f.agent.session,{type:'assistant/message',seq:100,data:{message:{content:[{type:'text',text:'LATE'}]}}});
  assert.equal(emitted,0);
});

function streamHarness() {
  const f=setup({hang:true}), {ctx,agent}=f;
  const delivered=[],resets=[]; let req,captured,admitted;
  const ready=new Promise(r=>{admitted=r});
  ctx.sessionController.prompt=async(request)=>{req=request;agent.status='running';admitted();return {accepted:true}};
  const durable=(type,data)=>{
    f.push(type,data);ctx.emit('session/event',agent.session,agent.session.snapshotEvents().at(-1));
  };
  const start=(turn=1,id=req.requestId)=>{
    durable('turn/start',{turn});
    durable('user/message',{source:{kind:'user',rpcId:id},content:[{type:'text',text:'test'}]});
  };
  const frame=(data,subject=agent)=>ctx.emit('agent/assistant-stream',{agent:subject,frame:data});
  const message=(content,turn=1,step=0)=>durable('assistant/message',{turn,step,message:{role:'assistant',content}});
  const done=(turn=1)=>{agent._setIdle();durable('turn/end',{turn,reason:{kind:'completed'}})};
  const ask=(options={})=>f.bridge.ask({sessionId:agent.id,text:'test',liveSpeech:true,
    onText:(suffix,full)=>delivered.push([suffix,full]),
    onRetract:()=>{resets.push(true);return true},...options});
  let rev=0,index=0,id;
  const open=(attempt,turn=1,step=0)=>{id=attempt;index=0;frame({type:'start',attemptId:id,revision:++rev,turn,step})};
  const chunk=(c)=>frame({type:'chunk',attemptId:id,revision:++rev,index:index++,chunk:c});
  const end=(outcome)=>frame({type:'end',attemptId:id,revision:++rev,index,outcome});
  return {f,ready,start,frame,open,chunk,end,message,done,durable,ask,delivered,resets};
}
test('owned live chunks reach speech before commit; retry/other-agent/reasoning frames and duplicate indexes do not leak',async()=>{
  const h=streamHarness(), pending=h.ask(); await h.ready;
  h.open('not-owned',88);h.chunk({type:'text-delta',index:0,text:'foreign'});
  h.start();h.open('ours');
  h.frame({type:'chunk',attemptId:'ours',revision:400,index:0,chunk:{type:'text-delta',index:0,text:'foreign'}},{id:h.f.agent.id});
  h.chunk({type:'block-start',index:0,blockType:'reasoning'});
  h.chunk({type:'reasoning-delta',index:0,text:'reasoning'});
  h.chunk({type:'text-delta',index:0,text:'mislabelled'});
  h.chunk({type:'block-end',index:0,block:{type:'reasoning',text:'secret'}});
  h.chunk({type:'text-delta',index:1,text:'第一句。'});
  assert.deepEqual(h.delivered,[['第一句。','第一句。']]);
  h.frame({type:'chunk',attemptId:'ours',revision:8,index:4,chunk:{type:'text-delta',index:1,text:'duplicate'}});
  h.chunk({type:'text-delta',index:1,text:'下一句。'});
  h.chunk({type:'block-end',index:1,block:{type:'text',text:'第一句。下一句。'}});
  h.message([{type:'reasoning',text:'secret'},{type:'text',text:'第一句。下一句。'}]);
  h.end({kind:'committed',eventType:'assistant/message',seq:3});h.done();
  assert.equal((await pending).text,'第一句。下一句。');
  assert.deepEqual(h.delivered.map(p=>p[0]),['第一句。','下一句。']);
});
test('a retry clears a reversible speech prefix; tool steps cannot blend into the next answer',async()=>{
  const h=streamHarness(),pending=h.ask();await h.ready;
  h.start();h.open('attempt-a');h.chunk({type:'text-delta',index:0,text:'abandoned'});
  h.durable('assistant/attempt',{turn:1,step:0});h.end({kind:'committed',eventType:'assistant/attempt',seq:3});
  h.open('attempt-b');h.chunk({type:'text-delta',index:0,text:'tool preface'});
  h.chunk({type:'block-start',index:1,blockType:'tool-call'});
  h.chunk({type:'tool-call-delta',index:1,name:'never-spoken',argumentsDelta:'hidden'});
  h.message([{type:'text',text:'tool preface'},{type:'tool-call',name:'secret'}]);
  h.end({kind:'committed',eventType:'assistant/message',seq:4});
  h.open('answer',1,1);h.chunk({type:'block-end',index:0,block:{type:'text',text:'final'}});
  assert.deepEqual(h.resets,[true,true]);h.message([{type:'text',text:'final'}],1,1);h.done();
  assert.equal((await pending).text,'final');assert.equal(h.delivered.at(-1)[0],'final');
});
test('invalidating already scheduled audio stops the turn; no stale retries or final duplication',async()=>{
  const h=streamHarness(),pending=h.ask({onRetract:()=>false});await h.ready;
  h.start();h.open('attempt');h.chunk({type:'text-delta',index:0,text:'已开始朗读。'});
  h.end({kind:'abandoned'});h.open('next');h.chunk({type:'text-delta',index:0,text:'错误重播'});
  h.done();await assert.rejects(pending,e=>e.code==='STREAM_REPLACED');
  assert.deepEqual(h.delivered.map(p=>p[0]),['已开始朗读。']);
});
test('a dropped chunk waits for a matching durable suffix; unowned end does not complete this request',async()=>{
  const h=streamHarness(),pending=h.ask();await h.ready;h.start(99,'some-other-rpc');
  h.open('not-mine',99);h.chunk({type:'text-delta',index:0,text:'wrong'});h.done(99);
  h.start();h.open('right');h.chunk({type:'text-delta',index:0,text:'a'});
  h.frame({type:'chunk',attemptId:'right',revision:400,index:5,chunk:{type:'text-delta',index:0,text:'out of order'}});
  assert.deepEqual(h.delivered.map(p=>p[0]),['a']);
  h.message([{type:'text',text:'abc'}]);h.done();assert.equal((await pending).text,'abc');
  assert.deepEqual(h.delivered.map(p=>p[0]),['a','bc']);
});
test('live preview is disabled for the explicit committed-only policy',async()=>{
  const h=streamHarness(),pending=h.ask({liveSpeech:false});await h.ready;
  h.start();h.open('ignored');h.chunk({type:'text-delta',index:0,text:'not yet'});assert.equal(h.delivered.length,0);
  h.message([{type:'text',text:'committed'}]);h.done();await pending;
  assert.deepEqual(h.delivered.map(p=>p[0]),['committed']);
});

test('bound bridge accepts only exact ordinary native Session identity and preserves selected routes',async()=>{
  for(const preset of ['standard','chat','vox-companion']){
    const f=setup({preset});let changed=0;
    f.agent.model={select(){changed++}};
    const bind=await f.bridge.bindConversation({sessionId:f.agent.id,isCurrent:()=>true});
    assert.equal(bind.sessionId,f.agent.id);
    const r=await f.bridge.ask({sessionId:f.agent.id,bound:true,text:'persist',isCurrent:()=>true});
    assert.equal(r.text,'最终回答');assert.equal(f.calls.create.length,0);assert.equal(changed,0);assert.equal(f.calls.prompt.length,1);
  }
  for(const props of [{preset:'other'},{parent:'subagent-parent'},{origin:'subagent'}]){
    const f=setup({preset:props.preset??'standard'});
    if(props.parent)f.agent.session.header.parentSession=props.parent;
    if(props.origin)f.agent.session.header.origin=props.origin;
    await assert.rejects(()=>f.bridge.bindConversation({sessionId:f.agent.id,isCurrent:()=>true}),e=>e.code==='WRONG_PRESET');
    assert.equal(f.calls.create.length,0);assert.equal(f.calls.prompt.length,0);
  }
  const wrong=setup({preset:'standard'});
  await assert.rejects(()=>wrong.bridge.bindConversation({sessionId:'missing'}),e=>e.code==='SESSION_UNAVAILABLE');
  await assert.rejects(()=>wrong.bridge.bindConversation({sessionId:'../evil'}),e=>e.code==='INVALID_SESSION');
  assert.equal(wrong.calls.create.length,0);
});
test('bound speech detaches from an owned native turn without cancelling it',async()=>{
  const h=streamHarness(),ctrl=new AbortController();
  const p=h.ask({bound:true,signal:ctrl.signal,cancelOnAbort:reason=>reason?.code!=='VOICE_DETACHED'});
  await h.ready;h.start();h.open('ours');h.chunk({type:'text-delta',index:0,text:'first.'});
  ctrl.abort({code:'VOICE_DETACHED'});await assert.rejects(p,e=>e.code==='ABORTED');
  assert.equal(h.f.calls.cancel.length,0);
  h.message([{type:'text',text:'first. final.'}]);h.done();
  assert.equal(h.delivered.length,1);
});
test('runtime context messages are not competing human input',async()=>{
  const h=streamHarness();
  const p=h.ask({bound:true});await h.ready;h.start();
  for(const kind of ['runtime-context','skill-catalog','time-context'])h.durable('user/message',{source:{kind},content:[{type:'text',text:'injected'}]});
  h.open('ours');h.chunk({type:'text-delta',index:0,text:'answer'});
  h.message([{type:'text',text:'answer'}]);h.done();assert.equal((await p).text,'answer');
});
test('an explicit interrupt removes only a racing voice queue item, never foreign active work',async()=>{
  const f=setup({preset:'standard',hang:true}),ctrl=new AbortController();
  f.agent.inbox={nextTurn:[],nextStep:[]};
  const queueRemovals=[];
  f.ctx.sessionController.updateQueue=async r=>{queueRemovals.push(r);return {accepted:true}};
  let admitted;
  f.ctx.sessionController.prompt=async req=>{
    f.agent.status='running';
    f.push('turn/start',{turn:2});
    f.push('user/message',{source:{kind:'user',rpcId:'foreign'}});
    f.agent.inbox.nextTurn.push({id:'ours-item',source:{kind:'user',rpcId:req.requestId}},{id:'foreign-item',source:{kind:'user',rpcId:'foreign-queued'}});
    admitted=true;
  };
  const waiting=f.bridge.ask({sessionId:f.agent.id,bound:true,text:'voice',signal:ctrl.signal,cancelOnAbort:true});
  await new Promise(r=>setImmediate(r));assert.ok(admitted);
  ctrl.abort('interrupt');await assert.rejects(waiting,e=>e.code==='ABORTED');
  assert.deepEqual(queueRemovals,[{sessionId:f.agent.id,itemId:'ours-item',action:{kind:'remove'}}]);assert.equal(f.calls.cancel.length,0);
});
test('mixed ownership and a later foreign native turn prohibit cancellation',async()=>{
  const h=streamHarness(),ctrl=new AbortController();
  const p=h.ask({bound:true,signal:ctrl.signal,cancelOnAbort:true});
  await h.ready;h.start();h.open('ours');
  h.durable('user/message',{source:{kind:'user',rpcId:'foreign-steer'},content:[{type:'text',text:'other'}]});
  await assert.rejects(p,e=>e.code==='MIXED_TURN');ctrl.abort();
  assert.equal(h.f.calls.cancel.length,0);
  assert.deepEqual(await h.f.bridge.cancel(h.f.agent.id),{accepted:false});
});
test('session/generation lost during resolution never prompts or creates fallback', async()=>{
  const f=setup({preset:'standard'});let active=true,resolve;
  f.ctx.sessionController.resolveAgent=()=>new Promise(r=>resolve=r);
  const task=f.bridge.ask({sessionId:f.agent.id,bound:true,text:'stale',isCurrent:()=>active});
  active=false;resolve({agent:f.agent});
  await assert.rejects(task,e=>e.code==='BINDING_CHANGED');
  assert.equal(f.calls.prompt.length,0);assert.equal(f.calls.create.length,0);
});
test('voice options reuse and confirm exact native ID; no route override or duplicate ACK history',async()=>{
  let creates=0;const calls=[];
  const bridge={async createConversation(o){assert.equal(o.route,undefined);creates++;return {sessionId:'real-native'}},
    async bindConversation({sessionId}){assert.equal(sessionId,'real-native')},
    async ask(o){calls.push(o);o.onText('ok','ok');return {text:'ok',endReason:{kind:'completed'}}}};
  const b={sessionId:null,isCurrent:()=>true,onCreated(id){this.sessionId=id;return true}};
  const options=createVoiceOptions(bridge,{env:{},startup:{}});
  for(let i=0;i<2;i++)assert.equal(await options.reply({nativeSession:b,route:{provider:'ignore',model:'ignore'}},['question'],new AbortController().signal,()=>{},[{user:'old',assistant:'old'}]),'ok');
  assert.equal(creates,1);assert.equal(calls.length,2);assert.ok(calls.every(x=>x.bound&&x.sessionId==='real-native'&&!x.historyContext&&x.requestId.startsWith('vox-spoken-')));
  assert.equal(calls[0].cancelOnAbort({code:'VOICE_DETACHED'}),false);
  assert.equal(calls[0].cancelOnAbort('interrupt'),true);
});
test('a failed explicit binding does not silently mint a different native conversation',async()=>{
  let creates=0;const bridge={async createConversation(){creates++;return {sessionId:'unexpected'}},async bindConversation(){throw Error('invalid ID')},async ask(){throw Error('unexpected')}};
  const options=createVoiceOptions(bridge,{env:{},startup:{}});
  const b={sessionId:'invalid',isCurrent:()=>true,onCreated(){throw Error('unexpected')}};
  await assert.rejects(()=>options.reply({nativeSession:b},['x'],new AbortController().signal,()=>{}),/model-request/);
  assert.equal(creates,0);
});
test('aborting a request cannot cancel a foreign active turn, even before admission returns',async()=>{
  const f=setup({hang:true}), abort=new AbortController();
  f.ctx.sessionController.prompt=async()=>{
    f.agent.status='running';
    f.push('turn/start',{turn:2});
    f.push('user/message',{source:{kind:'user',rpcId:'someone-else'}});
    return new Promise(()=>{});
  };
  const pending=f.bridge.ask({sessionId:f.agent.id,text:'hold',signal:abort.signal,cancelOnAbort:true});
  await new Promise(ok=>setImmediate(ok));abort.abort();
  await assert.rejects(pending,e=>e.code==='ABORTED');assert.equal(f.calls.cancel.length,0);
});
