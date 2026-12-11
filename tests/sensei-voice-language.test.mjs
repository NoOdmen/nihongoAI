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

test('короткий перепад выделяет две части и оставляет подтверждённый текст и порядок цельной записи', async () => {
  const shortRu = speech(0.52, 130);
  const shortJa = speech(0.58, 620);
  const shortPause = Buffer.alloc(1600);
  for (const [before, after, whole, beforeText, afterText, expected] of [
    [shortRu, shortJa, 'Скажите, пожалуйста.', 'Пожалуйста, скажите.', ja, 'Скажите, пожалуйста. ' + ja],
    [shortJa, shortRu, ja, '冷たい紅茶お願いします。', 'Скажите.', ja + ' Скажите.'],
  ]) {
    const pcm = Buffer.concat([before, shortPause, after]);
    const { decode, calls } = decoder([whole, beforeText, afterText]);
    assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm, decode }), expected);
    assert.equal(calls.length, 3);
    assert.ok(calls.every(({ language }) => language === 'auto'));
    assert.deepEqual(calls[1].pcm.subarray(0, before.length), before);
    assert.deepEqual(calls[2].pcm.subarray(-after.length), after);
  }
});

test('компактный разбор требует устойчивого перепада, двух письменностей и согласованной расшифровки', async () => {
  const shortRu = speech(0.52, 130);
  const shortJa = speech(0.58, 620);
  const shortPause = Buffer.alloc(1600);
  const pcm = Buffer.concat([shortRu, shortPause, shortJa]);
  const whole = 'Сколько стоит?';
  const cases = [
    [Buffer.alloc(rate * 4), [whole]],
    [Buffer.concat([shortRu, shortJa]), [whole]],
    [Buffer.concat([shortRu, shortPause, shortRu]), [whole]],
    [pcm, [whole, 'Сколько?', ja]],
    [pcm, [whole, whole, 'Чай с собой.']],
    [pcm, [whole, whole, 'ご注文の商品は受付でお渡ししますのでこちらで少しお待ちください。']],
  ];
  for (const [audio, replies] of cases) {
    const { decode, calls } = decoder(replies);
    assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm: audio, decode }), whole);
    assert.equal(calls.length, replies.length);
  }
});

const alternateFirst = speech(0.82, 130);
const alternateAnchor = Buffer.concat([alternateFirst, pause, speech(0.45, 130)]);
const alternateLast = Buffer.concat([speech(0.27, 620), speech(0.29, 130)]);
const alternatePcm = Buffer.concat([alternateAnchor, Buffer.alloc(6080), alternateLast]);

test('после латиницы в первом участке один другой разрез укладывается в четыре декодирования', async () => {
  const whole = 'Я буду пить здесь. Я буду пить здесь.';
  const { calls, decode } = decoder([whole, "Y’a beau de pince.", 'Я буду пить здесь.', '東口。']);
  assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm: alternatePcm, decode }), whole + ' 東口。');
  assert.equal(calls.length, 4);
  assert.ok(calls.every(({ language }) => language === 'auto'));
  assert.deepEqual(calls[1].pcm.subarray(0, alternateFirst.length), alternateFirst);
  assert.ok(calls[1].pcm.length < alternateAnchor.length);
  const padding = rate * 0.02 * 2;
  assert.equal(calls[2].pcm.length, alternateAnchor.length + padding);
  assert.equal(calls[3].pcm.length, alternateLast.length + padding);
  assert.deepEqual(calls[2].pcm.subarray(0, alternateAnchor.length), alternateAnchor);
  assert.deepEqual(calls[3].pcm.subarray(-alternateLast.length), alternateLast);

  const primary = decoder([whole, 'Я буду пить здесь.', '東口。']);
  assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm: alternatePcm, decode: primary.decode }),
    'Я буду пить здесь. 東口。');
  assert.equal(primary.calls.length, 3);
});

test('резерв требует значимой латиницы, сильной паузы и подтверждения якоря', async () => {
  const whole = 'Я буду пить здесь.';
  const english = 'Y’a beau de pince.';
  const weakPause = Buffer.concat([alternateAnchor, Buffer.alloc(4160), alternateLast]);
  const cases = [
    [weakPause, [whole, english]],
    [alternatePcm, [whole, 'ok']],
    [alternatePcm, [whole, 'Y’a beau de pince здесь.']],
    [alternatePcm, [whole, english, whole, 'Я буду есть там.']],
    [alternatePcm, [whole, english, 'Хочу заказать чай.', '東口。']],
    [alternatePcm, [whole, english, whole, Object.assign(new Error('timeout'), { status: 504 })]],
  ];
  for (const [pcm, replies] of cases) {
    const { decode, calls } = decoder(replies);
    assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm, decode }), whole);
    assert.equal(calls.length, replies.length);
  }
});

test('отмена на первом резервном участке не запускает второй', async () => {
  const controller = new AbortController();
  const waiting = Promise.withResolvers();
  const initialized = Promise.withResolvers();
  let calls = 0;
  const result = recognizeSenseiLanguage({ language: 'mixed', pcm: alternatePcm, signal: controller.signal,
    async decode(language, pcm, { signal }) {
      assert.equal(signal, controller.signal);
      if (++calls === 1) return ru;
      if (calls === 2) return 'Y’a beau de pince.';
      initialized.resolve();
      return waiting.promise;
    },
  });
  await Promise.race([initialized.promise, result]);
  controller.abort();
  waiting.resolve(ru);
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(calls, 3);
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

test('латиница в смешанном режиме даёт одну повторную проверку центральной паузы', async () => {
  const first = speech(2.2, 170);
  const second = speech(2.4, 220);
  const centralPause = Buffer.alloc(12800);
  const edge = speech(0.35, 510);
  const pcm = Buffer.concat([first, centralPause, second, pause, edge]);
  const original = 'Hello there.';

  for (const [parts, expected] of [
    [[ru, ja], ru + ' ' + ja], [[ja, ru], ja + ' ' + ru], [[ru, 'Чай на вынос.'], original],
    [[ru, 'はい'], original], [['Hello there.'], original],
  ]) {
    const { decode, calls } = decoder([original, ...parts]);
    assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm, decode }), expected);
    assert.equal(calls.length, 1 + parts.length);
    assert.ok(calls.every(call => call.language === 'auto'));
    assert.ok(calls[1].pcm.length < first.length + centralPause.length);
  }
  const short = decoder([original]);
  assert.equal(await recognizeSenseiLanguage({ language: 'mixed', pcm: Buffer.concat([first, edge]), decode: short.decode }), original);
  assert.equal(short.calls.length, 1);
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
