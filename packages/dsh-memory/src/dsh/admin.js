import {MemoryError, PERSONAL_SCOPE} from '../core/index.js';

export const MEMORY_RPC_CHANNEL = '/vox-memory';

function publicState(engine) {
  return (async () => {
    const records = (await engine.list()).filter((record) => record.state === 'active')
      .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    const candidates = (await engine.listCandidates({state: 'pending'}))
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
    const bindings = await engine.listBindings();
    const scopeSet = new Set([PERSONAL_SCOPE]);
    for (const record of records) scopeSet.add(record.scope);
    for (const candidate of candidates) scopeSet.add(candidate.scope);
    for (const binding of bindings) scopeSet.add(binding.scope);
    const scopes = [...scopeSet].sort((a, b) =>
      (a === PERSONAL_SCOPE ? -1 : 0) - (b === PERSONAL_SCOPE ? -1 : 0) || a.localeCompare(b));
    const previews = {};
    for (const scope of scopes) previews[scope] = engine.promptForScopeSync(scope).text;
    return {
      schemaVersion: 1,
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
    throw new MemoryError('INVALID_SCOPE', 'The selected memory scope is no longer available. Refresh the page.');
  }
  return scope;
}

/**
 * Owner-only management operations for the settings UI. Agent tools never call
 * this layer and cannot use it to read another scope. The transport must pass
 * an authenticated owner peer; the settings page is not a trust boundary.
 */
export function createMemoryAdmin({engine}) {
  async function action(payload) {
    if (!payload || typeof payload !== 'object') {
      throw new MemoryError('INVALID_INPUT', 'action payload must be an object');
    }
    const type = payload.type;
    if (type === 'confirm') {
      const candidate = (await engine.listCandidates()).find((item) => item.id === payload.id);
      if (!candidate) throw new MemoryError('NOT_FOUND', 'That proposal no longer exists.');
      const result = await engine.confirmCandidate(candidate.id, {by: 'user'});
      return {message: `已确认，记忆 ${result.memoryId} 将从下一轮开始生效。`};
    }
    if (type === 'reject') {
      const candidate = (await engine.listCandidates()).find((item) => item.id === payload.id);
      if (!candidate) throw new MemoryError('NOT_FOUND', 'That proposal no longer exists.');
      await engine.rejectCandidate(candidate.id);
      return {message: '已拒绝这条提案；它没有生效。'};
    }
    if (type === 'correct') {
      await engine.correct(payload.id, {
        text: payload.text,
        source: {kind: 'user', actor: 'vox-memory-ui'},
      });
      return {message: '已保存纠正；旧版本保留在历史中。'};
    }
    if (type === 'retract') {
      await engine.retract(payload.id, {source: {kind: 'user', actor: 'vox-memory-ui'}});
      return {message: '已撤回；这条记忆不再进入上下文，但历史仍保留。'};
    }
    if (type === 'forget') {
      await engine.forget(payload.id);
      return {message: '已永久删除这条记忆及其修订和候选副本。'};
    }
    const current = await publicState(engine);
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
        throw new MemoryError('CONFIRMATION_REQUIRED', 'Type DELETE to confirm permanent deletion.');
      }
      const count = await engine.forgetAll({scope});
      return {message: `已永久删除 ${scope} 中的 ${count} 条记忆。`};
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
      if (endpoint === 'state') return {ok: true, value: await publicState(engine)};
      if (endpoint === 'action') return {ok: true, value: await action(payload)};
      return {ok: false, error: {code: 'NOT_FOUND', message: `Unknown memory endpoint: ${String(endpoint)}`, details: {}}};
    } catch (error) {
      if (error instanceof MemoryError) {
        return {ok: false, error: {code: error.code, message: error.message, details: {}}};
      }
      return {ok: false, error: {code: 'INTERNAL', message: 'The memory operation failed. Check the DSH log for details.', details: {}}};
    }
  };
}
