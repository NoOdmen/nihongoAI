import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePhoneticTiming } from '../lib/phonetics.mjs';

const sampleRate = 16000;

function pcm(parts, { gain = 5500, phase = 0, leading = 0, trailing = 0 } = {}) {
  const segments = [[leading, 0], ...parts, [trailing, 0]];
  const samples = Buffer.alloc(segments.reduce((sum, [ms]) => sum + ms * sampleRate / 1000, 0) * 2);
  let offset = 0;
  for (const [ms, pitch] of segments) {
    const count = ms * sampleRate / 1000;
    for (let i = 0; i < count; i++) {
      if (!pitch) continue;
      const radians = (i + phase) * pitch * 2 * Math.PI / sampleRate;
      const signal = Math.sin(radians) + 0.2 * Math.sin(2 * radians) + 0.16 * Math.sin(3 * radians);
      samples.writeInt16LE(Math.round(gain * signal), (offset + i) * 2);
    }
    offset += count;
  }
  return samples;
}

function vowel(leadingMs, vowelMs, tailMs, options) {
  return pcm([[leadingMs, 370], [vowelMs, 730], [tailMs, 1220]], options);
}

const vowelReferences = [
  { id: 'short', samples: vowel(120, 95, 160, { leading: 45, trailing: 75 }), segment: [165, 260] },
  { id: 'long', samples: vowel(120, 200, 160, { leading: 85, trailing: 30 }), segment: [205, 405] },
];

test('различает короткий и долгий сегменты при одинаковой общей длительности слов', () => {
  const short = vowel(150, 120, 210, { gain: 3300, phase: 8, leading: 3200, trailing: 1000 });
  const long = vowel(120, 200, 160, { gain: 3900, phase: 11, leading: 3200, trailing: 1000 });
  assert.equal(short.length, long.length);
  const shortResult = comparePhoneticTiming(short, vowelReferences);
  const longResult = comparePhoneticTiming(long, vowelReferences);
  assert.equal(shortResult.status, 'matched', JSON.stringify(shortResult));
  assert.equal(shortResult.closest, 'short');
  assert.ok(Math.abs(shortResult.durationMs - 120) <= 25, shortResult.durationMs);
  assert.ok(Math.abs(shortResult.ratio - 0.25) < 0.06, shortResult.ratio);
  assert.equal(longResult.status, 'matched', JSON.stringify(longResult));
  assert.equal(longResult.closest, 'long');
  assert.ok(Math.abs(longResult.durationMs - 200) <= 25, longResult.durationMs);
  assert.ok(Math.abs(longResult.ratio - 200 / 480) < 0.06, longResult.ratio);
  assert.deepEqual(comparePhoneticTiming(long, vowelReferences.toReversed()), longResult);
});

test('внутренняя смычка остаётся в шкале времени и оценивается по границам переходов', () => {
  const closure = (before, tail, pause, options) => pcm([[before, 450], [pause, 0], [tail, 970]], options);
  const refs = [
    { id: 'short', samples: closure(180, 190, 30, { leading: 20 }), segment: [200, 230] },
    { id: 'long', samples: closure(180, 190, 125, { leading: 50 }), segment: [230, 355] },
  ];
  const short = comparePhoneticTiming(closure(200, 245, 40, { gain: 3000, phase: 13 }), refs);
  const long = comparePhoneticTiming(closure(180, 180, 125, { gain: 3000, phase: 13 }), refs);
  assert.equal(short.status, 'matched', JSON.stringify(short));
  assert.equal(short.closest, 'short');
  assert.ok(Math.abs(short.durationMs - 40) <= 25, short.durationMs);
  assert.equal(long.status, 'matched', JSON.stringify(long));
  assert.equal(long.closest, 'long');
  assert.ok(Math.abs(long.durationMs - 125) <= 25, long.durationMs);
  const wrongContext = pcm([[180, 2400], [125, 0], [180, 970]]);
  assert.deepEqual(comparePhoneticTiming(wrongContext, refs), { status: 'unclear', reason: 'unaligned' });
});

test('промежуточный сегмент и неверный звуковой контекст не дают заключения', () => {
  const middle = comparePhoneticTiming(vowel(120, 140, 160), vowelReferences);
  assert.equal(middle.status, 'unclear', JSON.stringify(middle));
  assert.equal(Object.hasOwn(middle, 'durationMs'), false);
  assert.equal(Object.hasOwn(middle, 'closest'), false);

  const flat = comparePhoneticTiming(pcm([[400, 730]]), vowelReferences);
  assert.equal(flat.status, 'unclear', JSON.stringify(flat));
  const alien = comparePhoneticTiming(pcm([[140, 3100], [120, 4100], [155, 2800]]), vowelReferences);
  assert.equal(alien.status, 'unclear', JSON.stringify(alien));
  const mismatchedVowel = comparePhoneticTiming(pcm([[120, 370], [95, 2500], [160, 1220]]), vowelReferences);
  assert.deepEqual(mismatchedVowel, { status: 'unclear', reason: 'unaligned' });
});

test('долгая гласная среди других звуков не даёт совпадения со словом', () => {
  const differentWord = pcm([[120, 190], [200, 730], [160, 1220]]);
  assert.deepEqual(comparePhoneticTiming(differentWord, vowelReferences), { status: 'unclear', reason: 'unaligned' });
});

test('проверяет формат, длину, уровень сигнала и пригодность эталонов', () => {
  assert.deepEqual(comparePhoneticTiming(null, vowelReferences), { status: 'unclear', reason: 'invalid-samples' });
  assert.deepEqual(comparePhoneticTiming(Buffer.alloc(7), vowelReferences), { status: 'unclear', reason: 'invalid-samples' });
  assert.deepEqual(comparePhoneticTiming(Buffer.alloc(8 * sampleRate * 2 + 2), vowelReferences), { status: 'unclear', reason: 'too-long' });
  assert.deepEqual(comparePhoneticTiming(pcm([[4100, 800]]), vowelReferences), { status: 'unclear', reason: 'too-long' });
  assert.deepEqual(comparePhoneticTiming(pcm([[320, 0]]), vowelReferences), { status: 'unclear', reason: 'quiet' });
  assert.deepEqual(comparePhoneticTiming(pcm([[50, 450]], { trailing: 300 }), vowelReferences), { status: 'unclear', reason: 'too-short' });
  const clipped = vowel(120, 120, 160);
  for (let i = 0; i < clipped.length; i += 4) clipped.writeInt16LE(32767, i);
  assert.deepEqual(comparePhoneticTiming(clipped, vowelReferences), { status: 'unclear', reason: 'clipped' });

  const [short, long] = vowelReferences;
  assert.deepEqual(comparePhoneticTiming(long.samples, [short, { ...long, segment: [500, 1400] }]),
    { status: 'unclear', reason: 'invalid-references' });
  assert.deepEqual(comparePhoneticTiming(long.samples, [short, { ...short, id: long.id }]),
    { status: 'unclear', reason: 'unseparated-references' });
});
