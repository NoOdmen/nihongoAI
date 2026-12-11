import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const content = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-listening.json'), 'utf8'));
const dictation = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-dictation.json'), 'utf8'));
const comprehension = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-comprehension.json'), 'utf8'));
const retell = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-retell.json'), 'utf8'));

async function api(server, path, input, status = 200) {
  const response = await fetch(server.url + '/api/' + path, input === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

test('Аудирование выдаёт аудио без расшифровки и хранит идемпотентный результат отдельно от заказа', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-listening-http-'));
  let server;
  const path = 'sensei-cafe/listening';
  try {
    server = await launch(root, workspace);
    const before = await api(server, 'progress/export');
    const cafe = await api(server, 'sensei-cafe');
    const initial = await api(server, path);
    assert.equal(initial.profileId, cafe.profileId);
    assert.equal(initial.version, content.version);
    assert.deepEqual(initial.items.map(item => item.id), content.items.map(item => item.id));
    for (const [publicAudio, registered] of [
      [cafe.playback.opening, content.opening], [cafe.playback.closing, content.closing],
      ...initial.items.map((item, index) => {
        const exercise = content.items[index];
        assert.deepEqual(Object.keys(item).sort(), ['audio', 'feedback', 'id', 'options', 'prompt']);
        assert.equal(item.feedback, null);
        assert.deepEqual(item.options, exercise.options);
        assert.doesNotMatch(JSON.stringify(item), new RegExp(exercise.audio.transcript, 'u'));
        return [item.audio, exercise.audio];
      }),
    ]) {
      assert.deepEqual(Object.keys(publicAudio).sort(), ['durationMs', 'label', 'url']);
      assert.equal(publicAudio.url, '/audio/' + registered.file);
      const clip = await fetch(server.url + publicAudio.url);
      assert.equal(clip.status, 200);
      assert.equal(clip.headers.get('content-type'), 'audio/mpeg');
      assert.equal(createHash('sha256').update(Buffer.from(await clip.arrayBuffer())).digest('hex'), registered.sha256);
    }
    assert.deepEqual(await api(server, 'progress/export'), before);

    const [item, untouched] = content.items;
    const answer = { profileId: initial.profileId, version: initial.version, itemId: item.id,
      requestId: randomUUID(), optionId: item.answerId };
    await api(server, path, { ...answer, profileId: randomUUID() }, 409);
    await api(server, path, { ...answer, optionId: 'missing' }, 400);
    await api(server, path, { ...answer, version: 'expired' }, 409);
    assert.deepEqual(await api(server, 'progress/export'), before);

    const [saved, retried] = await Promise.all([api(server, path, answer), api(server, path, answer)]);
    assert.deepEqual(saved, retried);
    assert.equal(saved.feedback.correct, true);
    assert.equal(saved.feedback.transcript, item.audio.transcript);
    assert.equal(saved.feedback.source.position.pointer, '/items/0');
    const otherOption = item.options.find(option => option.id !== item.answerId).id;
    await api(server, path, { ...answer, optionId: otherOption }, 409);
    const after = await api(server, 'progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.equal(after.senseiCafe.attempts.length, 1);
    assert.equal(after.senseiCafe.attempts[0].sceneId, item.id);
    assert.equal(Object.hasOwn(after.senseiCafe.attempts[0], 'answer'), false);

    await server.stop();
    server = await launch(root, workspace);
    const restored = await api(server, path);
    assert.deepEqual(restored.items.find(candidate => candidate.id === item.id).feedback, saved.feedback);
    assert.equal(restored.items.find(candidate => candidate.id === untouched.id).feedback, null);
    assert.equal((await api(server, 'sensei-cafe')).feedback, null);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Диктант проверяет японский ответ, открывает разбор после отправки и переживает перезапуск', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-dictation-http-'));
  const path = 'sensei-cafe/listening';
  let server;
  try {
    server = await launch(root, workspace);
    const before = await api(server, 'progress/export');
    const initial = await api(server, path);
    assert.equal(initial.version, content.version);
    assert.equal(initial.dictation.version, dictation.version);
    assert.deepEqual(initial.dictation.items.map(item => item.id), dictation.items.map(item => item.id));
    for (const [index, item] of initial.dictation.items.entries()) {
      assert.deepEqual(Object.keys(item).sort(), ['audio', 'feedback', 'id', 'prompt']);
      assert.deepEqual(Object.keys(item.audio).sort(), ['durationMs', 'label', 'url']);
      assert.equal(item.feedback, null);
      const { audio } = dictation.items[index];
      assert.equal(JSON.stringify(item).includes(audio.transcript), false);
      assert.equal(item.audio.url, '/audio/' + audio.file);
      assert.equal(item.audio.durationMs, audio.durationMs);
      const clip = await fetch(server.url + item.audio.url);
      assert.equal(clip.status, 200);
      assert.equal(clip.headers.get('content-type'), 'audio/mpeg');
      assert.equal(createHash('sha256').update(Buffer.from(await clip.arrayBuffer())).digest('hex'), audio.sha256);
    }
    const [item, untouched] = dictation.items;
    const first = { profileId: initial.profileId, version: initial.dictation.version, itemId: item.id,
      requestId: randomUUID(), answer: '冷たいお茶をください。' };
    const correctKana = '　あたたかい おちゃを ください！？　';
    await api(server, path, { ...first, profileId: randomUUID() }, 409);
    await api(server, path, { ...first, version: 'expired' }, 409);
    await api(server, path, { ...first, itemId: content.items[0].id }, 404);
    await api(server, path, { ...first, optionId: null }, 400);
    await api(server, path, { ...first, answer: undefined, optionId: 'accept' }, 400);
    await api(server, path, { ...first, requestId: 'bad-id' }, 400);
    for (const answer of ['English only.', 'Кофе, пожалуйста.', '！？　', 'あ\u202e', 'あ\u0000', 'あ\ud800', 'あ'.repeat(241), 123]) {
      await api(server, path, { ...first, answer }, 400);
    }
    assert.deepEqual(await api(server, 'progress/export'), before);

    const [wrong, replay] = await Promise.all([api(server, path, first), api(server, path, first)]);
    assert.deepEqual(wrong, replay);
    assert.equal(wrong.version, dictation.version);
    assert.deepEqual(Object.keys(wrong.feedback).sort(), ['correct', 'createdAt', 'explanation', 'source', 'transcript']);
    assert.equal(wrong.feedback.correct, false);
    assert.equal(wrong.feedback.transcript, item.audio.transcript);
    assert.equal(wrong.feedback.explanation, item.explanation);
    assert.equal(wrong.feedback.source.sourceId, 'nihongoai-sensei-dictation');
    assert.equal(wrong.feedback.source.position.pointer, '/items/0');
    assert.deepEqual(await api(server, path, { ...first, answer: '　' + first.answer + '　' }), wrong);
    await api(server, path, { ...first, answer: '冷たいお茶をください' }, 409);
    await api(server, path, { ...first, version: content.version, itemId: content.items[0].id,
      optionId: content.items[0].answerId, answer: undefined }, 409);

    const saved = await api(server, path, { ...first, requestId: randomUUID(), answer: correctKana });
    assert.equal(saved.feedback.correct, true);
    const after = await api(server, 'progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.deepEqual(after.senseiCafe.attempts.map(({ sceneId, contentVersion, correct }) => ({ sceneId, contentVersion, correct })), [
      { sceneId: item.id, contentVersion: dictation.version, correct: false },
      { sceneId: item.id, contentVersion: dictation.version, correct: true },
    ]);
    for (const attempt of after.senseiCafe.attempts) {
      assert.deepEqual(Object.keys(attempt).sort(), ['contentVersion', 'correct', 'createdAt', 'id', 'sceneId', 'sequence']);
    }
    const serialized = JSON.stringify(after.senseiCafe);
    assert.equal(serialized.includes(first.answer), false);
    assert.equal(serialized.includes(correctKana.trim()), false);

    await server.stop();
    server = await launch(root, workspace);
    const recovered = await api(server, path);
    assert.deepEqual(recovered.items, initial.items);
    assert.deepEqual(recovered.dictation.items.find(exercise => exercise.id === item.id).feedback, saved.feedback);
    assert.equal(recovered.dictation.items.find(exercise => exercise.id === untouched.id).feedback, null);
    assert.deepEqual(await api(server, path, first), wrong);
    assert.deepEqual(await api(server, 'progress/export'), after);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Открытая проверка аудирования сохраняет верный ответ, явную ошибку и самопроверку раздельно', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-comprehension-http-'));
  const path = 'sensei-cafe/listening';
  let server;
  try {
    server = await launch(root, workspace);
    const before = await api(server, 'progress/export');
    const initial = await api(server, path);
    assert.equal(initial.version, content.version);
    assert.equal(initial.dictation.version, dictation.version);
    assert.equal(initial.comprehension.version, comprehension.version);
    assert.deepEqual(initial.comprehension.items.map(item => item.id), comprehension.items.map(item => item.id));
    for (const [index, item] of initial.comprehension.items.entries()) {
      assert.deepEqual(Object.keys(item).sort(), ['audio', 'feedback', 'id', 'prompt']);
      assert.deepEqual(Object.keys(item.audio).sort(), ['durationMs', 'label', 'url']);
      assert.equal(item.feedback, null);
      const { audio, expected, translation } = comprehension.items[index];
      const publicItem = JSON.stringify(item);
      assert.equal(publicItem.includes(audio.transcript), false);
      assert.equal(publicItem.includes(translation), false);
      assert.equal(publicItem.includes(expected), false);
      assert.equal(item.audio.url, '/audio/' + audio.file);
      assert.equal(item.audio.durationMs, audio.durationMs);
      const clip = await fetch(server.url + item.audio.url);
      assert.equal(clip.status, 200);
      assert.equal(clip.headers.get('content-type'), 'audio/mpeg');
      assert.equal(createHash('sha256').update(Buffer.from(await clip.arrayBuffer())).digest('hex'), audio.sha256);
    }
    const [item, untouched] = comprehension.items;
    const body = { profileId: initial.profileId, version: initial.comprehension.version, itemId: item.id };
    const wrong = { ...body, requestId: randomUUID(), answer: 'ОДНА чашка холодного кофе.' };
    await api(server, path, { ...wrong, profileId: randomUUID() }, 409);
    await api(server, path, { ...wrong, version: 'expired' }, 409);
    await api(server, path, { ...wrong, itemId: dictation.items[0].id }, 404);
    await api(server, path, { ...wrong, optionId: null }, 400);
    await api(server, path, { ...wrong, requestId: 'bad-id' }, 400);
    for (const answer of ['', '!?', '　', 'кофе\u202e', 'кофе\u0000', 'кофе\ud800', 'а'.repeat(241), 2]) {
      await api(server, path, { ...wrong, answer }, 400);
    }
    assert.deepEqual(await api(server, 'progress/export'), before);

    const [mismatch, replayedError] = await Promise.all([api(server, path, wrong), api(server, path, wrong)]);
    assert.deepEqual(mismatch, replayedError);
    assert.equal(mismatch.feedback.correct, false);
    assert.equal(mismatch.version, comprehension.version);
    assert.deepEqual(Object.keys(mismatch.feedback).sort(),
      ['correct', 'createdAt', 'expected', 'explanation', 'source', 'transcript', 'translation']);
    assert.equal(mismatch.feedback.expected, item.expected);
    assert.equal(mismatch.feedback.transcript, item.audio.transcript);
    assert.equal(mismatch.feedback.translation, item.translation);
    assert.equal(mismatch.feedback.explanation, item.explanation);
    assert.equal(mismatch.feedback.source.sourceId, 'nihongoai-sensei-comprehension');
    assert.equal(mismatch.feedback.source.position.pointer, '/items/0');

    const correct = { ...body, requestId: randomUUID(), answer: '　ДВЕ чашки — холодного кофе！　' };
    assert.equal((await api(server, path, correct)).feedback.correct, true);
    const pending = { ...body, requestId: randomUUID(), answer: 'холодный кофе' };
    const review = await api(server, path, pending);
    assert.equal(review.feedback.correct, null);
    assert.deepEqual(await api(server, path, { ...pending, answer: '　холодный кофе　' }), review);
    await api(server, path, { ...pending, answer: 'Холодный кофе.' }, 409);
    await api(server, path, { ...pending, version: dictation.version, itemId: dictation.items[0].id,
      answer: dictation.items[0].accepted[0] }, 409);
    await api(server, path, { ...pending, optionId: 'extra' }, 400);

    const after = await api(server, 'progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.deepEqual(after.senseiCafe.attempts.map(({ sceneId, contentVersion, correct }) => ({ sceneId, contentVersion, correct })), [
      { sceneId: item.id, contentVersion: comprehension.version, correct: false },
      { sceneId: item.id, contentVersion: comprehension.version, correct: true },
      { sceneId: item.id, contentVersion: comprehension.version, correct: null },
    ]);
    for (const attempt of after.senseiCafe.attempts) {
      assert.deepEqual(Object.keys(attempt).sort(), ['contentVersion', 'correct', 'createdAt', 'id', 'sceneId', 'sequence']);
    }

    await server.stop();
    server = await launch(root, workspace);
    const restored = await api(server, path);
    assert.deepEqual(restored.items, initial.items);
    assert.deepEqual(restored.dictation, initial.dictation);
    assert.deepEqual(restored.comprehension.items.find(exercise => exercise.id === item.id).feedback, review.feedback);
    assert.equal(restored.comprehension.items.find(exercise => exercise.id === untouched.id).feedback, null);
    assert.deepEqual(await api(server, path, pending), review);
    assert.deepEqual(await api(server, path, wrong), mismatch);
    assert.deepEqual(await api(server, 'progress/export'), after);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Пересказ открывает отдельные детали после ответа и сохраняет их оценки после перезапуска', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-retell-http-'));
  const path = 'sensei-cafe/listening';
  let server;
  try {
    server = await launch(root, workspace);
    const before = await api(server, 'progress/export');
    const initial = await api(server, path);
    assert.equal(initial.retell.version, retell.version);
    assert.deepEqual(initial.retell.items.map(item => item.id), retell.items.map(item => item.id));
    for (const [index, item] of initial.retell.items.entries()) {
      assert.deepEqual(Object.keys(item).sort(), ['audio', 'feedback', 'id', 'prompt']);
      assert.equal(item.feedback, null);
      assert.deepEqual(Object.keys(item.audio).sort(), ['durationMs', 'label', 'url']);
      const source = retell.items[index];
      for (const secret of [source.expected, source.translation, source.audio.transcript, ...source.criteria.map(detail => detail.audio.file)]) {
        assert.equal(JSON.stringify(item).includes(secret), false);
      }
      assert.equal(item.audio.url, '/audio/' + source.audio.file);
      const clip = await fetch(server.url + item.audio.url);
      assert.equal(clip.status, 200);
      assert.equal(clip.headers.get('content-type'), 'audio/mpeg');
      assert.equal(createHash('sha256').update(Buffer.from(await clip.arrayBuffer())).digest('hex'), source.audio.sha256);
      for (const detail of source.criteria) {
        for (const method of ['GET', 'HEAD']) {
          const denied = await fetch(server.url + '/audio/' + detail.audio.file, {
            method, headers: { 'If-None-Match': '*', Range: 'bytes=0-31' },
          });
          assert.equal(denied.status, 404);
          assert.equal(denied.headers.get('cache-control'), 'no-store');
          assert.notEqual(denied.headers.get('content-type'), 'audio/mpeg');
        }
      }
    }
    const [item, untouched] = retell.items;
    const [first, second] = item.criteria.map(detail => detail.expected);
    const envelope = { profileId: initial.profileId, version: initial.retell.version, itemId: item.id };
    const wrongAssertion = 'Посетитель заказал холодный чёрный чай.';
    const wrong = { ...envelope, requestId: randomUUID(), answer: wrongAssertion + ' ' + second };
    await api(server, path, { ...wrong, profileId: randomUUID() }, 409);
    await api(server, path, { ...wrong, version: 'expired' }, 409);
    await api(server, path, { ...wrong, itemId: comprehension.items[0].id }, 404);
    await api(server, path, { ...wrong, optionId: null }, 400);
    await api(server, path, { ...wrong, requestId: 'bad-id' }, 400);
    for (const answer of ['!\n?', 'кофе\u202e', 'кофе\u0000', 'кофе\ud800', 'кофе\rчай', 'а'.repeat(241), 2]) {
      await api(server, path, { ...wrong, answer }, 400);
    }
    assert.equal((await fetch(server.url + '/audio/' + item.criteria[0].audio.file)).status, 404);
    assert.deepEqual(await api(server, 'progress/export'), before);

    const [mismatch, replayedError] = await Promise.all([api(server, path, wrong), api(server, path, wrong)]);
    assert.deepEqual(mismatch, replayedError);
    assert.equal(mismatch.version, retell.version);
    assert.equal(mismatch.feedback.correct, false);
    assert.deepEqual(Object.keys(mismatch.feedback).sort(),
      ['correct', 'createdAt', 'criteria', 'expected', 'explanation', 'source', 'transcript', 'translation']);
    assert.equal(mismatch.feedback.source.sourceId, 'nihongoai-sensei-retell');
    assert.equal(mismatch.feedback.source.position.pointer, '/items/0');
    assert.equal(mismatch.feedback.expected, item.expected);
    assert.equal(mismatch.feedback.translation, item.translation);
    assert.equal(mismatch.feedback.transcript, item.audio.transcript);
    assert.equal(mismatch.feedback.explanation, item.explanation);
    for (const [index, entry] of mismatch.feedback.criteria.entries()) {
      const detail = item.criteria[index];
      const audio = { url: '/audio/' + detail.audio.file, label: detail.audio.label, durationMs: detail.audio.durationMs };
      assert.deepEqual(entry, { id: detail.id, label: detail.label, expected: detail.expected,
        status: index === 0 ? 'different' : 'matched', audio });
      const clip = await fetch(server.url + audio.url);
      assert.equal(clip.status, 200);
      assert.equal(clip.headers.get('cache-control'), 'no-store');
      assert.equal(createHash('sha256').update(Buffer.from(await clip.arrayBuffer())).digest('hex'), detail.audio.sha256);
      assert.equal((await fetch(server.url + audio.url, { method: 'HEAD' })).status, 200);
    }
    assert.equal((await fetch(server.url + '/audio/' + untouched.criteria[0].audio.file)).status, 404);

    const good = { ...envelope, requestId: randomUUID(), answer: 'Посетитель попросил горячий чёрный чай\r\n' + second };
    const correct = await api(server, path, good);
    assert.equal(correct.feedback.correct, true);
    assert.deepEqual(correct.feedback.criteria.map(detail => detail.status), ['matched', 'matched']);
    const partial = { ...envelope, requestId: randomUUID(), answer: 'В кафе выбрали горячий напиток.' };
    const review = await api(server, path, partial);
    assert.equal(review.feedback.correct, null);
    assert.deepEqual(review.feedback.criteria.map(detail => detail.status), ['review', 'review']);
    assert.deepEqual(await api(server, path, { ...partial, answer: '　' + partial.answer + '　' }), review);
    const contradictory = { ...envelope, requestId: randomUUID(), answer: first + ' ' + wrongAssertion + ' ' + second };
    const conflict = await api(server, path, contradictory);
    assert.equal(conflict.feedback.correct, null);
    assert.deepEqual(conflict.feedback.criteria.map(detail => detail.status), ['review', 'matched']);
    await api(server, path, { ...contradictory, answer: first + ' ' + second }, 409);

    const after = await api(server, 'progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.deepEqual(after.senseiCafe.attempts.map(({ sceneId, contentVersion, correct, criteria }) => ({
      sceneId, contentVersion, correct, criteria,
    })), [
      { sceneId: item.id, contentVersion: retell.version, correct: false, criteria: ['different', 'matched'] },
      { sceneId: item.id, contentVersion: retell.version, correct: true, criteria: ['matched', 'matched'] },
      { sceneId: item.id, contentVersion: retell.version, correct: null, criteria: ['review', 'review'] },
      { sceneId: item.id, contentVersion: retell.version, correct: null, criteria: ['review', 'matched'] },
    ]);
    for (const attempt of after.senseiCafe.attempts) {
      assert.deepEqual(Object.keys(attempt).sort(), ['contentVersion', 'correct', 'createdAt', 'criteria', 'id', 'sceneId', 'sequence']);
    }

    await server.stop();
    server = await launch(root, workspace);
    const restored = await api(server, path);
    assert.deepEqual(restored.items, initial.items);
    assert.deepEqual(restored.dictation, initial.dictation);
    assert.deepEqual(restored.comprehension, initial.comprehension);
    assert.deepEqual(restored.retell.items[0].feedback, conflict.feedback);
    assert.equal(restored.retell.items[1].feedback, null);
    assert.equal((await fetch(server.url + conflict.feedback.criteria[0].audio.url)).status, 200);
    assert.equal((await fetch(server.url + '/audio/' + untouched.criteria[0].audio.file)).status, 404);
    assert.deepEqual(await api(server, path, wrong), mismatch);
    assert.deepEqual(await api(server, path, contradictory), conflict);
    assert.deepEqual(await api(server, 'progress/export'), after);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
