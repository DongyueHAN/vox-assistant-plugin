import test from 'node:test';
import assert from 'node:assert/strict';
import {apply} from '../index.js';
import {grantKey} from '../src/dsh/unified-scope.js';
import {memoryTables} from './helpers.mjs';
import {createMemoryEngine} from '../src/core/index.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function harness(config = {}, tables = memoryTables()) {
  const listeners = new Map();
  const agents = new Map();
  const boundaries = new Map();
  const commands = [];
  const teardowns = [];
  let commandHandler,rpcHandler;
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
    connection:{rpc:{handle(_channel,handler){rpcHandler=handler;return()=>{};}}},
    inject(_names,callback){return callback(root)},
    agents: {
      list: () => [...agents.values()],
      get: (id) => agents.get(id),
      turnBoundaryOf: (session) => boundaries.get(String(session.id)),
    },
    get(name) {
      if (name === 'invocation') return {peer:{principal:{kind:'owner'}}};
      if (name === 'workspaceRegistry') return {list:()=>[],archivedSessionIds:[]};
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
      header: {id,agentPreset: preset},inheritedEventCount:0,
      events: [],
      snapshotEvents() {
        return this.events;
      },
    };
    const agent = {
      id,
      session,
      ctx: {
        tools: {register(tool) { registrations.tools.push(tool); return () => {const i=registrations.tools.indexOf(tool);if(i>=0)registrations.tools.splice(i,1)}; }},
        systemPrompt: {section(section) { registrations.prompts.push(section); return () => {const i=registrations.prompts.indexOf(section);if(i>=0)registrations.prompts.splice(i,1)}; }},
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
    const seq = (agent.session.events.at(-1)?.seq??-1)+1;
    agent.session.events.push({type: 'turn/start', seq, data: {turn}});
    boundaries.set(String(agent.id), {
      openTurnStartSeq: seq, lastStepStartSeq: seq + 1, lastStepBoundary: null, lastTurn: turn,
    });
    const userSeq = seq + 1;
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
    const seq=(agent.session.events.at(-1)?.seq??-1)+1;
    const event = {type: 'turn/end', seq, data: {turn, reason}};
    agent.session.events.push(event);
    boundaries.get(String(agent.id)).openTurnStartSeq = null;
    for (const listener of listeners.get('session/event') ?? []) listener(agent.session, event);
    await flush();
  }

  async function select(agent,preset){
    const seq=(agent.session.events.at(-1)?.seq??-1)+1;
    agent.session.events.push({type:'agent-preset/selected',seq,data:{agentPreset:preset}});
    await emit('agent-preset/selected',agent.id,preset);
  }
  async function close(agent){agents.delete(agent.id);await emit('agent/disposed',{agent});}
  async function command(agent, rawInput) {
    return commandHandler.handler({agent, rawInput, signal: new AbortController().signal});
  }

  function rpc(endpoint,payload,peer={principal:{kind:'owner'}}){return rpcHandler(endpoint,payload,new AbortController().signal,peer);}

  function start() {
    loaded = apply(root, {...config});
    return loaded;
  }

  async function dispose() {
    for (const fn of teardowns.reverse()) await fn();
    await loaded;
  }

  return {emit,select,close,tables, commands, addAgent, created, startTurn, endTurn, command, rpc, start, dispose, root};
}

function promptOf(registrations) {
  const section = registrations.prompts.find((item) => item.name === 'vox-memory');
  return section ? section.text() : '';
}

function tool(registrations, name) {
  return registrations.tools.find((item) => item.name === name);
}

test('contextual service proxies must not replace a native ToolStep declaration during pre-step', async () => {
  const h=harness();await h.start();
  try {
    for(const preset of ['standard','vox-companion']){
      const {agent,registrations}=h.addAgent('proxy-'+preset,preset);
      // Cordis returns a new contextual proxy from each service property read,
      // even though the underlying tool/prompt service has not changed.
      for(const name of ['tools','systemPrompt']){
        const service=agent.ctx[name];
        Object.defineProperty(agent.ctx,name,{get:()=>new Proxy(service,{})});
      }
      assert.notEqual(agent.ctx.tools,agent.ctx.tools);
      await h.created(agent);
      if(preset==='standard'){
        assert.ok((await h.rpc('action',{type:'set-receiver',sessionId:agent.id,enabled:true,scope:'personal'})).ok);
      }
      const declared=tool(registrations,'vox_memory_search'),section=registrations.prompts[0];
      assert.ok(declared);
      // Native RC.5 captures the definition before running agent/pre-step.
      let admitted=0;
      await h.emit('agent/pre-step',{agent,messages:[{source:{kind:'user'}}],turn:1,step:1},()=>{admitted++});
      assert.equal(admitted,1);
      assert.equal(tool(registrations,'vox_memory_search'),declared,'captured ToolStep identity was invalidated');
      assert.equal(registrations.prompts[0],section,'unchanged prompt contribution was replaced');
      await h.emit('agent/pre-step',{agent,messages:[],turn:1,step:2},()=>{admitted++});
      assert.equal(admitted,2);
      assert.equal(tool(registrations,'vox_memory_search'),declared);
      h.startTurn(agent,'合成测试问题',1);
      const signal=new AbortController().signal;
      const permitted=await declared.execute({query:'合成'},{agent,signal});
      assert.deepEqual(permitted.results,[]);
      await assert.rejects(async()=>declared.execute({query:'合成'},{agent:{id:'foreign'},signal}));
      await assert.rejects(async()=>declared.execute({query:'合成'},{signal}));
      assert.equal(section.text({scope:{id:'foreign'}}),'','inherited prompt cannot read the parent receiver');
      await h.endTurn(agent);
      assert.ok((await h.rpc('action',{type:'set-receiver',sessionId:agent.id,enabled:false})).ok);
      assert.equal(tool(registrations,'vox_memory_search'),undefined);
      assert.ok((await h.rpc('action',{type:'set-receiver',sessionId:agent.id,enabled:true,scope:'personal'})).ok);
      assert.notEqual(tool(registrations,'vox_memory_search'),declared,'a genuine receiver epoch change must replace declarations');
    }
  } finally {await h.dispose();}
});

test('adapter binds only allowed presets, registers scoped tools, and supplies prompt text', async () => {
  const h = harness({presetBindings: ['vox-companion']});
  await h.start();
  const companion = h.addAgent('s-companion', 'vox-companion');
  const worker = h.addAgent('s-worker', 'work');
  await h.created(companion.agent);
  await h.created(worker.agent);
  assert.equal(companion.registrations.tools.length, 1);
  assert.ok(promptOf(companion.registrations).includes('Vox Memory') === false);
  assert.equal(worker.registrations.tools.length, 0);
  assert.equal(worker.registrations.prompts.length, 0);
  await h.dispose();
});

test('a directive is queued, committed only after a successful turn, and visible in a fresh Session', async () => {
  const h = harness();
  await h.start();
  const first = h.addAgent('s-one', 'vox-companion');
  await h.created(first.agent);
  const bind = await h.command(first.agent, 'bind personal');
  assert.equal(bind.kind, 'success');
  assert.equal(first.registrations.tools.length, 1);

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

  const second = h.addAgent('s-two', 'vox-companion');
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
  const session = h.addAgent('s-abort', 'vox-companion');
  await h.created(session.agent);
  await h.command(session.agent, 'bind personal');
  h.startTurn(session.agent, '记住：我不会游泳', 1);
  await flush();
  await h.endTurn(session.agent, 1, {kind: 'error', error: {message: 'cancelled', code: 'ABORTED'}});
  assert.equal(h.tables.records.size, 0);
  assert.equal([...h.tables.writes.entries()][0][1].state, 'discarded');
  await h.dispose();
});

test('only Xiaozi owner words auto-promote, and no model-driven writes exist', async () => {
  const h=harness();await h.start();const {agent,registrations}=h.addAgent('X','vox-companion');await h.created(agent);
  assert.equal(tool(registrations,'vox_memory_remember'),undefined);
  h.startTurn(agent,'我喜欢无糖茶');await h.endTurn(agent);const row=[...h.tables.records.entries()][0][1];
  assert.equal(row.kind,'preference');assert.equal(row.source.quote,'我喜欢无糖茶');assert.equal(row.state,'active');
  h.startTurn(agent,'以后回答简短一点',2);await h.endTurn(agent,2);assert.equal(h.tables.records.size,2);
  await h.dispose();
});

test('ordinary presets including legacy manual bindings cannot read, bind or learn', async () => {
  const h=harness({presetBindings:[null,'work','vox-companion']});await h.start();
  const {agent,registrations}=h.addAgent('W','work');await h.tables.bindings.put('W',{scope:'personal',source:'user'});
  await h.created(agent);assert.equal(registrations.tools.length,0);assert.equal(registrations.prompts.length,0);
  for(const cmd of ['bind personal','list','preview','add 机密'])assert.equal((await h.command(agent,cmd)).kind,'error');
  h.startTurn(agent,'我喜欢无糖茶');await h.endTurn(agent);assert.equal(h.tables.writes.size,0);assert.equal(h.tables.records.size,0);
  await h.dispose();
});

test('registered memory command rechecks owner identity and requires explicit wipe confirmation', async () => {
  const h = harness();
  await h.start();
  try {
    const {agent} = h.addAgent('command-owner', 'vox-companion');
    await h.created(agent);
    const run = input => h.command(agent, input);
    assert.equal((await run('add synthetic fixture')).kind, 'success');
    assert.match((await run('list')).text, /synthetic fixture/);
    const get = h.root.get;
    h.root.get = name => name === 'invocation' ? {peer: {principal: {kind: 'guest'}}} : get(name);
    assert.equal((await run('wipe confirm-all')).kind, 'error');
    assert.equal((await run('preview')).kind, 'error');
    h.root.get = get;
    assert.equal((await run('wipe')).kind, 'error');
    assert.match((await run('list')).text, /synthetic fixture/);
    assert.equal((await run('wipe confirm-all')).kind, 'success');
    assert.match((await run('list')).text, /No memories/);
  } finally {
    await h.dispose();
  }
});

test('owner proof is required for private slash commands',async()=>{
  const h=harness();await h.start();const {agent}=h.addAgent('X','vox-companion');await h.created(agent);
  const get=h.root.get;h.root.get=name=>name==='invocation'?undefined:get(name);
  assert.equal((await h.command(agent,'list')).kind,'error');await h.dispose();
});

test('guest/automatic first step is rejected and workspace rebinding cannot reuse old conversation',async()=>{
 const h=harness();const get=h.root.get;h.root.get=n=>n==='workspaceRegistry'?{list:()=>[{id:'A',sessionIds:['X']}]}:get(n);
 await h.start();const {agent}=h.addAgent('X','vox-companion');await h.created(agent);
 let modelSteps=0;await h.emit('agent/pre-step',{agent,messages:[{source:{kind:'user',principal:{kind:'guest'}}}],turn:1,step:1},()=>{modelSteps++});
 await h.emit('agent/pre-step',{agent,messages:[{source:{kind:'runtime-context'}}],turn:2,step:1},()=>{modelSteps++});assert.equal(modelSteps,0);
 await h.emit('agent/pre-step',{agent,messages:[{source:{kind:'user'}}],turn:3,step:1},()=>{modelSteps++});assert.equal(modelSteps,1);
 assert.equal((await h.command(agent,'bind workspace:A')).kind,'error');
 h.startTurn(agent,'我的母语是中文',3);await h.endTurn(agent,3);assert.equal([...h.tables.records.entries()][0][1].scope,'personal');
 assert.equal((await h.command(agent,'bind personal')).kind,'success');await h.dispose();
});
test('standard creation → selected Xiaozi: first turn writes, restored header stays standard but tools and writes return',async()=>{
 const h=harness();await h.start();
 const a=h.addAgent('switched','standard');await h.created(a.agent);
 assert.equal(a.registrations.tools.length,0);
 await h.select(a.agent,'vox-companion');
 // Native selection hook does not await storage; guarded declarations must
 // already exist, and pre-step waits for the durable scope.
 assert.ok(tool(a.registrations,'vox_memory_search'));
 let served=0;await h.emit('agent/pre-step',{agent:a.agent,messages:[{source:{kind:'user'}}],turn:1,step:1},()=>{served++});assert.equal(served,1);
 h.startTurn(a.agent,'记住：合成样本甲');await h.endTurn(a.agent);
 assert.equal(h.tables.records.size,1);assert.equal(a.agent.session.header.agentPreset,'standard');
 const events=[...a.agent.session.events],stale=tool(a.registrations,'vox_memory_search');
 await h.close(a.agent);assert.equal(a.registrations.tools.length,0);
 const restored=h.addAgent('switched','standard');restored.agent.session.events=events;await h.created(restored.agent);
 assert.ok(tool(restored.registrations,'vox_memory_search'));
 await assert.rejects(async()=>stale.execute({query:'合成样本甲'},{signal:new AbortController().signal}));
 h.startTurn(restored.agent,'记住：合成样本乙',2);assert.match(promptOf(restored.registrations),/合成样本甲/);
 await h.endTurn(restored.agent,2);assert.equal(h.tables.records.size,2);
 await h.dispose();
});
test('blank switch back immediately removes memory, retains dormant binding, and old declarations cannot leak',async()=>{
 const h=harness();await h.start();const a=h.addAgent('switchback','standard');await h.created(a.agent);
 await h.select(a.agent,'vox-companion');await flush();
 const stale=tool(a.registrations,'vox_memory_search'),oldPrompt=a.registrations.prompts[0];
 await h.select(a.agent,'standard');assert.equal(a.registrations.tools.length,0);
 assert.equal(oldPrompt.text(),'');assert.equal((await h.command(a.agent,'list')).kind,'error');
 h.startTurn(a.agent,'记住：不应保存的普通文本');await h.endTurn(a.agent);assert.equal(h.tables.writes.size,0);
 await assert.rejects(async()=>stale.execute({query:'秘密'},{signal:new AbortController().signal}));
 assert.equal(h.tables.bindings.size,1);await h.dispose();
});
test('outstanding writes are discarded on preset exit even when reselected rapidly',async()=>{
 const h=harness();await h.start();const a=h.addAgent('change-during','standard');await h.created(a.agent);
 await h.select(a.agent,'vox-companion');await flush();
 h.startTurn(a.agent,'记住：禁止复活的合成文本');await flush();
 await h.select(a.agent,'standard');await h.select(a.agent,'vox-companion');await h.endTurn(a.agent);
 assert.equal(h.tables.records.size,0);assert.equal([...h.tables.writes.entries()][0][1].state,'discarded');
 await h.dispose();
});
test('recovery checks effective preset and own successful turn; never scans unqueued messages',async()=>{
 const tables=memoryTables(),e=createMemoryEngine({tables}),logs=new Map();
 const seed=async(id,events,expected)=>{
  await e.bindSession(id,'personal',{source:'preset'});
  const quote='记住：合成样本'+id,source={kind:'user',sessionId:id,seq:3,turn:1,quote};
  const w=await e.queueWrite({scope:'personal',kind:'fact',text:'合成样本'+id,source,idempotencyKey:id});
  logs.set(id,{session:{agentPreset:'standard'},events:[
   {type:'agent-preset/selected',seq:1,data:{agentPreset:'vox-companion'}},
   {type:'turn/start',seq:2,data:{turn:1}},
   {type:'user/message',seq:3,data:{source:{kind:'user'},content:quote}},...events
  ],expected,id:w.id});
 };
 const complete={type:'turn/end',seq:4,data:{turn:1,reason:{kind:'completed'}}};
 await seed('correct',[complete],'applied');
 await seed('exited',[complete,{type:'agent-preset/selected',seq:5,data:{agentPreset:'standard'}},{type:'agent-preset/selected',seq:6,data:{agentPreset:'vox-companion'}}],'discarded');
 await seed('wrongturn',[{...complete,data:{turn:2,reason:{kind:'completed'}}}],'discarded');
 await seed('failed',[{...complete,data:{turn:1,reason:{kind:'interrupted'}}}],'discarded');
 await seed('pending',[],'queued');
 const h=harness({},tables),get=h.root.get;h.root.get=n=>n==='sessionQuery'?{readSession:async id=>logs.get(id)}:get(n);
 await h.start();for(let i=0;i<8;i++)await flush();
 for(const data of logs.values())assert.equal(tables.writes.get(data.id).state,data.expected);
 assert.equal(tables.records.size,1);await h.dispose();
});

test('standard receiver overlay is explicit, epoch-guarded, native mode preserved, OFF does not promote an in-flight directive',async()=>{
 const h=harness();await h.start();
 const a=h.addAgent('overlay-standard','standard');await h.created(a.agent);
 const action=payload=>h.rpc('action',{type:'set-receiver',sessionId:a.agent.id,...payload});
 assert.equal(a.registrations.tools.length,0);
 h.startTurn(a.agent,'记住：普通未启用不学习');await h.endTurn(a.agent);
 assert.equal(h.tables.writes.size,0);
 assert.equal((await h.rpc('action',{type:'set-receiver',sessionId:a.agent.id,enabled:true},{principal:{kind:'guest'}})).error.code,'FORBIDDEN');
 assert.ok((await action({enabled:true,scope:'personal'})).ok);
 assert.equal(a.agent.session.header.agentPreset,'standard');
 assert.ok(tool(a.registrations,'vox_memory_search'));assert.equal(h.tables.receivers.get(a.agent.id).enabled,true);
 const firstEpoch=h.tables.receivers.get(a.agent.id).epoch;
 h.startTurn(a.agent,'记住：显式接收学习合成甲',2);await h.endTurn(a.agent,2);
 assert.equal(h.tables.records.size,1);
 h.startTurn(a.agent,'记住：中途关闭不应晋升',3);await flush();
 assert.ok([...h.tables.writes.entries()].some(([,w])=>w.text==='中途关闭不应晋升'&&w.state==='queued'));
 const stale=tool(a.registrations,'vox_memory_search'),oldPrompt=a.registrations.prompts[0];
 assert.ok((await action({enabled:false})).ok);
 assert.equal(a.registrations.tools.length,0);assert.equal(oldPrompt.text(),'');
 await assert.rejects(async()=>stale.execute({query:'合成甲'},{signal:new AbortController().signal}));
 assert.equal((await action({enabled:true})).error.code,'SESSION_BUSY');
 await h.endTurn(a.agent,3);assert.equal(h.tables.records.size,1);
 assert.ok([...h.tables.writes.entries()].some(([,w])=>w.text==='中途关闭不应晋升'&&w.state==='discarded'));
 let nativeSteps=0;
 await h.emit('agent/pre-step',{agent:a.agent,messages:[{source:{kind:'user'}}],turn:4,step:1},()=>nativeSteps++);
 await h.emit('agent/pre-step',{agent:a.agent,messages:[{source:{kind:'user',principal:{kind:'guest'}}}],turn:4,step:1},()=>nativeSteps++);
 assert.equal(nativeSteps,1,'OFF owner uses native loop, prior private context not sent to guest');
 h.startTurn(a.agent,'记住：关闭后普通内容',4);await h.endTurn(a.agent,4);assert.equal(h.tables.records.size,1);
 assert.ok((await action({enabled:true})).ok);assert.notEqual(h.tables.receivers.get(a.agent.id).epoch,firstEpoch);
 h.startTurn(a.agent,'记住：重新启用后的合成乙',5);assert.match(promptOf(a.registrations),/显式接收学习合成甲/);
 await h.endTurn(a.agent,5);assert.equal(h.tables.records.size,2);
 const events=[...a.agent.session.events];await h.dispose();
 const reopened=harness({},h.tables),again=reopened.addAgent(a.agent.id,'standard');again.agent.session.events=events;
 await reopened.start();assert.ok(tool(again.registrations,'vox_memory_search'));
 assert.equal(again.agent.session.header.agentPreset,'standard');
 reopened.startTurn(again.agent,'记住：重启后标准收集',6);await reopened.endTurn(again.agent,6);
 assert.equal(h.tables.records.size,3);await reopened.dispose();
});

test('ordinary source-only grant never creates receiver binding/tools; native Xiaozi receiver OFF retains source default binding',async()=>{
 const h=harness();
 const get=h.root.get;
 const ws={list:()=>[],archivedSessionIds:[]};
 h.root.get=n=>n==='workspaceRegistry'?ws:get(n);
 const x=h.addAgent('x-native-off','vox-companion'),o=h.addAgent('ordinary-source','standard');
 await h.start();
 // Simulate legacy/source permission rows separately from receiver settings.
 await h.tables.grants.put('fixture',{scope:'personal',sourceId:o.agent.id,workspace:null,cwd:null,grantedAt:1});
 assert.equal(o.registrations.tools.length,0);assert.equal(h.tables.bindings.get(o.agent.id),undefined);
 h.startTurn(o.agent,'记住：source-only 不学习');await h.endTurn(o.agent);assert.equal(h.tables.records.size,0);
 assert.ok(h.tables.bindings.get(x.agent.id));
 assert.ok((await h.rpc('action',{type:'set-receiver',sessionId:x.agent.id,enabled:false})).ok);
 assert.equal(x.registrations.tools.length,0);assert.equal(h.tables.bindings.get(x.agent.id).scope,'personal');
 assert.equal(h.tables.receivers.get(x.agent.id).enabled,false);
 h.startTurn(x.agent,'记住：原生关闭不学习');await h.endTurn(x.agent);
 assert.equal(h.tables.records.size,0);assert.ok(h.tables.bindings.get(x.agent.id));await h.dispose();
});

test('legacy grants never authorize global history; per-session assistant remains independent',async()=>{
 const h=harness();const a=h.addAgent('state-contract','standard');
 const key=grantKey('personal',a.agent.id),oldGrant={scope:'personal',sourceId:a.agent.id,workspace:null,cwd:null,grantedAt:1,mode:'manual',enabled:false};
 await h.tables.grants.put(key,oldGrant);
 await h.start();
 try{
  const act=(payload,peer)=>h.rpc('action',payload,peer);
  const prior=await h.rpc('history-policy',null);assert.equal(prior.value.enabled,false);assert.equal(h.tables.policy.size,0);
  assert.equal((await h.rpc('state',null)).value.grants.length,0);
  assert.equal((await h.rpc('list-listeners',null)).error.code,'NOT_SUPPORTED');
  assert.equal((await act({type:'set-source',sessionId:a.agent.id,scope:'personal',enabled:true})).error.code,'NOT_SUPPORTED');
  assert.ok((await act({type:'set-receiver',sessionId:a.agent.id,scope:'personal',enabled:true})).ok);
  assert.deepEqual(h.tables.grants.get(key),oldGrant);assert.equal(h.tables.couplings.size,0);
  assert.ok(tool(a.registrations,'vox_memory_search'));assert.equal(tool(a.registrations,'vox_history_search'),undefined);
  const epoch=h.tables.receivers.get(a.agent.id).epoch;
  h.startTurn(a.agent,'记住：关闭全局历史依然学习');await h.endTurn(a.agent);assert.equal(h.tables.records.size,1);
  assert.equal((await act({type:'set-history-policy',enabled:true,expectedRevision:prior.value.revision})).error.code,'CONFIRMATION_REQUIRED');
  assert.equal((await act({type:'set-history-policy',enabled:true,confirm:true,expectedRevision:prior.value.revision},{principal:{kind:'guest'}})).error.code,'FORBIDDEN');
  assert.ok((await act({type:'set-history-policy',enabled:true,confirm:true,expectedRevision:prior.value.revision})).ok);
  assert.equal((await h.rpc('history-policy',null)).value.enabled,true);assert.equal(h.tables.receivers.get(a.agent.id).epoch,epoch);
  assert.ok((await act({type:'set-receiver',sessionId:a.agent.id,enabled:false})).ok);
  assert.equal((await h.rpc('history-policy',null)).value.enabled,true);assert.equal(a.registrations.tools.length,0);
  assert.deepEqual(h.tables.grants.get(key),oldGrant);assert.equal(a.agent.session.header.agentPreset,'standard');
 }finally{await h.dispose()}
});

test('v6 interrupted coupling journal recovers exactly once; new writes never create a coupling',async()=>{
 const h=harness(),{agent}=h.addAgent('mid-enable','standard'),key=grantKey('personal',agent.id);
 await h.start();const r=h.tables.receivers,put=r.put,act=(enabled)=>h.rpc('action',{type:'set-receiver',sessionId:agent.id,scope:'personal',enabled});
 r.put=async()=>{throw Error('synthetic write failure')};
 assert.equal((await act(true)).ok,false);assert.equal(h.tables.grants.get(key),undefined);assert.equal(h.tables.couplings.size,0);
 r.put=put;await act(true);const good=r.get(agent.id);assert.equal(h.tables.grants.get(key),undefined);await h.dispose();
 const old={scope:'personal',sourceId:agent.id,workspace:null,cwd:null,grantedAt:1,mode:'manual',enabled:true};
 await h.tables.grants.put(key,old);
 await h.tables.couplings.put(agent.id,{epoch:'not-committed',beforeGrant:{...old,enabled:false}});
 const h2=harness({},h.tables),a2=h2.addAgent(agent.id,'standard');await h2.start();
 assert.equal(h.tables.grants.get(key).enabled,false);assert.ok(tool(a2.registrations,'vox_memory_search'));assert.equal(h.tables.couplings.size,0);await h2.dispose();
 await h.tables.grants.put(key,old);await h.tables.couplings.put(agent.id,{epoch:good.epoch,beforeGrant:null});
 const h3=harness({},h.tables),a3=h3.addAgent(agent.id,'standard');await h3.start();
 assert.deepEqual(h.tables.grants.get(key),old);assert.ok(tool(a3.registrations,'vox_memory_search'));assert.equal(h.tables.couplings.size,0);
 assert.equal((await h3.rpc('history-policy',null)).value.enabled,false);await h3.dispose();
});

test('global history actual adapter: cross-workspace ordinary/native/archived, catalog and content fences, immediate revoked in-flight and restart',async()=>{
 const tables=memoryTables(),logs=new Map(),reads=[],legacyId='legacy-disabled',receiverId='global-receiver';
 const add=(id,preset='standard',opts={})=>{
  const header={id,cwd:opts.cwd??'/fixture',agentPreset:preset,...opts.header};
  const events=[{type:'user/message',seq:1,time:1,data:{source:{kind:'user',principal:{kind:'owner'}},content:[{type:'text',text:'合成全局标记 '+id}]}},
   {type:'user/message',seq:2,time:2,hidden:true,data:{source:{kind:'user',principal:{kind:'owner'}},content:[{type:'text',text:'隐藏密文 '+id}]}}];
  logs.set(id,{header,events,opts,listed:opts.listed!==false});
 };
 add('ordinary-fresh');add('cross-workspace');add('archive');add('xiaozi-old','vox-companion');add(legacyId);
 add('not-visible','standard',{listed:false});add('deleted','standard',{listed:false});add('derived','standard',{header:{origin:'subagent'},derived:true});
 add('private-unknown','vox-companion');add('private-hidden','standard',{header:{private:true}});
 add('guest-event');logs.get('guest-event').events[0].data.source.principal.kind='guest';
 const eng=createMemoryEngine({tables});await eng.bindSession('xiaozi-old','personal',{source:'preset'});
 const gr={scope:'personal',sourceId:legacyId,workspace:'w2',cwd:'/fixture',grantedAt:1,mode:'manual',enabled:false};await tables.grants.put(grantKey('personal',legacyId),gr);
 const ws={archivedSessionIds:['archive'],list:()=>[
  {id:'w1',title:'工作区一',sessionIds:[receiverId,'ordinary-fresh','derived','private-hidden','guest-event']},
  {id:'w2',title:'工作区二',sessionIds:['cross-workspace','archive','xiaozi-old',legacyId,'not-visible','private-unknown','deleted']}
 ]};
 let deferSource=null,release=null,entered=null;
 function setup(){
  const h=harness({},tables),baseGet=h.root.get;
  const source=(id)=>{if(id==='deleted'||!logs.has(id))throw Error('not accessible');return logs.get(id)};
  const query={
   async observeSession(id){reads.push(['obs',id]);const r=source(id);return{header:r.header,events:r.events,inheritedEventCount:r.opts.derived?1:0,cursor:2,[Symbol.dispose](){}}},
   async readSurface(id){reads.push(['surface',id]);const r=source(id);if(id===deferSource){entered?.();await new Promise(ok=>release=ok)}return {session:r.header,events:r.events,inheritedEventCount:r.opts.derived?1:0,capturedThroughSeq:2}},
  };
  const controller={list:async()=>({items:[...logs].filter(([,r])=>r.listed).map(([id,r])=>({sessionId:id,cwd:r.header.cwd,parentSessionId:r.opts.derived?'parent':null,projections:{values:{agentPreset:r.header.agentPreset}},updatedAt:100,formatStatus:'current'}))})};
  h.root.get=n=>n==='workspaceRegistry'?ws:n==='sessionQuery'?query:n==='sessionController'?controller:baseGet(n);
  return h;
 }
 const h=setup(),a=h.addAgent(receiverId,'standard');await h.start();
 const action=payload=>h.rpc('action',payload);
 const global=async enabled=>{const state=(await h.rpc('history-policy',null)).value;return action({type:'set-history-policy',enabled,expectedRevision:state.revision,...(enabled?{confirm:true}:{})})};
 const execute=(tool,query,sessionId)=>tool.execute({query,...(sessionId?{sessionId}:{})},{agent:a.agent,signal:new AbortController().signal});
 try{
  assert.equal((await global(false)).ok,true);
  assert.equal((await action({type:'set-receiver',sessionId:receiverId,enabled:true})).ok,true);
  assert.equal(tool(a.registrations,'vox_history_search'),undefined);assert.ok(tool(a.registrations,'vox_memory_search'));
  const on=await global(true);assert.ok(on.ok,JSON.stringify(on));const first=tool(a.registrations,'vox_history_search');assert.ok(first);
  h.startTurn(a.agent,'请检索合成全局标记');
  const all=await execute(first,'合成全局标记');assert.deepEqual(new Set(all.results.map(x=>x.sessionId)),new Set(['ordinary-fresh','cross-workspace','archive','xiaozi-old',legacyId]));
  for(const id of ['not-visible','deleted','derived','private-unknown','private-hidden','guest-event']){const no=await execute(first,'合成全局标记',id);assert.equal(no.results.length,0,id)}
  assert.equal((await execute(first,'隐藏密文')).results.length,0);
  assert.equal(reads.some(([op,id])=>op==='surface'&&['not-visible','deleted','derived','private-unknown','private-hidden'].includes(id)),false);
  // Catalog ban changes after a cached read: no stale excerpt may escape.
  logs.get('ordinary-fresh').listed=false;assert.equal((await execute(first,'合成全局标记','ordinary-fresh')).results.length,0);
  logs.get('ordinary-fresh').listed=true;
  // Start a truly uncached body read, then request OFF before it returns.
  const pending=new Promise(ok=>entered=ok);deferSource='cross-workspace';const inflight=execute(first,'cross-workspace','cross-workspace');await pending;
  const off=global(false);await off;assert.equal(tool(a.registrations,'vox_history_search'),undefined);release();await assert.rejects(inflight,/History|HISTORY|权限已变化/);
  await assert.rejects(async()=>execute(first,'合成全局标记','archive'));
  const again=await global(true);assert.ok(again.ok);const fresh=tool(a.registrations,'vox_history_search');assert.ok(fresh);assert.notEqual(first,fresh);await assert.rejects(async()=>execute(first,'合成全局标记','archive'));
  deferSource=null;assert.equal((await execute(fresh,'合成全局标记','archive')).results[0].sessionId,'archive');
  await h.endTurn(a.agent);assert.equal(tables.records.size,0,'history lookup does not auto-learn old logs');assert.deepEqual(tables.grants.get(grantKey('personal',legacyId)),gr);
 }finally{await h.dispose()}
 const restart=setup(),r=restart.addAgent(receiverId,'standard');await restart.start();
 try{assert.equal((await restart.rpc('history-policy',null)).value.enabled,true);assert.ok(tool(r.registrations,'vox_history_search'));
  assert.deepEqual(tables.grants.get(grantKey('personal',legacyId)),gr);assert.equal(tables.records.size,0);
 }finally{await restart.dispose()}
});
