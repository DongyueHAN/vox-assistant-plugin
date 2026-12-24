import {
  CANDIDATE_STATES,
  DEFAULT_INJECTION_CHARS,
  MAX_CANDIDATES_PER_SCOPE,
  PERSONAL_SCOPE,
  RECORD_STATES,
  SCHEMA_VERSION,
  WRITE_STATES,
  assertKind,
  assertScope,
  assertText,
  assertTimestamp,
  createIds,
  fail,
  jsonClone,
  normalizeSource,
  revisionKey,
  stableId,
} from './model.js';
import {planBatch} from './organize.js';
import {committedView,finishRun,normalizedRun,runStage} from './organization-run.js';
import {searchRecords} from './search.js';
import {compileInjection} from './prompt.js';

function clone(value) {
  return jsonClone(value);
}

function requireRecord(records, id) {
  const record = records.get(id);
  if (!record) fail('NOT_FOUND', `memory ${id} does not exist`);
  return record;
}

function requireQueued(write) {
  if (write.state === 'discarded') fail('INVALID_TRANSITION', `write ${write.id} was discarded`);
  return write;
}

export function createMemoryEngine({
  tables,
  clock = () => Date.now(),
  ids = createIds(),
  injectionChars = DEFAULT_INJECTION_CHARS,
} = {}) {
  if (!tables) throw new TypeError('tables are required');
  const {candidates, writes, bindings, maintenance, forgotten,runs} = tables;
  // One durable decision is the commit point. Until it is fully checkpointed
  // all reads see its complete overlay, never a partially materialized batch.
  function logical(name) {
    const table=tables[name];
    return {
      get(k){return maintenance?.get('pending')?.rows.find(r=>r.table===name&&r.key===k)?.value??table.get(k)},
      *entries(){const job=maintenance?.get('pending');if(!job){yield*table.entries();return}
        const rows=new Map(table.entries());for(const r of job.rows)if(r.table===name)rows.set(r.key,r.value);yield*rows;},
      put:(k,v)=>table.put(k,v),delete:k=>table.delete(k),
    };
  }
  const records=logical('records'), revisions=logical('revisions');
  async function checkpoint(){
    const job=maintenance?.get('pending');if(!job)return;
    for(const row of job.rows)await tables[row.table].put(row.key,clone(row.value));
    // The receipt is part of the SAME durable commit as the rows. Write the
    // final ledger before deleting that commit marker, including on restart.
    if(job.receipt){
      if(!runs)fail('STORAGE_FAILED','No durable manual-run table.');
      await runs.put(job.receipt.requestId,clone(job.receipt.run));
    }
    await maintenance.delete('pending');
  }
  let tail = Promise.resolve();
  let commitUncertain=false;

  function now() {
    return assertTimestamp(clock(), 'clock result');
  }

  function serial(fn) {
    const guarded=async()=>{
      if(commitUncertain)fail('COMMIT_UNCERTAIN','Reopen the memory domain before any further write.');
      await checkpoint();return fn();
    };
    const run = tail.then(guarded, guarded);
    tail = run.catch(() => {});
    return run;
  }

  function snapshot(record) {
    return clone(record);
  }

  async function saveRevision(record) {
    await revisions.put(revisionKey(record.id, record.revision), snapshot(record));
  }

  function newRecord({id, scope, originScope, kind, text, source, promptEligible = true, at = now(), candidateId = null, writeId = null}) {
    return {
      schemaVersion: SCHEMA_VERSION,
      id,
      scope: assertScope(scope),
      ...(originScope&&originScope!==scope?{originScope:assertScope(originScope)}:{}),
      kind: assertKind(kind),
      text: assertText(text),
      state: 'active',
      revision: 1,
      promptEligible: promptEligible === true,
      validFrom: Number.isSafeInteger(source?.observedAt) && source.observedAt>=0 && source.observedAt<=at ? source.observedAt : at,
      validTo: null,
      source: normalizeSource(source),
      candidateId,
      writeId,
      createdAt: at,
      updatedAt: at,
    };
  }

  async function insertRecord(record, {checkDuplicate = false} = {}) {
    if (checkDuplicate) {
      for (const existing of records.entries()) {
        if (record.candidateId && existing[1].candidateId === record.candidateId) return existing[1];
        if (record.writeId && existing[1].writeId === record.writeId) return existing[1];
      }
    }
    await saveRevision(record);
    await records.put(record.id, snapshot(record));
    return record;
  }

  async function updateRecord(current, patch, {supersede = false} = {}) {
    const at = now();
    const next = {
      ...current,
      ...patch,
      revision: current.revision + 1,
      updatedAt: at,
    };
    const previous = supersede
      ? {...current, state: 'superseded', validTo: next.validFrom, updatedAt: at}
      : current;
    await revisions.put(revisionKey(current.id, current.revision), snapshot(previous));
    await saveRevision(next);
    await records.put(next.id, snapshot(next));
    return next;
  }

  async function remember({scope, kind = 'fact', text, source, promptEligible = true, id}) {
    return serial(async () => {
      const at = now();
      const record = newRecord({
        id: id ?? ids.memory(), scope, kind, text, source, promptEligible, at,
      });
      return insertRecord(record);
    });
  }

  async function findByCandidateId(candidateId) {
    for (const [, record] of records.entries()) {
      if (record.candidateId === candidateId) return record;
    }
    return undefined;
  }

  async function findByWriteId(writeId) {
    for (const [, record] of records.entries()) {
      if (record.writeId === writeId) return record;
    }
    return undefined;
  }

  function checkExpected(id,expected){if(expected!==undefined){const r=requireRecord(records,id);if(r.scope!==expected?.scope||r.revision!==expected?.revision)fail('STALE_SNAPSHOT','Memory changed; refresh and try again.')}}
  async function correct(id, {text, source, promptEligible,expected}) {
    return serial(() => {checkExpected(id,expected);return correctInternal(id, {text, source, promptEligible})});
  }

  async function correctInternal(id, {text, source, promptEligible, candidateId = null, writeId = null}) {
    const current = requireRecord(records, id);
    if (current.state !== 'active') {
      fail('INVALID_TRANSITION', `memory ${id} is ${current.state}; only an active memory can be corrected`);
    }
    const at = now();
    return updateRecord(current, {
      text: assertText(text),
      source: normalizeSource(source),
      promptEligible: promptEligible === undefined ? current.promptEligible : promptEligible === true,
      validFrom: at,
      validTo: null,
      state: 'active',
      candidateId,
      writeId,
    }, {supersede: true});
  }

  async function retract(id, {source,expected}) {
    return serial(async () => {
      checkExpected(id,expected);
      const current = requireRecord(records, id);
      if (current.state !== 'active') {
        fail('INVALID_TRANSITION', `memory ${id} is ${current.state}; only an active memory can be retracted`);
      }
      const at = now();
      return updateRecord(current, {
        state: 'retracted', validTo: at, source: normalizeSource(source),
      });
    });
  }

  async function forgetInternal(id) {
    const current = requireRecord(records, id);
    const prefix = `${id}__`;
    const doomedRevisions = [...revisions.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key]) => key);
    // Copies of the deleted text must not remain in candidate or queued
    // records after the user asked for permanent deletion.
    const linkedCandidates = [...candidates.entries()]
      .filter(([, c]) => c.targetId === id || c.memoryId === id)
      .map(([key]) => key);
    const linkedWrites = [...writes.entries()]
      .filter(([, w]) => w.targetId === id || w.memoryId === id)
      .map(([key]) => key);
    for (const key of linkedWrites) await forgotten?.put(key,{deletedAt:now()});
    await records.delete(id);
    for (const key of doomedRevisions) await revisions.delete(key);
    for (const key of linkedCandidates) await candidates.delete(key);
    for (const key of linkedWrites) await writes.delete(key);
    return current;
  }

  async function forget(id,expected) {
    return serial(() => {checkExpected(id,expected);return forgetInternal(id)});
  }

  async function list({scope, state, kind} = {}) {
    if (scope !== undefined) assertScope(scope);
    return [...records.entries()].map(([, record]) => clone(record)).filter((record) =>
      (scope === undefined || record.scope === scope) &&
      (state === undefined || record.state === state) &&
      (kind === undefined || record.kind === kind));
  }

  async function history(id) {
    requireRecord(records, id);
    return [...revisions.entries()]
      .filter(([key]) => key.startsWith(`${id}__`))
      .map(([, record]) => clone(record))
      .sort((a, b) => a.revision - b.revision);
  }

  function activeRows(scope, at) {
    assertScope(scope);
    return [...records.entries()].map(([, record]) => record).filter((record) =>
      record.scope === scope && record.state === 'active' &&
      record.validFrom <= at && (record.validTo === null || record.validTo > at));
  }

  function activeForScopeSync(scope,at=now()){return activeRows(scope,at).map(clone);}

  async function activeForScope(scope, at = now()) {
    return activeForScopeSync(scope, at);
  }

  function promptForScopeSync(scope, {at = now(), maxChars = injectionChars, searchAvailable = true} = {}) {
    // Compilation is pure and returns strings/IDs, never the stored rows.
    // Avoid copying evidence and archived version payloads just to build a short prompt.
    const active = activeRows(scope, at);
    return compileInjection(active, {now: at, maxChars, searchAvailable});
  }

  async function promptForScope(scope, options = {}) {
    return promptForScopeSync(scope, options);
  }

  async function search({scope, query, kind, limit = 8, includeInactive = false}) {
    assertScope(scope);
    const at = now();
    const pool = [...records.entries()].map(([, record]) => record).filter((record) =>
      record.scope === scope && (!kind||record.kind===kind) && (includeInactive || (record.state === 'active' &&
        record.validFrom <= at && (record.validTo === null || record.validTo > at))));
    return clone(searchRecords(pool, query, {limit}));
  }

  async function proposeCandidate({scope, kind = 'fact', text, targetId = null, source, idempotencyKey}) {
    return serial(async () => {
      assertScope(scope);
      if (kind === 'instruction') fail('FORBIDDEN', 'an instruction can only be created by a user in the memory manager');
      assertKind(kind);
      assertText(text);
      const normalizedSource = normalizeSource(source);
      if (targetId !== null) {
        const target = requireRecord(records, targetId);
        if (target.scope !== scope) fail('SCOPE_MISMATCH', 'target memory is outside this session scope');
        if (target.state !== 'active') fail('INVALID_TRANSITION', 'only an active memory can be corrected');
      }
      if (!idempotencyKey) fail('INVALID_INPUT', 'idempotencyKey is required');
      const id = stableId('cand', idempotencyKey);
      const existing = candidates.get(id);
      if (existing) return clone(existing);
      const pending = [...candidates.entries()].filter(([, c]) => c.scope === scope && c.state === 'pending').length;
      if (pending >= MAX_CANDIDATES_PER_SCOPE) {
        fail('CANDIDATE_LIMIT', `there are already ${pending} pending memory candidates in this scope`);
      }
      const at = now();
      const candidate = {
        schemaVersion: SCHEMA_VERSION,
        id,
        scope,
        kind,
        text: assertText(text),
        targetId,
        state: 'pending',
        source: normalizedSource,
        createdAt: at,
        updatedAt: at,
        decidedAt: null,
        memoryId: null,
      };
      await candidates.put(id, candidate);
      return clone(candidate);
    });
  }

  async function confirmCandidate(id, {by = 'user'} = {}) {
    return serial(async () => {
      const candidate = candidates.get(id);
      if (!candidate) fail('NOT_FOUND', `candidate ${id} does not exist`);
      if (candidate.state === 'confirmed') return clone(candidate);
      if (candidate.state === 'rejected') fail('INVALID_TRANSITION', 'a rejected candidate cannot be confirmed');
      const duplicate = await findByCandidateId(id);
      if (duplicate) {
        const decided = {...candidate, state: 'confirmed', memoryId: duplicate.id, decidedAt: now(), updatedAt: now()};
        await candidates.put(id, decided);
        return clone(decided);
      }
      const at = now();
      const source = {...candidate.source, confirmedBy: String(by), confirmedAt: at};
      let record;
      if (candidate.targetId === null) {
        record = newRecord({
          id: stableId('mem', `candidate:${id}`),
          scope: candidate.scope, originScope:candidate.originScope,
          kind: candidate.kind,
          text: candidate.text,
          source,
          at,
          candidateId: id,
        });
        record = await insertRecord(record, {checkDuplicate: true});
      } else {
        record = await correctInternal(candidate.targetId, {
          text: candidate.text, source, candidateId: id,
        });
      }
      const decided = {...candidate, state: 'confirmed', memoryId: record.id, decidedAt: at, updatedAt: at};
      await candidates.put(id, decided);
      return clone(decided);
    });
  }

  async function rejectCandidate(id) {
    return serial(async () => {
      const candidate = candidates.get(id);
      if (!candidate) fail('NOT_FOUND', `candidate ${id} does not exist`);
      if (candidate.state === 'rejected') return clone(candidate);
      if (candidate.state === 'confirmed') fail('INVALID_TRANSITION', 'a confirmed candidate cannot be rejected');
      const at = now();
      const rejected = {...candidate, state: 'rejected', decidedAt: at, updatedAt: at};
      await candidates.put(id, rejected);
      return clone(rejected);
    });
  }

  async function listCandidates({scope, state} = {}) {
    if (scope !== undefined) assertScope(scope);
    return [...candidates.entries()].map(([, candidate]) => clone(candidate))
      .filter((c) => (scope === undefined || c.scope === scope) && (state === undefined || c.state === state))
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  }

  async function queueWrite({scope, kind = 'fact', text, targetId = null, source, idempotencyKey}) {
    return serial(async () => {
      assertScope(scope);
      if (kind === 'instruction') fail('FORBIDDEN', 'instructions are not queued from a message prefix');
      assertKind(kind);
      assertText(text);
      const normalizedSource = normalizeSource(source);
      if (!idempotencyKey) fail('INVALID_INPUT', 'idempotencyKey is required');
      const id = stableId('write', idempotencyKey);
      if(forgotten?.get(id)) return {id,state:'discarded'};
      const existing = writes.get(id);
      if (existing) return clone(existing);
      if (targetId !== null) {
        const target = requireRecord(records, targetId);
        if (target.scope !== scope) fail('SCOPE_MISMATCH', 'target memory is outside this session scope');
        if (target.state !== 'active') fail('INVALID_TRANSITION', 'only an active memory can be corrected');
      }
      const at = now();
      const write = {
        schemaVersion: SCHEMA_VERSION,
        id,
        scope,
        kind,
        text: assertText(text),
        targetId,
        state: 'queued',
        source: normalizedSource,
        createdAt: at,
        updatedAt: at,
        memoryId: null,
        revision: null,
      };
      await writes.put(id, write);
      return clone(write);
    });
  }

  async function completeWrite(id) {
    return serial(async () => {
      const write = writes.get(id);
      if (!write) fail('NOT_FOUND', `write ${id} does not exist`);
      if (write.state === 'applied') return clone(write);
      requireQueued(write);
      const duplicate = await findByWriteId(id);
      if (duplicate) {
        const at = now();
        const applied = {...write, state: 'applied', memoryId: duplicate.id, revision: duplicate.revision, updatedAt: at};
        await writes.put(id, applied);
        return clone(applied);
      }
      const at = now();
      let record;
      if (write.targetId === null) {
        record = await insertRecord(newRecord({
          id: stableId('mem', `write:${id}`),
          scope: write.scope, originScope:write.originScope,
          kind: write.kind,
          text: write.text,
          source: write.source,
          at,
          writeId: id,
        }), {checkDuplicate: true});
      } else {
        record = await correctInternal(write.targetId, {
          text: write.text, source: write.source, writeId: id,
        });
      }
      const applied = {...write, state: 'applied', memoryId: record.id, revision: record.revision, updatedAt: at};
      await writes.put(id, applied);
      return clone(applied);
    });
  }

  async function discardWrite(id) {
    return serial(async () => {
      const write = writes.get(id);
      if (!write) fail('NOT_FOUND', `write ${id} does not exist`);
      if (write.state === 'discarded') return clone(write);
      if (write.state === 'applied') fail('INVALID_TRANSITION', 'an applied write cannot be discarded');
      const at = now();
      const discarded = {...write, state: 'discarded', updatedAt: at};
      await writes.put(id, discarded);
      return clone(discarded);
    });
  }

  async function listWrites({scope, state} = {}) {
    if (scope !== undefined) assertScope(scope);
    return [...writes.entries()].map(([, write]) => clone(write))
      .filter((w) => (scope === undefined || w.scope === scope) && (state === undefined || w.state === state))
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  }

  async function bindSession(sessionId, scope, {source = 'user'} = {}) {
    if (typeof sessionId !== 'string' || !sessionId) fail('INVALID_INPUT', 'sessionId is required');
    assertScope(scope);
    return serial(async () => {
      const existing = bindings.get(sessionId);
      if (existing && existing.scope === scope) return clone(existing);
      const at = now();
      const binding = {
        schemaVersion: SCHEMA_VERSION,
        sessionId,
        scope,
        source: String(source),
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
      };
      await bindings.put(sessionId, binding);
      return clone(binding);
    });
  }

  async function unbindSession(sessionId) {
    return serial(async () => bindings.delete(sessionId));
  }

  function bindingFor(sessionId) {
    const binding = bindings.get(sessionId);
    return binding ? clone(binding) : undefined;
  }

  async function listBindings() {
    return [...bindings.entries()].map(([, binding]) => clone(binding))
      .sort((a, b) => a.sessionId.localeCompare(b.sessionId));
  }

  async function forgetAll({scope} = {}) {
    if (scope !== undefined) assertScope(scope);
    return serial(async () => {
      let count = 0;
      for (const [id, record] of [...records.entries()]) {
        if (scope !== undefined && record.scope !== scope) continue;
        await forgetInternal(id);
        count++;
      }
      for (const [id, candidate] of [...candidates.entries()]) {
        if (scope !== undefined && candidate.scope !== scope) continue;
        await candidates.delete(id);
      }
      for (const [id, write] of [...writes.entries()]) {
        if (scope !== undefined && write.scope !== scope) continue;
        await forgotten?.put(id,{deletedAt:now()});
        await writes.delete(id);
      }
      return count;
    });
  }

  function organizationRun(requestId){
    const receipt=maintenance?.get('pending')?.receipt;
    if(receipt?.requestId===requestId)return clone(committedView(receipt.run));
    const row=normalizedRun(runs?.get(requestId));
    return row?clone(row):null;
  }

  async function applyOrganization(scope,snapshot,plan,signal,requestId){
    assertScope(scope);
    return serial(async()=>{
      signal?.throwIfAborted();
      const current=activeForScopeSync(scope).filter(r=>r.kind!=='instruction');
      const revisions=new Map(current.map(r=>[r.id,r.revision]));
      if(snapshot.length!==current.length||snapshot.some(r=>r.scope!==scope||revisions.get(r.id)!==r.revision))
        fail('STALE_SNAPSHOT','Memory changed during organization. No changes made.');
      const {rows,unresolved,changed}=planBatch(current,plan,now(),{referenceSnapshot:snapshot});
      let receipt;
      if(requestId!==undefined){
        const prior=organizationRun(requestId);
        if(!prior||prior.scope!==scope||prior.phase!=='validating')fail('INVALID_PLAN','Manual run is not validating.');
        const committing=runStage(prior,'committing',now());
        await runs.put(requestId,committing);
        signal?.throwIfAborted();
        receipt={requestId,run:finishRun(committing,'succeeded','SUCCEEDED',now(),{changed,unresolved,checkpointPending:false})};
      }
      if(!rows.length){
        // A no-change result needs no WAL rows; its durable outcome is
        // exactly one ledger write and cannot change records.
        signal?.throwIfAborted();
        if(receipt)await runs.put(requestId,receipt.run);
        return {changed,unresolved,checkpointPending:false};
      }
      if(!maintenance)fail('UNAVAILABLE','No durable maintenance store.');
      signal?.throwIfAborted();
      try{await maintenance.put('pending',{scope,rows,...receipt?{receipt}:{}})} // atomic logical commit
      catch(error){
        // If a host notification failed after the durable put, the marker
        // is still the source of truth. Otherwise don't claim no commit:
        // a storage failure may be ambiguous until the domain reopens.
        if(maintenance.get('pending')?.receipt?.requestId===requestId&&receipt)return {changed,unresolved,checkpointPending:true};
        if(receipt){commitUncertain=true;fail('COMMIT_UNCERTAIN','Maintenance commit could not be confirmed.');}
        throw error;
      }
      try{await checkpoint();return {changed,unresolved,checkpointPending:false}}
      catch{return {changed,unresolved,checkpointPending:true}}
    });
  }

  return {
    recover:()=>serial(async()=>{}), applyOrganization,organizationRun,
    remember,
    correct,
    retract,
    forget,
    list,
    history,
    activeForScope,
    activeForScopeSync,
    promptForScope,
    promptForScopeSync,
    search,
    proposeCandidate,
    confirmCandidate,
    rejectCandidate,
    listCandidates,
    queueWrite,
    completeWrite,
    discardWrite,
    listWrites,
    bindSession,
    unbindSession,
    bindingFor,
    listBindings,
    forgetAll,
  };
}

export const memoryConstants = Object.freeze({
  CANDIDATE_STATES, RECORD_STATES, WRITE_STATES, PERSONAL_SCOPE, MAX_CANDIDATES_PER_SCOPE,
});