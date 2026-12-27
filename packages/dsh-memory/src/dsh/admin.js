import {MemoryError, PERSONAL_SCOPE} from '../core/index.js';

export const MEMORY_RPC_CHANNEL = '/vox-memory';

function publicState(engine) {
  return (async () => {
    const allRecords=await engine.list();
    const records = allRecords.filter((record) => record.state === 'active')
      .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    const candidates = (await engine.listCandidates({state: 'pending'}))
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
    const bindings = await engine.listBindings();
    const scopes = [PERSONAL_SCOPE];
    const previews = {};
    for (const scope of scopes) previews[scope] = engine.promptForScopeSync(scope).text;
    return {
      schemaVersion: 6,
      inactive:allRecords.filter(r=>r.state!=='active'),
      scopes,
      records: records.map((record) => JSON.parse(JSON.stringify(record))),
      candidates: candidates.map((candidate) => JSON.parse(JSON.stringify(candidate))),
      bindings: bindings.map((binding) => JSON.parse(JSON.stringify(binding))),
      previews,
    };
  })();
}

function requireScope(scope, allowed) {
  if (typeof scope !== 'string' || !allowed.includes(scope)) {
    throw new MemoryError('INVALID_SCOPE', '所选记忆作用域已不可用。请刷新并重新选择。');
  }
  return scope;
}

function requireSessionId(id) {
  if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,160}$/u.test(id))
    throw new MemoryError('INVALID_INPUT','会话 ID 格式无效；请填写完整 ID。');
  return id;
}
function explicitScope(scope,optional=false){
  if(scope===undefined&&optional)return undefined;
  if(scope===PERSONAL_SCOPE)return scope;
  throw new MemoryError('INVALID_SCOPE','小紫记忆已统一，请刷新设置后重试。');
}
function requireEnabled(value){
  if(typeof value!=='boolean')throw new MemoryError('INVALID_INPUT','请明确指定开启或关闭状态。');
  return value;
}
/**
 * Owner-only management operations for the settings UI. Agent tools never call
 * this layer and cannot use it to read another scope. The transport must pass
 * an authenticated owner peer; the settings page is not a trust boundary.
 */
export function createMemoryAdmin({engine,historyAccess,organizer,bindScope,sessionCatalog,
  sessionControls,setSource,setReceiver,listListeners,effectiveGrants,chatTools,migration,dismissMigration,assistantRequired,historyPolicy}) {
  const grants=()=>historyPolicy?[]:historyAccess?.list()??[];
  // The v6 scope set is fixed; checking a polling/mutation request must
  // not enumerate every memory, clone evidence or compile a preview.
  const validScopes=[PERSONAL_SCOPE];
  async function ownerState(signal){
    // Derive metadata-driven defaults only for an explicit owner state read.
    // Structural rows survive an unavailable source and must stay revocable.
    let authorizations=grants(),grantsMetadataUnavailable=false,effectiveKeys;
    const key=g=>JSON.stringify([g.scope,g.sourceId]);
    if(effectiveGrants&&!historyPolicy){
      try {
        const derived=await effectiveGrants(signal);
        signal?.throwIfAborted();
        if(!Array.isArray(derived))throw new Error('invalid effective grants');
        // Re-read persisted rows after the async metadata read; a revocation
        // during the read must not restore a disabled row in this projection.
        authorizations=grants();
        effectiveKeys=new Set();
        const byKey=new Map(authorizations.map(g=>[key(g),g]));
        const all=historyAccess?.all?.();
        const saved=new Map((Array.isArray(all)?all:authorizations).map(g=>[key(g),g]));
        for(const g of derived){
          if(!g||typeof g.scope!=='string'||typeof g.sourceId!=='string'||g.enabled===false)continue;
          const k=key(g),persisted=saved.get(k);
          if(persisted?.enabled===false)continue;
          if(persisted&&(persisted.grantVersion!==g.grantVersion||
              (persisted.mode??'manual')!==(g.mode??'manual')||persisted.grantedAt!==g.grantedAt))continue;
          byKey.set(k,{...byKey.get(k),...g});
          if(g.effective!==false)effectiveKeys.add(k);
        }
        authorizations=[...byKey.values()];
      }catch(error){
        signal?.throwIfAborted();
        authorizations=grants();
        grantsMetadataUnavailable=true;
        effectiveKeys=undefined;
      }
    }
    const current=await publicState(engine);
    const candidates=await engine.listCandidates(),writes=await engine.listWrites();
    const wipeCounts=Object.fromEntries(current.scopes.map(scope=>[scope,{
      candidates:candidates.filter(c=>c.scope===scope).length,
      writes:writes.filter(w=>w.scope===scope).length,
      queued:writes.filter(w=>w.scope===scope&&w.state==='queued').length,
    }]));
    const catalogState=sessionCatalog?.describe(current.bindings,authorizations)??{};
    if(effectiveKeys&&Array.isArray(catalogState.grantAvailability)){
      catalogState.grantAvailability=catalogState.grantAvailability.map(g=>{
        const effective=effectiveKeys.has(key(g));
        return {...g,effective,...(!effective&&!g.reason?{reason:'原会话可用性或所属作用域需重新核查；已保存授权不会自动移除。'}:{})};
      });
    }
    if(assistantRequired&&Array.isArray(catalogState.grantAvailability)){
      const requirements=new Map(authorizations.map(g=>[g.sourceId,g.assistantRequired]));
      catalogState.grantAvailability=catalogState.grantAvailability.map(g=>({...g,assistantRequired:requirements.get(g.sourceId)??!!assistantRequired(g.sourceId)}));
    }
    return {...current,scopeMigration:migration?.()??null,grants:authorizations,wipeCounts,model:organizer?.target()??null,grantsMetadataUnavailable,...catalogState,
      ...(historyPolicy?{historyPolicy:historyPolicy.read(),legacyGrantCount:historyAccess?.all?.().length??0}:{})};
  }
  async function action(payload,signal) {
    if (!payload || typeof payload !== 'object') {
      throw new MemoryError('INVALID_INPUT', 'action payload must be an object');
    }
    const type = payload.type;
    if(historyPolicy&&['set-source','grant-history','revoke-history','rename-listeners'].includes(type))throw new MemoryError('NOT_SUPPORTED','逐会话来源授权已停用。请在小紫记忆配置中管理全局历史检索。');
    if(type==='set-history-policy'){
      if(!historyPolicy)throw new MemoryError('UNAVAILABLE','全局历史授权不可用。');
      return historyPolicy.change({enabled:requireEnabled(payload.enabled),confirm:payload.confirm,expectedRevision:payload.expectedRevision},signal);
    }
    if(type==='configure-chat-tools'){
      if(!chatTools)throw new MemoryError('UNAVAILABLE','原生对话检索配置服务不可用。');
      if(payload.confirm!==true)throw new MemoryError('CONFIRMATION_REQUIRED','请在核对当前原生对话工具配置后明确确认本次修改。');
      const enabled=requireEnabled(payload.enabled);
      const expectedRevision=payload.expectedRevision;
      if(typeof expectedRevision!=='string'||!/^[0-9a-f]{64}$/u.test(expectedRevision))
        throw new MemoryError('REVISION_REQUIRED','请刷新检索配置并确认最新版本。');
      return chatTools.change({enabled,expectedRevision},signal);
    }
    if(type==='set-source'){
      if(!setSource)throw new MemoryError('UNAVAILABLE','会话历史授权服务不可用。');
      const id=requireSessionId(payload.sessionId),scope=explicitScope(payload.scope),enabled=requireEnabled(payload.enabled);
      const result=await setSource(id,scope,enabled,signal);
      return {message:enabled?'已开启当前作用域的会话历史检索权限。':'已关闭当前作用域的会话历史检索权限。',...result};
    }
    if(type==='set-receiver'){
      if(!setReceiver)throw new MemoryError('UNAVAILABLE','会话记忆服务不可用。');
      const id=requireSessionId(payload.sessionId),enabled=requireEnabled(payload.enabled),scope=explicitScope(payload.scope,true);
      const result=await setReceiver(id,enabled,scope,signal);
      return {message:enabled?'已开启本会话的小紫记忆。':'已关闭本会话的小紫记忆。',...result};
    }
    if(type==='rename-listeners')throw new MemoryError('NOT_SUPPORTED','小紫监听分区名称固定。');
    if(type==='dismiss-scope-migration'){
      if(!dismissMigration)throw new MemoryError('UNAVAILABLE','迁移服务不可用。');
      await dismissMigration();return {message:'已收起迁移提示。'};
    }
    if((type==='organize'||type==='wipe')&&payload.scopeContract!==6)
      throw new MemoryError('CONFIRMATION_REQUIRED','小紫已使用统一记忆。请刷新设置，核对全部数据范围后重新确认。');
    if(['correct','retract','forget'].includes(type)&&(!payload.expected||typeof payload.expected.scope!=='string'||!Number.isSafeInteger(payload.expected.revision)||payload.expected.revision<1))throw new MemoryError('REVISION_REQUIRED','Refresh and select the exact record version.');
    if(type==='bind-session'){
      if(!bindScope)throw new MemoryError('UNAVAILABLE','小紫会话绑定服务不可用。');
      if(typeof payload.sessionId!=='string'||!payload.sessionId.trim())throw new MemoryError('INVALID_INPUT','请选择或填写已打开的小紫会话 ID。');
      if(!/^[a-zA-Z0-9_-]{1,160}$/u.test(payload.sessionId)||typeof payload.scope!=='string')throw new MemoryError('INVALID_INPUT','请填写完整的小紫会话 ID 并选择目标作用域。');
      explicitScope(payload.scope);await bindScope(payload.sessionId,payload.scope);
      return {message:'本会话使用统一小紫记忆。'};
    }
    if(type==='organize'||type==='grant-history'||type==='revoke-history'){
      const scope=requireScope(payload.scope,validScopes);
      if(type==='organize'){
        if(payload.manual!==true||!organizer)throw new MemoryError('MANUAL_ONLY','Owner confirmation and model required.');
        const result=await organizer.organize(payload,signal);
        return {...result,message:'整理完成：更新 '+result.changed+' 条，保留未决冲突 '+result.unresolved.length+' 组。'+(result.checkpointPending?' 已持久提交，等待重放。':'')};
      }
      if(!setSource&&!historyAccess)throw new MemoryError('UNAVAILABLE','宿主历史授权服务不可用。');
      const id=requireSessionId(payload.sourceId);
      let result;
      if(setSource)result=await setSource(id,scope,type==='grant-history',signal);
      else if(type==='grant-history')await historyAccess.allow(scope,id,signal);
      else await historyAccess.revoke(scope,id,signal);
      return {message:type==='grant-history'?'已授权该历史会话；未复制或学习其内容。':'已撤销今后的历史读取。',...result};
    }
    if (type === 'confirm') {
      const candidate = (await engine.listCandidates()).find((item) => item.id === payload.id);
      if (!candidate||candidate.scope!==payload.scope) throw new MemoryError('NOT_FOUND', 'That proposal no longer exists.');
      const result = await engine.confirmCandidate(candidate.id, {by: 'user'});
      return {message: `已确认，记忆 ${result.memoryId} 将从下一轮开始生效。`};
    }
    if (type === 'reject') {
      const candidate = (await engine.listCandidates()).find((item) => item.id === payload.id);
      if (!candidate||candidate.scope!==payload.scope) throw new MemoryError('NOT_FOUND', 'That proposal no longer exists.');
      await engine.rejectCandidate(candidate.id);
      return {message: '已拒绝这条提案；它没有生效。'};
    }
    if (type === 'correct') {
      await engine.correct(payload.id, {
        text: payload.text,
        source: {kind: 'user', actor: 'vox-memory-ui'}, expected:payload.expected,
      });
      return {message: '已保存纠正；旧版本保留在历史中。'};
    }
    if (type === 'retract') {
      await engine.retract(payload.id, {source: {kind: 'user', actor: 'vox-memory-ui'},expected:payload.expected});
      return {message: '已撤回；这条记忆不再进入上下文，但历史仍保留。'};
    }
    if (type === 'forget') {
      await engine.forget(payload.id,payload.expected);
      return {message: '已永久删除这条记忆及其修订和候选副本。'};
    }
    if (type === 'add' || type === 'instruction') {
      const scope = requireScope(payload.scope, validScopes);
      const record = await engine.remember({
        scope,
        kind: type === 'instruction' ? 'instruction' : (payload.kind === 'preference' ? 'preference' : 'fact'),
        text: payload.text,
        source: {kind: 'user', actor: 'vox-memory-ui'},
      });
      return {message: type === 'instruction'
        ? `已保存显式指令 ${record.id}。它与事实和偏好分开显示。`
        : `已保存 ${record.id}；它从下一轮开始进入上下文。`};
    }
    if (type === 'wipe') {
      const scope = requireScope(payload.scope, validScopes);
      if (payload.confirmText !== 'DELETE') {
        throw new MemoryError('CONFIRMATION_REQUIRED', '请在当前作用域输入 DELETE，确认永久删除记忆。');
      }
      const count = await engine.forgetAll({scope});
      return {message: `已永久删除当前作用域 ${scope} 的 ${count} 条记忆及相关记忆数据。原生会话、绑定和历史授权均未删除。`,count};
    }
    throw new MemoryError('INVALID_INPUT', 'Unknown memory management action.');
  }

  return async function handle(endpoint, payload, signal, peer) {
    if (peer?.principal?.kind !== 'owner') {
      return {ok: false, error: {code: 'FORBIDDEN', message: 'Only the owner may manage Vox Memory.', details: {}}};
    }
    if (signal?.aborted) {
      return {ok: false, error: {code: 'ABORTED', message: 'Request was aborted.', details: {}}};
    }
    try {
      if (endpoint === 'state') return {ok:true,value:await ownerState(signal)};
      if(endpoint==='history-policy'){if(!historyPolicy)throw new MemoryError('UNAVAILABLE','全局历史授权不可用。');return {ok:true,value:historyPolicy.read()};}
      if(endpoint==='chat-tools-status'){
        if(!chatTools)throw new MemoryError('UNAVAILABLE','原生对话检索配置服务不可用。');
        return {ok:true,value:await chatTools.status(signal)};
      }
      if(endpoint==='session-controls'){
        if(!sessionControls)throw new MemoryError('UNAVAILABLE','会话控制状态不可用。');
        return {ok:true,value:await sessionControls(requireSessionId(payload?.sessionId),signal)};
      }
      if(endpoint==='list-listeners'){
        if(historyPolicy)throw new MemoryError('NOT_SUPPORTED','小紫监听已并入全局历史检索设置。');
        if(!listListeners)throw new MemoryError('UNAVAILABLE','监听会话分区不可用。');
        return {ok:true,value:await listListeners(signal)};
      }
      if(endpoint==='session-catalog'){
        if(!sessionCatalog)throw new MemoryError('UNAVAILABLE','宿主会话列表不可用；仍可手动填写完整会话 ID。');
        if(historyPolicy&&payload?.purpose==='history')throw new MemoryError('NOT_SUPPORTED','逐会话历史来源列表已停用。');
        const scope=requireScope(payload?.scope,validScopes);
        return {ok:true,value:await sessionCatalog.list({scope,purpose:payload.purpose,query:payload.query??'',bindings:await engine.listBindings(),grants:grants()},signal)};
      }
      if(endpoint==='organization-status'){
        if(!organizer)throw new MemoryError('UNAVAILABLE','Manual organization is not available.');
        const scope=requireScope(payload?.scope,validScopes);
        if(payload.requestId!==undefined&&(typeof payload.requestId!=='string'||!/^[a-zA-Z0-9-]{12,64}$/u.test(payload.requestId)))throw new MemoryError('INVALID_INPUT','Invalid manual request ID.');
        return {ok:true,value:organizer.status(scope,payload.requestId)};
      }
      if(endpoint==='history'){const rows=await engine.history(payload.id);if(rows[0]?.scope!==payload.scope)throw new MemoryError('FORBIDDEN','Out of scope.');return {ok:true,value:rows}}
      if (endpoint === 'action') return {ok: true, value: await action(payload,signal)};
      return {ok: false, error: {code: 'NOT_FOUND', message: `Unknown memory endpoint: ${String(endpoint)}`, details: {}}};
    } catch (error) {
      if (error instanceof MemoryError) {
        return {ok: false, error: {code: error.code, message: error.message, details: {}}};
      }
      if(signal?.aborted)return {ok:false,error:{code:'ABORTED',message:'Request was aborted.',details:{}}};
      return {ok: false, error: {code: 'INTERNAL', message: 'The memory operation failed. Check the DSH log for details.', details: {}}};
    }
  };
}
