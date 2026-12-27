import test from 'node:test';
import assert from 'node:assert/strict';

test('both voice entry points expose the same shared policies and journal factories', async () => {
  for (const name of [
    'history-v1', 'journal-availability', 'pending-intent', 'provider-settings',
    'safe-journal', 'text-budget', 'wire-contract', 'work-intent',
  ]) {
    const shared = await import('../voice/' + name + '.mjs');
    const mac = await import('../macos/voice/' + name + '.mjs');
    assert.deepEqual(Object.keys(mac), Object.keys(shared), name);
    for (const key of Object.keys(shared)) assert.equal(mac[key], shared[key], name + '.' + key);
  }
});

test('renderer sources agree with the runtime PCM contract on each platform', async () => {
  for (const platform of ['windows', 'macos']) {
    const renderer = await import('../../../platforms/' + platform + '/arch/plugin/voice/wire-contract.mjs');
    const runtime = platform === 'macos'
      ? await import('../macos/voice/wire-contract.mjs')
      : await import('../voice/wire-contract.mjs');
    assert.deepEqual(runtime.wire, renderer.wire);
    for (const playbackId of [null, 42]) {
      const size = playbackId === null ? runtime.wire.legacyHeaderBytes : runtime.wire.headerBytes;
      const expected = Buffer.alloc(size);
      const actual = Buffer.alloc(size);
      renderer.writePcmHeader(expected, 123, playbackId);
      runtime.writePcmHeader(actual, 123, playbackId);
      assert.deepEqual(actual, expected);
    }
  }
});
