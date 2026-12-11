import assert from 'node:assert/strict';
import test from 'node:test';
import { recognizeSenseiLanguage, senseiRecognitionLanguages } from '../lib/sensei-voice-language.mjs';

const ru = 'Сколько стоит чай на вынос?';
const ja = '冷たい紅茶をお願いします。';
const ru2 = 'Спасибо.';
const rate = 16000;

function speech(seconds, frequency) {
  const buffer = Buffer.alloc(Math.round(rate * seconds) * 2);
  for (let index = 0; index < buffer.length / 2; index++) {
    const amplitude = 1600 + 300 * Math.sin(2 * Math.PI * 35 * index / rate);
    buffer.writeInt16LE(Math.round(amplitude * Math.sin(2 * Math.PI * frequency * index / rate)), index * 2);
  }
  return buffer;
}

const russianPcm = speech(1.0, 170);
const japanesePcm = speech(1.2, 220);
const finalPcm = speech(1.1, 150);
const pause = Buffer.alloc(5120);
const mixedPcm = Buffer.concat([russianPcm, pause, japanesePcm]);

function decoder(results) {
  const calls = [];
  async function decode(language, pcm, { signal }) {
    const index = calls.length;
    calls.push({ language, pcm, signal });
    assert.ok(index < results.length, 'Лишний вызов распознавания');
    const result = results[index];
    if (result instanceof Error) throw result;
    return result;
  }
  return { calls, decode };
}

test('обычный язык вызывает один фиксированный декодер, а mixed partial использует whole-auto', async () => {
  assert.deepEqual(senseiRecognitionLanguages, ['ja', 'ru', 'mixed']);
  const controller = new AbortController();
  for (const [options, mode, text] of [[{}, 'ja', ja], [{ language: 'ru' }, 'ru', ru],
    [{ language: 'mixed', final: false }, 'auto', ru]]) {
    const { decode, calls } = decoder([text]);
    assert.equal(await recognizeSenseiLanguage({ ...options, pcm: mixedPcm, signal: controller.signal, decode }), text);
    assert.deepEqual(calls, [{ language: mode, pcm: mixedPcm, signal: controller.signal }]);
  }
});

test('явные паузы разделяют две письменности в любом порядке, включая 160 мс после VAD', async () => {
  for (const [first, second, before, after] of [
    [ru, ja, russianPcm, japanesePcm], [ja, ru, japanesePcm, russianPcm],
  ]) {
    const pcm = Buffer.concat([before, pause, after]);
    const { decode, calls } = decoder([first, first, second]);
    assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm, decode }), first + ' ' + second);
    assert.equal(calls.length, 3);
    assert.ok(calls.every(({ language }) => language === 'auto'));
    assert.deepEqual(calls[1].pcm.subarray(0, before.length), before);
    assert.deepEqual(calls[2].pcm.subarray(-after.length), after);
  }
});

test('смена акустики важнее длинной паузы между словами на одном языке', async () => {
  const internalPause = Buffer.alloc(11520);
  const russianPhrase = Buffer.concat([russianPcm, internalPause, russianPcm]);
  const pcm = Buffer.concat([russianPhrase, pause, japanesePcm]);
  for (const original of [ru, 'Нет, нет, нет, нет, нет, нет!']) {
    const { decode, calls } = decoder([original, ru, ja]);
    assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm, decode }), ru + ' ' + ja);
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[1].pcm.subarray(0, russianPhrase.length), russianPhrase);
    assert.deepEqual(calls[2].pcm.subarray(-japanesePcm.length), japanesePcm);
  }
});

test('до двух пауз разбираются без перестановки, а 240 единиц UTF-16 остаются пределом', async () => {
  const pcm = Buffer.concat([russianPcm, pause, japanesePcm, pause, finalPcm, pause, russianPcm]);
  const { decode, calls } = decoder([ru, ru, ja, ru2]);
  assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm, decode }), [ru, ja, ru2].join(' '));
  assert.equal(calls.length, 4);

  const tooLong = decoder([ru, ru + 'а'.repeat(240 - ru.length), ja]);
  assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm: mixedPcm, decode: tooLong.decode }), ru);
  const invalid = decoder(['😀'.repeat(121) + ja]);
  await assert.rejects(recognizeSenseiLanguage({ pcm: japanesePcm, decode: invalid.decode }), { status: 422 });
});

test('готовый mixed, недостаток пауз, спорная расшифровка и ошибки сохраняют whole-auto', async () => {
  const both = [ru, ja].join(' ');
  const naturalShortGap = Buffer.concat([russianPcm, Buffer.alloc(1600), japanesePcm]);
  const cutsTooClose = Buffer.concat([speech(0.35, 180), pause, japanesePcm]);
  const sameVoice = Buffer.concat([russianPcm, pause, russianPcm]);
  const repeated = 'Нет, нет, нет, нет, нет, нет!';
  const cases = [
    { pcm: mixedPcm, replies: [both], expected: both, count: 1 },
    { pcm: naturalShortGap, replies: [ru], expected: ru, count: 1 },
    { pcm: cutsTooClose, replies: [ru], expected: ru, count: 1 },
    { pcm: mixedPcm, replies: [ru, ru, 'Заказ готов.'], expected: ru, count: 3 },
    { pcm: mixedPcm, replies: [ru, 'Утром была хорошая погода.', ja], expected: ru, count: 3 },
    { pcm: sameVoice, replies: [repeated, ru, ja], expected: repeated, count: 3 },
    { pcm: mixedPcm, replies: [ru, 'Hello, world.'], expected: ru, count: 2 },
    { pcm: mixedPcm, replies: [ru, ''], expected: ru, count: 2 },
    { pcm: mixedPcm, replies: [ru, new Error('test decoder failure')], expected: ru, count: 2 },
  ];
  for (const { pcm, replies, expected, count } of cases) {
    const { calls, decode } = decoder(replies);
    assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm, decode }), expected);
    assert.equal(calls.length, count);
  }
});

test('отмена между участками и во время ASR останавливает цепочку без публикации старого текста', async () => {
  const controller = new AbortController();
  const waiting = Promise.withResolvers();
  const initialized = Promise.withResolvers();
  let calls = 0;
  const result = recognizeSenseiLanguage({ language: 'mixed', pcm: mixedPcm, signal: controller.signal,
    async decode(language, pcm, { signal }) {
      assert.equal(signal, controller.signal);
      if (++calls === 1) return ru;
      initialized.resolve();
      return waiting.promise;
    },
  });
  await initialized.promise;
  controller.abort();
  waiting.resolve(ja);
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(calls, 2);
  await assert.rejects(recognizeSenseiLanguage({
    pcm: mixedPcm, signal: controller.signal, decode: () => assert.fail('Отменённый звук попал к декодеру'),
  }), { name: 'AbortError' });
});
