import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { readPcmWave } from '../lib/lesson-audio.mjs';
import { comparePhoneticIntonation, comparePhoneticPhrase, comparePhoneticRhythm } from '../lib/phonetics.mjs';

const root = join(import.meta.dirname, '..');
const manifest = JSON.parse(readFileSync(join(root, 'knowledge', 'phonetics.json'), 'utf8'));
const phrases = manifest.pitchExercises.filter(exercise => exercise.kind === 'phrase-intonation')
  .flatMap(exercise => exercise.words)
  .map(word => ({ ...word, samples: readPcmWave(readFileSync(join(root, 'public', 'audio', word.audio.file))) }));
const chocolate = phrases.find(word => word.id === 'chocolate-question');
const bytesPerMs = 32;

function insertGap(samples, startMs, durationMs, clickMs = 0) {
  const cut = startMs * bytesPerMs;
  const gap = Buffer.alloc(durationMs * bytesPerMs);
  const clickOffset = Math.floor(durationMs / 2) * bytesPerMs;
  for (let offset = 0; offset < clickMs * bytesPerMs; offset += 2) {
    gap.writeInt16LE(offset % 4 === 0 ? 4600 : -4600, clickOffset + offset);
  }
  return Buffer.concat([samples.subarray(0, cut), gap, samples.subarray(cut)]);
}

function resample(samples, speed) {
  const length = samples.length / 2;
  const output = Buffer.alloc(Math.floor(length / speed) * 2);
  for (let index = 0; index < output.length / 2; index++) {
    const position = index * speed;
    const left = Math.floor(position);
    const right = Math.min(left + 1, length - 1);
    const a = samples.readInt16LE(left * 2);
    const b = samples.readInt16LE(right * 2);
    output.writeInt16LE(Math.round(a + (b - a) * (position - left)), index * 2);
  }
  return output;
}

test('края записи и одиночные щелчки снаружи не меняют измерения живой фразы', () => {
  const { samples, windows } = chocolate;
  const baseline = comparePhoneticPhrase(samples, samples, windows);
  assert.deepEqual(baseline, {
    pitch: { status: 'measured', direction: 'rise' },
    rhythm: {
      recorded: { durationMs: 1315, pauseCount: 0, pauseMs: 0 },
      reference: { durationMs: 1315, pauseCount: 0, pauseMs: 0 },
      relativePace: 1,
    },
  });
  const padded = insertGap(insertGap(samples, samples.length / bytesPerMs, 610, 6), 0, 750, 6);
  const result = comparePhoneticPhrase(padded, samples, windows);
  assert.deepEqual(result, baseline);
  assert.deepEqual(result.pitch, comparePhoneticIntonation(padded, samples, windows));
});

test('внутренняя пауза учитывается с 250 мс, краткий шум её не дробит, тишина не меняет темп', () => {
  const { samples, windows } = chocolate;
  for (const [milliseconds, count] of [[220, 0], [250, 1], [300, 1]]) {
    const withPause = insertGap(samples, 1040, milliseconds, 12);
    const { rhythm } = comparePhoneticPhrase(withPause, samples, windows);
    assert.deepEqual(rhythm.recorded, {
      durationMs: 1315 + milliseconds, pauseCount: count, pauseMs: count ? milliseconds : 0,
    });
    assert.equal(rhythm.relativePace, 1);
  }
  // An existing 140-ms gap becomes reportable, without removing any sounding frames.
  const largerNaturalGap = insertGap(samples, 1220, 300);
  const { rhythm } = comparePhoneticPhrase(largerNaturalGap, samples, windows);
  assert.deepEqual(rhythm.recorded, { durationMs: 1615, pauseCount: 1, pauseMs: 440 });
  assert.equal(rhythm.reference.pauseCount, 0);
  assert.equal(rhythm.relativePace, 1);
});

test('суммарное время звучания различает ускорение и замедление одной фразы', () => {
  const { samples, windows } = chocolate;
  const slower = comparePhoneticPhrase(resample(samples, 0.84), samples, windows).rhythm;
  const faster = comparePhoneticPhrase(resample(samples, 1.15), samples, windows).rhythm;
  assert.equal(slower.recorded.pauseCount, 0);
  assert.equal(faster.recorded.pauseCount, 0);
  assert.ok(Math.abs(slower.relativePace - 0.84) < 0.03);
  assert.ok(Math.abs(faster.relativePace - 1.15) < 0.07);
  assert.ok(slower.recorded.durationMs > slower.reference.durationMs);
  assert.ok(faster.recorded.durationMs < faster.reference.durationMs);
});

test('ритм доступен при неразличимой высоте в акустически совпадающей фразе', () => {
  const withPause = insertGap(chocolate.samples, 1040, 430);
  const windowsInPause = [[1130, 1190], [1240, 1310]];
  const result = comparePhoneticPhrase(withPause, withPause, windowsInPause);
  assert.equal(result.pitch.status, 'unclear');
  assert.deepEqual(result.pitch, comparePhoneticIntonation(withPause, withPause, windowsInPause));
  assert.deepEqual(result.rhythm, {
    recorded: { durationMs: 1745, pauseCount: 1, pauseMs: 430 },
    reference: { durationMs: 1745, pauseCount: 1, pauseMs: 430 },
    relativePace: 1,
  });
});

test('постоянный шум у границ скрывает темп, сохраняя различимую интонацию', () => {
  const { samples, windows } = phrases.find(word => word.id === 'small-fire-statement');
  const recording = Buffer.from(samples);
  let noise = 198901;
  for (let offset = 0; offset < recording.length; offset += 2) {
    noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
    recording.writeInt16LE(Math.round(samples.readInt16LE(offset) + 2400 * (noise / 2 ** 32 - 0.5)), offset);
  }
  assert.deepEqual(comparePhoneticRhythm(recording, samples, []), { status: 'unclear', reason: 'background-noise' });
  assert.deepEqual(comparePhoneticPhrase(recording, samples, windows), { pitch: { status: 'measured', direction: 'fall' } });
  assert.equal(comparePhoneticRhythm(samples, samples, []).rhythm.relativePace, 1);
});

test('записи других реплик и тишина не возвращают измеренный темп или уверенную высоту', () => {
  for (const reference of phrases) {
    for (const another of phrases.filter(word => word.id !== reference.id)) {
      assert.deepEqual(comparePhoneticPhrase(another.samples, reference.samples, reference.windows),
        { pitch: { status: 'unclear', reason: 'unaligned' } }, reference.id + ' / ' + another.id);
    }
    assert.deepEqual(comparePhoneticPhrase(Buffer.alloc(32000), reference.samples, reference.windows),
      { pitch: { status: 'unclear', reason: 'quiet' } });
  }
});

test('выбранная реплика отличается от остальных образцов диалогов при изменении темпа', () => {
  const { exercises } = JSON.parse(readFileSync(join(root, 'knowledge', 'sensei-pronunciation.json'), 'utf8'));
  const words = exercises.flatMap(exercise => exercise.words.map(word => ({
    id: word.id, exerciseId: exercise.id,
    samples: readPcmWave(readFileSync(join(root, 'public', 'audio', word.audio.file))),
  })));
  let matched = 0;
  let rejected = 0;
  for (const reference of words) {
    const alternatives = words.filter(word => word !== reference).map(word => word.samples);
    for (const word of words) {
      const speeds = word.exerciseId === reference.exerciseId ? [0.85, 1.15] : [0.85];
      for (const speed of speeds) {
        const label = word.id + ' / ' + reference.id + ' / ' + speed;
        const result = comparePhoneticRhythm(resample(word.samples, speed), reference.samples, alternatives);
        if (word !== reference) {
          assert.equal(result.status, 'unclear', label);
          assert.equal(Object.hasOwn(result, 'rhythm'), false, label);
          rejected++;
        } else {
          assert.equal(result.status, 'measured', label + ' / ' + result.reason);
          assert.equal(Math.sign(result.rhythm.relativePace - 1), Math.sign(speed - 1), label);
          matched++;
        }
      }
    }
  }
  assert.equal(matched, 28);
  assert.equal(rejected, 206);
});
