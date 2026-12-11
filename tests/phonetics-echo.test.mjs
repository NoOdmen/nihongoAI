import assert from 'node:assert/strict';
import test from 'node:test';
import { hasAnyReferenceEcho, hasReferenceEcho } from '../lib/phonetics-echo.mjs';

const rate = 16000;

function speakingPattern(separate = false) {
  const values = new Float64Array(0.94 * rate);
  const segments = [
    { start: 0.04, end: 0.25, pitch: 154, overtone: 2, shape: 11 },
    { start: 0.29, end: 0.48, pitch: 129, overtone: 4, shape: 14 },
    { start: 0.56, end: 0.78, pitch: 148, overtone: 6, shape: 7 },
    { start: 0.79, end: 0.91, pitch: 113, overtone: 3, shape: 19 },
  ];
  for (const { start, end, pitch, overtone, shape } of segments) {
    let phase = separate ? shape * 0.41 : shape * 0.12;
    for (let i = Math.round(start * rate); i < Math.round(end * rate); i++) {
      const time = i / rate - start;
      const progress = time / (end - start);
      phase += 2 * Math.PI * (pitch + (separate ? 4.2 + progress * 9.1 : progress * 14.8) +
        7.3 * Math.sin(2 * Math.PI * time * shape)) / rate;
      const envelope = Math.sin(Math.PI * progress) ** 0.65 * (0.79 + 0.13 * Math.cos(2 * Math.PI * time * shape));
      values[i] = envelope * (0.28 * Math.sin(phase) + 0.12 * Math.sin(overtone * phase) +
        0.10 * Math.cos((overtone + 1) * phase + progress * 8));
    }
  }
  return values;
}

function pcm(values) {
  const samples = Buffer.alloc(values.length * 2);
  for (let i = 0; i < values.length; i++) {
    samples.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, values[i]))), i * 2);
  }
  return samples;
}

function capture(reference, { delay, echoGain, ownGain = 0, separateVoice = speakingPattern(true), filtered = true }) {
  const values = new Float64Array(delay + reference.length + 380);
  const delayedPath = 67;
  for (let i = 0; i < reference.length + delayedPath; i++) {
    const direct = reference[i] ?? 0;
    const reflected = reference[i - delayedPath] ?? 0;
    const colored = filtered
      ? 0.66 * direct + 0.21 * (reference[i - 2] ?? 0) + 0.13 * (reference[i - 6] ?? 0) + 0.12 * reflected
      : direct;
    values[delay + i] = echoGain * colored + ownGain * (separateVoice[i] ?? 0);
  }
  return pcm(values);
}

test('находит копию проигрывания при задержке, тихом уровне, фильтрации и смене полярности', () => {
  const reference = speakingPattern();
  const clips = [
    { delay: 0, echoGain: 0.8, filtered: false },
    { delay: 15339, echoGain: 0.25 },
    { delay: 5 * rate + 7, echoGain: 0.07 },
    { delay: 3597, echoGain: -0.5 },
  ];
  for (const options of clips) {
    assert.equal(hasReferenceEcho(capture(reference, options), pcm(reference)), true, JSON.stringify(options));
  }
});

test('ловит доминирующий повтор, а слабая утечка под собственным голосом не мешает измерению', () => {
  const reference = speakingPattern();
  const source = pcm(reference);
  const dominant = capture(reference, { delay: 2911, echoGain: 0.83, ownGain: 0.28 });
  const leakage = capture(reference, { delay: 2911, echoGain: 0.12, ownGain: 0.8 });
  assert.equal(hasReferenceEcho(dominant, source), true);
  assert.equal(hasReferenceEcho(leakage, source), false);
  assert.equal(hasAnyReferenceEcho(dominant, [pcm(speakingPattern(true)), source]), true);
  assert.equal(hasAnyReferenceEcho(dominant, []), false);
  const mostlyOwn = Buffer.concat([capture(reference, { delay: 2101, echoGain: 0.52 }), pcm(speakingPattern(true))]);
  assert.equal(hasReferenceEcho(mostlyOwn, source), false);
});

test('короткие звуки по краям смычки подтверждают один сдвиг с более короткими окнами', () => {
  function shortWord(separate) {
    const speech = speakingPattern(separate);
    const values = new Float64Array(0.52 * rate);
    values.set(speech.subarray(0.075 * rate, 0.205 * rate), 0.03 * rate);
    values.set(speech.subarray(0.325 * rate, 0.455 * rate), 0.32 * rate);
    return values;
  }
  const reference = shortWord(false);
  const separateVoice = shortWord(true);
  const delay = 5927;
  const source = pcm(reference);
  assert.equal(hasReferenceEcho(capture(reference, { delay, echoGain: 0.24 }), source), true);
  assert.equal(hasReferenceEcho(capture(reference, { delay, echoGain: 0.07, ownGain: 0.8, separateVoice }), source), false);
  assert.equal(hasReferenceEcho(pcm(separateVoice), source), false);
});

test('два очень коротких ядра с разной громкостью подтверждают один сдвиг', () => {
  function compactWord(separate) {
    const speech = speakingPattern(separate);
    const values = new Float64Array(0.58 * rate);
    values.set(speech.subarray(0.11 * rate, 0.19 * rate), 0.14 * rate);
    const softer = speech.subarray(0.65 * rate, 0.72 * rate).map(sample => sample * 0.55);
    values.set(softer, 0.39 * rate);
    return values;
  }

  const reference = compactWord(false);
  const separateVoice = compactWord(true);
  const source = pcm(reference);
  const delay = 4321;
  assert.equal(hasReferenceEcho(source, source), true);
  assert.equal(hasReferenceEcho(capture(reference, { delay, echoGain: 0.25 }), source), true);
  assert.equal(hasReferenceEcho(pcm(separateVoice), source), false);
  assert.equal(hasReferenceEcho(capture(reference, { delay, echoGain: 0.1, ownGain: 0.8, separateVoice }), source), false);
});

test('похожее независимо произнесённое слово и совпадение одного фрагмента не считаются повтором', () => {
  const reference = speakingPattern();
  const source = pcm(reference);
  assert.equal(hasReferenceEcho(pcm(speakingPattern(true)), source), false);
  const patchedVoice = speakingPattern(true);
  patchedVoice.set(reference.subarray(0, 0.27 * rate));
  assert.equal(hasReferenceEcho(pcm(patchedVoice), source), false);
  const tone = pcm(Float64Array.from({ length: rate }, (_, i) => 0.3 * Math.sin(i * 2 * Math.PI * 200 / rate)));
  assert.equal(hasReferenceEcho(tone, tone), false);
});

test('неполный PCM, тишина и превышение независимых лимитов не дают доказательства повтора', () => {
  const reference = pcm(speakingPattern());
  const bad = [null, new Uint8Array(9000), Buffer.alloc(26197), Buffer.alloc(100), Buffer.alloc(8 * rate * 2 + 2)];
  for (const sample of bad) assert.equal(hasReferenceEcho(sample, reference), false);
  const withHeader = Buffer.concat([Buffer.alloc(44), reference]);
  withHeader.write('RIFF', 0);
  withHeader.write('WAVE', 8);
  assert.equal(hasReferenceEcho(withHeader, withHeader), false);
  const overlong = Buffer.alloc(5 * rate * 2 + 2);
  reference.copy(overlong);
  assert.equal(hasReferenceEcho(overlong, overlong), false);
  assert.equal(hasReferenceEcho(reference, Buffer.alloc(rate * 2)), false);
  assert.equal(hasReferenceEcho(Buffer.alloc(rate * 2), reference), false);
});
