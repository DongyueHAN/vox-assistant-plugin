import test from 'node:test';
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
      return new Promise((resolve) => {
        setImmediate(() => {
          if (hang) return resolve();
          push('turn/start', {turn: 1});
          push('user/message', {role: 'user', content: [{type: 'text', text}], source: {kind: 'user'}});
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

test('cancel delegates to the native Session controller', async () => {
  const {bridge, calls} = setup();
  assert.deepEqual(await bridge.cancel('session-companion'), {accepted: true});
  assert.deepEqual(calls.cancel, [{sessionId: 'session-companion'}]);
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
  await f.bridge.createConversation({route,unique:true});
  assert.ok(f.calls.create[0].sessionId);
  assert.deepEqual(routes,[['validate',route],['select',route]]);
  assert.equal(f.calls.prompt.length,0);
});

test('cancel cannot target an unrelated work Agent', async()=>{
  const f=setup({preset:'work'});
  await assert.rejects(()=>f.bridge.cancel(f.agent.id), e=>e.code==='WRONG_PRESET');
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
