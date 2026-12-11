import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { readPcmWave } from '../lib/lesson-audio.mjs';
import { createSenseiVoiceStreams, VoiceStreamError, voiceStreamChunkBytes } from '../lib/sensei-voice-stream.mjs';
import { measureSpeechRecording } from '../lib/speech-observations.mjs';

const scope = 'profile:session:step';
const another = 'other:session:step';
const phrase = '紅茶をお願いします。';
const silence = Buffer.alloc(voiceStreamChunkBytes);
const speech = Buffer.alloc(voiceStreamChunkBytes);
for (let offset = 0; offset < speech.length; offset += 2) {
  speech.writeInt16LE(Math.round(1900 * Math.sin(2 * Math.PI * 200 * offset / 32000)), offset);
}
const statusCode = expected => error => error instanceof VoiceStreamError && error.status === expected;

function fixture(t, options = {}) {
  const calls = [];
  let time = 0;
  const stream = createSenseiVoiceStreams({
    now: () => time,
    transcribe(pcm, { signal, final }) {
      const { promise, resolve, reject } = Promise.withResolvers();
      calls.push({ pcm, source: Buffer.from(pcm), signal, final, resolve, reject });
      return promise;
    },
    ...options,
  });
  t.after(() => stream.close());
  return { stream, calls, advance: delta => { time += delta; } };
}

test('порядковые номера, точный повтор последнего фрагмента и область изолированы', async t => {
  const { stream, calls } = fixture(t);
  const id = randomUUID();
  const initial = { id, status: 'listening', nextSequence: 0, partial: '' };
  assert.equal(voiceStreamChunkBytes, 16000);
  assert.deepEqual(stream.open(scope, id), initial);
  assert.deepEqual(stream.open(scope, id), initial);
  assert.throws(() => stream.open(scope, randomUUID()), statusCode(409));
  assert.throws(() => stream.status(another, id), statusCode(404));
  assert.throws(() => stream.open(scope, 'invalid'), statusCode(400));
  assert.throws(() => stream.push(scope, id, 1, silence), statusCode(409));
  assert.throws(() => stream.push(scope, id, -1, silence), statusCode(400));
  assert.throws(() => stream.push(scope, id, 0, Uint8Array.from(speech)), statusCode(400));
  assert.throws(() => stream.push(scope, id, 0, Buffer.alloc(3)), statusCode(400));
  assert.throws(() => stream.push(scope, id, 0, Buffer.alloc(0)), statusCode(400));
  assert.throws(() => stream.push(scope, id, 0, Buffer.alloc(16002)), statusCode(413));
  assert.deepEqual(stream.push(scope, id, 0, speech.subarray(0, 1002)), { ...initial, nextSequence: 1 });
  assert.deepEqual(stream.push(scope, id, 0, Buffer.from(speech.subarray(0, 1002))), { ...initial, nextSequence: 1 });
  assert.throws(() => stream.push(scope, id, 0, speech), statusCode(409));
  assert.throws(() => stream.finish(scope, id, 0), statusCode(409));
  stream.push(scope, id, 1, speech.subarray(1002));
  assert.throws(() => stream.push(scope, id, 0, speech.subarray(0, 1002)), statusCode(409));
  assert.equal(calls.length, 0);

  const finishing = { id, status: 'finishing', nextSequence: 2, partial: '' };
  assert.deepEqual(stream.finish(scope, id, 2), finishing);
  assert.deepEqual(stream.finish(scope, id, 2), finishing);
  assert.deepEqual(stream.push(scope, id, 1, speech.subarray(1002)), finishing);
  assert.throws(() => stream.push(scope, id, 2, silence), statusCode(409));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].final, true);
  assert.deepEqual(calls[0].source, speech);
  calls[0].resolve(phrase);
  await setImmediate();
  assert.deepEqual(stream.status(scope, id), { ...finishing, status: 'done', text: phrase });
  assert.deepEqual(stream.finish(scope, id, 2), stream.status(scope, id));
  assert.equal(calls.length, 1);
});

test('длинное молчание и DC не завершают запись; паузы между фразами занимают 160 мс', async t => {
  const { stream, calls, advance } = fixture(t);
  const id = randomUUID();
  stream.open(scope, id);
  let sequence = 0;
  const offsetSilence = Buffer.alloc(voiceStreamChunkBytes);
  for (let offset = 0; offset < offsetSilence.length; offset += 2) offsetSilence.writeInt16LE(1500, offset);
  const send = (packet, count) => {
    for (let i = 0; i < count; i++) {
      advance(500);
      stream.push(scope, id, sequence++, packet);
    }
  };
  send(offsetSilence, 160);
  assert.equal(calls.length, 0);
  assert.equal(stream.status(scope, id).status, 'listening');
  send(speech, 1);
  send(silence, 22);
  send(speech, 1);
  assert.equal(calls[0].final, false);
  assert.equal(calls[0].source.length, 32000 + 640 * 15);
  assert.ok(calls[0].source.subarray(16000 + 640 * 7, 16000 + 640 * 15).every(byte => byte === 0));
  calls[0].resolve('紅茶');
  await setImmediate();
  assert.equal(stream.status(scope, id).partial, '紅茶');
  send(silence, 32);
  assert.equal(calls.length, 1);
  assert.equal(stream.status(scope, id).status, 'listening');
  stream.finish(scope, id, sequence);
  assert.equal(calls[1].final, true);
  assert.deepEqual(calls[0].source, calls[1].source);
  calls[1].resolve(phrase);
  await setImmediate();
  assert.equal(stream.status(scope, id).text, phrase);
});

test('наблюдения в финале потока учитывают исходную паузу после сокращения тишины для распознавания', async t => {
  const media = join(import.meta.dirname, '..', 'public', 'audio');
  const first = readPcmWave(await readFile(join(media, 'phonetics-small-fire-statement.wav')));
  const second = readPcmWave(await readFile(join(media, 'phonetics-office-statement.wav')));
  const gap = 900;
  const pcm = Buffer.concat([Buffer.alloc(32 * 1100), first, Buffer.alloc(32 * gap), second, Buffer.alloc(32 * 1200)]);
  const expected = measureSpeechRecording(pcm);
  assert.ok(expected?.longestPauseMs >= gap, JSON.stringify(expected));

  let finalSamples = 0;
  const stream = createSenseiVoiceStreams({
    async transcribe(buffer, { final }) {
      if (final) finalSamples = buffer.length;
      return final ? phrase : '紅茶';
    },
  });
  t.after(() => stream.close());
  const id = randomUUID();
  stream.open(scope, id);
  let sequence = 0;
  for (let offset = 0; offset < pcm.length; offset += 8122) {
    const packet = pcm.subarray(offset, offset + 8122);
    const accepted = stream.push(scope, id, sequence, packet);
    assert.equal(Object.hasOwn(accepted, 'observation'), false);
    if (sequence === 3) assert.deepEqual(stream.push(scope, id, sequence, packet), accepted);
    sequence++;
  }
  await setImmediate();
  const partial = stream.status(scope, id);
  assert.equal(partial.partial, '紅茶');
  assert.equal(Object.hasOwn(partial, 'observation'), false);
  assert.equal(Object.hasOwn(stream.finish(scope, id, sequence), 'observation'), false);
  await setImmediate();
  const finished = stream.status(scope, id);
  assert.equal(finished.status, 'done');
  assert.deepEqual(finished.observation, expected);
  assert.ok(finalSamples < pcm.length - 32 * (1100 + 1200 + gap));
  assert.deepEqual(stream.finish(scope, id, sequence).observation, expected);
  assert.equal(stream.cancel(scope, id), true);
  assert.throws(() => stream.status(scope, id), statusCode(404));
});

test('финал смешанной записи сохраняет внутренние паузы и обрезает края, а preview остаётся компактным', async t => {
  const { stream, calls } = fixture(t);
  const id = randomUUID();
  const language = 'mixed';
  stream.open(scope, id, language);
  const gap = Buffer.alloc(32 * 620);
  const voicedTail = speech.subarray(0, 320);
  const input = Buffer.concat([silence, speech, gap, speech, silence, voicedTail]);
  let sequence = 0;
  for (let offset = 0; offset < input.length; offset += 8122) {
    stream.push(scope, id, sequence++, input.subarray(offset, offset + 8122), language);
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].final, false);
  const preRoll = Buffer.alloc(32 * 140);
  assert.deepEqual(calls[0].source, Buffer.concat([preRoll, speech, Buffer.alloc(32 * 160), speech]));
  calls[0].resolve('проба');
  await setImmediate();
  stream.finish(scope, id, sequence, language);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].final, true);
  assert.deepEqual(calls[1].source, Buffer.concat([preRoll, speech, gap, speech, silence, voicedTail]));
  assert.equal(stream.cancel(scope, id), true);
  assert.equal(calls[1].signal.aborted, true);
  assert.ok(calls[1].pcm.every(byte => byte === 0));
  calls[1].resolve('ответ после отмены');
  await setImmediate();
  assert.throws(() => stream.status(scope, id, language), statusCode(404));
});

test('смешанный финал сохраняет паузу внутри лимита и сжимает её, если речь возобновилась позже 20 секунд', async t => {
  const { stream, calls } = fixture(t);
  const language = 'mixed';
  for (const resume of [false, true]) {
    const id = randomUUID();
    stream.open(scope, id, language);
    let sequence = 0;
    stream.push(scope, id, sequence++, speech, language);
    stream.push(scope, id, sequence++, silence, language);
    stream.push(scope, id, sequence++, speech, language);
    const preview = calls.at(-1);
    assert.equal(preview.final, false);
    preview.resolve('проба');
    await setImmediate();
    for (let index = 0; index < 42; index++) stream.push(scope, id, sequence++, silence, language);
    if (resume) stream.push(scope, id, sequence++, speech, language);
    stream.finish(scope, id, sequence, language);
    const final = calls.at(-1);
    assert.equal(final.final, true);
    const expected = resume
      ? Buffer.concat([speech, Buffer.alloc(32 * 160), speech, Buffer.alloc(32 * 160), speech])
      : Buffer.concat([speech, silence, speech]);
    assert.deepEqual(final.source, expected);
    final.resolve(phrase);
    await setImmediate();
    assert.equal(stream.status(scope, id, language).text, phrase);
    assert.equal(stream.cancel(scope, id), true);
  }
});

test('пустая запись остаётся открытой до явного завершения и не вызывает распознаватель', t => {
  const { stream, calls } = fixture(t);
  const id = randomUUID();
  stream.open(scope, id);
  stream.push(scope, id, 0, silence);
  assert.equal(stream.status(scope, id).status, 'listening');
  assert.equal(calls.length, 0);
  const stopped = stream.finish(scope, id, 1);
  assert.equal(stopped.status, 'error');
  assert.match(stopped.message, /Речь не удалось распознать/u);
  assert.deepEqual(stream.finish(scope, id, 1), stopped);
  assert.equal(calls.length, 0);
});

test('постоянный умеренный фоновый шум не заполняет буфер и не скрывает тихую речь', async t => {
  const { stream, calls, advance } = fixture(t);
  const id = randomUUID();
  stream.open(scope, id);
  const noise = Buffer.alloc(voiceStreamChunkBytes);
  const quietSpeech = Buffer.alloc(voiceStreamChunkBytes);
  let seed = 113;
  let colored = 0;
  for (let offset = 0; offset < noise.length; offset += 2) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    colored = 0.56 * colored + ((seed / 2 ** 32) * 2 - 1) * 322;
    noise.writeInt16LE(Math.round(colored), offset);
    quietSpeech.writeInt16LE(Math.round(352 * Math.sin(2 * Math.PI * 200 * offset / 32000)), offset);
  }
  for (let sequence = 0; sequence < 90; sequence++) {
    advance(500);
    stream.push(scope, id, sequence, noise);
  }
  assert.equal(stream.status(scope, id).status, 'listening');
  assert.equal(calls.length, 0);
  stream.push(scope, id, 90, quietSpeech);
  stream.finish(scope, id, 91);
  assert.equal(calls[0].final, true);
  assert.equal(calls[0].source.length, quietSpeech.length + 640 * 7);
  calls[0].resolve(phrase);
  await setImmediate();
  assert.equal(stream.status(scope, id).text, phrase);
});

test('частичные вызовы используют свежий накопленный PCM, debounce и один worker', async t => {
  const { stream, calls, advance } = fixture(t);
  const id = randomUUID();
  stream.open(scope, id);
  for (let seq = 0; seq < 5; seq++) stream.push(scope, id, seq, speech);
  assert.deepEqual(calls.map(call => call.source.length), [32000]);
  calls[0].resolve('紅茶');
  await setImmediate();
  assert.equal(stream.status(scope, id).partial, '紅茶');
  assert.equal(calls.length, 1);
  advance(801);
  assert.equal(stream.status(scope, id).status, 'listening');
  assert.deepEqual(calls.map(call => call.source.length), [32000, 80000]);
  calls[1].reject({ status: 422 });
  await setImmediate();
  assert.equal(stream.status(scope, id).partial, '紅茶');
  advance(801);
  stream.push(scope, id, 5, speech);
  stream.push(scope, id, 6, speech);
  assert.equal(calls.length, 3);
  calls[2].reject({ status: 429 });
  await setImmediate();
  assert.equal(stream.status(scope, id).status, 'listening');
  stream.finish(scope, id, 7);
  assert.equal(calls[3].final, true);
  calls[3].reject({ status: 429 });
  await setImmediate();
  const retry = stream.finish(scope, id, 7);
  assert.equal(retry.status, 'error');
  assert.match(retry.message, /занято/u);
  assert.equal(retry.partial, '');
  assert.equal(retry.text, undefined);
});

test('завершение отменяет partial, отмена и смена реплики не публикуют поздний итог', async t => {
  const { stream, calls } = fixture(t);
  const id = randomUUID();
  const nextId = randomUUID();
  stream.open(scope, id);
  stream.push(scope, id, 0, speech);
  stream.push(scope, id, 1, speech);
  assert.equal(calls[0].final, false);
  assert.equal(stream.finish(scope, id, 2).status, 'finishing');
  assert.equal(calls[0].signal.aborted, true);
  assert.ok(calls[0].pcm.every(byte => byte === 0));
  assert.equal(calls.length, 1);
  calls[0].resolve('Старый частичный ответ');
  await setImmediate();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].final, true);
  assert.deepEqual(calls[1].source, Buffer.concat([speech, speech]));
  assert.equal(stream.status(scope, id).partial, '');
  assert.equal(stream.cancel(another, id), false);
  assert.equal(stream.cancel(scope, id), true);
  assert.equal(stream.cancel(scope, id), false);
  assert.equal(calls[1].signal.aborted, true);
  assert.ok(calls[1].pcm.every(byte => byte === 0));
  assert.throws(() => stream.open(scope, id), statusCode(404));
  assert.throws(() => stream.status(scope, id), statusCode(404));
  stream.open(scope, nextId);
  stream.push(scope, nextId, 0, speech);
  stream.finish(scope, nextId, 1);
  calls[1].resolve('Поздний ответ закрытой записи');
  await setImmediate();
  assert.equal(calls.length, 3);
  assert.equal(stream.status(scope, nextId).status, 'finishing');
  assert.equal(stream.dropScope(scope), true);
  assert.equal(calls[2].signal.aborted, true);
  calls[2].resolve('Поздний ответ прежней реплики');
  await setImmediate();
  assert.throws(() => stream.status(scope, nextId), statusCode(404));
});

test('лимит PCM сохраняет ровно 20 секунд, превышение оставляет номер и приёмку прежних данных', async t => {
  const { stream, calls } = fixture(t);
  const id = randomUUID();
  stream.open(scope, id);
  for (let seq = 0; seq < 40; seq++) stream.push(scope, id, seq, speech);
  assert.throws(() => stream.push(scope, id, 40, speech), statusCode(413));
  assert.equal(stream.status(scope, id).nextSequence, 40);
  stream.finish(scope, id, 40);
  calls[0].resolve(phrase);
  await setImmediate();
  assert.equal(calls[1].source.length, 640000);
  calls[1].resolve(phrase);
  await setImmediate();
  assert.equal(stream.status(scope, id).status, 'done');
});

test('TTL, общий лимит, тайм-аут, окончание ожидания и shutdown освобождают сессии', async t => {
  const { stream, calls, advance } = fixture(t, {
    idleTtlMs: 200, maximumListeningMs: 350, terminalTtlMs: 100, workerTimeoutMs: 60,
    finishTimeoutMs: 80, maximumStreams: 2,
  });
  const id = randomUUID();
  const second = randomUUID();
  stream.open(scope, id);
  stream.open(another, second);
  assert.throws(() => stream.open('third-scope', randomUUID()), statusCode(429));
  stream.push(scope, id, 0, speech);
  stream.finish(scope, id, 1);
  stream.push(another, second, 0, speech);
  stream.finish(another, second, 1);
  assert.equal(calls.length, 1);
  advance(61);
  assert.equal(stream.status(scope, id).status, 'error');
  assert.match(stream.status(scope, id).message, /слишком много времени/u);
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(stream.status(another, second).status, 'finishing');
  advance(20);
  assert.equal(stream.status(another, second).status, 'error');
  calls[0].resolve('Слишком поздняя расшифровка');
  await setImmediate();
  assert.equal(calls.length, 1);
  advance(100);
  assert.throws(() => stream.status(another, second), statusCode(404));
  assert.throws(() => stream.open(another, second), statusCode(404));

  const idle = randomUUID();
  stream.open(another, idle);
  advance(100);
  assert.equal(stream.status(another, idle).status, 'listening');
  advance(100);
  assert.throws(() => stream.status(another, idle), statusCode(404));
  const ongoing = randomUUID();
  stream.open(scope, ongoing);
  for (let seq = 0; seq < 3; seq++) {
    stream.push(scope, ongoing, seq, silence);
    advance(110);
  }
  assert.equal(stream.status(scope, ongoing).status, 'listening');
  advance(20);
  assert.throws(() => stream.status(scope, ongoing), statusCode(404));

  const finalId = randomUUID();
  stream.open(scope, finalId);
  stream.push(scope, finalId, 0, speech);
  stream.finish(scope, finalId, 1);
  assert.equal(calls.length, 2);
  stream.close();
  assert.equal(calls[1].signal.aborted, true);
  assert.throws(() => stream.open(scope, randomUUID()), statusCode(503));
  calls[1].resolve(phrase);
  await setImmediate();
  assert.throws(() => stream.status(scope, finalId), statusCode(404));
});
