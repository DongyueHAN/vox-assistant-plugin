import test from 'node:test';
import assert from 'node:assert/strict';
import {apply} from '../index.js';

function setup(replies = ['你好呀']) {
  let next = 0;
  const calls = {create: [], prompt: [], cancel: []};
  const listeners = new Map();
  const commandMap = new Map();
  const session = {
    id: 'companion-1',
    header: {agentPreset: 'vox-companion'},
    seq: 0,
    events: [],
    snapshotEvents() { return this.events; },
  };
  const agent = {
    id: 'companion-1',
    status: 'idle',
    session,
    ctx: {preset: 'vox-companion'},
  };
  function emit(name, ...args) {
    for (const listener of [...(listeners.get(name) ?? [])]) listener(...args);
  }
  const ctx = {
    get(name) {
      if (name === 'commands') {
        return {register(definition) { commandMap.set(definition.name, definition); return () => {}; }};
      }
      return undefined;
    },
    on(name, listener) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(listener);
      return () => {};
    },
    effect(fn) { const dispose = fn(); return dispose; },
    sessionController: {
      async create(request) {
        calls.create.push(request);
        return {sessionId: 'companion-1', agentPreset: request.agentPreset};
      },
      async resolveAgent() { return {agent}; },
      async prompt(request) {
        calls.prompt.push(request);
        const text = replies[Math.min(next++, replies.length - 1)];
        setImmediate(() => {
          const turn = 1;
          const push = (type, data) => {
            session.seq++;
            const event = {seq: session.seq, type, data};
            session.events.push(event);
            emit('session/event', session, event);
          };
          push('turn/start', {turn});
          push('user/message', {role: 'user', content: request.content, source: {kind: 'user',rpcId:request.requestId}});
          push('assistant/message', {turn, step: 1, message: {role: 'assistant', content: [{type: 'text', text}]}});
          push('turn/end', {turn, reason: {kind: 'completed'}});
          agent.status = 'idle';
        });
        agent.status = 'running';
        return {accepted: true};
      },
      async cancel(request) { calls.cancel.push(request); return {accepted: true}; },
    },
    agents: {get: (id) => (id === agent.id ? agent : undefined)},
    agentPresets: {composedPreset: (context) => context.preset},
  };
  apply(ctx, {});
  return {ctx, calls, getCommand: (name = 'vox-chat') => commandMap.get(name)};
}

test('/vox-chat registers only as an optional command and routes text through a dedicated native preset', async () => {
  const {calls, getCommand} = setup(['你好呀']);
  const command = getCommand();
  assert.equal(command.name, 'vox-chat');
  assert.deepEqual(await command.handler({rawInput: '  你好  ', signal: new AbortController().signal}), {kind: 'success', text: '你好呀'});
  assert.deepEqual(calls.create, [{agentPreset: 'vox-companion'}]);
  assert.equal(calls.prompt.length, 1);
  assert.equal(calls.prompt[0].sessionId, 'companion-1');
  assert.equal(calls.prompt[0].content[0].text, '你好');
  assert.equal(calls.prompt[0].mode, 'queue');
});

test('/vox-chat reuses its own conversation and reports empty input without calling a model', async () => {
  const {calls, getCommand} = setup(['第一答', '第二答']);
  const command = getCommand();
  const signal = new AbortController().signal;
  assert.equal((await command.handler({rawInput: '第一句', signal})).text, '第一答');
  assert.equal((await command.handler({rawInput: '第二句', signal})).text, '第二答');
  assert.equal(calls.create.length, 1, 'the dedicated conversation is reused');
  assert.equal(calls.prompt[1].sessionId, 'companion-1');
  assert.equal(calls.prompt.length, 2);
  assert.equal((await command.handler({rawInput: '   ', signal})).kind, 'error');
  assert.equal(calls.prompt.length, 2);
});
