import {randomUUID} from 'node:crypto';
import {
  PERSONAL_SCOPE, MemoryError,
  createMemoryEngine,
} from './src/core/index.js';
import {learnUserStatement,ownerUser,ownerTurn} from './src/dsh/learn.js';
import {livePreset,recordedPreset,XIAOZI_PRESET} from './src/dsh/preset.js';
import {writeEvidence} from './src/dsh/write-evidence.js';
import {receiverPolicy,receiverHeaderAllowed,nativePrivateHistory} from './src/dsh/receiver-policy.js';
import {createHistoryAccess,historyTool} from './src/dsh/recall.js';
import {createSessionCatalog} from './src/dsh/session-catalog.js';
import {createOrganizer} from './src/dsh/maintenance.js';
import {memoryDomainSpec} from './src/dsh/schema.js';
import {buildScopedMemoryTools} from './src/dsh/tools.js';
import {MEMORY_RPC_CHANNEL, createMemoryAdmin} from './src/dsh/admin.js';
import {createChatToolsConfig} from './src/dsh/chat-tools-config.js';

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
  const organizer=createOrganizer({engine,runs:domain.table('runs'),route:()=>root.get?.('agentDefaultModel')?.currentSelection(),llm:()=>root.get?.('llm')});
  await organizer.recover();
  const chatTools=createChatToolsConfig({
    configEditor:()=>root.get?.('configEditor'),profileContext:()=>root.get?.('profileContext'),
    agentPresets:()=>root.get?.('agentPresets'),metadata:domain.table('chattoolconfig'),
  });
  const attachments = new Map();
  const eventChains = new Map();
  const pendingBindings=new WeakMap();
  const pendingBindingJobs=new Set();
  const receiverSettings=domain.table('receivers'),listenerPrefs=domain.table('listenerprefs');
  const receiverMutations=new Map();
  let disposed = false;

  const presetOf=agent=>livePreset(agent,root.get?.('agentPresets'));
  const registry=()=>root.get?.('workspaceRegistry');
  const archived=id=>registry()?.archivedSessionIds?.includes(id)===true;
  const bindingOf=id=>engine.bindingFor(id);
  const settingsOf=id=>receiverSettings.get(id);
  function roleOf(id,preset){
    return receiverPolicy({preset,binding:bindingOf(id),setting:settingsOf(id),defaultEnabled:config.presetBindings.includes(XIAOZI_PRESET)});
  }
  function privateScopeOf(id,observation){
    const binding=bindingOf(id),setting=settingsOf(id);
    if(setting?.everEnabled)return binding&&binding.scope===setting.scope?binding.scope:undefined;
    if(observation&&nativePrivateHistory(observation.header,observation.events))return binding?.scope??undefined;
    return null;
  }
  const sessionCatalog=createSessionCatalog({
    controller:()=>root.get?.('sessionController'),workspace:registry,agentFor:id=>root.agents.get(id),presetOf,
    liveMetadata:session=>root.get?.('sessionQuery')?.getListMetadata?.(session),
    titleOf:session=>root.get?.('sessionProjections')?.getProjections?.(session,['title'])?.values?.title,
    privateScopeOf:id=>privateScopeOf(id),
  });
  function privacyMetadata(row){
    const privateScope=privateScopeOf(row.id);
    return {...row,privateScope:privateScope??null,privateUnknown:privateScope===undefined};
  }
  async function metadata(signal){return (await sessionCatalog.metadata(signal)).map(privacyMetadata);}
  const historyAccess=createHistoryAccess({
    grants:domain.table('grants'),query:()=>root.get?.('sessionQuery'),workspace:registry,presetOf,
    bindingOf,listBindings:()=>engine.listBindings(),privateScopeOf,
    receiverOf:agent=>attachments.get(String(agent.id))?.agent===agent&&attachments.get(String(agent.id))?.currentScope()===true,
    listSessionMetadata:metadata,
  });
  const liveOwnerSession=agent=>!disposed&&!!agent&&root.agents.get(String(agent.id))===agent&&receiverHeaderAllowed(agent.session?.header);
  const eligible=agent=>liveOwnerSession(agent)&&!receiverMutations.has(String(agent.id))&&
    !archived(String(agent.id))&&roleOf(String(agent.id),presetOf(agent)).enabled&&hasScope(String(agent.id),roleOf(String(agent.id),presetOf(agent)).scope);

  // Ask the selected host root, not our own registration list. For example,
  // RC.5's shipped chat root permits only web_search/web_fetch. PTC may expose
  // program bindings rather than direct tools: never override either root.
  function nativeSearchAccess(agent,toolStep){
    try {
      const declarations=toolStep?.agent===agent?toolStep.declarations:agent.ctx?.tools?.getAll?.(agent);
      if(!Array.isArray(declarations))return {known:false,memory:false,history:false,program:false};
      const names=new Set(declarations.map(tool=>tool.name));
      return {known:true,memory:names.has('vox_memory_search'),history:names.has('vox_history_search'),program:names.has('run_code')};
    }catch{return {known:false,memory:false,history:false,program:false};}
  }

  function hasScope(sessionId,scope){
    if(scope===PERSONAL_SCOPE)return true;
    try{return !!registry()?.list().some(w=>scope==='workspace:'+encodeURIComponent(w.id)&&w.sessionIds.includes(sessionId));}
    catch{return false}
  }
  function isBlank(agent){
    try{
      const m=root.get?.('sessionQuery')?.getListMetadata?.(agent.session);
      return m?.blank!==false&&!agent.session.snapshotEvents().some(e=>['turn/start','user/message','assistant/message'].includes(e.type));
    }catch{return false}
  }
  function running(agent){
    return agent?.status==='running'||turnBoundary(root,agent?.session)?.openTurnStartSeq!=null;
  }
  function nextSeq(agent){
    const seq=agent?.session?.seq;
    if(Number.isSafeInteger(seq)&&seq>=0)return seq;
    return Math.max(0,(agent?.session?.snapshotEvents()?.at(-1)?.seq??-1)+1);
  }
  function receiverRecord(enabled,scope,agent,everEnabled){
    return {enabled,scope,epoch:randomUUID(),fromSeq:nextSeq(agent),everEnabled,changedAt:Date.now()};
  }
  function discardQueued(sessionId){
    return (async()=>{for(const w of await engine.listWrites({state:'queued'}))if(w.source?.sessionId===sessionId)await engine.discardWrite(w.id)})();
  }
  // The fence is synchronous: old prompt/tool closures and queued writes
  // cannot use a receiver while its durable permission is being changed.
  // Serialize same-session changes; no new attachment until the last settles.
  function mutateReceiver(sessionId,work){
    const previous=receiverMutations.get(sessionId),token={};
    receiverMutations.set(sessionId,token);detach(sessionId);
    const job=Promise.resolve(previous?.promise).catch(()=>{}).then(async()=>{
      // A write already committing for an earlier completed turn settles
      // before we acknowledge the OFF operation, never after it.
      await eventChains.get(sessionId);
      return work();
    });
    token.promise=job;
    return job.finally(async()=>{
      if(receiverMutations.get(sessionId)!==token)return;
      receiverMutations.delete(sessionId);
      const live=root.agents.get(sessionId);
      if(live&&!disposed)await consider(live).catch(error=>logError(root,'refreshing receiver',error));
    });
  }

  async function bindFromSettings(sessionId,scope){
    const agent=root.agents.get(sessionId);
    if(archived(sessionId))throw new MemoryError('SCOPE_DENIED','该会话已归档；请先取消归档并打开，已有绑定不会被删除。');
    if(!agent)throw new MemoryError('SCOPE_DENIED','未找到已打开的会话。请在 DSH 中打开目标会话并核对完整 ID。');
    if(!eligible(agent)||!attachments.has(sessionId))throw new MemoryError('SCOPE_DENIED','此会话未启用有效的小紫记忆。');
    if(!hasScope(sessionId,scope))throw new MemoryError('SCOPE_DENIED','目标必须是个人或此会话所属的工作区，不能跨工作区绑定。');
    if(bindingOf(sessionId)?.scope===scope)return {changed:false};
    if(running(agent)||!isBlank(agent))throw new MemoryError('NEW_SESSION_REQUIRED','此会话已有原生上下文。请新建空白会话，再绑定新作用域。');
    return mutateReceiver(sessionId,async()=>{
      if(!liveOwnerSession(agent)||!presetOf(agent)||running(agent)||!isBlank(agent)||!hasScope(sessionId,scope)||archived(sessionId))
        throw new MemoryError('SCOPE_DENIED','会话状态或工作区变化；未更改作用域。');
      await discardQueued(sessionId);
      const setting=settingsOf(sessionId);
      await engine.bindSession(sessionId,scope,{source:'user'});
      if(setting)await receiverSettings.put(sessionId,receiverRecord(setting.enabled,scope,agent,setting.everEnabled));
      return {changed:true};
    });
  }

  async function setReceiver(sessionId,enabled,requestedScope){
    const live=root.agents.get(sessionId),previousPolicy=roleOf(sessionId,live?presetOf(live):null);
    const existing=bindingOf(sessionId),setting=settingsOf(sessionId);
    if(enabled&&(!liveOwnerSession(live)||!presetOf(live)||archived(sessionId)))
      throw new MemoryError('SCOPE_DENIED','请打开有效的、未归档的独立会话后启用小紫。');
    if(enabled&&running(live))throw new MemoryError('SESSION_BUSY','会话正在运行；请在本轮完成或取消后启用小紫。');
    const scope=requestedScope??setting?.scope??existing?.scope??PERSONAL_SCOPE;
    if(enabled&&!hasScope(sessionId,scope))throw new MemoryError('SCOPE_DENIED','只能使用个人或本会话所属工作区的记忆作用域。');
    if(enabled&&existing&&existing.scope!==scope&&(!isBlank(live)||previousPolicy.enabled))
      throw new MemoryError('NEW_SESSION_REQUIRED','已使用的作用域不能跨聊天切换；请使用已有作用域或新建空白会话。');
    if(enabled&&previousPolicy.enabled&&existing?.scope===scope&&setting?.enabled===true)return {message:'本会话已启用小紫。'};
    if(!enabled&&!live&&!existing&&!setting)throw new MemoryError('NOT_FOUND','未找到此会话的记忆绑定。');
    return mutateReceiver(sessionId,async()=>{
      const agent=root.agents.get(sessionId),prior=settingsOf(sessionId),bound=bindingOf(sessionId);
      const chosen=enabled?scope:bound?.scope??prior?.scope??PERSONAL_SCOPE;
      if(enabled){
        if(!liveOwnerSession(agent)||!presetOf(agent)||archived(sessionId)||!hasScope(sessionId,chosen)||running(agent))
          throw new MemoryError('SCOPE_DENIED','会话模式、工作区或运行状态已变化；请在空闲时重试。');
        if(bound&&bound.scope!==chosen&&!isBlank(agent))throw new MemoryError('NEW_SESSION_REQUIRED','已有原生会话不能更换记忆作用域。');
        const preset=presetOf(agent),record=receiverRecord(true,chosen,agent,true);
        if(!bound||bound.scope!==chosen)await engine.bindSession(sessionId,chosen,{source:'user'});
        // If DSH admitted a new turn during storage, fail closed instead of
        // joining that turn halfway through.
        if(!liveOwnerSession(agent)||presetOf(agent)!==preset||archived(sessionId)||!hasScope(sessionId,chosen)||running(agent))
          throw new MemoryError('SESSION_BUSY','启用前会话状态发生变化，请在空闲时重试。');
        await receiverSettings.put(sessionId,record);
        if(!liveOwnerSession(agent)||presetOf(agent)!==preset||archived(sessionId)||!hasScope(sessionId,chosen)||running(agent)){
          await receiverSettings.put(sessionId,receiverRecord(false,chosen,agent,true));
          throw new MemoryError('SESSION_BUSY','启用期间会话开始运行或状态变化，已保持关闭，请稍后重新启用。');
        }
        return {message:'已启用本会话的小紫长期记忆上下文和后续自动学习；检索工具以宿主当前模式的实际可用性为准，原生模式不变。'};
      }
      const hadPrivate=!!prior?.everEnabled||!!(agent&&roleOf(sessionId,presetOf(agent)).enabled)||!!(bound&&bound.source==='preset');
      await receiverSettings.put(sessionId,receiverRecord(false,chosen,agent,hadPrivate));
      await discardQueued(sessionId);
      return {message:'已关闭本会话的小紫长期记忆、工具和自动学习；已写入原生对话的历史内容不会被追回。'};
    });
  }

  async function settleNativeBinding(id){
    const agent=root.agents.get(id);
    if(liveOwnerSession(agent)&&presetOf(agent)===XIAOZI_PRESET&&!bindingOf(id)&&!receiverMutations.has(id))
      await consider(agent);
  }
  async function setSource(sessionId,scope,enabled,signal){
    if(enabled){await settleNativeBinding(sessionId);signal?.throwIfAborted();await historyAccess.allow(scope,sessionId,signal);return {message:'已允许小紫在所选作用域按需检索此会话。'};}
    await historyAccess.revoke(scope,sessionId,signal);
    return {message:'已关闭所选作用域的后续历史检索；其他作用域及已显示引文不变。'};
  }
  async function effectiveGrants(signal){
    const rows=await metadata(signal),result=[];
    for(const row of rows)result.push(...historyAccess.statusFor(row.id,row,bindingOf(row.id)).grants);
    return result;
  }
  const DEFAULT_LIST_NAME='小紫监听的会话';
  async function listListeners(signal){
    const items=[];
    for(const row of await metadata(signal)){
      const status=historyAccess.statusFor(row.id,row,bindingOf(row.id));
      if(!row.exists||!status.scopes.length)continue;
      items.push({id:row.id,title:row.title,workspaceId:row.workspaceId,workspaceTitle:row.workspaceTitle,archived:row.archived,
        updatedAt:row.updatedAt??0,scopes:status.scopes,defaulted:status.defaulted});
    }
    items.sort((a,b)=>b.updatedAt-a.updatedAt||a.id.localeCompare(b.id));
    return {items,name:listenerPrefs.get('listeners')?.name??DEFAULT_LIST_NAME};
  }
  async function renameListeners(name){
    await listenerPrefs.put('listeners',{name});return {message:'已修改虚拟监听列表名称。'};
  }
  async function sessionControls(id,signal){
    await settleNativeBinding(id);signal?.throwIfAborted();
    const native=await sessionCatalog.metadataOne(id,signal),row=native?privacyMetadata(native):null;
    if(!row?.exists)return {sessionId:id,exists:false,source:{enabled:false,scope:null,scopes:[],storedScopes:[],allowedScopes:[],defaulted:false},
      receiver:{enabled:false,scope:null,allowedScopes:[],defaulted:false},canToggleSource:false,canToggleReceiver:false,reason:'未找到原生会话。'};
    const binding=bindingOf(id),role=roleOf(id,row.preset),source=historyAccess.statusFor(id,row,binding);
    const storedScopes=historyAccess.list().filter(g=>g.sourceId===id).map(g=>g.scope);
    const nativeScopes=[PERSONAL_SCOPE,...(row.workspaceId?['workspace:'+encodeURIComponent(row.workspaceId)]:[])];
    const privateScope=row.privateScope??(row.preset===XIAOZI_PRESET?binding?.scope:null);
    const sourceAllowed=row.derived||row.membershipKnown===false||row.privateUnknown||row.formatStatus==='migration-required'||row.preset===XIAOZI_PRESET&&!privateScope?[]:
      privateScope?nativeScopes.filter(s=>s===privateScope):nativeScopes;
    const agent=root.agents.get(id),live=liveOwnerSession(agent)&&!!presetOf(agent);
    const canEnable=live&&!row.archived&&!running(agent)&&row.membershipKnown!==false;
    const receiverAllowed=binding&&(!row.blank||role.enabled)?nativeScopes.filter(s=>s===binding.scope):nativeScopes;
    const storedRole=settingsOf(id),canToggleReceiver=!receiverMutations.has(id)&&(role.enabled||storedRole?.enabled===true||canEnable)&&!row.derived;
    const {grants:_entries,entries:_display,...sourceView}=source;
    const active=eligible(agent)&&attachments.has(id);
    return {sessionId:id,exists:true,workspaceId:row.workspaceId,workspaceTitle:row.workspaceTitle,archived:row.archived,preset:row.preset,
      source:{...sourceView,scope:source.scope??sourceAllowed[0]??storedScopes[0]??null,storedScopes,allowedScopes:sourceAllowed},
      receiver:{enabled:role.enabled,storedEnabled:storedRole?.enabled===true,scope:role.scope,defaulted:role.defaulted,allowedScopes:receiverAllowed,active,
        search:active?nativeSearchAccess(agent):null},
      canToggleSource:sourceAllowed.length>0||storedScopes.length>0,canToggleReceiver,
      reason:row.archived?'会话已归档，不能执行接收；原有来源授权仍须复核。':row.derived?'派生或子会话不能启用此功能。':!canEnable&&!role.enabled?'请打开空闲的有效会话后启用接收。':undefined};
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
    const current=attachments.get(sessionId),preset=presetOf(agent),role=roleOf(sessionId,preset);
    // Cordis contextual services are freshly traced proxies on each read.
    // RC.5 captures a ToolStep before agent/pre-step, and dispatch admits only
    // the exact captured definitions. Never replace unchanged contributions
    // or the continuing owner gate just because those proxy identities differ.
    // Genuine agent/preset/scope/receiver-epoch changes still detach through
    // the lifecycle hooks and mutation fence.
    if(current?.agent===agent&&current.scope===binding.scope&&current.epoch===role.epoch&&current.preset===preset)return;
    const scopedTools=agent.ctx?.tools??agent.ctx?.get?.('tools');
    const scopedPrompt=agent.ctx?.systemPrompt??agent.ctx?.get?.('systemPrompt');
    detach(sessionId);
    if (!scopedTools?.register || !scopedPrompt?.section) {
      logError(root, `agent ${sessionId} has no scoped tools/systemPrompt`, new Error('service unavailable'));
      return;
    }

    const scope = binding.scope;
    let cachedTurn;
    let cachedSearchAvailable;
    let cachedText;
    const tools = buildScopedMemoryTools({ctx: root, engine, scope, agent});
    const attachment={agent,scope,epoch:role.epoch,fromSeq:role.fromSeq,preset,disposers:[],gate:null,currentScope:null};
    const currentScope=()=>{
      const currentRole=roleOf(sessionId,presetOf(agent));
      const open=turnBoundary(root,agent.session)?.openTurnStartSeq;
      return attachments.get(sessionId)===attachment&&eligible(agent)&&bindingOf(sessionId)?.scope===scope&&
        currentRole.epoch===attachment.epoch&&presetOf(agent)===attachment.preset&&(open==null||open>=attachment.fromSeq);
    };
    const gate={turn:null,allowed:false};
    const hostRefresh=typeof scopedPrompt.context==='function';
    if(root.get?.('sessionQuery')&&root.get?.('workspaceRegistry'))tools.push(historyTool(historyAccess,agent,scope,currentScope));
    const disposers=tools.map(tool=>scopedTools.register({...tool,execute(args,exec){
      if(exec?.agent!==agent||!currentScope()||!ownerTurn(agent))throw Error('Memory unavailable outside the bound owner turn.');
      return Promise.resolve(tool.execute(args,exec)).then(value=>{
        if(exec.agent!==agent||!currentScope()||!ownerTurn(agent))throw Error('Memory access changed during this request.');
        return value;
      });
    }}));
    disposers.push((hostRefresh?scopedPrompt.context.bind(scopedPrompt):scopedPrompt.section.bind(scopedPrompt))({
      required:true,
      name: 'vox-memory',
      order: 900,
      text: context => {
        if(context?.scope&&context.scope!==agent)return '';
        if(!currentScope()||!(hostRefresh?gate.allowed:ownerTurn(agent)))return '';
        const open=turnBoundary(root,agent.session)?.openTurnStartSeq;
        if(open!=null&&open<attachment.fromSeq)return '';
        const boundary = turnBoundary(root, agent.session);
        const turn = boundary?.lastTurn ?? -1;
        const searchAvailable=nativeSearchAccess(agent,context?.toolStep).memory;
        if (cachedTurn !== turn || cachedSearchAvailable !== searchAvailable) {
          cachedTurn = turn;
          cachedSearchAvailable = searchAvailable;
          cachedText = engine.promptForScopeSync(scope, {
            maxChars: Number.isFinite(config.injectionChars) ? config.injectionChars : DEFAULT_CONFIG.injectionChars,
            searchAvailable,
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
    const sessionId=String(agent.id);
    if(!liveOwnerSession(agent)||receiverMutations.has(sessionId)){detach(sessionId,agent);return;}
    const preset=presetOf(agent);
    if(!preset){detach(sessionId,agent);return;}
    let binding=bindingOf(sessionId);
    // A native Xiaozi Session has a default source scope independently of
    // the receiver switch. Do not create a binding for source-only ordinary DSH.
    if(!binding&&preset===XIAOZI_PRESET&&config.presetBindings.includes(XIAOZI_PRESET)){
      const inflight=pendingBindings.get(agent);
      if(inflight)return inflight;
      // Install guarded declarations before the async default binding write:
      // RC.5 may capture a ToolStep immediately after selecting a preset.
      if(eligible(agent))attach(agent,{scope:PERSONAL_SCOPE});
      const pending=engine.bindSession(sessionId,PERSONAL_SCOPE,{source:'preset'}).then(b=>{
        if(eligible(agent))attach(agent,b);else detach(sessionId,agent);
      }).catch(error=>{detach(sessionId,agent);throw error;}).finally(()=>{pendingBindings.delete(agent);pendingBindingJobs.delete(pending)});
      pendingBindings.set(agent,pending);pendingBindingJobs.add(pending);await pending;
      binding=bindingOf(sessionId);
    }
    if(binding&&eligible(agent))attach(agent,binding);else detach(sessionId,agent);
    // A newly constructed native Session may not yet have its workspace slot.
    // Keep its default as a virtual hint until a nonblank live observation or
    // an explicit history search can pin the original source workspace/cwd.
    if(binding&&presetOf(agent)===XIAOZI_PRESET&&!isBlank(agent)&&registry()?.archivedSessionIds)
      await historyAccess.ensureDefault(agent,binding.scope).catch(error=>logError(root,'establishing source permission',error));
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
          if(!eligible(agent)||!attachments.get(sessionId)?.currentScope()||root.get?.('invocation')?.peer?.principal?.kind!=='owner') return {kind:'error',text:'Owner identity is unavailable here. Use Settings → 小紫记忆 inside your owner client.'};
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
    const role=roleOf(sessionId,recordedPreset(snap.session,snap.events));
    const scopeAllowed=!receiverMutations.has(sessionId)&&role.enabled&&role.scope===write.scope&&bindingOf(sessionId)?.scope===write.scope&&
      hasScope(sessionId,write.scope)&&receiverHeaderAllowed(snap.session)&&(!current||eligible(current));
    const decision=scopeAllowed?writeEvidence(snap.session,snap.events,write,role):'discard';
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
    const sessionId=String(agent.id),preset=presetOf(agent),role=roleOf(sessionId,preset);
    if(!eligible(agent)){
      const wasAttached=attachments.get(sessionId)?.agent===agent;
      detach(sessionId,agent);
      // A state transition or an unavailable enabled receiver may not slip
      // a private request through without its exact scope/owner gate.
      if(receiverMutations.has(sessionId)||role.enabled)return {kind:'reject'};
      const previouslyPrivate=!!settingsOf(sessionId)?.everEnabled||
        (!!bindingOf(sessionId)||!preset)&&nativePrivateHistory(agent.session?.header,agent.session?.snapshotEvents());
      if(!preset&&(wasAttached||previouslyPrivate))return {kind:'reject'};
      // Switching OFF cannot erase previously admitted private content from
      // native logs. Allow native owner turns, but never hand that old context
      // to a guest or a new autonomous turn under the disabled receiver.
      if(previouslyPrivate){
        const human=messages.filter(m=>m.source?.kind==='user');
        if(!(human.length?human.every(ownerUser):step>1&&ownerTurn(agent)))return {kind:'reject'};
      }
      return next();
    }
    await consider(agent);
    const binding=attachments.get(sessionId);
    if(!binding?.currentScope())return {kind:'reject'};
    const human=messages.filter(m=>m.source?.kind==='user');
    const continuing=step>1&&binding.gate.turn===turn&&binding.gate.allowed;
    binding.gate.allowed=human.length?human.every(ownerUser):continuing;
    binding.gate.turn=turn;
    // Both native Xiaozi and the explicitly enabled overlay keep the same
    // owner turn gate; ordinary source-only sessions remain native.
    return binding.gate.allowed?next():{kind:'reject'};
  });
  root.on('agent/created', ({agent}) => {
    // This is a serial creation hook. Awaiting the binding and scoped
    // registration keeps the first user message from racing ahead of them.
    return consider(agent).catch((error) => logError(root, `binding agent ${agent.id}`, error));
  });
  root.on('agent-preset/selected', (sessionId, preset) => {
    // Native preset changes recompose scoped declarations. Old closures and
    // pending writes are invalid even if an explicitly enabled receiver
    // remains ON for the newly selected preset.
    detach(String(sessionId));
    enqueueEvent({sessionId:String(sessionId),run:()=>discardQueued(String(sessionId))},'discarding queued writes after preset change');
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
      if(!boundary||boundary.openTurnStartSeq===null||boundary.openTurnStartSeq<bound.fromSeq)return;
      enqueueEvent({
        sessionId,
        run: async () => {
          if(!bound.currentScope())return;
          await engine.queueWrite({
            scope: bound.scope,
            kind: directive.kind,
            text: directive.text,
            source: {
              kind: 'user', sessionId, seq: event.seq, turn: boundary.lastTurn,
              quote:text,rule:directive.rule,receiverEpoch:bound.epoch,receiverPreset:bound.preset,
              ...(Number.isSafeInteger(event.time)?{observedAt:event.time}:{}),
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
        createMemoryAdmin({engine,historyAccess,organizer,bindScope:bindFromSettings,sessionCatalog,sessionControls,setSource,setReceiver,listListeners,renameListeners,effectiveGrants,chatTools}),
      ));
    });
  }

  root.effect(() => async () => {
    disposed = true;
    for (const sessionId of [...attachments.keys()]) detach(sessionId);
    await Promise.allSettled([...receiverMutations.values()].map(v=>v.promise).concat([...pendingBindingJobs,...eventChains.values()]));
    await chatTools.close?.();
    await organizer.close();
    await domain.close();
  });

  // Recovery uses the durable Session log to decide whether a queued directive
  // belongs to a completed turn. It is best-effort and never changes visibility
  // of a queued write.
  void reconcileQueued().catch((error) => logError(root, 'reconciling queued memory', error));
}