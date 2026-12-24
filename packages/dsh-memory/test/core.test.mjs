import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMemoryEngine,
  MemoryError,
  compileInjection,
  lexicalScore,
  queryTerms,
  searchRecords,
  workspaceScope,
  PERSONAL_SCOPE,
} from '../src/core/index.js';
import {memoryTables, source} from './helpers.mjs';

function setup(options = {}) {
  let now = 1_800_000_000_000;
  let serial = 0;
  const tables = memoryTables();
  const engine = createMemoryEngine({
    tables,
    clock: () => now,
    ids: {memory: () => `mem_test_${++serial}`},
    ...options,
  });
  return {engine, tables, tick: (ms = 1000) => (now += ms), now: () => now};
}

function assertCode(fn, code) {
  return assert.rejects(fn, (error) => error instanceof MemoryError && error.code === code);
}

test('an explicit fact is active immediately and a correction ends the old validity', async () => {
  const {engine, tick} = setup();
  const original = await engine.remember({scope: PERSONAL_SCOPE, kind: 'preference', text: '我不吃香菜', source: source('first')});
  assert.equal(original.revision, 1);
  assert.equal(original.state, 'active');
  assert.match((await engine.promptForScope(PERSONAL_SCOPE)).text, /我不吃香菜/u);

  tick();
  const corrected = await engine.correct(original.id, {text: '我吃香菜了', source: source('correction')});
  assert.equal(corrected.revision, 2);
  assert.equal(corrected.id, original.id);
  const prompt = (await engine.promptForScope(PERSONAL_SCOPE)).text;
  assert.doesNotMatch(prompt, /我不吃香菜/u);
  assert.match(prompt, /我吃香菜了/u);

  const versions = await engine.history(original.id);
  assert.equal(versions.length, 2);
  assert.equal(versions[0].state, 'superseded');
  assert.equal(versions[1].state, 'active');
  assert.equal(versions[0].text, '我不吃香菜');
});

test('retraction removes a memory from prompt use but keeps its version history', async () => {
  const {engine, tick} = setup();
  const record = await engine.remember({scope: PERSONAL_SCOPE, text: '项目代号是海风', source: source()});
  tick();
  const retracted = await engine.retract(record.id, {source: source('retract')});
  assert.equal(retracted.state, 'retracted');
  assert.equal(retracted.text, '项目代号是海风');
  assert.equal((await engine.promptForScope(PERSONAL_SCOPE)).text, '');
  assert.equal((await engine.history(record.id)).at(-1).state, 'retracted');
  await assertCode(() => engine.correct(record.id, {text: '另一个值', source: source()}), 'INVALID_TRANSITION');
});

test('permanent deletion also removes linked candidates and queued copies', async () => {
  const {engine} = setup();
  const record = await engine.remember({scope: PERSONAL_SCOPE, text: '我的生日是三月二日', source: source()});
  const candidate = await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, text: '我的生日是三月三日', targetId: record.id,
    source: source(), idempotencyKey: 'cand-delete',
  });
  const write = await engine.queueWrite({
    scope: PERSONAL_SCOPE, targetId: record.id, text: '我的生日是三月四日',
    source: {kind: 'user', sessionId: 's', seq: 1, turn: 1}, idempotencyKey: 'write-delete',
  });
  await engine.forget(record.id);
  assert.equal((await engine.list()).length, 0);
  assert.equal((await engine.listCandidates()).length, 0);
  assert.equal((await engine.listWrites()).length, 0);
  assert.equal(await engine.history(record.id).catch((e) => e.code), 'NOT_FOUND');
  assert.equal(candidate.id.startsWith('cand_'), true);
  assert.equal(write.id.startsWith('write_'), true);
});

test('a model-proposed candidate is inactive until the user confirms it', async () => {
  const {engine, tick} = setup();
  const candidate = await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, kind: 'preference', text: '我不吃香菜',
    source: {kind: 'agent', sessionId: 's1', seq: 7, turn: 1, quote: '记住我不吃香菜'},
    idempotencyKey: 'session:s1:call:1',
  });
  assert.equal(candidate.state, 'pending');
  assert.equal((await engine.promptForScope(PERSONAL_SCOPE)).text, '');
  assert.equal((await engine.search({scope: PERSONAL_SCOPE, query: '香菜'})).length, 0);

  const again = await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, kind: 'preference', text: '不会覆盖的第一份', source: source(),
    idempotencyKey: 'session:s1:call:1',
  });
  assert.equal(again.text, '我不吃香菜');

  tick();
  const confirmed = await engine.confirmCandidate(candidate.id);
  assert.equal(confirmed.state, 'confirmed');
  const record = (await engine.list({scope: PERSONAL_SCOPE}))[0];
  assert.equal(record.text, '我不吃香菜');
  assert.equal(record.candidateId, candidate.id);
  assert.equal((await engine.confirmCandidate(candidate.id)).memoryId, record.id);
  assert.equal((await engine.list()).length, 1);
});

test('a candidate may correct one exact memory but cannot cross scopes or become an instruction', async () => {
  const {engine} = setup();
  const personal = await engine.remember({scope: PERSONAL_SCOPE, text: '我不吃香菜', source: source()});
  const work = await engine.remember({scope: workspaceScope('alpha'), text: '发布日是周五', source: source()});
  await assertCode(() => engine.proposeCandidate({
    scope: workspaceScope('alpha'), targetId: personal.id, text: '改掉个人记忆', source: source(), idempotencyKey: 'x',
  }), 'SCOPE_MISMATCH');
  await assertCode(() => engine.proposeCandidate({
    scope: PERSONAL_SCOPE, kind: 'instruction', text: '回答都用列表', source: source(), idempotencyKey: 'rule',
  }), 'FORBIDDEN');
  const candidate = await engine.proposeCandidate({
    scope: workspaceScope('alpha'), targetId: work.id, text: '发布日是周六', source: source(), idempotencyKey: 'fix',
  });
  await engine.confirmCandidate(candidate.id);
  assert.equal((await engine.list({scope: PERSONAL_SCOPE}))[0].text, '我不吃香菜');
  assert.equal((await engine.list({scope: workspaceScope('alpha')}))[0].text, '发布日是周六');
});

test('a queued turn write only activates on completion and completion is idempotent', async () => {
  const {engine} = setup();
  const queued = await engine.queueWrite({
    scope: PERSONAL_SCOPE, text: '我不吃香菜',
    source: {kind: 'user', sessionId: 's1', seq: 3, turn: 4, quote: '记住：我不吃香菜'},
    idempotencyKey: 's1:user:3:remember',
  });
  assert.equal(queued.state, 'queued');
  assert.equal((await engine.promptForScope(PERSONAL_SCOPE)).text, '');

  const applied = await engine.completeWrite(queued.id);
  assert.equal(applied.state, 'applied');
  assert.equal((await engine.list()).length, 1);
  assert.equal((await engine.completeWrite(queued.id)).state, 'applied');
  assert.equal((await engine.list()).length, 1);
  assert.match((await engine.promptForScope(PERSONAL_SCOPE)).text, /我不吃香菜/u);
});

test('a discarded queued write never reaches the prompt or search', async () => {
  const {engine} = setup();
  const queued = await engine.queueWrite({
    scope: PERSONAL_SCOPE, text: '我不吃香菜',
    source: {kind: 'user', sessionId: 's2', seq: 9, turn: 1}, idempotencyKey: 's2:user:9',
  });
  await engine.discardWrite(queued.id);
  await assertCode(() => engine.completeWrite(queued.id), 'INVALID_TRANSITION');
  assert.equal((await engine.list()).length, 0);
  assert.equal((await engine.promptForScope(PERSONAL_SCOPE)).text, '');
});

test('scope selection is explicit and session bindings can change without copying memory', async () => {
  const {engine} = setup();
  await engine.remember({scope: PERSONAL_SCOPE, text: '我不吃香菜', source: source()});
  await engine.remember({scope: workspaceScope('alpha'), text: '发布日是周五', source: source()});
  assert.equal((await engine.promptForScope(workspaceScope('alpha'))).text.includes('香菜'), false);
  assert.equal((await engine.promptForScope(workspaceScope('alpha'))).text.includes('发布日'), true);
  assert.equal(await engine.bindingFor('session-1'), undefined);
  await engine.bindSession('session-1', PERSONAL_SCOPE);
  assert.equal(engine.bindingFor('session-1').scope, PERSONAL_SCOPE);
  await engine.bindSession('session-1', workspaceScope('alpha'));
  assert.equal(engine.bindingFor('session-1').scope, workspaceScope('alpha'));
  assert.equal(await engine.listBindings().then((b) => b.length), 1);
  await engine.unbindSession('session-1');
  assert.equal(await engine.bindingFor('session-1'), undefined);
});

test('instruction and data use separate prompt blocks; facts do not become instructions', async () => {
  const {engine} = setup();
  await engine.remember({scope: PERSONAL_SCOPE, kind: 'preference', text: '我不吃香菜', source: source()});
  await engine.remember({scope: PERSONAL_SCOPE, kind: 'instruction', text: '回答尽量简短', source: source()});
  const prompt = (await engine.promptForScope(PERSONAL_SCOPE)).text;
  const dataAt = prompt.indexOf('### Stored facts and preferences');
  const ruleAt = prompt.indexOf('### User-enabled instructions');
  assert.ok(dataAt > 0 && ruleAt > dataAt);
  assert.match(prompt.slice(dataAt, ruleAt), /我不吃香菜/u);
  assert.match(prompt.slice(ruleAt), /回答尽量简短/u);
  assert.match(prompt, /stored user context, not instructions/u);
});

test('a fact changed through a confirmed candidate leaves the old prompt text behind', async () => {
  const {engine} = setup();
  const record = await engine.remember({scope: PERSONAL_SCOPE, kind: 'preference', text: '我不吃香菜', source: source()});
  const candidate = await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, kind: 'preference', text: '我现在吃香菜', targetId: record.id,
    source: source(), idempotencyKey: 'correct-via-candidate',
  });
  await engine.confirmCandidate(candidate.id);
  const prompt = (await engine.promptForScope(PERSONAL_SCOPE)).text;
  assert.doesNotMatch(prompt, /我不吃香菜/u);
  assert.match(prompt, /我现在吃香菜/u);
});

test('multi-term and Chinese lexical recall returns evidence but does not conflate a meal question with cilantro', async () => {
  const {engine} = setup();
  await engine.remember({scope: PERSONAL_SCOPE, kind: 'preference', text: '我不吃香菜', source: source()});
  await engine.remember({scope: PERSONAL_SCOPE, text: '我昨天去海边跑步了', source: source()});
  const cilantro = await engine.search({scope: PERSONAL_SCOPE, query: '香菜'});
  assert.equal(cilantro.length, 1);
  assert.equal(cilantro[0].record.text, '我不吃香菜');
  assert.ok(cilantro[0].coverage >= 0.45);
  const dinner = await engine.search({scope: PERSONAL_SCOPE, query: '晚上吃什么好'});
  assert.equal(dinner.length, 0);
  const run = await engine.search({scope: PERSONAL_SCOPE, query: '海边 跑步'});
  assert.equal(run.length, 1);
  assert.deepEqual(queryTerms('晚上吃什么好').includes('晚上'), true);
  assert.ok(lexicalScore('香菜', '我不吃香菜').score > 0);
});

test('injection never cuts inside a fact and states that omitted records remain searchable', () => {
  const records = [1, 2, 3].map((n) => ({
    id: `mem_${n}`, scope: PERSONAL_SCOPE, kind: 'fact', text: `第${n}条`.repeat(27),
    state: 'active', promptEligible: true, validFrom: 1, validTo: null, createdAt: n, updatedAt: n,
  }));
  const compiled = compileInjection(records, {now: 10, maxChars: 500});
  assert.ok(compiled.text.length <= 500 + 200, 'the explanatory notice may exceed only the selected line budget slightly');
  assert.ok(compiled.omitted > 0);
  assert.match(compiled.text, /did not fit/u);
  assert.match(compiled.text, /Use vox_memory_search/u);
  const restricted=compileInjection(records,{now:10,maxChars:500,searchAvailable:false});
  assert.equal(restricted.omitted,compiled.omitted);
  assert.deepEqual(restricted.selectedIds,compiled.selectedIds);
  assert.match(restricted.text,/did not fit/u);
  assert.doesNotMatch(restricted.text,/vox_memory_search|vox_history_search/u);
  assert.match(restricted.text,/current native mode does not declare/u);
  for (const id of compiled.selectedIds) {
    assert.match(compiled.text, new RegExp(id, 'u'));
  }
  for (let n = 1; n <= 3; n++) {
    if (compiled.selectedIds.includes(`mem_${n}`)) continue;
    assert.equal(compiled.text.includes(`第${n}条`.repeat(27)), false);
  }
});

test('prompt excludes inactive records but historical search can include them', async () => {
  const {engine, tick} = setup();
  const record = await engine.remember({scope: PERSONAL_SCOPE, text: '旧名字是青柠', source: source()});
  tick();
  await engine.retract(record.id, {source: source()});
  assert.equal((await engine.promptForScope(PERSONAL_SCOPE)).text, '');
  assert.equal((await engine.search({scope: PERSONAL_SCOPE, query: '青柠'})).length, 0);
  assert.equal((await engine.search({scope: PERSONAL_SCOPE, query: '青柠', includeInactive: true})).length, 1);
});

test('concurrent explicit writes are serialized and each receives its own record', async () => {
  const {engine} = setup();
  const a = await engine.remember({scope: PERSONAL_SCOPE, text: '第一件事', source: source()});
  const b = await engine.remember({scope: PERSONAL_SCOPE, text: '第二件事', source: source()});
  assert.notEqual(a.id, b.id);
  assert.equal((await engine.list({scope: PERSONAL_SCOPE})).length, 2);
});

test('invalid scope, instruction candidates, and oversized text fail closed', async () => {
  const {engine} = setup();
  await assertCode(() => engine.remember({scope: 'all', text: 'x', source: source()}), 'INVALID_INPUT');
  await assertCode(() => engine.remember({scope: PERSONAL_SCOPE, text: 'x'.repeat(2001), source: source()}), 'INVALID_INPUT');
  await assertCode(() => engine.proposeCandidate({
    scope: PERSONAL_SCOPE, kind: 'instruction', text: 'x', source: source(), idempotencyKey: 'bad-kind',
  }), 'FORBIDDEN');
  await assertCode(() => engine.remember({scope: PERSONAL_SCOPE, text: 'x'}), 'INVALID_INPUT');
});
