import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { readPcmWave } from '../lib/lesson-audio.mjs';
import {
  maximumSpeechFrames, measureSpeechRecording, speechFrameBytes, speechFrameFeatures, summarizeSpeechFrames,
} from '../lib/speech-observations.mjs';

const sampleRate = 16000;
const bytesPerMs = 32;
const quiet = ms => Buffer.alloc(ms * bytesPerMs);
const samples = (ms, readSample) => {
  const buffer = quiet(ms);
  for (let index = 0; index < buffer.length / 2; index++) {
    const value = Math.max(-32768, Math.min(32767, Math.round(readSample(index))));
    buffer.writeInt16LE(value, index * 2);
  }
  return buffer;
};

function speaking(ms, amplitude = 2000, hz = 145) {
  return samples(ms, index => {
    const phase = 2 * Math.PI * hz * index / sampleRate;
    const envelope = 0.55 + (Math.floor(index / 320) % 9) * 0.055;
    return amplitude * envelope * (0.86 * Math.sin(phase) + 0.24 * Math.sin(2 * phase + 0.2));
  });
}

function noise(ms, amplitude, decay = 0) {
  let state = 421;
  let filtered = 0;
  return samples(ms, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    filtered = decay * filtered + amplitude * (1 - decay) * (state / 2 ** 31 - 1);
    return filtered;
  });
}

function addNoise(buffer, ambient) {
  const mixed = Buffer.alloc(buffer.length);
  for (let offset = 0; offset < buffer.length; offset += 2) {
    mixed.writeInt16LE(buffer.readInt16LE(offset) + ambient.readInt16LE(offset), offset);
  }
  return mixed;
}

function asStreamFrames(buffer) {
  const features = [];
  let pending = Buffer.alloc(0);
  const chunks = [82, 16800, 346, 934, 4012, 772, 640];
  let offset = 0;
  for (let index = 0; offset < buffer.length; index++) {
    const next = Math.min(buffer.length, offset + chunks[index % chunks.length]);
    const available = Buffer.concat([pending, buffer.subarray(offset, next)]);
    offset = next;
    let start = 0;
    for (; start + speechFrameBytes <= available.length; start += speechFrameBytes) {
      features.push(speechFrameFeatures(available.subarray(start, start + speechFrameBytes)));
    }
    pending = available.subarray(start);
  }
  if (pending.length) features.push(speechFrameFeatures(pending));
  return features;
}

test('полные и неполные PCM-рамки сохраняют точную арифметику RMS и roughness', () => {
  assert.equal(speechFrameBytes, 640);
  assert.equal(maximumSpeechFrames, 15000);
  const pcm = speaking(20);
  pcm.writeInt16LE(-32768, 0);
  pcm.writeInt16LE(32767, 2);
  for (const packet of [pcm, pcm.subarray(0, 174), pcm.subarray(0, 2), samples(20, () => -900)]) {
    const input = Array.from({ length: packet.length / 2 }, (_, index) => packet.readInt16LE(index * 2));
    const mean = input.reduce((sum, value) => sum + value, 0) / input.length;
    const squareMean = input.reduce((sum, value) => sum + value ** 2, 0) / input.length;
    const variance = Math.max(0, squareMean - mean ** 2);
    const roughness = input.slice(1).reduce((sum, value, index) => sum + (value - input[index]) ** 2, 0) /
      input.length / Math.max(variance, 1);
    const feature = speechFrameFeatures(packet);
    assert.equal(feature.rms, Math.sqrt(variance));
    assert.equal(feature.roughness, roughness);
    assert.equal(feature.clippedSamples, input.filter(value => Math.abs(value) >= 32760).length);
    assert.equal(feature.sampleCount, input.length);
  }
  for (const invalid of [Buffer.alloc(0), Buffer.alloc(3), Buffer.alloc(642), new Uint8Array(640), null]) {
    assert.equal(speechFrameFeatures(invalid), undefined);
  }
});

test('устойчивые края, порог 400 мс и одиночные щелчки дают ожидаемые акустические замеры', () => {
  const click = samples(20, index => index % 8 ? 0 : 12500);
  const first = speaking(500);
  const second = speaking(660, 2000, 195);
  const third = speaking(400, 1800, 170);
  const recording = Buffer.concat([
    quiet(180), click, quiet(620), first, quiet(380), second,
    quiet(200), click, quiet(180), third, quiet(600), click, quiet(220),
  ]);
  assert.deepEqual(measureSpeechRecording(recording), {
    durationMs: 2340, pauseCount: 1, pauseMs: 400, longestPauseMs: 400,
  });
});

test('граница 400 мс проверяется на каждом 5-мс делении 20-мс рамки', () => {
  for (const offset of [0, 5, 10, 15]) {
    for (const pause of [390, 400, 410]) {
      const recording = Buffer.concat([quiet(600 + offset), speaking(540), quiet(pause), speaking(620, 1500, 185), quiet(600)]);
      const summary = measureSpeechRecording(recording);
      assert.equal(summary.pauseCount, Number(pause >= 400), 'смещение ' + offset + ', пауза ' + pause);
      assert.equal(summary.pauseMs, pause >= 400 ? pause : 0);
    }
  }
});

test('длительный тихий разрыв считается паузой только между двумя устойчивыми участками', () => {
  const first = speaking(540);
  const second = speaking(620, 1500, 185);
  const gap = quiet(61000);
  const later = Buffer.concat([first, gap, second, quiet(800)]);
  assert.deepEqual(measureSpeechRecording(later), {
    durationMs: 62160, pauseCount: 1, pauseMs: 61000, longestPauseMs: 61000,
  });
  const fragment = Buffer.concat([first, gap, second.subarray(0, 2 * speechFrameBytes)]);
  assert.deepEqual(measureSpeechRecording(fragment), {
    durationMs: 540, pauseCount: 0, pauseMs: 0, longestPauseMs: 0,
  });
});

test('замеры одинаковы для тихой и громкой речи и сохраняются при слабом фоновом шуме', () => {
  const expected = { durationMs: 1580, pauseCount: 1, pauseMs: 420, longestPauseMs: 420 };
  for (const amplitude of [480, 2000, 11500]) {
    const clip = Buffer.concat([
      quiet(600), speaking(500, amplitude), quiet(420), speaking(660, amplitude, 195), quiet(600),
    ]);
    assert.deepEqual(measureSpeechRecording(clip), expected);
    assert.deepEqual(measureSpeechRecording(addNoise(clip, noise(2780, 145))), expected);
  }
});

test('тишина, стационарный фон, гул, шумовой разрыв и перегрузка не дают замеров', () => {
  const cases = [
    quiet(2300),
    noise(3200, 1500),
    Buffer.concat([quiet(580), noise(800, 2300, 0.85), quiet(440), noise(680, 2300, 0.85)]),
    samples(2200, index => 1500 * Math.sin(2 * Math.PI * 167 * index / sampleRate)),
    Buffer.concat([samples(1000, index => 1500 * Math.sin(2 * Math.PI * 167 * index / sampleRate)),
      quiet(440), speaking(660, 2000, 195)]),
    Buffer.concat([speaking(500), noise(480, 1100), speaking(660, 2000, 195)]),
    Buffer.concat([speaking(500, 70000), quiet(420), speaking(660, 60000, 195)]),
    Buffer.concat([speaking(500), samples(480, () => 32767), speaking(660, 2000, 195)]),
  ];
  for (const clip of cases) assert.equal(measureSpeechRecording(clip), undefined);
});

test('файл и произвольно нарезанный поток дают один результат по полным рамкам', () => {
  const clip = Buffer.concat([
    quiet(460), speaking(700), quiet(520), speaking(480, 2000, 170), quiet(810), speaking(300), quiet(500),
  ]);
  const finalShortFrame = speaking(13);
  const recorded = Buffer.concat([clip, finalShortFrame]);
  const expected = { durationMs: 2800, pauseCount: 2, pauseMs: 1330, longestPauseMs: 810 };
  assert.deepEqual(measureSpeechRecording(recorded), expected);
  assert.deepEqual(summarizeSpeechFrames(asStreamFrames(recorded)), expected);
  assert.equal(measureSpeechRecording(Buffer.alloc(maximumSpeechFrames * speechFrameBytes + 2)), undefined);
  assert.equal(summarizeSpeechFrames(Array(maximumSpeechFrames + 1)), undefined);
  assert.equal(summarizeSpeechFrames(Array(8)), undefined);
  assert.equal(summarizeSpeechFrames([speechFrameFeatures(finalShortFrame), speechFrameFeatures(speaking(20))]), undefined);
});

test('пауза и добавленные тихие края измеряются на живой фразе Lux', () => {
  const wave = readFileSync(join(import.meta.dirname, '..', 'public', 'audio', 'phonetics-chocolate-question.wav'));
  const speech = readPcmWave(wave);
  const baseline = measureSpeechRecording(speech);
  assert.deepEqual(baseline, { durationMs: 1220, pauseCount: 0, pauseMs: 0, longestPauseMs: 0 });
  const padded = Buffer.concat([quiet(400), speech, quiet(400)]);
  assert.deepEqual(measureSpeechRecording(padded), baseline);
  const cut = 1180 * bytesPerMs;
  const withPause = Buffer.concat([speech.subarray(0, cut), quiet(640), speech.subarray(cut)]);
  assert.deepEqual(measureSpeechRecording(withPause), {
    durationMs: 1860, pauseCount: 1, pauseMs: 780, longestPauseMs: 780,
  });
});
