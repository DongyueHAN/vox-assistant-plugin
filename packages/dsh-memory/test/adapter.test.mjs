import test from 'node:test';
import assert from 'node:assert/strict';
import {apply} from '../index.js';
import {memoryTables} from './helpers.mjs';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function harness(config = {}) {
  const tables = memoryTables();
  const listeners = new Map();
  const agents = new Map();
  const boundaries = new Map();
  const commands = [];
  const teardowns = [];
  let commandHandler;
  let loaded;

  const domain = {
    table(name) {
      return tables[name];
    },
    async close() {},
  };
  const commandService = {
    register(definition) {
      commands.push(definition);
      commandHandler = definition;
      return () => {};
    },
  };
  const root = {
    logger: {warn() {}},
    storageDomain: {open: async () => domain},
    agents: {
      list: () => [...agents.values()],
      get: (id) => agents.get(id),
      turnBoundaryOf: (session) => boundaries.get(String(session.id)),
    },
    get(name) {
      if (name === 'commands') return commandService;
      return undefined;
    },
    on(name, listener) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(listener);
      return () => {};
    },
    effect(effect) {
      const disposer = effect();
      if (typeof disposer === 'function') teardowns.push(disposer);
      return disposer;
    },
  };

  function addAgent(id, preset = null) {
    const registrations = {prompts: [], tools: []};
    const session = {
      id,
      header: {agentPreset: preset},
      events: [],
      snapshotEvents() {
        return this.events;
      },
    };
    const agent = {
      id,
      session,
      ctx: {
        tools: {register(tool) { registrations.tools.push(tool); return () => {}; }},
        systemPrompt: {section(section) { registrations.prompts.push(section); return () => {}; }},
      },
    };
    agents.set(id, agent);
    boundaries.set(id, {openTurnStartSeq: null, lastStepStartSeq: null, lastStepBoundary: null, lastTurn: 0});
    return {agent, registrations};
  }

  async function emit(name, ...args) {
    for (const listener of listeners.get(name) ?? []) await listener(...args);
  }

  async function created(agent) {
    await emit('agent/created', {agent});
    await flush();
  }

  function startTurn(agent, text, turn = 1) {
    const seq = agent.session.events.length + 1;
    agent.session.events.push({type: 'turn/start', seq, data: {turn}});
    boundaries.set(String(agent.id), {
      openTurnStartSeq: seq, lastStepStartSeq: seq + 1, lastStepBoundary: null, lastTurn: turn,
    });
    const userSeq = seq + 2;
    agent.session.events.push({
      type: 'user/message', seq: userSeq,
      data: {role: 'user', content: [{type: 'text', text}], source: {kind: 'user'}},
    });
    for (const listener of listeners.get('session/event') ?? []) {
      listener(agent.session, agent.session.events.at(-1));
    }
    return userSeq;
  }

  async function endTurn(agent, turn = 1, reason = {kind: 'completed'}) {
    const seq = agent.session.events.length + 1;
    const event = {type: 'turn/end', seq, data: {turn, reason}};
    agent.session.events.push(event);
    boundaries.get(String(agent.id)).openTurnStartSeq = null;
    for (const listener of listeners.get('session/event') ?? []) listener(agent.session, event);
    await flush();
  }

  async function command(agent, rawInput) {
    return commandHandler.handler({agent, rawInput, signal: new AbortController().signal});
  }

  function start() {
    loaded = apply(root, {...config});
    return loaded;
  }

  async function dispose() {
    for (const fn of teardowns.reverse()) await fn();
    await loaded;
  }

  return {tables, commands, addAgent, created, startTurn, endTurn, command, start, dispose, root};
}

function promptOf(registrations) {
  const section = registrations.prompts.find((item) => item.name === 'vox-memory');
  return section ? section.text() : '';
}

function tool(registrations, name) {
  return registrations.tools.find((item) => item.name === name);
}

test('adapter binds only allowed presets, registers scoped tools, and supplies prompt text', async () => {
  const h = harness({presetBindings: ['vox-companion']});
  await h.start();
  const companion = h.addAgent('s-companion', 'vox-companion');
  const worker = h.addAgent('s-worker', 'work');
  await h.created(companion.agent);
  await h.created(worker.agent);
  assert.equal(companion.registrations.tools.length, 2);
  assert.ok(promptOf(companion.registrations).includes('Vox Memory') === false);
  assert.equal(worker.registrations.tools.length, 0);
  assert.equal(worker.registrations.prompts.length, 0);
  await h.dispose();
});

test('a directive is queued, committed only after a successful turn, and visible in a fresh Session', async () => {
  const h = harness();
  await h.start();
  const first = h.addAgent('s-one', null);
  await h.created(first.agent);
  const bind = await h.command(first.agent, 'bind personal');
  assert.equal(bind.kind, 'success');
  assert.equal(first.registrations.tools.length, 2);

  h.startTurn(first.agent, '记住：我不吃香菜', 1);
  await flush();
  assert.equal([...h.tables.writes.entries()][0][1].state, 'queued');
  assert.equal(promptOf(first.registrations).includes('我不吃香菜'), false);
  await h.endTurn(first.agent, 1);
  assert.equal([...h.tables.records.entries()].length, 1);
  assert.equal(promptOf(first.registrations).includes('我不吃香菜'), false, 'the current turn snapshot is stable');

  // A new turn recompiles the section.
  h.startTurn(first.agent, '换一个问题', 2);
  assert.equal(promptOf(first.registrations).includes('我不吃香菜'), true);
  await h.endTurn(first.agent, 2);

  const second = h.addAgent('s-two', null);
  await h.created(second.agent);
  await h.command(second.agent, 'bind personal');
  h.startTurn(second.agent, '晚上吃什么好？', 1);
  assert.match(promptOf(second.registrations), /我不吃香菜/u);
  await h.endTurn(second.agent, 1);
  await h.dispose();
});

test('an aborted turn discards its queued directive', async () => {
  const h = harness();
  await h.start();
  const session = h.addAgent('s-abort', null);
  await h.created(session.agent);
  await h.command(session.agent, 'bind personal');
  h.startTurn(session.agent, '记住：我不会游泳', 1);
  await flush();
  await h.endTurn(session.agent, 1, {kind: 'error', error: {message: 'cancelled', code: 'ABORTED'}});
  assert.equal(h.tables.records.size, 0);
  assert.equal([...h.tables.writes.entries()][0][1].state, 'discarded');
  await h.dispose();
});

test('model proposals stay inactive until a user command confirms them; instructions cannot be proposed', async () => {
  const h = harness();
  await h.start();
  const session = h.addAgent('s-tool', null);
  await h.created(session.agent);
  await h.command(session.agent, 'bind personal');
  h.startTurn(session.agent, '帮我记住，我更喜欢无糖茶', 1);
  await flush();
  const remember = tool(session.registrations, 'vox_memory_remember');
  const result = await remember.execute(
    {text: '我更喜欢无糖茶', kind: 'preference'},
    {callId: 'call-1', signal: new AbortController().signal, agent: session.agent},
  );
  assert.equal(result.status, 'pending_confirmation');
  assert.equal([...h.tables.candidates.entries()][0][1].state, 'pending');
  assert.equal([...h.tables.records.entries()].length, 0);
  assert.equal(promptOf(session.registrations).includes('无糖茶'), false);
  await assert.rejects(
    () => remember.execute({text: '回答都用列表', kind: 'instruction'}, {callId: 'call-2', signal: new AbortController().signal, agent: session.agent}),
    /only facts and preferences/u,
  );

  const confirmed = await h.command(session.agent, `confirm ${result.candidateId}`);
  assert.equal(confirmed.kind, 'success');
  assert.equal([...h.tables.records.entries()][0][1].state, 'active');
  assert.equal(promptOf(session.registrations).includes('无糖茶'), false, 'confirmation during a turn is visible next turn');
  await h.endTurn(session.agent, 1);
  h.startTurn(session.agent, '下一轮', 2);
  assert.match(promptOf(session.registrations), /无糖茶/u);
  await h.endTurn(session.agent, 2);
  await h.dispose();
});

test('commands keep a work scope away from personal memory and require a bound scope', async () => {
  const h = harness({presetBindings: ['vox-companion']});
  await h.start();
  const unbound = h.addAgent('s-unbound', 'work');
  await h.created(unbound.agent);
  assert.equal((await h.command(unbound.agent, 'list')).kind, 'error');
  await h.command(unbound.agent, 'bind workspace:alpha');
  assert.equal((await h.command(unbound.agent, 'add 发布日是周五')).kind, 'success');
  assert.equal((await h.command(unbound.agent, 'bind personal')).kind, 'success');
  await h.command(unbound.agent, 'add 我不吃香菜');
  const preview = await h.command(unbound.agent, 'preview');
  assert.match(preview.text, /我不吃香菜/u);
  assert.doesNotMatch(preview.text, /发布日是周五/u);
  await h.dispose();
});
