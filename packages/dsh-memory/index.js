import {
  PERSONAL_SCOPE, MemoryError,
  createMemoryEngine,
} from './src/core/index.js';
import {learnUserStatement,ownerUser,ownerTurn} from './src/dsh/learn.js';
import {createHistoryAccess,historyTool} from './src/dsh/recall.js';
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

function reasonCompleted(reason) {
  return reason?.kind === 'completed';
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

function sessionPreset(agent, override) {
  if (override !== undefined) return override;
  return agent.session?.header?.agentPreset ?? null;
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
      bindings: domain.table('bindings'), maintenance: domain.table('maintenance'), forgotten:domain.table('forgotten'),
    },
    injectionChars: Number.isFinite(config.injectionChars) ? config.injectionChars : DEFAULT_CONFIG.injectionChars,
  });

  await engine.recover();
  const historyAccess=createHistoryAccess({grants:domain.table('grants'),query:()=>root.get?.('sessionQuery'),workspace:()=>root.get?.('workspaceRegistry')});
  const organizer=createOrganizer({engine,runs:domain.table('runs'),route:()=>root.get?.('agentDefaultModel')?.currentSelection(),llm:()=>root.get?.('llm')});
  const attachments = new Map();
  const eventChains = new Map();
  let disposed = false;

  function hasScope(sessionId,scope){
    return scope===PERSONAL_SCOPE||!!root.get?.('workspaceRegistry')?.list().some(w=>scope==='workspace:'+encodeURIComponent(w.id)&&w.sessionIds.includes(sessionId));
  }
  async function bindFromSettings(sessionId,scope){
    const agent=root.agents.get(sessionId);
    if(!agent||sessionPreset(agent)!=='vox-companion'||!attachments.has(sessionId)||!hasScope(sessionId,scope))
      throw new MemoryError('SCOPE_DENIED','请先打开小紫会话；只能绑定个人或该会话所属工作区。');
    if(engine.bindingFor(sessionId)?.scope!==scope && agent.session.snapshotEvents().some(e=>e.type==='user/message'||e.type==='assistant/message'))
      throw new MemoryError('NEW_SESSION_REQUIRED','此会话已有原生上下文。请新建空白小紫会话，再绑定新作用域。');
    const binding=await engine.bindSession(sessionId,scope,{source:'user'});attach(agent,binding);
  }

  function detach(sessionId) {
    const current = attachments.get(sessionId);
    if (!current) return;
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
    const sessionId = String(agent.id);
    const current = attachments.get(sessionId);
    if (current?.scope === binding.scope) return;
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
    const currentScope=()=>attachments.get(sessionId)?.scope===scope && engine.bindingFor(sessionId)?.scope===scope &&
      hasScope(sessionId,scope);
    const gate={turn:null,allowed:false};
    const hostRefresh=typeof scopedPrompt.context==='function';
    if(root.get?.('sessionQuery')&&root.get?.('workspaceRegistry'))tools.push(historyTool(historyAccess,agent,scope,currentScope));
    const disposers=tools.map(tool=>scopedTools.register({...tool,execute(args,exec){
      if(!currentScope()||!ownerTurn(agent))throw Error('Memory unavailable outside the bound owner turn.');
      return tool.execute(args,exec);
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
    attachments.set(sessionId, {scope, disposers,gate,currentScope});
  }

  async function consider(agent, {preset} = {}) {
    if (disposed) return;
    const sessionId = String(agent.id);
    const currentPreset = sessionPreset(agent, preset);
    const allowsPreset = currentPreset==='vox-companion' && config.presetBindings.includes(currentPreset);
    if(!allowsPreset){detach(sessionId);return;} // preserve old bindings as dormant data, not permissions
    const existing = engine.bindingFor(sessionId);
    if (existing) {
      attach(agent, existing);
      return;
    }
    if (allowsPreset) {
      const binding = await engine.bindSession(sessionId, PERSONAL_SCOPE, {source: 'preset'});
      attach(agent, binding);
    }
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
          if(sessionPreset(agent)!=='vox-companion'||!attachments.has(sessionId)||root.get?.('invocation')?.peer?.principal?.kind!=='owner') return {kind:'error',text:'Owner identity is unavailable here. Use Settings → 小紫记忆 inside your owner client.'};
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
    for (const [sessionId, tail] of eventChains) {
      if (!attachments.has(sessionId)) eventChains.delete(sessionId);
    }
    const key = work.sessionId;
    const previous = eventChains.get(key) ?? Promise.resolve();
    const next = previous.then(work.run).catch((error) => {
      logError(root, label, error);
    }).finally(() => {
      if (eventChains.get(key) === next) eventChains.delete(key);
    });
    eventChains.set(key, next);
  }

  async function settleTurn(sessionId, turn, reason) {
    const writes = await engine.listWrites({state: 'queued'});
    for (const write of writes) {
      if (write.source?.sessionId !== sessionId || write.source?.turn !== turn) continue;
      if (reasonCompleted(reason)&&hasScope(sessionId,write.scope)&&attachments.get(sessionId)?.scope===write.scope&&engine.bindingFor(sessionId)?.scope===write.scope) {
        await engine.completeWrite(write.id);
      } else {
        await engine.discardWrite(write.id);
      }
    }
  }

  async function reconcileQueued() {
    const queued = await engine.listWrites({state: 'queued'});
    if (queued.length === 0) return;
    const query = root.get?.('sessionQuery');
    for (const write of queued) {
      const sessionId = write.source?.sessionId;
      const turn = write.source?.turn;
      if (!sessionId || !Number.isInteger(turn)) continue;
      let events;
      try {
        const live=root.agents.get(sessionId)?.session;
        const snap=live?{session:live.header,events:live.snapshotEvents()}:await query?.readSession?.(sessionId);
        if(!snap)continue;
        if(snap.session.agentPreset!=='vox-companion'||!hasScope(sessionId,write.scope)||engine.bindingFor(sessionId)?.scope!==write.scope){await engine.discardWrite(write.id);continue}
        events=snap.events;
      } catch (error) {
        logError(root, `reading session ${sessionId} for queued memory`, error);
      }
      if (!events) continue;
      const sourceEvent = events.find((event) => event.seq === write.source.seq && event.type === 'user/message');
      if (!sourceEvent||!ownerUser(sourceEvent.data)||messageText(sourceEvent.data)!==write.source.quote||!learnUserStatement(write.source.quote)) {
        await engine.discardWrite(write.id);
        continue;
      }
      const end = events.find((event) => event.type === 'turn/end' && event.data?.turn === turn);
      if (!end) continue;
      if (reasonCompleted(end.data.reason)) await engine.completeWrite(write.id);
      else await engine.discardWrite(write.id);
    }
  }

  // RC.5 assembles system sections BEFORE the first user/message is appended.
  // Read the trusted inbox source at pre-step; required runtime context is then
  // refreshed by DSH before dispatch. Never borrow the previous turn's owner.
  root.on('agent/pre-step',async ({agent,messages,turn,step},next)=>{
    const binding=attachments.get(String(agent.id));if(!binding)return next();
    if(!binding.currentScope())return {kind:'reject'};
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
    if(preset!=='vox-companion')enqueueEvent({sessionId,run:async()=>{
      for(const w of await engine.listWrites({state:'queued'}))if(w.source?.sessionId===sessionId)await engine.discardWrite(w.id);
    }},'discarding queued writes after preset change');
    const agent = root.agents.get(sessionId);
    if (agent) void consider(agent, {preset}).catch((error) => logError(root, `preset binding ${agent.id}`, error));
  });
  root.on('agent/disposed', ({agent}) => {
    detach(String(agent.id));
  });

  root.on('session/event', (session, event) => {
    const sessionId = String(session.id);
    const bound=attachments.get(sessionId);
    if(!bound||session.header?.agentPreset!=='vox-companion')return;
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
        run: async () => settleTurn(sessionId, event.data.turn, event.data.reason),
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
        createMemoryAdmin({engine,historyAccess,organizer,bindScope:bindFromSettings}),
      ));
    });
  }

  root.effect(() => async () => {
    disposed = true;
    for (const sessionId of [...attachments.keys()]) detach(sessionId);
    await Promise.allSettled([...eventChains.values()]);
    await domain.close();
  });

  // Recovery uses the durable Session log to decide whether a queued directive
  // belongs to a completed turn. It is best-effort and never changes visibility
  // of a queued write.
  void reconcileQueued().catch((error) => logError(root, 'reconciling queued memory', error));
}
