import {randomUUID} from 'node:crypto';
import {unifyDomain,migrationView,dismissMigration,grantKey} from './src/dsh/unified-scope.js';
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

  // Until all durable rows and their grant keys agree, publish NO tools,
  // prompts or control RPC. A failed storage write is resumed on next open.
  try {
    await engine.recover();
    await unifyDomain(domain);
    for(const [id] of [...domain.table('couplings').entries()])await settleCoupling(id);
  } catch(error){await domain.close();throw error;}
  // Reconcile a crashed assistant-on change: its receiver epoch is the commit
  // point. If it didn't commit, restore exactly the old (possibly absent) grant.
  async function settleCoupling(id){
    const journal=domain.table('couplings'),pending=journal.get(id);
    if(!pending)return;
    const current=domain.table('receivers').get(id),grants=domain.table('grants'),key=grantKey(PERSONAL_SCOPE,id);
    if(!current?.enabled||current.epoch!==pending.epoch){
      if(pending.beforeGrant)await grants.put(key,pending.beforeGrant);
      else await grants.delete(key);
    }
    await journal.delete(id);
  }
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
  const receiverSettings=domain.table('receivers'),grantStore=domain.table('grants');
  const receiverMutations=new Map(),controlQueues=new Map();
  let disposed = false;

  const presetOf=agent=>livePreset(agent,root.get?.('agentPresets'));
  const registry=()=>root.get?.('workspaceRegistry');
  const archived=id=>registry()?.archivedSessionIds?.includes(id)===true;
  const bindingOf=id=>engine.bindingFor(id);
  const settingsOf=id=>receiverSettings.get(id);
  function roleOf(id,preset){
    const policy=receiverPolicy({preset,binding:bindingOf(id),setting:settingsOf(id),defaultEnabled:config.presetBindings.includes(XIAOZI_PRESET)});
    if(!policy.enabled)return policy;
    const g=grantStore.get(grantKey(PERSONAL_SCOPE,id));
    if(g?.enabled===false||(!g||g.mode==='default')&&preset!==XIAOZI_PRESET)return {...policy,enabled:false};
    if(g){
      // Stored identity anchors are not a workspace partition. A stale pin
      // requires fresh user consent; never silently repin after a move.
      const agent=root.agents.get(id);
      if(agent){
        let groups;
        try{groups=registry()?.list().filter(w=>w.sessionIds.includes(id));}catch{}
        if(!groups||groups.length>1||(groups[0]?.id??null)!==g.workspace||(agent.session.header.cwd??null)!==g.cwd)
          return {...policy,enabled:false};
      }
    }
    return policy;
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

  const hasScope=(_sessionId,scope)=>scope===PERSONAL_SCOPE;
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
  function mutateReceiver(sessionId,work,receiver=true){
    // Source-only access changes are serialized with assistant-on, but must
    // not detach tools or cancel learning in an already-admitted native turn.
    const token={};
    if(receiver){receiverMutations.set(sessionId,token);detach(sessionId);}
    const job=Promise.resolve(controlQueues.get(sessionId)).catch(()=>{}).then(async()=>{
      if(receiver)await eventChains.get(sessionId);
      await settleCoupling(sessionId);
      return work();
    });
    controlQueues.set(sessionId,job);
    return job.finally(async()=>{
      if(controlQueues.get(sessionId)===job)controlQueues.delete(sessionId);
      if(!receiver||receiverMutations.get(sessionId)!==token)return;
      receiverMutations.delete(sessionId);
      const live=root.agents.get(sessionId);
      if(live&&!disposed)await consider(live).catch(error=>logError(root,'refreshing receiver',error));
    });
  }

  async function bindFromSettings(sessionId,scope){
    if(scope!==PERSONAL_SCOPE)throw new MemoryError('INVALID_SCOPE','记忆已经统一，请刷新小紫设置。');
    if(!bindingOf(sessionId)||!liveOwnerSession(root.agents.get(sessionId)))throw new MemoryError('SCOPE_DENIED','请先在此会话中开启紫 · 助手。');
    return {changed:false};
  }

  async function setReceiver(sessionId,enabled,requestedScope,signal){
    if(requestedScope!==undefined&&!hasScope(sessionId,requestedScope))throw new MemoryError('INVALID_SCOPE','记忆已经统一，请刷新小紫设置。');
    return mutateReceiver(sessionId,async()=>{
      const agent=root.agents.get(sessionId),prior=settingsOf(sessionId),bound=bindingOf(sessionId);
      signal?.throwIfAborted();
      if(enabled){
        if(!liveOwnerSession(agent)||!presetOf(agent)||archived(sessionId))throw new MemoryError('SCOPE_DENIED','请打开有效的未归档会话。');
        if(running(agent))throw new MemoryError('SESSION_BUSY','请在本轮完成后开启紫 · 助手。');
        if(prior?.enabled&&roleOf(sessionId,presetOf(agent)).enabled)return {message:'紫 · 助手和紫 · 检索已开启。'};
        const preset=presetOf(agent),record=receiverRecord(true,PERSONAL_SCOPE,agent,true);
        const still=()=>liveOwnerSession(agent)&&presetOf(agent)===preset&&!running(agent)&&!archived(sessionId);
        if(!bound)await engine.bindSession(sessionId,PERSONAL_SCOPE,{source:'user'});
        if(!still())throw new MemoryError('SESSION_BUSY','会话已变化，请在空闲时重试。');
        const key=grantKey(PERSONAL_SCOPE,sessionId),journal=domain.table('couplings');
        await journal.put(sessionId,{epoch:record.epoch,beforeGrant:grantStore.get(key)??null});
        try{
          await historyAccess.allowCurrent(PERSONAL_SCOPE,agent,signal);
          signal?.throwIfAborted();
          if(!still())throw new MemoryError('SESSION_BUSY','会话已变化，请在空闲时重试。');
          await receiverSettings.put(sessionId,record);
          if(!still()){
            await receiverSettings.put(sessionId,receiverRecord(false,PERSONAL_SCOPE,agent,true));
            throw new MemoryError('SESSION_BUSY','会话已变化，助手仍关闭。');
          }
        }finally{await settleCoupling(sessionId);}
        return {message:'已开启紫 · 助手和紫 · 检索。'};
      }
      if(!agent&&!bound&&!prior)throw new MemoryError('NOT_FOUND','未找到此会话。');
      const hadPrivate=!!prior?.everEnabled||!!(agent&&roleOf(sessionId,presetOf(agent)).enabled)||bound?.source==='preset';
      await receiverSettings.put(sessionId,receiverRecord(false,PERSONAL_SCOPE,agent,hadPrivate));
      await discardQueued(sessionId);
      return {message:'已关闭紫 · 助手。紫 · 检索可独立设置。'};
    });
  }

  async function settleNativeBinding(id){
    const agent=root.agents.get(id);
    if(liveOwnerSession(agent)&&presetOf(agent)===XIAOZI_PRESET&&!bindingOf(id)&&!receiverMutations.has(id))
      await consider(agent);
  }
  async function setSource(sessionId,scope,enabled,signal){
    if(scope!==PERSONAL_SCOPE)throw new MemoryError('INVALID_SCOPE','记忆已经统一，请刷新小紫设置。');
    await settleNativeBinding(sessionId);signal?.throwIfAborted();
    return mutateReceiver(sessionId,async()=>{
      const agent=root.agents.get(sessionId);
      const setting=settingsOf(sessionId),binding=bindingOf(sessionId);
      let preset=agent?presetOf(agent):null;
      if(!enabled&&!agent&&binding&&(!setting||setting.enabled)){
        // Revoking an ordinary source should not require either its contents
        // or even a working native catalog. Only an ambiguous cold assistant
        // needs a preset hint; default conservatively if metadata is unavailable.
        try{preset=(await sessionCatalog.metadataOne(sessionId,signal))?.preset??null;}
        catch(error){signal?.throwIfAborted();if(setting?.enabled||!setting&&binding.source==='preset')throw new MemoryError('ASSISTANT_REQUIRES_SOURCE','请先关闭该会话的助手，再撤销来源。');}
      }
      const assistant=roleOf(sessionId,preset).enabled;
      if(!enabled&&assistant)throw new MemoryError('ASSISTANT_REQUIRES_SOURCE','请先关闭本会话的紫 · 助手，再关闭紫 · 检索。');
      if(preset&&setting?.enabled&&!assistant){
        // An invalidated source pin disabled the coupled receiver. Regranting
        // the source alone must not restore that old assistant epoch.
        await receiverSettings.put(sessionId,receiverRecord(false,PERSONAL_SCOPE,agent,true));
      }
      if(enabled)await historyAccess.allow(scope,sessionId,signal);
      else await historyAccess.revoke(scope,sessionId,signal);
      return {message:enabled?'已允许其他小紫助手按需检索此会话。':'已停止将此会话作为后续检索的来源。'};
    },false);
  }
  async function effectiveGrants(signal){
    const rows=await metadata(signal),result=[];
    for(const row of rows){const required=roleOf(row.id,row.preset).enabled;for(const g of historyAccess.statusFor(row.id,row,bindingOf(row.id)).grants)result.push({...g,assistantRequired:required});}
    return result;
  }
  const DEFAULT_LIST_NAME='小紫监听';
  async function listListeners(signal){
    const items=[];
    for(const row of await metadata(signal)){
      const status=historyAccess.statusFor(row.id,row,bindingOf(row.id));
      if(!row.exists||!status.scopes.length)continue;
      items.push({id:row.id,title:row.title,workspaceId:row.workspaceId,workspaceTitle:row.workspaceTitle,archived:row.archived,
        updatedAt:row.updatedAt??0,scopes:status.scopes,defaulted:status.defaulted});
    }
    items.sort((a,b)=>b.updatedAt-a.updatedAt||a.id.localeCompare(b.id));
    return {items,name:DEFAULT_LIST_NAME};
  }
  async function sessionControls(id,signal){
    await settleNativeBinding(id);signal?.throwIfAborted();
    const native=await sessionCatalog.metadataOne(id,signal),row=native?privacyMetadata(native):null;
    if(!row?.exists)return {sessionId:id,exists:false,source:{enabled:false,scope:null,scopes:[],storedScopes:[],allowedScopes:[],defaulted:false},
      receiver:{enabled:false,scope:null,allowedScopes:[],defaulted:false},canToggleSource:false,canToggleReceiver:false,reason:'未找到原生会话。'};
    const binding=bindingOf(id),role=roleOf(id,row.preset),source=historyAccess.statusFor(id,row,binding);
    const stored=grantStore.get(grantKey(PERSONAL_SCOPE,id));
    const storedScopes=stored&&stored.enabled!==false?[PERSONAL_SCOPE]:[];
    const nativeScopes=[PERSONAL_SCOPE];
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
      source:{...sourceView,assistantRequired:role.enabled,scope:source.scope??sourceAllowed[0]??storedScopes[0]??null,storedScopes,allowedScopes:sourceAllowed},
      receiver:{enabled:role.enabled,storedEnabled:storedRole?.enabled===true,scope:role.scope,defaulted:role.defaulted,allowedScopes:receiverAllowed,active,
        search:active?nativeSearchAccess(agent):null},
      canToggleSource:!role.enabled&&(sourceAllowed.length>0||storedScopes.length>0),canToggleReceiver,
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
      '  /vox-memory bind personal        compatibility alias (one unified memory)',
      '  /vox-memory wipe confirm-all     permanently delete all unified memories',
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
            if(scope!==PERSONAL_SCOPE)return {kind:'error',text:'Vox now uses one unified owner memory. Use the session switches.'};
            await bindFromSettings(sessionId,scope);
            return {kind:'success',text:'This session uses unified Vox memory.'};
          }
          const binding = engine.bindingFor(sessionId);
          if (!binding) {
            return {kind: 'error', text: 'This session has no memory scope. Enable 紫 · 助手 in the session first.'};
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
            if (rest !== 'confirm-all') return {kind: 'error', text: 'This permanently deletes ALL unified Vox memories, including migrated workspaces. Run /vox-memory wipe confirm-all.'};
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
          let workspaceId;
          try{const groups=registry()?.list().filter(w=>w.sessionIds.includes(sessionId));if(groups?.length===1)workspaceId=groups[0].id;}catch{}
          await engine.queueWrite({
            scope: bound.scope,
            kind: directive.kind,
            text: directive.text,
            source: {
              kind: 'user', sessionId, seq: event.seq, turn: boundary.lastTurn, ...(workspaceId?{workspaceId}:{}),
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
        createMemoryAdmin({engine,historyAccess,organizer,bindScope:bindFromSettings,sessionCatalog,sessionControls,setSource,setReceiver,listListeners,effectiveGrants,chatTools,migration:()=>migrationView(domain),dismissMigration:()=>dismissMigration(domain),assistantRequired:id=>{const a=root.agents.get(id);return a?roleOf(id,presetOf(a)).enabled:settingsOf(id)?.enabled===true;}}),
      ));
    });
  }

  root.effect(() => async () => {
    disposed = true;
    for (const sessionId of [...attachments.keys()]) detach(sessionId);
    await Promise.allSettled([...controlQueues.values()].concat([...pendingBindingJobs,...eventChains.values()]));
    await chatTools.close?.();
    await organizer.close();
    await domain.close();
  });

  // Recovery uses the durable Session log to decide whether a queued directive
  // belongs to a completed turn. It is best-effort and never changes visibility
  // of a queued write.
  void reconcileQueued().catch((error) => logError(root, 'reconciling queued memory', error));
}