import assert from 'node:assert/strict';
import test from 'node:test';
import { measurePitchDirection } from '../lib/phonetics-pitch.mjs';

const sampleRate = 16000;

function synth(segments, { amplitude = 0.30, noise = 0, duration = 420, harmonic = 0.42 } = {}) {
  const result = Buffer.alloc(duration * sampleRate / 1000 * 2);
  let seed = 0x651e8b79;
  for (let i = 0; i < result.length / 2; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const raw = noise * (seed / 0x80000000 - 1);
    result.writeInt16LE(Math.round(32767 * raw), i * 2);
  }
  for (const [from, to, startHz, endHz = startHz] of segments) {
    const start = sampleRate * from / 1000;
    const end = sampleRate * to / 1000;
    let phase = 0.2;
    for (let i = start; i < end; i++) {
      const progress = (i - start) / (end - start);
      phase += 2 * Math.PI * (startHz + (endHz - startHz) * progress) / sampleRate;
      const shape = Math.sin(phase) + harmonic * Math.sin(2 * phase + 0.17) + 0.17 * Math.cos(3 * phase);
      const onset = Math.min(1, (i - start) / 32);
      const offset = Math.min(1, (end - i) / 32);
      const mixed = onset * offset * (amplitude * shape / 1.65) + result.readInt16LE(i * 2) / 32767;
      result.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(mixed, 1))), i * 2);
    }
  }
  return result;
}

const referenceWindows = [[65, 135], [235, 305]];
const targetWindows = [[71, 106], [253, 288]];

test('сравнивает направление в выровненных ядрах независимо от регистра и громкости', () => {
  const high = synth([[50, 150, 200], [220, 320, 272]]);
  const low = synth([[55, 120, 87], [232, 300, 118]], { amplitude: 0.016, noise: 0.001 });
  assert.deepEqual(measurePitchDirection(high, referenceWindows), { status: 'measured', direction: 'rise' });
  assert.deepEqual(measurePitchDirection(low, targetWindows), { status: 'measured', direction: 'rise' });
  const strong = synth([[55, 120, 316], [232, 300, 392]], { amplitude: 0.78 });
  assert.deepEqual(measurePitchDirection(strong, targetWindows), { status: 'measured', direction: 'rise' });
});

test('возвращает измеримое противоположное направление без общего балла', () => {
  const reference = synth([[50, 150, 128], [220, 320, 91]]);
  const target = synth([[55, 120, 180], [232, 300, 240]]);
  assert.deepEqual(measurePitchDirection(target, targetWindows), { status: 'measured', direction: 'rise' });
  assert.deepEqual(measurePitchDirection(reference, referenceWindows), { status: 'measured', direction: 'fall' });
});

test('быстрое изменение F0 и умеренный шум не стирают направление между ядрами', () => {
  const falling = synth([[50, 150, 240, 304], [220, 320, 180, 155]], { amplitude: 0.44, noise: 0.069 });
  assert.deepEqual(measurePitchDirection(falling, referenceWindows), { status: 'measured', direction: 'fall' });
  const rising = synth([[50, 150, 118, 125], [220, 320, 119, 181]], { amplitude: 0.37, noise: 0.045 });
  assert.deepEqual(measurePitchDirection(rising, referenceWindows), { status: 'measured', direction: 'rise' });
});

test('плоский контур, ступень октавы, шум и тишина не дают направления', () => {
  const flat = synth([[50, 150, 125], [220, 320, 129]], { noise: 0.008 });
  assert.deepEqual(measurePitchDirection(flat, referenceWindows), { status: 'unclear', reason: 'flat' });
  const octave = synth([[50, 150, 110], [220, 320, 220]]);
  assert.deepEqual(measurePitchDirection(octave, referenceWindows), { status: 'unclear', reason: 'octave-jump' });
  const noise = synth([], { noise: 0.35 });
  assert.deepEqual(measurePitchDirection(noise, referenceWindows), { status: 'unclear', reason: 'insufficient-voicing' });
  const oneNucleus = synth([[220, 325, 142]]);
  assert.deepEqual(measurePitchDirection(oneNucleus, referenceWindows), { status: 'unclear', reason: 'insufficient-voicing' });
});

test('выдерживает краткий выброс высоты и отказывается при двух устойчивых кластерах', () => {
  const windows = [[40, 200], [255, 340]];
  const blip = synth([[25, 98, 110], [98, 110, 220], [110, 213, 110], [235, 350, 150]]);
  assert.deepEqual(measurePitchDirection(blip, windows), { status: 'measured', direction: 'rise' });
  const split = synth([[25, 120, 110], [120, 213, 220], [235, 350, 150]]);
  assert.deepEqual(measurePitchDirection(split, windows), { status: 'unclear', reason: 'unstable-pitch' });
});

test('отбрасывает клиппинг, неверный PCM и недопустимые границы окон', () => {
  const audio = synth([[50, 150, 220], [220, 320, 160]]);
  for (const windows of [[[65, 85], [240, 300]], [[90, 150], [110, 150]], [[50, 120], [240, 500]], [[-10, 25], [250, 300]]]) {
    assert.deepEqual(measurePitchDirection(audio, windows), { status: 'unclear', reason: 'invalid-windows' });
  }
  for (const invalid of [null, new Uint8Array(3000), Buffer.alloc(3333)]) {
    assert.deepEqual(measurePitchDirection(invalid, referenceWindows), { status: 'unclear', reason: 'invalid-audio' });
  }
  assert.deepEqual(measurePitchDirection(Buffer.alloc(8 * sampleRate * 2 + 2), referenceWindows),
    { status: 'unclear', reason: 'too-long' });
  for (let offset = 60 * 32; offset < 140 * 32; offset += 4) audio.writeInt16LE(32767, offset);
  assert.deepEqual(measurePitchDirection(audio, referenceWindows), { status: 'unclear', reason: 'clipped' });
});
