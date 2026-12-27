#!/usr/bin/env node
// Manual smoke test for the bundled Windows voice workers.
//
// This is intentionally NOT part of `pnpm test`: it loads the ~460 MB local
// models, synthesizes speech, and runs real SenseVoice ASR and KWS inference.
// It is a worker/protocol smoke, not a microphone, speaker, or listening test.
//
// Usage (from the repository or package root):
//   node packages/dsh-companion/test/manual/voice-worker-smoke.mjs
//   node test/manual/voice-worker-smoke.mjs
//
// The script expects the unpacked assets under ../../voice (see
// VOICE-ASSETS.md). It writes the synthesized WAV files to an OS temp directory
// and prints their paths; nothing is written into the repository.

import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = name => { const i=args.indexOf(name); return i<0?undefined:args[i+1] };
const voiceDir = arg('--engine-root') ? resolve(arg('--engine-root')) : resolve(here, '..', '..', 'voice');
const nativeDir = join(voiceDir, 'native');
const outDir = arg('--out-dir') ? resolve(arg('--out-dir')) : join(tmpdir(), 'vox-voice-worker-smoke-'+process.pid);

const TTS_TEXT = '你好，今天的天气很好，我们来测试语音识别。';
const WAKE_TEXT = '小紫小紫';

function fail(message) {
  throw new Error(message);
}

function requireAssets() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    fail(`these workers are Windows x64 only (current: ${process.platform}/${process.arch})`);
  }
  const required = [
    'native/xiaozitts.exe',
    'native/xiaoziears.exe',
    'native/onnxruntime.dll',
    'native/sherpa-onnx-c-api.dll',
    'silero_vad.onnx',
    'asr/model.int8.onnx',
    'asr/tokens.txt',
    'kws-wenetspeech/encoder.int8.onnx',
    'kws-wenetspeech/decoder.int8.onnx',
    'kws-wenetspeech/joiner.int8.onnx',
    'kws-wenetspeech/tokens.txt',
    'kws-wenetspeech/keywords.txt',
    'studio/reference.wav',
    'studio/reference.txt',
    'studio/profile.json',
    'studio/zipvoice/tokens.txt',
    'studio/zipvoice/encoder.int8.onnx',
    'studio/zipvoice/decoder.int8.onnx',
    'studio/zipvoice/vocos_24khz.onnx',
    'studio/zipvoice/lexicon.txt',
  ];
  const missing = required.filter((file) => !existsSync(join(voiceDir, file)));
  if (missing.length) fail(`missing voice assets under ${voiceDir}: ${missing.join(', ')}`);
}

/** One JSON-lines worker process. Events are consumed in order. */
class Worker {
  constructor(label, args) {
    this.label = label;
    this.child = spawn(join(nativeDir, label + '.exe'), args, {
      cwd: voiceDir,
      env: {SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,PATH:join(process.env.SystemRoot,'System32'),OMP_NUM_THREADS:'2'},
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.queue = [];
    this.waiters = [];
    this.stderr = '';
    this.exit = null;
    this.buffer = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => this.#onStdout(chunk));
    this.child.stderr.on('data', (chunk) => { this.stderr += chunk; });
    this.child.on('error', (error) => this.#onExit(null, error));
    this.child.on('close', (code, signal) => this.#onExit(code, signal));
  }

  #onStdout(chunk) {
    this.buffer += chunk;
    let newline;
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        this.stderr += `\n[non-JSON stdout] ${line}`;
        continue;
      }
      if (this.waiters.length) {
        const waiter = this.waiters.shift();
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      } else {
        this.queue.push(message);
      }
    }
  }

  #onExit(code, signal) {
    if (this.exit) return;
    this.exit = {code, signal};
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      const why = signal instanceof Error ? signal.message : `exit code ${code}`;
      waiter.reject(new Error(`${this.label} ended before the next event (${why})${this.stderr ? '\n' + this.stderr.trim() : ''}`));
    }
  }

  /** Next event, in order. Rejects on timeout or premature exit. */
  next(timeoutMs = 120000) {
    if (this.queue.length) return Promise.resolve(this.queue.shift());
    if (this.exit) {
      return Promise.reject(new Error(`${this.label} has already exited (code ${this.exit.code})${this.stderr ? '\n' + this.stderr.trim() : ''}`));
    }
    return new Promise((resolve, reject) => {
      const waiter = {resolve, reject, timer: null};
      waiter.timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error(`${this.label} produced no event for ${timeoutMs} ms`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  send(message) {
    this.child.stdin.write(JSON.stringify(message) + '\n', 'utf8');
  }

  /** Close stdin and wait for a clean exit; kill only if it will not stop. */
  async stop() {
    if (!this.exit) {
      this.child.stdin.end();
      await new Promise((resolve) => {
        const timer = setTimeout(() => { this.child.kill(); resolve(); }, 10000);
        this.child.once('close', () => { clearTimeout(timer); resolve(); });
      });
    }
    if (this.exit && this.exit.code !== 0) {
      fail(`${this.label} exited with code ${this.exit.code}${this.stderr ? '\n' + this.stderr.trim() : ''}`);
    }
  }
}

function expectReady(message, label) {
  if (message.t === 'error') fail(`${label} error: ${JSON.stringify(message)}`);
  if (message.t !== 'ready') fail(`${label} expected ready, got ${JSON.stringify(message)}`);
}

function pcmStats(pcm, sampleRate) {
  if (pcm.length === 0 || pcm.length % 2 !== 0) fail(`invalid PCM16 payload (${pcm.length} bytes)`);
  let sumSquares = 0;
  let peak = 0;
  for (let offset = 0; offset < pcm.length; offset += 2) {
    const sample = pcm.readInt16LE(offset);
    sumSquares += sample * sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  const samples = pcm.length / 2;
  return {samples, seconds: samples / sampleRate, rms: Math.sqrt(sumSquares / samples), peak};
}

function writeWav(file, pcm, sampleRate) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  writeFileSync(file, Buffer.concat([header, pcm]));
}

/**
 * 24 kHz PCM16 -> 16 kHz PCM16 with a simple fractional window average.
 * The old smoke used Python audioop.ratecv; this keeps the manual test on
 * Node built-ins only. Input/output stay little-endian signed 16-bit.
 */
function resample24kTo16k(pcm) {
  const inputSamples = pcm.length / 2;
  const outputSamples = Math.floor(inputSamples * 16000 / 24000);
  const out = Buffer.alloc(outputSamples * 2);
  const step = 24000 / 16000; // 1.5 input samples per output sample
  for (let i = 0; i < outputSamples; i++) {
    const start = i * step;
    const end = start + step;
    let weighted = 0;
    let weights = 0;
    for (let j = Math.floor(start); j < Math.ceil(end) && j < inputSamples; j++) {
      const weight = Math.min(end, j + 1) - Math.max(start, j);
      if (weight > 0) {
        weighted += pcm.readInt16LE(j * 2) * weight;
        weights += weight;
      }
    }
    const value = weights > 0 ? Math.round(weighted / weights) : 0;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, value)), i * 2);
  }
  return out;
}

/** Build the 16 kHz stream the ears workers expect: leading/trailing silence + 1024-byte frames. */
function packetizeForEars(pcm24k) {
  const speech16k = resample24kTo16k(pcm24k);
  const leading = Buffer.alloc(16384); // 16 frames of pre-roll silence
  const trailing = Buffer.alloc(96000); // ~0.94 s of trailing silence for endpointing
  let stream = Buffer.concat([leading, speech16k, trailing]);
  const remainder = stream.length % 1024;
  if (remainder) stream = Buffer.concat([stream, Buffer.alloc(1024 - remainder)]);
  const packets = [];
  for (let offset = 0; offset < stream.length; offset += 1024) {
    packets.push(stream.subarray(offset, offset + 1024));
  }
  return {speech16k, packets};
}

async function synthesize(text, tag) {
  const transcript = readFileSync(join(voiceDir, 'studio', 'reference.txt'), 'utf8').trim();
  const profile = readFileSync(join(voiceDir, 'studio', 'profile.json'), 'utf8').trim();
  const worker = new Worker('xiaozitts', ['studio/zipvoice', 'studio/reference.wav', transcript, profile]);
  const chunks = [];
  let done = null;
  try {
    expectReady(await worker.next(120000), 'xiaozitts');
    worker.send({t: 'say', turn: 1, piece: 1, text});
    for (;;) {
      const message = await worker.next(180000);
      if (message.t === 'pcm') {
        chunks.push(Buffer.from(message.pcm, 'base64'));
      } else if (message.t === 'done') {
        done = message;
        break;
      } else if (message.t === 'error') {
        fail(`xiaozitts error event: ${JSON.stringify(message)}`);
      } else {
        fail(`xiaozitts unexpected event: ${JSON.stringify(message)}`);
      }
    }
    if (done.aborted) fail('xiaozitts reported an aborted turn');
  } finally {
    await worker.stop();
  }
  const pcm = Buffer.concat(chunks);
  const stats = pcmStats(pcm, 24000);
  if (pcm.length <= 12000) fail(`TTS PCM too short for "${tag}": ${pcm.length} bytes`);
  if (stats.rms <= 50) fail(`TTS PCM too quiet for "${tag}": rms ${stats.rms.toFixed(1)}`);
  const wav = join(outDir, `${tag}.wav`);
  writeWav(wav, pcm, 24000);
  console.log(`[tts] "${text}" -> pcm=${pcm.length} bytes, ${stats.seconds.toFixed(2)} s, rms=${stats.rms.toFixed(1)}, peak=${stats.peak}, wav=${wav}`);
  return pcm;
}

async function recognize(pcm24k, wav16k) {
  const worker = new Worker('xiaoziears', ['sense', 'asr', 'silero_vad.onnx']);
  const {speech16k, packets} = packetizeForEars(pcm24k);
  writeWav(wav16k, speech16k, 16000);
  const events = [];
  let final = null;
  try {
    expectReady(await worker.next(120000), 'xiaoziears sense');
    for (const packet of packets) {
      worker.send({t: 'audio', pcm: packet.toString('base64')});
    }
    for (;;) {
      const message = await worker.next(180000);
      events.push(message);
      if (message.t === 'final') {
        final = message;
        break;
      }
      if (message.t === 'error') fail(`xiaoziears sense error event: ${JSON.stringify(message)}`);
    }
  } finally {
    await worker.stop();
  }
  const text = final.text ?? '';
  const visible = events.filter((event) => event.t !== 'frame');
  console.log(`[asr] events=${JSON.stringify(visible)}`);
  console.log(`[asr] final text="${text}"`);
  const normalized = text.replace(/[\s，。！？、,.!?]/g, '');
  if (!normalized.includes('天气') || !normalized.includes('语音识别')) {
    fail(`ASR text does not look like the spoken sentence: "${text}"`);
  }
  return text;
}

async function wake(pcm24k, wav16k) {
  const worker = new Worker('xiaoziears', ['wake', 'kws-wenetspeech']);
  const {speech16k, packets} = packetizeForEars(pcm24k);
  writeWav(wav16k, speech16k, 16000);
  const events = [];
  try {
    expectReady(await worker.next(120000), 'xiaoziears wake');
    for (const packet of packets) {
      worker.send({t: 'audio', pcm: packet.toString('base64')});
    }
    for (;;) {
      const message = await worker.next(180000);
      events.push(message);
      if (message.t === 'wake') break;
      if (message.t === 'error') fail(`xiaoziears wake error event: ${JSON.stringify(message)}`);
    }
  } finally {
    await worker.stop();
  }
  console.log(`[wake] events=${JSON.stringify(events)}`);
  return events.find((event) => event.t === 'wake');
}

async function main() {
  requireAssets();
  mkdirSync(outDir, {recursive: true});
  console.log(`[setup] voiceDir=${voiceDir}`);
  console.log(`[setup] artifacts=${outDir}`);
  const spoken = await synthesize(TTS_TEXT, 'speech');
  const asrText = await recognize(spoken, join(outDir, 'speech-16k.wav'));
  const wakePhrase = await synthesize(WAKE_TEXT, 'wake');
  const wakeEvent = await wake(wakePhrase, join(outDir, 'wake-16k.wav'));
  console.log(`[result] PASS tts pcm non-zero; sense ASR="${asrText}"; wake=${JSON.stringify(wakeEvent)}`);
}

main().catch((error) => {
  console.error(`[result] FAIL ${error && error.stack ? error.stack : error}`);
  process.exitCode = 1;
});
