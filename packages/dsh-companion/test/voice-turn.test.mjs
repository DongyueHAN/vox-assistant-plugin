import test from 'node:test';
import assert from 'node:assert/strict';
import {VoiceTurnController} from '../src/voice-turn.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return {promise, resolve, reject};
}

class FakeBridge {
  constructor({cancelResolves = true} = {}) {
    this.cancelResolves = cancelResolves;
    this.created = 0;
    this.asks = [];
    this.cancels = [];
    this.current = null;
  }

  async createConversation() {
    this.created++;
    return {sessionId: 'voice-session'};
  }

  ask(request) {
    const pending = deferred();
    const call = {...request, ...pending};
    this.asks.push(call);
    this.current = call;
    return pending.promise;
  }

  async cancel(sessionId) {
    this.cancels.push(sessionId);
    if (this.cancelResolves && this.current) {
      const current = this.current;
      this.current = null;
      current.resolve({text: '', endReason: {kind: 'aborted'}});
    }
    return {accepted: true};
  }

  complete(index, text, endReason = {kind: 'completed'}) {
    const call = this.asks[index];
    assert.ok(call, `ask ${index} exists`);
    this.current = null;
    call.resolve({text, endReason, turn: 1, throughSeq: 10});
  }
}

function setup(options) {
  const bridge = new FakeBridge(options);
  const events = [];
  const controller = new VoiceTurnController({bridge, onEvent: (event) => events.push(event)});
  return {bridge, controller, events};
}

test('a final transcript is sent once to the native Agent, deduplicated, and answered on the current generation', async () => {
  const {bridge, controller, events} = setup();
  const accepted = controller.submit({utteranceId: 'u1', text: '  晚上吃什么？  '});
  assert.deepEqual(accepted, {accepted: true, generation: 1});
  await flush();
  assert.equal(bridge.created, 1);
  assert.equal(bridge.asks.length, 1);
  assert.equal(bridge.asks[0].text, '晚上吃什么？');
  assert.equal(bridge.asks[0].sessionId, 'voice-session');
  bridge.complete(0, '吃面吧');
  await flush();
  assert.equal(events.find((event) => event.type === 'answer').text, '吃面吧');
  assert.equal(events.find((event) => event.type === 'answer').generation, 1);
  assert.equal(controller.submit({utteranceId: 'u1', text: '重复'}).reason, 'duplicate');
  assert.equal(bridge.asks.length, 1);
});

test('barge-in invalidates and cancels an active turn; its late completed text is never emitted', async () => {
  const {bridge, controller, events} = setup({cancelResolves: false});
  controller.submit({utteranceId: 'u1', text: '第一句'});
  await flush();
  assert.equal(bridge.asks.length, 1);

  const second = controller.submit({utteranceId: 'u2', text: '第二句'});
  assert.equal(second.generation, 2);
  assert.ok(events.some((event) => event.type === 'interrupt' && event.previousGeneration === 1));
  assert.deepEqual(bridge.cancels, ['voice-session']);
  assert.equal(bridge.asks.length, 1, 'the newer utterance waits for the old turn to settle');

  // The old request completes late (not even with an aborted reason). It is
  // already stale by generation and must neither answer nor block the newer turn.
  bridge.complete(0, '旧回答');
  await flush();
  assert.equal(events.some((event) => event.type === 'answer' && event.text === '旧回答'), false);
  assert.equal(bridge.asks.length, 2);
  assert.equal(bridge.asks[1].text, '第二句');
  bridge.complete(1, '新回答');
  await flush();
  const answers = events.filter((event) => event.type === 'answer');
  assert.deepEqual(answers.map((event) => event.text), ['新回答']);
  assert.equal(answers[0].generation, 2);
});

test('during rapid speech only the latest pending utterance starts after the old turn settles', async () => {
  const {bridge, controller, events} = setup();
  controller.submit({utteranceId: 'u1', text: '一'});
  await flush();
  controller.submit({utteranceId: 'u2', text: '二'});
  const third = controller.submit({utteranceId: 'u3', text: '三'});
  assert.equal(third.generation, 3);
  await flush();
  assert.equal(bridge.asks.length, 2);
  assert.equal(bridge.asks[1].text, '三');
  assert.equal(bridge.asks.some((call) => call.text === '二'), false);
  bridge.complete(1, '三的回答');
  await flush();
  assert.equal(events.filter((event) => event.type === 'answer').length, 1);
  assert.equal(events.find((event) => event.type === 'answer').utteranceId, 'u3');
});

test('interrupt=false refuses while busy and a failed turn becomes an error rather than an answer', async () => {
  const {bridge, controller, events} = setup();
  controller.submit({utteranceId: 'u1', text: '问题'});
  await flush();
  assert.deepEqual(controller.submit({utteranceId: 'u2', text: '排队', interrupt: false}), {accepted: false, reason: 'busy'});
  bridge.complete(0, '', {kind: 'error', error: {message: 'model unavailable', code: 'SERVER'}});
  await flush();
  assert.equal(events.some((event) => event.type === 'answer'), false);
  assert.equal(events.find((event) => event.type === 'error').error.code, 'TURN_NOT_COMPLETED');
  controller.submit({utteranceId: 'u3', text: '再试一次'});
  await flush();
  assert.equal(bridge.asks.length, 2);
});

test('dispose cancels an active native turn and late completions are stale', async () => {
  const {bridge, controller, events} = setup({cancelResolves: false});
  controller.submit({utteranceId: 'u1', text: '在吗'});
  await flush();
  const disposing = controller.dispose();
  assert.deepEqual(bridge.cancels, ['voice-session']);
  bridge.complete(0, '迟到回答');
  await disposing;
  await flush();
  assert.equal(events.some((event) => event.type === 'answer'), false);
  assert.equal(controller.submit({utteranceId: 'u2', text: '结束之后'}).reason, 'closed');
});
