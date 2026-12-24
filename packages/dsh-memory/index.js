import {
  PERSONAL_SCOPE, MemoryError,
  createMemoryEngine,
} from './src/core/index.js';
import {learnUserStatement,ownerUser,ownerTurn} from './src/dsh/learn.js';
import {livePreset,recordedPreset,XIAOZI_PRESET} from './src/dsh/preset.js';
import {writeEvidence} from './src/dsh/write-evidence.js';
import {createHistoryAccess,historyTool} from './src/dsh/recall.js';
import {createSessionCatalog} from './src/dsh/session-catalog.js';
import {createOrganizer} from './src/dsh/maintenance.js';
import {memoryDomainSpec} from './src/dsh/schema.js';
import {buildScopedMemoryTools} from './src/dsh/tools.js';
import {MEMORY_RPC_CHANNEL, createMemoryAdmin} from './src/dsh/admin.js';

export const inject = ['storageDomain', 'systemPrompt', 'tools', 'agents'];

const DEFAULT_CONFIG = Object.freeze({
  presetBindings: ['vox-companion'],
  injectionChars: 2000,
});

function messageText(message) {
  if (typeof message?.content === 'string') return message.content;
  if (!Array.isArray(message?.content)) return '';
  return message.content.filter((block) => block?.type === 'text')
    .map((block) => block.text ?? '').join('\n');
}

function errorText(error) {
  return error instanceof Error ? error.stack ?? error.message : String(error);
}

function logError(ctx, message, error) {
  const logger = ctx.logger;
  if (logger?.warn) logger.warn(`[vox-memory] ${message}: ${errorText(error)}`);
}

function turnBoundary(ctx, session) {
  try {
    return ctx.agents.turnBoundaryOf(session);
  } catch {
    return null;
  }
}


/**
 * The host half of Vox Memory. The session log stays DSH's; this plugin stores
 * only explicit memory records, pending candidates, queued directive writes,
 * and which scope a session is allowed to read.
 */
export async function apply(root, rawConfig = {}) {
  const config = {...DEFAULT_CONFIG, ...rawConfig};
  const domain = await root.storageDomain.open(memoryDomainSpec);
  const engine = createMemoryEngine({
    tables: {
      records: domain.table('records'),
      revisions: domain.table('revisions'),
      candidates: domain.table('candidates'),
      writes: domain.table('writes'),
      bindings: domain.table('bindings'), runs:domain.table('runs'), maintenance: domain.table('maintenance'), forgotten:domain.table('forgotten'),
    },
    injectionChars: Number.isFinite(config.injectionChars) ? config.injectionChars : DEFAULT_CONFIG.injectionChars,
  });

  await engine.recover().catch(()=>root.logger?.warn?.('[vox-memory] Maintenance checkpoint pending; private writes remain blocked until recovery.'));
  const historyAccess=createHistoryAccess({grants:domain.table('grants'),query:()=>root.get?.('sessionQuery'),workspace:()=>root.get?.('workspaceRegistry'),presetOf:agent=>livePreset(agent,root.get?.('agentPresets'))});
  const organizer=createOrganizer({engine,runs:domain.table('runs'),route:()=>root.get?.('agentDefaultModel')?.currentSelection(),llm:()=>root.get?.('llm')});
  await organizer.recover();
  const attachments = new Map();
  const eventChains = new Map();
  const pendingBindings=new WeakMap();
  const pendingBindingJobs=new Set();
  let disposed = false;

  const presetOf=agent=>livePreset(agent,root.get?.('agentPresets'));
  const sessionCatalog=createSessionCatalog({
    controller:()=>root.get?.('sessionController'),workspace:()=>root.get?.('workspaceRegistry'),
    agentFor:id=>root.agents.get(id),presetOf,
  });
  const eligible=agent=>!disposed&&!!agent&&root.agents.get(String(agent.id))===agent&&
    config.presetBindings.includes(XIAOZI_PRESET)&&presetOf(agent)===XIAOZI_PRESET;

  function hasScope(sessionId,scope){
    return scope===PERSONAL_SCOPE||!!root.get?.('workspaceRegistry')?.list().some(w=>scope==='workspace:'+encodeURIComponent(w.id)&&w.sessionIds.includes(sessionId));
  }
  async function bindFromSettings(sessionId,scope){
    const agent=root.agents.get(sessionId);
    const ws=root.get?.('workspaceRegistry');
    if(ws?.archivedSessionIds?.includes(sessionId))
      throw new MemoryError('SCOPE_DENIED','该会话已归档；请先取消归档并打开小紫，已有绑定不会被删除。');
    if(!agent)throw new MemoryError('SCOPE_DENIED','未找到已打开的会话。请在 DSH 中打开目标小紫会话并核对完整 ID。');
    if(!eligible(agent))throw new MemoryError('SCOPE_DENIED','所选会话当前不是有效小紫模式，不能绑定小紫记忆。');
    if(!attachments.has(sessionId))throw new MemoryError('SCOPE_DENIED','此小紫尚未准备好记忆绑定。请刷新后重试。');
    if(!hasScope(sessionId,scope))throw new MemoryError('SCOPE_DENIED','目标必须是个人或此小紫会话所属的工作区，不能跨工作区绑定。');
    if(engine.bindingFor(sessionId)?.scope!==scope && (agent.status==='running'||agent.session.snapshotEvents().some(e=>e.type==='turn/start'||e.type==='user/message'||e.type==='assistant/message')))
      throw new MemoryError('NEW_SESSION_REQUIRED','此会话已有原生上下文。请新建空白小紫会话，再绑定新作用域。');
    const binding=await engine.bindSession(sessionId,scope,{source:'user'});
    if(!eligible(agent)||!hasScope(sessionId,scope)||root.get?.('workspaceRegistry')?.archivedSessionIds?.includes(sessionId)){detach(sessionId,agent);throw new MemoryError('SCOPE_DENIED','小紫会话的有效模式、工作区或归档状态已变化，未授予读取权限。');}
    attach(agent,binding);
  }

  function detach(sessionId,agent) {
    const current = attachments.get(sessionId);
    if (!current || (agent&&current.agent!==agent)) return;
    attachments.delete(sessionId);
    for (const dispose of current.disposers.reverse()) {
      try {
        void dispose();
      } catch (error) {
        logError(root, `disposing session ${sessionId}`, error);
      }
    }
  }

  function attach(agent, binding) {
    if(!eligible(agent))return;
    const sessionId = String(agent.id);
    const current = attachments.get(sessionId);
    if (current?.agent===agent&&current.scope === binding.scope) return;
    detach(sessionId);
    const scopedTools = agent.ctx?.tools ?? agent.ctx?.get?.('tools');
    const scopedPrompt = agent.ctx?.systemPrompt ?? agent.ctx?.get?.('systemPrompt');
    if (!scopedTools?.register || !scopedPrompt?.section) {
      logError(root, `agent ${sessionId} has no scoped tools/systemPrompt`, new Error('service unavailable'));
      return;
    }

    const scope = binding.scope;
    let cachedTurn;
    let cachedText;
    const tools = buildScopedMemoryTools({ctx: root, engine, scope, agent});
    const attachment={agent,scope,disposers:[],gate:null,currentScope:null};
    const currentScope=()=>attachments.get(sessionId)===attachment && eligible(agent) && engine.bindingFor(sessionId)?.scope===scope &&
      hasScope(sessionId,scope);
    const gate={turn:null,allowed:false};
    const hostRefresh=typeof scopedPrompt.context==='function';
    if(root.get?.('sessionQuery')&&root.get?.('workspaceRegistry'))tools.push(historyTool(historyAccess,agent,scope,currentScope));
    const disposers=tools.map(tool=>scopedTools.register({...tool,execute(args,exec){
      if(!currentScope()||!ownerTurn(agent))throw Error('Memory unavailable outside the bound owner turn.');
      return Promise.resolve(tool.execute(args,exec)).then(value=>{
        if(!currentScope()||!ownerTurn(agent))throw Error('Memory access changed during this request.');
        return value;
      });
    }}));
    disposers.push((hostRefresh?scopedPrompt.context.bind(scopedPrompt):scopedPrompt.section.bind(scopedPrompt))({
      required:true,
      name: 'vox-memory',
      order: 900,
      text: () => {
        if(!currentScope()||!(hostRefresh?gate.allowed:ownerTurn(agent)))return '';
        const boundary = turnBoundary(root, agent.session);
        const turn = boundary?.lastTurn ?? -1;
        if (cachedTurn !== turn) {
          cachedTurn = turn;
          cachedText = engine.promptForScopeSync(scope, {
            maxChars: Number.isFinite(config.injectionChars) ? config.injectionChars : DEFAULT_CONFIG.injectionChars,
          }).text;
        }
        return cachedText ?? '';
      },
      interpolate: false,
    }));
    Object.assign(attachment,{disposers,gate,currentScope});
    attachments.set(sessionId,attachment);
  }

  async function consider(agent) {
    const sessionId = String(agent.id);
    if(!eligible(agent)){detach(sessionId,agent);return;}
    const existing = engine.bindingFor(sessionId);
    if(existing){attach(agent,existing);return;}
    const inflight=pendingBindings.get(agent);
    if(inflight)return inflight;
    // Selection emits synchronously, but the new binding is a durable write.
    // Install the guarded declarations now so RC.5's next ToolStep captures
    // them. No text, history or writes are available before the binding exists.
    attach(agent,{scope:PERSONAL_SCOPE});
    const pending=engine.bindSession(sessionId,PERSONAL_SCOPE,{source:'preset'}).then(binding=>{
      if(eligible(agent))attach(agent,binding);
      else detach(sessionId,agent);
    }).catch(error=>{detach(sessionId,agent);throw error;}).finally(()=>{pendingBindings.delete(agent);pendingBindingJobs.delete(pending)});
    pendingBindings.set(agent,pending);pendingBindingJobs.add(pending);
    return pending;
  }

  function oneLine(text, max = 180) {
    const flat = String(text).replace(/\s+/gu, ' ').trim();
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  }

  function recordLine(record, {source = false} = {}) {
    const since = new Date(record.validFrom).toISOString().slice(0, 10);
    const origin = source && record.source?.sessionId
      ? `; source=${record.source.sessionId}#${record.source.seq ?? '?'}`
      : '';
    return `${record.id}  [${record.kind}/${record.state}; rev ${record.revision}; ${since}${origin}] ${oneLine(record.text)}`;
  }

  function commandHelp() {
    return [
      'Vox Memory commands:',
      '  /vox-memory list                 active memories in this session scope',
      '  /vox-memory pending              model proposals awaiting your decision',
      '  /vox-memory preview              exact text that will enter the next context',
      '  /vox-memory add <text>           write a user fact into this scope',
      '  /vox-memory correct <id> <text>  correct one active memory',
      '  /vox-memory retract <id>         stop using a memory, keep version history',
      '  /vox-memory forget <id>          permanently delete a memory and its copies',
      '  /vox-memory confirm <id>         accept a pending model proposal',
      '  /vox-memory reject <id>          dismiss a pending model proposal',
      '  /vox-memory instruction <text>   add an explicit user-enabled instruction',
      '  /vox-memory bind <scope>         bind this session to personal or workspace:<id>',
      '  /vox-memory wipe confirm         permanently delete this scope\'s memories',
    ].join('\n');
  }

  function registerCommands() {
    const commands = root.get?.('commands');
    if (!commands?.register) return;
    root.effect(() => commands.register({
      name: 'vox-memory',
      description: 'View and control scoped long-term memories for this session',
      input: {hint: 'list | pending | preview | add <text> | confirm <id> | ...'},
      handler: async ({agent, rawInput}) => {
        const sessionId = String(agent.id);
        const words = String(rawInput ?? '').trim().split(/\s+/u);
        const action = (words.shift() || 'help').toLowerCase();
        const rest = String(rawInput ?? '').trim().slice(action.length).trim();
        try {
          if(!eligible(agent)||!attachments.has(sessionId)||root.get?.('invocation')?.peer?.principal?.kind!=='owner') return {kind:'error',text:'Owner identity is unavailable here. Use Settings → 小紫记忆 inside your owner client.'};
          if (action === 'help' || action === '') return {kind: 'success', text: commandHelp()};
          if (action === 'bind') {
            const scope = rest;
            if (!scope) return {kind: 'error', text: 'Usage: /vox-memory bind personal | workspace:<id>'};
            if(scope!=='personal'&&!root.get?.('workspaceRegistry')?.list().some(w=>scope==='workspace:'+encodeURIComponent(w.id)&&w.sessionIds.includes(sessionId)))return {kind:'error',text:'Not a member of that workspace.'};
            await bindFromSettings(sessionId,scope);
            const binding = engine.bindingFor(sessionId);
            return {kind: 'success', text: `This session now uses ${binding.scope}. Existing memories were not copied.`};
          }
          const binding = engine.bindingFor(sessionId);
          if (!binding) {
            return {kind: 'error', text: 'This session has no memory scope. Run /vox-memory bind personal (or workspace:<id>) first.'};
          }
          const scope = binding.scope;
          if (action === 'list') {
            const records = (await engine.list({scope, state: 'active'})).sort((a, b) => b.updatedAt - a.updatedAt);
            const pending = (await engine.listCandidates({scope, state: 'pending'})).length;
            return {
              kind: 'success',
              text: records.length || pending
                ? `${records.length} active memory item(s) in ${scope}${pending ? `; ${pending} pending proposal(s)` : ''}:\n${records.slice(0, 30).map((r) => recordLine(r, {source: true})).join('\n')}`
                : `No memories in ${scope}.`,
            };
          }
          if (action === 'pending') {
            const candidates = await engine.listCandidates({scope, state: 'pending'});
            return {
              kind: 'success',
              text: candidates.length
                ? candidates.map((c) => `${c.id}  [${c.kind}${c.targetId ? `; corrects ${c.targetId}` : ''}] ${oneLine(c.text)}`).join('\n')
                : 'No pending model proposals.',
            };
          }
          if (action === 'preview') {
            const compiled = engine.promptForScopeSync(scope);
            return {
              kind: 'success',
              text: compiled.text || 'Vox Memory currently contributes nothing to this context.',
            };
          }
          if (action === 'add') {
            if (!rest) return {kind: 'error', text: 'Usage: /vox-memory add <text>'};
            const record = await engine.remember({
              scope, kind: 'fact', text: rest, source: {kind: 'user', actor: 'command'},
            });
            return {kind: 'success', text: `Stored ${record.id}. It becomes visible from the next turn.`};
          }
          if (action === 'instruction') {
            if (!rest) return {kind: 'error', text: 'Usage: /vox-memory instruction <text>'};
            const record = await engine.remember({
              scope, kind: 'instruction', text: rest, source: {kind: 'user', actor: 'command'},
            });
            return {kind: 'success', text: `Stored explicit instruction ${record.id}. It is separate from stored facts.`};
          }
          if (action === 'correct') {
            const parsed = /^(\S+)\s+([\s\S]+)$/u.exec(rest);
            const id = parsed?.[1];
            const text = parsed?.[2].trim();
            if (!id || !text) return {kind: 'error', text: 'Usage: /vox-memory correct <id> <text>'};
            const record = await engine.list({scope}).then((rs) => rs.find((r) => r.id === id));
            if (!record) return {kind: 'error', text: 'No such active memory in this session scope.'};
            const corrected = await engine.correct(id, {text, source: {kind: 'user', actor: 'command'}});
            return {kind: 'success', text: `Corrected ${corrected.id} to revision ${corrected.revision}.`};
          }
          if (action === 'retract') {
            if (!rest) return {kind: 'error', text: 'Usage: /vox-memory retract <id>'};
            const record = await engine.list({scope}).then((rs) => rs.find((r) => r.id === rest));
            if (!record) return {kind: 'error', text: 'No such active memory in this session scope.'};
            const retracted = await engine.retract(rest, {source: {kind: 'user', actor: 'command'}});
            return {kind: 'success', text: `Retracted ${retracted.id}; its version history remains.`};
          }
          if (action === 'forget') {
            if (!rest) return {kind: 'error', text: 'Usage: /vox-memory forget <id>'};
            const record = await engine.list({scope}).then((rs) => rs.find((r) => r.id === rest));
            if (!record) return {kind: 'error', text: 'No such active memory in this session scope.'};
            await engine.forget(rest);
            return {kind: 'success', text: `Permanently deleted ${rest} from Vox Memory. DSH Session logs were not changed.`};
          }
          if (action === 'confirm' || action === 'reject') {
            if (!rest) return {kind: 'error', text: `Usage: /vox-memory ${action} <candidate-id>`};
            const candidate = await engine.listCandidates({scope}).then((cs) => cs.find((c) => c.id === rest));
            if (!candidate) return {kind: 'error', text: 'No such proposal in this session scope.'};
            const result = action === 'confirm'
              ? await engine.confirmCandidate(rest, {by: 'user'})
              : await engine.rejectCandidate(rest);
            return {
              kind: 'success',
              text: action === 'confirm'
                ? `Confirmed. Memory ${result.memoryId} is now active and will be considered from the next turn.`
                : `Rejected ${result.id}; it remains inactive.`,
            };
          }
          if (action === 'wipe') {
            if (rest !== 'confirm') return {kind: 'error', text: 'This permanently deletes this scope\'s memories. Run /vox-memory wipe confirm.'};
            const count = await engine.forgetAll({scope});
            return {kind: 'success', text: `Permanently deleted ${count} memory record(s) in ${scope}.`};
          }
          return {kind: 'error', text: `Unknown action. Run /vox-memory help.\n${commandHelp()}`};
        } catch (error) {
          logError(root, 'memory command failed', error);
          return {kind: 'error', text: errorText(error)};
        }
      },
    }));
  }

  function enqueueEvent(work, label) {
    // Calls are chained per session so a user/message directive is durably queued
    // before a fast turn/end can settle it.
    const key = work.sessionId;
    const previous = eventChains.get(key) ?? Promise.resolve();
    const next = previous.then(work.run).catch((error) => {
      logError(root, label, error);
    }).finally(() => {
      if (eventChains.get(key) === next) eventChains.delete(key);
    });
    eventChains.set(key, next);
  }

  async function resolveWrite(write,snap){
    const sessionId=write.source?.sessionId, current=root.agents.get(sessionId);
    // A newer live composition must also agree. Disposed/reopened owners
    // are allowed to settle a proven successful old turn.
    const scopeAllowed=hasScope(sessionId,write.scope)&&engine.bindingFor(sessionId)?.scope===write.scope&&
      config.presetBindings.includes(XIAOZI_PRESET)&&(!current||eligible(current));
    const decision=scopeAllowed?writeEvidence(snap.session,snap.events,write):'discard';
    if(decision==='complete')await engine.completeWrite(write.id);
    else if(decision==='discard')await engine.discardWrite(write.id);
  }

  async function settleTurn(session,turn) {
    const sessionId=String(session.id);
    const newest=root.agents.get(sessionId)?.session??session;
    const snap={session:newest.header,events:newest.snapshotEvents()};
    for(const write of await engine.listWrites({state:'queued'})){
      if(write.source?.sessionId===sessionId&&write.source.turn===turn)await resolveWrite(write,snap);
    }
  }

  async function reconcileQueued() {
    const query = root.get?.('sessionQuery');
    for (const write of await engine.listWrites({state:'queued'})) {
      const sessionId=write.source?.sessionId;
      if(!sessionId||!Number.isInteger(write.source.turn))continue;
      // Serialize cold recovery with writes or cancellation from the same
      // Session; never re-scan other user messages to invent new writes.
      enqueueEvent({sessionId,run:async()=>{
        const queued=(await engine.listWrites({state:'queued'})).find(x=>x.id===write.id);
        if(!queued)return;
        const live=root.agents.get(sessionId)?.session;
        const snap=live?{session:live.header,events:live.snapshotEvents()}:await query?.readSession?.(sessionId);
        if(snap)await resolveWrite(queued,snap);
      }},'reconciling queued memory');
    }
  }

  // RC.5 assembles system sections BEFORE the first user/message is appended.
  // Read the trusted inbox source at pre-step; required runtime context is then
  // refreshed by DSH before dispatch. Never borrow the previous turn's owner.
  root.on('agent/pre-step',async ({agent,messages,turn,step},next)=>{
    if(!eligible(agent)){
      const sessionId=String(agent.id),wasAttached=attachments.get(sessionId)?.agent===agent;
      detach(sessionId,agent);
      // A real ordinary composition can proceed without memory. During a
      // mismatch on an already private Session, don't send its old context.
      if(presetOf(agent)===null&&(wasAttached||recordedPreset(agent.session?.header,agent.session?.snapshotEvents())===XIAOZI_PRESET))return {kind:'reject'};
      return next();
    }
    await consider(agent);
    const binding=attachments.get(String(agent.id));
    if(!binding?.currentScope())return {kind:'reject'};
    const human=messages.filter(m=>m.source?.kind==='user');
    const continuing=step>1&&binding.gate.turn===turn&&binding.gate.allowed;
    binding.gate.allowed=human.length?human.every(ownerUser):continuing;
    binding.gate.turn=turn;
    // Private Xiaozi sessions can contain previously admitted personal context.
    // Reject a non-owner's turn, rather than only hiding the newest injection.
    return binding.gate.allowed?next():{kind:'reject'};
  });
  root.on('agent/created', ({agent}) => {
    // This is a serial creation hook. Awaiting the binding and scoped
    // registration keeps the first user message from racing ahead of them.
    return consider(agent).catch((error) => logError(root, `binding agent ${agent.id}`, error));
  });
  root.on('agent-preset/selected', (sessionId, preset) => {
    // A later switch back must not resurrect an interrupted Xiaozi write.
    if(preset!==XIAOZI_PRESET){detach(String(sessionId));enqueueEvent({sessionId:String(sessionId),run:async()=>{
      for(const w of await engine.listWrites({state:'queued'}))if(w.source?.sessionId===sessionId)await engine.discardWrite(w.id);
    }},'discarding queued writes after preset change');}
    const agent = root.agents.get(sessionId);
    if (agent) void consider(agent).catch((error) => logError(root, `preset binding ${agent.id}`, error));
  });
  root.on('agent/disposed', ({agent}) => {
    detach(String(agent.id),agent);
  });

  root.on('session/event', (session, event) => {
    const sessionId = String(session.id);
    const bound=attachments.get(sessionId);
    if(!bound||bound.agent?.session!==session||!eligible(bound.agent))return;
    if (event.type === 'user/message') {
      if (!bound.currentScope()||!ownerUser(event.data)) return;
      const text = messageText(event.data);
      const directive = learnUserStatement(text);
      if (!directive) return;
      const boundary = turnBoundary(root, session);
      if (!boundary || boundary.openTurnStartSeq === null) return;
      enqueueEvent({
        sessionId,
        run: async () => {
          await engine.queueWrite({
            scope: bound.scope,
            kind: directive.kind,
            text: directive.text,
            source: {
              kind: 'user', sessionId, seq: event.seq, turn: boundary.lastTurn,
              quote: text, rule:directive.rule, ...(Number.isSafeInteger(event.time)?{observedAt:event.time}:{}),
            },
            idempotencyKey: `${sessionId}:${event.seq}:directive`,
          });
        },
      }, `queueing directive in ${sessionId}`);
      return;
    }
    if (event.type === 'turn/end') {
      bound.gate.allowed=false;
      enqueueEvent({
        sessionId,
        run: async () => settleTurn(session, event.data.turn),
      }, `settling turn in ${sessionId}`);
    }
  });

  for (const agent of root.agents.list()) {
    try {
      await consider(agent);
    } catch (error) {
      logError(root, `binding existing agent ${agent.id}`, error);
    }
  }

  registerCommands();

  // The graphical manager is optional. It arrives only through DSH's existing
  // authenticated Connection RPC facility, never through an unauthenticated
  // localhost endpoint. The handler itself checks the owner principal.
  if (typeof root.inject === 'function') {
    root.inject(['connection'], (connectionCtx) => {
      connectionCtx.effect(() => connectionCtx.connection.rpc.handle(
        MEMORY_RPC_CHANNEL,
        createMemoryAdmin({engine,historyAccess,organizer,bindScope:bindFromSettings,sessionCatalog}),
      ));
    });
  }

  root.effect(() => async () => {
    disposed = true;
    for (const sessionId of [...attachments.keys()]) detach(sessionId);
    await Promise.allSettled([...pendingBindingJobs,...eventChains.values()]);
    await organizer.close();
    await domain.close();
  });

  // Recovery uses the durable Session log to decide whether a queued directive
  // belongs to a completed turn. It is best-effort and never changes visibility
  // of a queued write.
  void reconcileQueued().catch((error) => logError(root, 'reconciling queued memory', error));
}