import assert from 'node:assert/strict';
import test from 'node:test';
import { openSenseiStreamCapture, supportsSenseiStreamCapture } from '../public/sensei-stream-capture.js';
import { SenseiPcmEncoder } from '../public/sensei-stream-worklet.js';

const decode = bytes => {
  const view = new DataView(bytes);
  return Array.from({ length: bytes.byteLength / 2 }, (_, index) => view.getInt16(index * 2, true));
};

test('кодировщик выдаёт PCM16 LE, сводит каналы и ограничивает амплитуду', () => {
  const chunks = [];
  const encoder = new SenseiPcmEncoder(16000, bytes => chunks.push(bytes));
  encoder.push([Float32Array.from([-2, 0.75, 0, 0.75, 2]), Float32Array.from([-2, 0.25, 0, -0.75, 2])]);
  assert.equal(chunks.length, 0);
  encoder.flush();
  assert.deepEqual(decode(chunks[0]), [-32768, 16384, 0, 0, 32767]);
  encoder.flush();
  assert.equal(chunks.length, 1);
});

test('фаза и длительность 44,1/48 кГц сохраняются независимо от размера аудиокванта', () => {
  for (const rate of [44100, 48000]) {
    const input = Float32Array.from({ length: rate + 213 }, (_, index) => Math.sin(2 * Math.PI * 750 * index / rate));
    const encode = size => {
      const blocks = [];
      const encoder = new SenseiPcmEncoder(rate, bytes => blocks.push(bytes));
      for (let start = 0; start < input.length; start += size) encoder.push([input.subarray(start, start + size)]);
      encoder.flush();
      return blocks;
    };
    const blocks = encode(128);
    assert.deepEqual(blocks, encode(379));
    assert.deepEqual(blocks.slice(0, -1).map(bytes => bytes.byteLength), [8000, 8000, 8000, 8000]);
    assert.equal(blocks.reduce((sum, block) => sum + block.byteLength / 2, 0), Math.round(input.length * 16000 / rate));
    const samples = decode(blocks[0]);
    // Compensate for the input sample centre when comparing the resampled tone.
    const expected = samples.map((_, index) => Math.sin(2 * Math.PI * 750 * ((index + 0.5) / 16000 - 0.5 / rate)));
    const meanError = samples.reduce((sum, sample, index) => sum + Math.abs(sample / 32768 - expected[index]), 0) / samples.length;
    assert.ok(meanError < 0.008, rate + ' Hz, mean error ' + meanError);
  }
});

function browser(t, options = {}) {
  const calls = { trackStops: 0, workletUrls: [], contexts: [], sourceOptions: [], posted: [] };
  const track = Object.assign(new EventTarget(), {
    readyState: 'live',
    stop() {
      this.readyState = 'ended';
      calls.trackStops += 1;
    },
  });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const graphNode = () => ({
    connect(destination) { this.connected = destination; },
    disconnect() { this.connected = undefined; this.disconnected = true; },
  });
  class FakeContext {
    constructor(config) {
      this.sampleRate = config?.sampleRate ?? 48000;
      this.state = 'suspended';
      this.destination = {};
      this.audioWorklet = {
        addModule: async url => {
          calls.workletUrls.push(url);
          await options.module;
        },
      };
      calls.contexts.push(this);
    }

    async resume() { this.state = 'running'; }

    async close() { this.state = 'closed'; }

    createMediaStreamSource() {
      if (options.refusePreferredSource && this.sampleRate === 16000) throw new DOMException('rate', 'NotSupportedError');
      this.source = graphNode();
      return this.source;
    }

    createGain() {
      this.mute = { ...graphNode(), gain: { value: 1 } };
      return this.mute;
    }
  }
  class FakeWorklet extends EventTarget {
    constructor(context, name) {
      super();
      Object.assign(this, graphNode(), { name });
      this.port = {
        postMessage(message) { calls.posted.push(message); },
        close() { this.closed = true; },
      };
      calls.worklet = this;
    }
  }
  const replacements = {
    AudioContext: FakeContext,
    AudioWorkletNode: FakeWorklet,
    navigator: {
      mediaDevices: {
        async getUserMedia(constraints) {
          calls.sourceOptions.push(constraints);
          await options.permission;
          return stream;
        },
      },
    },
  };
  for (const [key, value] of Object.entries(replacements)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  return { calls, track };
}

test('stop выключает микрофон сразу, передаёт хвост один раз и освобождает граф', async t => {
  const { calls } = browser(t, { refusePreferredSource: true });
  assert.equal(supportsSenseiStreamCapture(), true);
  const chunks = [];
  const errors = [];
  const recording = await openSenseiStreamCapture({ onChunk: chunk => chunks.push(chunk), onError: error => errors.push(error) });
  assert.deepEqual(calls.sourceOptions, [{ audio: { channelCount: { ideal: 1 }, echoCancellation: true }, video: false }]);
  assert.deepEqual(calls.workletUrls, ['/sensei-stream-worklet.js']);
  const [preferred, active] = calls.contexts;
  assert.equal(preferred.state, 'closed');
  assert.equal(active.sampleRate, 48000);
  assert.equal(active.mute.gain.value, 0);
  assert.equal(active.mute.connected, active.destination);
  const { port } = calls.worklet;
  port.onmessage({ data: { type: 'chunk', bytes: new ArrayBuffer(8000) } });

  const finishing = recording.stop();
  assert.equal(recording.stop(), finishing);
  assert.equal(calls.trackStops, 1);
  assert.equal(active.source.disconnected, true);
  assert.deepEqual(calls.posted, [{ type: 'flush' }]);
  port.onmessage({ data: { type: 'chunk', bytes: new ArrayBuffer(34) } });
  port.onmessage({ data: { type: 'flushed' } });
  await finishing;
  assert.deepEqual(chunks.map(chunk => chunk.byteLength), [8000, 34]);
  assert.deepEqual(errors, []);
  assert.equal(port.onmessage, null);
  assert.equal(port.closed, true);
  assert.equal(active.state, 'closed');
  recording.close();
  assert.equal(calls.trackStops, 1);
});

test('отмена пока открывается разрешение сразу завершает запрос и гасит поздний трек', async t => {
  let allow;
  const permission = new Promise(resolve => { allow = resolve; });
  const { calls } = browser(t, { permission });
  const controller = new AbortController();
  const ready = openSenseiStreamCapture({
    signal: controller.signal,
    onChunk: () => assert.fail('отменённая запись передала звук'),
  });
  controller.abort();
  await assert.rejects(ready, { name: 'AbortError' });
  assert.equal(calls.contexts[0].state, 'closed');
  allow();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.trackStops, 1);
  assert.equal(calls.worklet, undefined);
});

test('отмена во время сброса гасит граф и не передаёт ещё не полученный хвост', async t => {
  const { calls } = browser(t);
  const controller = new AbortController();
  const recording = await openSenseiStreamCapture({
    signal: controller.signal,
    onChunk: () => assert.fail('отменённая запись передала хвост'),
  });
  const pending = recording.stop();
  const receive = calls.worklet.port.onmessage;
  controller.abort();
  receive({ data: { type: 'chunk', bytes: new ArrayBuffer(12) } });
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls.trackStops, 1);
  assert.equal(calls.worklet.port.onmessage, null);
  assert.equal(calls.contexts[0].state, 'closed');
});

test('ошибка worklet закрывает запись и сообщает о сбое один раз', async t => {
  const { calls } = browser(t);
  const errors = [];
  await openSenseiStreamCapture({ onChunk: () => {}, onError: error => errors.push(error) });
  calls.worklet.dispatchEvent(new Event('processorerror'));
  calls.worklet.dispatchEvent(new Event('processorerror'));
  assert.equal(errors.length, 1);
  assert.equal(calls.trackStops, 1);
  assert.equal(calls.contexts[0].state, 'closed');
  assert.equal(calls.posted.length, 0);
});
