import test from 'node:test';
import assert from 'node:assert/strict';
import {createMemoryEngine, PERSONAL_SCOPE, workspaceScope} from '../src/core/index.js';
import {createMemoryAdmin} from '../src/dsh/admin.js';
import {memoryTables, source} from './helpers.mjs';

const owner = {principal: {kind: 'owner'}};
const operator = {principal: {kind: 'api'}};
const signal = new AbortController().signal;

async function setup() {
  const tables = memoryTables();
  let serial = 0;
  const engine = createMemoryEngine({
    tables,
    clock: () => 1_800_000_000_000 + serial++,
    ids: {memory: () => `mem_ui_${serial}`},
  });
  return {engine, handle: createMemoryAdmin({engine}), tables};
}

test('the manager RPC is owner-only and exposes scopes, previews, records, and pending proposals', async () => {
  const {engine, handle} = await setup();
  await engine.remember({scope: PERSONAL_SCOPE, text: '我不吃香菜', source: source()});
  await engine.remember({scope: workspaceScope('alpha'), text: '发布日是周五', source: source()});
  await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, text: '我喜欢无糖茶', source: source(), idempotencyKey: 'ui-pending',
  });
  const state = await handle('state', null, signal, owner);
  assert.equal(state.ok, true);
  assert.ok(state.value.scopes.includes(PERSONAL_SCOPE));
  assert.ok(state.value.scopes.includes(workspaceScope('alpha')));
  assert.equal(state.value.records.length, 2);
  assert.equal(state.value.candidates.length, 1);
  assert.match(state.value.previews[PERSONAL_SCOPE], /我不吃香菜/u);
  assert.match(state.value.previews[workspaceScope('alpha')], /发布日是周五/u);
  const denied = await handle('state', null, signal, operator);
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, 'FORBIDDEN');
});

test('confirm, reject, correct, retract, and forget from the manager use the same engine rules', async () => {
  const {engine, handle} = await setup();
  const record = await engine.remember({scope: PERSONAL_SCOPE, text: '旧的我喜欢甜茶', source: source()});
  const candidate = await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, text: '现在我喜欢无糖茶', targetId: record.id,
    source: source(), idempotencyKey: 'ui-confirm',
  });
  assert.equal((await handle('action', {type: 'confirm', scope:PERSONAL_SCOPE,id: candidate.id}, signal, owner)).ok, true);
  let state = await handle('state', null, signal, owner);
  assert.equal(state.value.candidates.length, 0);
  assert.match(state.value.previews[PERSONAL_SCOPE], /现在我喜欢无糖茶/u);
  assert.doesNotMatch(state.value.previews[PERSONAL_SCOPE], /旧的我喜欢甜茶/u);

  assert.equal((await handle('action', {type: 'correct', expected:{scope:PERSONAL_SCOPE,revision:2},id: record.id, text: '  保留内部\n空白  '}, signal, owner)).ok, true);
  state = await handle('state', null, signal, owner);
  assert.equal(state.value.records[0].text, '保留内部\n空白');

  assert.equal((await handle('action', {type: 'retract', expected:{scope:PERSONAL_SCOPE,revision:3},id: record.id}, signal, owner)).ok, true);
  state = await handle('state', null, signal, owner);
  assert.equal(state.value.records.length, 0);
  assert.equal(state.value.previews[PERSONAL_SCOPE], '');
  assert.equal((await handle('action', {type: 'forget', expected:{scope:PERSONAL_SCOPE,revision:4},id: record.id}, signal, owner)).ok, true);
  assert.equal((await engine.history(record.id).catch((error) => error.code)), 'NOT_FOUND');
});

test('reject leaves a candidate inactive and unknown proposals return a stable error', async () => {
  const {engine, handle} = await setup();
  const candidate = await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, text: '我不吃香菜', source: source(), idempotencyKey: 'ui-reject',
  });
  assert.equal((await handle('action', {type: 'reject', scope:PERSONAL_SCOPE,id: candidate.id}, signal, owner)).ok, true);
  assert.equal((await engine.listCandidates({state: 'pending'})).length, 0);
  assert.equal((await engine.list()).length, 0);
  const missing = await handle('action', {type: 'confirm', scope:PERSONAL_SCOPE,id: 'cand_missing'}, signal, owner);
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'NOT_FOUND');
});

test('adding facts or explicit instructions is scoped, and wipe requires the literal confirmation', async () => {
  const {handle} = await setup();
  assert.equal((await handle('action', {type: 'add', scope: PERSONAL_SCOPE, text: '我喜欢无糖茶', kind: 'preference'}, signal, owner)).ok, true);
  assert.equal((await handle('action', {type: 'instruction', scope: PERSONAL_SCOPE, text: '回答尽量简短'}, signal, owner)).ok, true);
  let state = await handle('state', null, signal, owner);
  assert.match(state.value.previews[PERSONAL_SCOPE], /### Stored facts and preferences/u);
  assert.match(state.value.previews[PERSONAL_SCOPE], /### User-enabled instructions/u);
  assert.match(state.value.previews[PERSONAL_SCOPE], /回答尽量简短/u);
  assert.equal((await handle('action', {type: 'add', scope: 'elsewhere', text: 'x'}, signal, owner)).error.code, 'INVALID_SCOPE');
  const refused = await handle('action', {type: 'wipe', scope: PERSONAL_SCOPE, confirmText: 'delete'}, signal, owner);
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'CONFIRMATION_REQUIRED');
  assert.equal((await handle('action', {type: 'wipe', scope: PERSONAL_SCOPE, confirmText: 'DELETE'}, signal, owner)).ok, true);
  state = await handle('state', null, signal, owner);
  assert.equal(state.value.records.length, 0);
  assert.equal(state.value.previews[PERSONAL_SCOPE], '');
});

test('a non-owner cannot mutate even with a valid candidate id', async () => {
  const {engine, handle} = await setup();
  const candidate = await engine.proposeCandidate({
    scope: PERSONAL_SCOPE, text: '不要记住我', source: source(), idempotencyKey: 'non-owner',
  });
  const denied = await handle('action', {type: 'confirm', scope:PERSONAL_SCOPE,id: candidate.id}, signal, operator);
  assert.equal(denied.ok, false);
  assert.equal((await engine.listCandidates()).find((item) => item.id === candidate.id).state, 'pending');
});
