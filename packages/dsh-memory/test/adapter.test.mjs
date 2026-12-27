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

test('assistant-source coupling has exactly 3 legal states, serializes concurrent revoke, preserves native mode',async()=>{
 const h=harness();const {agent,registrations}=h.addAgent('state-contract','standard');await h.start();
 try{
   const act=(type,enabled)=>h.rpc('action',{type,sessionId:agent.id,scope:'personal',enabled});
   const key=grantKey('personal',agent.id);
   assert.equal(registrations.tools.length,0);assert.equal(h.tables.grants.get(key),undefined);
   const [on,no]=await Promise.all([act('set-receiver',true),act('set-source',false)]);
   assert.equal(on.ok,true,JSON.stringify(on));assert.equal(no.error.code,'ASSISTANT_REQUIRES_SOURCE');
   assert.equal(h.tables.receivers.get(agent.id).enabled,true);assert.equal(h.tables.grants.get(key).enabled,true);
   assert.ok(tool(registrations,'vox_memory_search'));assert.equal(h.tables.couplings.size,0);
   assert.equal((await act('set-receiver',false)).ok,true);assert.equal(registrations.tools.length,0);
   assert.equal(h.tables.grants.get(key).enabled,true);assert.equal(h.tables.receivers.get(agent.id).enabled,false);
   assert.equal((await act('set-source',false)).ok,true);assert.equal(h.tables.grants.get(key).enabled,false);
   assert.equal((await act('set-receiver',true)).ok,true);assert.equal(h.tables.grants.get(key).enabled,true);
   assert.equal(agent.session.header.agentPreset,'standard');
 }finally{await h.dispose();}
});
test('coupling write failure restores original source and cold startup recovers journal by exact committed receiver epoch',async()=>{
 const h=harness();const {agent}=h.addAgent('mid-enable','standard');await h.start();
 const r=h.tables.receivers,put=r.put,key=grantKey('personal',agent.id),act=(type,enabled)=>h.rpc('action',{type,sessionId:agent.id,scope:'personal',enabled});
 r.put=async()=>{throw Error('synthetic write failure')};
 assert.equal((await act('set-receiver',true)).ok,false);
 assert.equal(h.tables.grants.get(key),undefined);assert.equal(h.tables.couplings.size,0);
 r.put=put;await act('set-receiver',true);const good=r.get(agent.id),gr=h.tables.grants.get(key);await h.dispose();
 // First crash: source became ON but corresponding receiver epoch never committed.
 await h.tables.couplings.put(agent.id,{epoch:'not-committed',beforeGrant:{...gr,enabled:false}});
 const h2=harness({},h.tables),a2=h2.addAgent(agent.id,'standard');await h2.start();
 assert.equal(h.tables.grants.get(key).enabled,false);assert.equal(a2.registrations.tools.length,0);await h2.dispose();
 // Second crash: receiver committed, only removal of the journal was interrupted.
 await h.tables.grants.put(key,gr);
 await h.tables.couplings.put(agent.id,{epoch:good.epoch,beforeGrant:null});
 const h3=harness({},h.tables),a3=h3.addAgent(agent.id,'standard');await h3.start();
 assert.equal(h.tables.grants.get(key).enabled,true);assert.ok(tool(a3.registrations,'vox_memory_search'));
 assert.equal(h.tables.couplings.size,0);await h3.dispose();
});
