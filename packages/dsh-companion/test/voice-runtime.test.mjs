import test from 'node:test';
import assert from 'node:assert/strict';
import {mountVoiceRuntime} from '../src/voice-runtime.js';

test('a duplicate voice route skips pet startup and leaves a safe disposer', () => {
  const events = [];
  const dispose = mountVoiceRuntime({}, {}, {
    startHost() { throw Error('duplicate route'); },
    startPet() { events.push('pet'); },
    warn(message) { events.push(message); },
  });
  dispose();
  assert.equal(events.length, 1);
  assert.match(events[0], /voice host not started/);
});

test('failed pet startup keeps ordinary voice available and refuses leased views', () => {
  let admit, warnings = 0, closed = 0;
  const dispose = mountVoiceRuntime({}, {}, {
    startHost(ctx, options) {
      admit = options.admitVoice;
      return {dispose() { closed++; }};
    },
    startPet() { throw Error('pet unavailable'); },
    warn() { warnings++; },
  });
  assert.equal(warnings, 1);
  assert.equal(admit({}), true);
  assert.equal(admit({viewLease: 'stale'}), false);
  assert.equal(closed, 0);
  dispose();
  assert.equal(closed, 1);
});

test('pet lease is detached before voice shutdown even if pet disposal fails', () => {
  let admit;
  const events = [];
  const dispose = mountVoiceRuntime({}, {}, {
    startHost(ctx, options) {
      admit = options.admitVoice;
      return {
        detachViewLease: lease => events.push(lease),
        dispose() { events.push('host'); },
      };
    },
    startPet(ctx, {detachVoice}) {
      return {
        admitVoice: message => message.viewLease === 'active',
        dispose() { detachVoice('active'); throw Error('pet cleanup'); },
      };
    },
  });
  assert.equal(admit({viewLease: 'active'}), true);
  assert.equal(admit({}), false);
  assert.throws(dispose, /pet cleanup/);
  dispose();
  assert.deepEqual(events, ['active', 'host']);
});
