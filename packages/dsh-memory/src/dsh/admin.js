import {MemoryError, PERSONAL_SCOPE} from '../core/index.js';

export const MEMORY_RPC_CHANNEL = '/vox-memory';

function publicState(engine,grants=[]) {
  return (async () => {
    const allRecords=await engine.list();
    const records = allRecords.filter((record) => record.state === 'active')
      .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    const candidates = (await engine.listCandidates({state: 'pending'}))
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
    const bindings = await engine.listBindings();
    const scopeSet = new Set([PERSONAL_SCOPE]);
    for (const record of allRecords) scopeSet.add(record.scope);
    for (const candidate of candidates) scopeSet.add(candidate.scope);
    for (const binding of bindings) scopeSet.add(binding.scope);
    // A scope with only a retained history grant must remain addressable for
    // revocation even after all memories in the scope were wiped.
    for (const grant of grants) scopeSet.add(grant.scope);
    const scopes = [...scopeSet].sort((a, b) =>
      (a === PERSONAL_SCOPE ? -1 : 0) - (b === PERSONAL_SCOPE ? -1 : 0) || a.localeCompare(b));
    const previews = {};
    for (const scope of scopes) previews[scope] = engine.promptForScopeSync(scope).text;
    return {
      schemaVersion: 3,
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

/**
 * Owner-only management operations for the settings UI. Agent tools never call
 * this layer and cannot use it to read another scope. The transport must pass
 * an authenticated owner peer; the settings page is not a trust boundary.
 */
export function createMemoryAdmin({engine,historyAccess,organizer,bindScope,sessionCatalog}) {
  const grants=()=>historyAccess?.list()??[];
  const state=()=>publicState(engine,grants());
  async function ownerState(){
    const current=await state(),authorizations=grants();
    const candidates=await engine.listCandidates(),writes=await engine.listWrites();
    const wipeCounts=Object.fromEntries(current.scopes.map(scope=>[scope,{
      candidates:candidates.filter(c=>c.scope===scope).length,
      writes:writes.filter(w=>w.scope===scope).length,
      queued:writes.filter(w=>w.scope===scope&&w.state==='queued').length,
    }]));
    return {...current,grants:authorizations,wipeCounts,model:organizer?.target()??null,
      ...(sessionCatalog?.describe(current.bindings,authorizations)??{})};
  }
  async function action(payload,signal) {
    if (!payload || typeof payload !== 'object') {
      throw new MemoryError('INVALID_INPUT', 'action payload must be an object');
    }
    const type = payload.type;
    if(['correct','retract','forget'].includes(type)&&(!payload.expected||typeof payload.expected.scope!=='string'||!Number.isSafeInteger(payload.expected.revision)||payload.expected.revision<1))throw new MemoryError('REVISION_REQUIRED','Refresh and select the exact record version.');
    if(type==='bind-session'){
      if(!bindScope)throw new MemoryError('UNAVAILABLE','小紫会话绑定服务不可用。');
      if(typeof payload.sessionId!=='string'||!payload.sessionId.trim())throw new MemoryError('INVALID_INPUT','请选择或填写已打开的小紫会话 ID。');
      if(!/^[a-zA-Z0-9_-]{1,160}$/u.test(payload.sessionId)||typeof payload.scope!=='string')throw new MemoryError('INVALID_INPUT','请填写完整的小紫会话 ID 并选择目标作用域。');
      await bindScope(payload.sessionId,payload.scope);
      return {message:'已更改小紫会话的作用域；没有复制任何记忆。'};
    }
    if(type==='organize'||type==='grant-history'||type==='revoke-history'){
      const scope=requireScope(payload.scope,(await state()).scopes);
      if(type==='organize'){
        if(payload.manual!==true||!organizer)throw new MemoryError('MANUAL_ONLY','Owner confirmation and model required.');
        const result=await organizer.organize(payload,signal);
        return {...result,message:'整理完成：更新 '+result.changed+' 条，保留未决冲突 '+result.unresolved.length+' 组。'+(result.checkpointPending?' 已持久提交，等待重放。':'')};
      }
      if(!historyAccess)throw new MemoryError('UNAVAILABLE','宿主历史授权服务不可用。');
      if(type==='grant-history')await historyAccess.allow(scope,payload.sourceId,signal);
      else await historyAccess.revoke(scope,payload.sourceId);
      return {message:type==='grant-history'?'已授权该历史会话；未复制或学习其内容。':'已撤销今后的历史读取。'};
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
    const current = await state();
    if (type === 'add' || type === 'instruction') {
      const scope = requireScope(payload.scope, current.scopes);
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
      const scope = requireScope(payload.scope, current.scopes);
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
      if (endpoint === 'state') return {ok:true,value:await ownerState()};
      if(endpoint==='session-catalog'){
        if(!sessionCatalog)throw new MemoryError('UNAVAILABLE','宿主会话列表不可用；仍可手动填写完整会话 ID。');
        const current=await state();
        const scope=requireScope(payload?.scope,current.scopes);
        return {ok:true,value:await sessionCatalog.list({scope,purpose:payload.purpose,query:payload.query??'',bindings:current.bindings,grants:grants()},signal)};
      }
      if(endpoint==='organization-status'){
        if(!organizer)throw new MemoryError('UNAVAILABLE','Manual organization is not available.');
        const scope=requireScope(payload?.scope,(await state()).scopes);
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
      return {ok: false, error: {code: 'INTERNAL', message: 'The memory operation failed. Check the DSH log for details.', details: {}}};
    }
  };
}