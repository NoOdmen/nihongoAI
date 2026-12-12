import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { openProgress } from '../lib/progress.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const content = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-listening.json'), 'utf8'));
const dictation = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-dictation.json'), 'utf8'));
const comprehension = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-comprehension.json'), 'utf8'));
const retell = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-retell.json'), 'utf8'));
const colloquial = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-colloquial.json'), 'utf8'));
const noise = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-noise.json'), 'utf8'));
const translationBank = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-listening-translations.json'), 'utf8'));
const wording = new Map(translationBank.items.map(item => [item.id, item]));

async function api(server, path, input, status = 200, method = 'POST') {
  const response = await fetch(server.url + '/api/' + path, input === undefined ? undefined : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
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
        assert.deepEqual(Object.keys(item).sort(), ['attemptRevision', 'audio', 'feedback', 'id', 'options', 'prompt']);
        assert.equal(item.feedback, null);
        assert.deepEqual(item.options, exercise.options);
        assert.doesNotMatch(JSON.stringify(item), new RegExp(exercise.audio.transcript, 'u'));
        assert.equal(JSON.stringify(item).includes(wording.get(item.id).translation), false);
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
    const answer = { profileId: initial.profileId, attemptContext: initial.attemptContext, attemptRevision: 0,
      version: initial.version, itemId: item.id,
      requestId: randomUUID(), optionId: item.answerId };
    assert.equal((await api(server, path, { ...answer, profileId: randomUUID() }, 409)).code, 'profile_changed');
    assert.equal((await api(server, path, { ...answer, attemptContext: undefined }, 409)).code, 'stale_session');
    assert.equal((await api(server, path, { ...answer, attemptRevision: undefined }, 409)).code, 'stale_session');
    await api(server, path, { ...answer, optionId: 'missing' }, 400);
    await api(server, path, { ...answer, version: 'expired' }, 409);
    assert.deepEqual(await api(server, 'progress/export'), before);

    const [saved, retried] = await Promise.all([api(server, path, answer), api(server, path, answer)]);
    assert.equal((await api(server, path, { ...answer, requestId: randomUUID() }, 409)).code, 'listening_changed');
    assert.equal((await api(server, path)).items.find(entry => entry.id === item.id).attemptRevision, 1);
    assert.deepEqual(saved, retried);
    assert.equal(saved.feedback.correct, true);
    assert.equal(saved.feedback.transcript, item.audio.transcript);
    assert.equal(saved.feedback.translation, wording.get(item.id).translation);
    assert.equal(saved.feedback.explanation, item.explanation);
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
    await api(server, path, { ...answer, requestId: randomUUID(), itemId: untouched.id, optionId: untouched.answerId }, 409);
    assert.notEqual(restored.attemptContext, initial.attemptContext);
    assert.deepEqual(restored.items.find(candidate => candidate.id === item.id).feedback, saved.feedback);
    assert.equal(restored.items.find(candidate => candidate.id === untouched.id).feedback, null);
    assert.equal((await api(server, 'sensei-cafe')).feedback, null);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Два запуска аудирования сохраняют одну попытку исходной ревизии с разными ID', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-listening-race-'));
  const path = 'sensei-cafe/listening';
  let first, second;
  try {
    first = await launch(root, workspace);
    second = await launch(root, workspace);
    const openings = await Promise.all([api(first, path), api(second, path)]);
    const [item] = comprehension.items;
    const before = await api(first, 'session');
    const requests = openings.map(({ profileId, attemptContext, comprehension: bank }, index) => {
      const { attemptRevision } = bank.items.find(exercise => exercise.id === item.id);
      assert.equal(attemptRevision, 0);
      return { profileId, attemptContext, attemptRevision, version: bank.version, itemId: item.id,
        requestId: randomUUID(), answer: index === 0 ? 'одна чашка холодного кофе' : 'холодный кофе' };
    });
    const responses = await Promise.all([first, second].map((server, index) => fetch(server.url + '/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(requests[index]),
    })));
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
    const loser = responses.findIndex(response => response.status === 409);
    assert.equal((await responses[loser].json()).code, 'listening_changed');
    const winner = 1 - loser;
    const accepted = await responses[winner].json();
    assert.equal(accepted.feedback.correct, winner === 0 ? false : null);
    assert.deepEqual(await api([first, second][winner], path, requests[winner]), accepted);
    const after = await api(first, 'progress/export');
    assert.equal(after.senseiCafe.attempts.length, 1);
    assert.equal(after.senseiCafe.attempts[0].id, requests[winner].requestId);
    assert.ok((await api(second, 'session')).stateRevision > before.stateRevision);
  } finally {
    await Promise.all([first, second].map(server => server?.stop()));
    await rm(workspace, { recursive: true, force: true });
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
      assert.deepEqual(Object.keys(item).sort(), ['attemptRevision', 'audio', 'feedback', 'id', 'prompt']);
      assert.deepEqual(Object.keys(item.audio).sort(), ['durationMs', 'label', 'url']);
      assert.equal(item.feedback, null);
      const { audio } = dictation.items[index];
      assert.equal(JSON.stringify(item).includes(audio.transcript), false);
      assert.equal(JSON.stringify(item).includes(wording.get(item.id).translation), false);
      assert.equal(JSON.stringify(item).includes(wording.get(item.id).explanation), false);
      assert.equal(item.audio.url, '/audio/' + audio.file);
      assert.equal(item.audio.durationMs, audio.durationMs);
      const clip = await fetch(server.url + item.audio.url);
      assert.equal(clip.status, 200);
      assert.equal(clip.headers.get('content-type'), 'audio/mpeg');
      assert.equal(createHash('sha256').update(Buffer.from(await clip.arrayBuffer())).digest('hex'), audio.sha256);
    }
    const [item, untouched] = dictation.items;
    const first = { profileId: initial.profileId, attemptContext: initial.attemptContext, attemptRevision: 0,
      version: initial.dictation.version, itemId: item.id,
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
    assert.deepEqual(Object.keys(wrong.feedback).sort(), ['assessment', 'correct', 'createdAt', 'explanation', 'source', 'transcript', 'translation']);
    assert.deepEqual(wrong.feedback.assessment, { entered: first.answer, status: 'incorrect', issues: [] });
    assert.equal(wrong.feedback.correct, false);
    assert.equal(wrong.feedback.transcript, item.audio.transcript);
    assert.equal(wrong.feedback.translation, wording.get(item.id).translation);
    assert.equal(wrong.feedback.explanation, wording.get(item.id).explanation);
    assert.equal(wrong.feedback.source.sourceId, 'nihongoai-sensei-dictation');
    assert.equal(wrong.feedback.source.position.pointer, '/items/0');
    assert.deepEqual(await api(server, path, { ...first, answer: '　' + first.answer + '　' }), wrong);
    await api(server, path, { ...first, answer: '冷たいお茶をください' }, 409);
    await api(server, path, { ...first, version: content.version, itemId: content.items[0].id,
      optionId: content.items[0].answerId, answer: undefined }, 409);

    const saved = await api(server, path, { ...first, attemptRevision: 1, requestId: randomUUID(), answer: correctKana });
    assert.equal(saved.feedback.correct, true);
    assert.deepEqual(saved.feedback.assessment,
      { entered: correctKana, status: 'correct', issues: ['dictation-punctuation'] });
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
    await api(server, path, first, 409);
    assert.deepEqual(await api(server, path, { ...first, attemptContext: recovered.attemptContext }), wrong);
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
      assert.deepEqual(Object.keys(item).sort(), ['attemptRevision', 'audio', 'feedback', 'id', 'prompt']);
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
    const body = { profileId: initial.profileId, attemptContext: initial.attemptContext, attemptRevision: 0,
      version: initial.comprehension.version, itemId: item.id };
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

    const correct = { ...body, attemptRevision: 1, requestId: randomUUID(), answer: '　ДВЕ чашки — холодного кофе！　' };
    assert.equal((await api(server, path, correct)).feedback.correct, true);
    const pending = { ...body, attemptRevision: 2, requestId: randomUUID(), answer: 'холодный кофе' };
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
    await api(server, path, pending, 409);
    assert.deepEqual(await api(server, path, { ...pending, attemptContext: restored.attemptContext }), review);
    await api(server, path, wrong, 409);
    assert.deepEqual(await api(server, path, { ...wrong, attemptContext: restored.attemptContext }), mismatch);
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
      assert.deepEqual(Object.keys(item).sort(), ['attemptRevision', 'audio', 'feedback', 'id', 'prompt']);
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
    const envelope = { profileId: initial.profileId, attemptContext: initial.attemptContext, attemptRevision: 0,
      version: initial.retell.version, itemId: item.id };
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

    const good = { ...envelope, attemptRevision: 1, requestId: randomUUID(), answer: 'Посетитель попросил горячий чёрный чай\r\n' + second };
    const correct = await api(server, path, good);
    assert.equal(correct.feedback.correct, true);
    assert.deepEqual(correct.feedback.criteria.map(detail => detail.status), ['matched', 'matched']);
    const partial = { ...envelope, attemptRevision: 2, requestId: randomUUID(), answer: 'В кафе выбрали горячий напиток.' };
    const review = await api(server, path, partial);
    assert.equal(review.feedback.correct, null);
    assert.deepEqual(review.feedback.criteria.map(detail => detail.status), ['review', 'review']);
    assert.deepEqual(await api(server, path, { ...partial, answer: '　' + partial.answer + '　' }), review);
    const contradictory = { ...envelope, attemptRevision: 3, requestId: randomUUID(), answer: first + ' ' + wrongAssertion + ' ' + second };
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
    await api(server, path, wrong, 409);
    assert.deepEqual(await api(server, path, { ...wrong, attemptContext: restored.attemptContext }), mismatch);
    await api(server, path, contradictory, 409);
    assert.deepEqual(await api(server, path, { ...contradictory, attemptContext: restored.attemptContext }), conflict);
    assert.deepEqual(await api(server, 'progress/export'), after);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Разговорная форма открывает полную запись после явного выбора на том же задании', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-colloquial-http-'));
  const path = 'sensei-cafe/listening';
  let server;
  try {
    server = await launch(root, workspace);
    const before = await api(server, 'progress/export');
    const initial = await api(server, path);
    const [item, untouched] = colloquial.items;
    const fullPath = source => server.url + '/audio/' + source.form.audio.file;
    assert.equal(initial.colloquial.version, colloquial.version);
    assert.equal(initial.colloquial.items.length, 6);
    assert.deepEqual(initial.colloquial.items.map(item => item.id), colloquial.items.map(item => item.id));
    assert.deepEqual(Object.keys(initial.preferences.rates).sort(), ['choice', 'comprehension', 'dictation', 'retell']);
    for (const [index, visible] of initial.colloquial.items.entries()) {
      assert.deepEqual(Object.keys(visible).sort(), ['attemptRevision', 'audio', 'feedback', 'id', 'options', 'prompt']);
      assert.deepEqual(Object.keys(visible.audio).sort(), ['durationMs', 'label', 'url']);
      assert.equal(visible.feedback, null);
      const source = colloquial.items[index];
      assert.deepEqual(visible.options, source.options);
      assert.equal(visible.audio.url, '/audio/' + source.audio.file);
      const serialized = JSON.stringify(visible);
      for (const secret of [source.audio.transcript, source.form.audio.transcript, source.form.audio.file]) {
        assert.equal(serialized.includes(secret), false);
      }
      const clip = await fetch(server.url + visible.audio.url);
      assert.equal(clip.status, 200);
      assert.equal(clip.headers.get('content-type'), 'audio/mpeg');
      assert.equal(createHash('sha256').update(Buffer.from(await clip.arrayBuffer())).digest('hex'), source.audio.sha256);
      for (const method of ['GET', 'HEAD']) {
        const denied = await fetch(fullPath(source), { method, headers: { 'If-None-Match': '*', Range: 'bytes=0-31' } });
        assert.equal(denied.status, 404);
        assert.equal(denied.headers.get('cache-control'), 'no-store');
        assert.notEqual(denied.headers.get('content-type'), 'audio/mpeg');
      }
    }
    assert.equal(item.audio.transcript, '今、店の前で待ってるよ。');
    assert.equal(item.form.audio.transcript, '今、店の前で待っているよ。');
    assert.equal(item.answerId, 'variant-2');
    const envelope = { profileId: initial.profileId, attemptContext: initial.attemptContext, attemptRevision: 0,
      version: initial.colloquial.version, itemId: item.id };
    const wrong = { ...envelope, requestId: randomUUID(), optionId: item.options.find(option => option.id !== item.answerId).id };
    for (const [change, status] of [
      [{ profileId: randomUUID() }, 409], [{ version: 'expired' }, 409], [{ itemId: retell.items[0].id }, 404],
      [{ optionId: 'absent' }, 400], [{ requestId: 'not-an-id' }, 400],
      [{ answer: 'Ждёт перед магазином' }, 400], [{ answer: 'Ждёт перед магазином', optionId: undefined }, 400],
    ]) await api(server, path, { ...wrong, ...change }, status);
    assert.equal((await fetch(fullPath(item))).status, 404);
    assert.deepEqual(await api(server, 'progress/export'), before);

    const [checked, replay] = await Promise.all([api(server, path, wrong), api(server, path, wrong)]);
    assert.deepEqual(checked, replay);
    assert.equal(checked.version, colloquial.version);
    const feedback = checked.feedback;
    assert.deepEqual(Object.keys(feedback).sort(),
      ['correct', 'createdAt', 'expected', 'explanation', 'form', 'source', 'transcript', 'translation']);
    assert.equal(feedback.correct, false);
    assert.equal(feedback.expected, 'Ждёт перед магазином');
    assert.equal(feedback.translation, 'Я сейчас жду перед магазином.');
    assert.equal(feedback.transcript, item.audio.transcript);
    assert.equal(feedback.explanation, item.explanation);
    assert.equal(feedback.source.sourceId, 'nihongoai-sensei-colloquial');
    assert.equal(feedback.source.position.pointer, '/items/0');
    assert.deepEqual(feedback.form, { short: 'てる', full: 'ている', audio: { url: '/audio/' + item.form.audio.file,
      durationMs: item.form.audio.durationMs, label: item.form.audio.label } });
    const full = await fetch(server.url + feedback.form.audio.url);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-type'), 'audio/mpeg');
    assert.equal(full.headers.get('cache-control'), 'no-store');
    assert.equal(createHash('sha256').update(Buffer.from(await full.arrayBuffer())).digest('hex'), item.form.audio.sha256);
    assert.equal((await fetch(server.url + feedback.form.audio.url, { method: 'HEAD' })).status, 200);
    assert.equal((await fetch(fullPath(untouched))).status, 404);
    assert.equal((await fetch(server.url + '/audio/' + retell.items[0].criteria[0].audio.file)).status, 404);
    await api(server, path, { ...wrong, optionId: item.answerId }, 409);
    await api(server, path, { ...wrong, version: content.version, itemId: content.items[0].id, optionId: content.items[0].answerId }, 409);
    const correct = await api(server, path, { ...envelope, attemptRevision: 1, requestId: randomUUID(), optionId: item.answerId });
    assert.equal(correct.feedback.correct, true);
    const after = await api(server, 'progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.deepEqual(after.senseiCafe.attempts.map(({ sceneId, contentVersion, correct }) => ({ sceneId, contentVersion, correct })), [
      { sceneId: item.id, contentVersion: colloquial.version, correct: false },
      { sceneId: item.id, contentVersion: colloquial.version, correct: true },
    ]);
    for (const attempt of after.senseiCafe.attempts) {
      assert.deepEqual(Object.keys(attempt).sort(), ['contentVersion', 'correct', 'createdAt', 'id', 'sceneId', 'sequence']);
    }

    await server.stop();
    server = await launch(root, workspace);
    const restored = await api(server, path);
    for (const bank of ['items', 'dictation', 'comprehension', 'retell', 'preferences']) {
      assert.deepEqual(restored[bank], initial[bank]);
    }
    assert.deepEqual(restored.colloquial.items[0].feedback, correct.feedback);
    assert.equal(restored.colloquial.items[1].feedback, null);
    assert.equal((await fetch(fullPath(item))).status, 200);
    assert.equal((await fetch(fullPath(untouched))).status, 404);
    await api(server, path, wrong, 409);
    assert.deepEqual(await api(server, path, { ...wrong, attemptContext: restored.attemptContext }), checked);
    assert.deepEqual(await api(server, 'progress/export'), after);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Аудирование с шумом открывает чистую запись только после ответа на это задание', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-noise-http-'));
  const path = 'sensei-cafe/listening';
  let server;
  const cleanPath = item => server.url + '/audio/' + item.cleanAudio.file;
  async function checkClip(url, spec) {
    const clip = await fetch(url);
    assert.equal(clip.status, 200);
    assert.equal(clip.headers.get('content-type'), 'audio/mpeg');
    assert.equal(clip.headers.get('cache-control'), 'no-store');
    assert.equal(createHash('sha256').update(Buffer.from(await clip.arrayBuffer())).digest('hex'), spec.sha256);
  }
  try {
    server = await launch(root, workspace);
    const before = await api(server, 'progress/export');
    const initial = await api(server, path);
    assert.equal(initial.noise.version, 'sensei-noise-v1');
    assert.equal(initial.noise.items.length, 6);
    assert.deepEqual(initial.noise.items.map(item => item.id), noise.items.map(item => item.id));
    for (const [index, visible] of initial.noise.items.entries()) {
      const source = noise.items[index];
      assert.deepEqual(visible, { id: source.id, prompt: source.prompt, options: source.options, feedback: null, attemptRevision: 0,
        audio: { url: '/audio/' + source.audio.file, durationMs: source.audio.durationMs, label: source.audio.label } });
      await checkClip(server.url + visible.audio.url, source.audio);
      for (const method of ['GET', 'HEAD']) {
        const denied = await fetch(cleanPath(source), { method, headers: { 'If-None-Match': '*', Range: 'bytes=0-31' } });
        assert.equal(denied.status, 404);
        assert.equal(denied.headers.get('cache-control'), 'no-store');
        assert.notEqual(denied.headers.get('content-type'), 'audio/mpeg');
      }
    }

    const [item, untouched] = noise.items;
    const wrong = { profileId: initial.profileId, attemptContext: initial.attemptContext, attemptRevision: 0,
      version: noise.version, itemId: item.id,
      requestId: randomUUID(), optionId: 'variant-1' };
    for (const [change, status] of [
      [{ profileId: randomUUID() }, 409], [{ version: 'expired' }, 409], [{ itemId: colloquial.items[0].id }, 404],
      [{ optionId: 'absent' }, 400], [{ requestId: 'invalid' }, 400], [{ answer: 'Самостоятельно' }, 400],
      [{ answer: 'Самостоятельно', optionId: undefined }, 400],
    ]) await api(server, path, { ...wrong, ...change }, status);
    assert.deepEqual(await api(server, 'progress/export'), before);
    assert.equal((await fetch(cleanPath(item))).status, 404);

    const [checked, replay] = await Promise.all([api(server, path, wrong), api(server, path, wrong)]);
    assert.deepEqual(checked, replay);
    assert.equal(checked.version, noise.version);
    assert.equal(checked.itemId, item.id);
    const { feedback } = checked;
    assert.deepEqual(Object.keys(feedback).sort(),
      ['cleanAudio', 'correct', 'createdAt', 'expected', 'explanation', 'source', 'transcript', 'translation']);
    assert.equal(feedback.correct, false);
    assert.equal(feedback.expected, 'Налить воду самостоятельно');
    assert.equal(feedback.transcript, 'お水はセルフサービスです。');
    assert.equal(feedback.translation, 'Воду здесь наливают самостоятельно.');
    assert.equal(feedback.explanation, item.explanation);
    assert.equal(feedback.source.sourceId, 'nihongoai-sensei-noise');
    assert.equal(feedback.source.position.pointer, '/items/0');
    assert.deepEqual(feedback.cleanAudio, { url: '/audio/' + item.cleanAudio.file,
      durationMs: item.audio.durationMs, label: item.cleanAudio.label });
    await checkClip(server.url + feedback.cleanAudio.url, item.cleanAudio);
    assert.equal((await fetch(cleanPath(item), { method: 'HEAD' })).status, 200);
    assert.equal((await fetch(cleanPath(untouched))).status, 404);
    assert.equal((await fetch(server.url + '/audio/' + colloquial.items[0].form.audio.file)).status, 404);
    await api(server, path, { ...wrong, optionId: item.answerId }, 409);
    await api(server, path, { ...wrong, version: content.version, itemId: content.items[0].id, optionId: content.items[0].answerId }, 409);
    const correct = await api(server, path, { ...wrong, attemptRevision: 1, requestId: randomUUID(), optionId: item.answerId });
    assert.equal(correct.feedback.correct, true);

    const after = await api(server, 'progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.deepEqual(after.senseiCafe.attempts.map(({ sceneId, contentVersion, correct }) => ({ sceneId, contentVersion, correct })), [
      { sceneId: item.id, contentVersion: noise.version, correct: false },
      { sceneId: item.id, contentVersion: noise.version, correct: true },
    ]);
    for (const attempt of after.senseiCafe.attempts) {
      assert.deepEqual(Object.keys(attempt).sort(), ['contentVersion', 'correct', 'createdAt', 'id', 'sceneId', 'sequence']);
    }

    await server.stop();
    server = await launch(root, workspace);
    const restored = await api(server, path);
    for (const bank of ['items', 'dictation', 'comprehension', 'retell', 'colloquial', 'preferences']) {
      assert.deepEqual(restored[bank], initial[bank]);
    }
    assert.deepEqual(restored.noise.items[0].feedback, correct.feedback);
    assert.equal(restored.noise.items[1].feedback, null);
    assert.equal((await fetch(cleanPath(item))).status, 200);
    assert.equal((await fetch(cleanPath(untouched), { method: 'HEAD' })).status, 404);
    await api(server, path, wrong, 409);
    assert.deepEqual(await api(server, path, { ...wrong, attemptContext: restored.attemptContext }), checked);
    assert.deepEqual(await api(server, 'progress/export'), after);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Настройки аудирования сохраняют языки и отдельные скорости, проверяют ревизию и переживают перезапуск', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-listening-preferences-http-'));
  const path = 'sensei-cafe/listening';
  let server;
  try {
    server = await launch(root, workspace);
    const opening = await api(server, path);
    const workspaceBefore = (await api(server, 'sensei-workspace')).preferences;
    const exported = await api(server, 'progress/export');
    const put = (body, status) => api(server, path + '/preferences', body, status, 'PUT');
    assert.deepEqual(opening.preferences, { revision: 0, updatedAt: null, showJapanese: false, showRussian: false,
      rates: { choice: 1, dictation: 1, comprehension: 1, retell: 1 } });
    const first = { profileId: opening.profileId, attemptContext: opening.attemptContext, revision: 0, showJapanese: true, showRussian: false,
      rates: { choice: 0.8, dictation: 1, comprehension: 0.8, retell: 1 } };
    const otherProfile = await put({ ...first, profileId: randomUUID() }, 409);
    assert.equal(otherProfile.code, 'profile_changed');
    for (const change of [
      { showJapanese: 'true' }, { showRussian: null }, { showRussian: undefined }, { revision: '0' }, { revision: -1 },
      { rates: { ...first.rates, retell: '0.8' } }, { rates: { ...first.rates, dictation: 1.15 } },
      { rates: { choice: 1, dictation: 1, comprehension: 1 } }, { rates: { ...first.rates, other: 1 } },
      { rates: null }, { extra: 'field' },
    ]) await put({ ...first, ...change }, 400);
    assert.deepEqual((await api(server, path)).preferences, opening.preferences);

    const [saved, receipt] = await Promise.all([put(first), put(first)]);
    assert.deepEqual(saved, receipt);
    assert.equal(saved.profileId, opening.profileId);
    assert.equal(saved.preferences.revision, 1);
    assert.ok(Number.isFinite(Date.parse(saved.preferences.updatedAt)));
    assert.equal(saved.preferences.showJapanese, true);
    assert.equal(saved.preferences.showRussian, false);
    assert.deepEqual(saved.preferences.rates, first.rates);
    assert.deepEqual(await put({ ...first, revision: 1 }), saved);

    const second = { ...first, revision: 1, showJapanese: false, showRussian: true,
      rates: { choice: 1, dictation: 0.8, comprehension: 1, retell: 0.8 } };
    const stale = await put({ ...second, revision: 0 }, 409);
    assert.deepEqual(Object.keys(stale).sort(), ['error', 'preferences', 'profileId']);
    assert.equal(stale.profileId, opening.profileId);
    assert.deepEqual(stale.preferences, saved.preferences);
    const updated = await put(second);
    assert.equal(updated.preferences.revision, 2);
    assert.equal(updated.preferences.showJapanese, false);
    assert.equal(updated.preferences.showRussian, true);
    assert.deepEqual(updated.preferences.rates, second.rates);
    assert.deepEqual(await api(server, path), { ...opening, preferences: updated.preferences });
    assert.deepEqual((await api(server, 'sensei-workspace')).preferences, workspaceBefore);
    const after = await api(server, 'progress/export');
    assert.deepEqual(after.preferences, exported.preferences);
    assert.deepEqual(after.attempts, exported.attempts);
    assert.deepEqual(after.memory, exported.memory);
    assert.deepEqual(after.senseiCafe, exported.senseiCafe);

    await server.stop();
    server = await launch(root, workspace);
    const restored = await api(server, path);
    assert.match(restored.attemptContext, /^[a-f0-9]{64}$/u);
    assert.notEqual(restored.attemptContext, opening.attemptContext);
    assert.deepEqual(restored, { ...opening, attemptContext: restored.attemptContext, preferences: updated.preferences });
    const staleSession = await put({ ...first, revision: restored.preferences.revision }, 409);
    assert.equal(staleSession.code, 'stale_session');
    assert.deepEqual(await api(server, 'progress/export'), after);
    assert.deepEqual(await put({ ...second, attemptContext: restored.attemptContext }), updated);
    assert.deepEqual((await api(server, 'sensei-workspace')).preferences, workspaceBefore);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Все девять прежних квитанций получают переводы без переписывания истории', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-listening-translations-http-'));
  const path = 'sensei-cafe/listening';
  const course = loadCourse(join(root, 'public', 'course.json'));
  const time = new Date('2026-12-10T12:34:56.000Z');
  const previous = [content, dictation].flatMap(bank => bank.items.map(item => ({
    item, version: bank.version, requestId: randomUUID(),
  })));
  let server;
  try {
    const profile = openProgress(join(workspace, progressFilename), course);
    try {
      for (const { item, version, requestId } of previous) {
        const answer = item.answerId ?? item.accepted[0].trim();
        assert.deepEqual(profile.senseiCafeProgress.record({ sceneId: item.id, contentVersion: version,
          requestId, answer, correct: true }, time), { correct: true, createdAt: time.toISOString() });
      }
    } finally {
      profile.close();
    }
    server = await launch(root, workspace);
    const opening = await api(server, path);
    assert.equal(opening.version, content.version);
    assert.equal(opening.dictation.version, dictation.version);
    const history = await api(server, 'progress/export');
    assert.equal(history.senseiCafe.attempts.length, translationBank.items.length);
    const results = new Map([...opening.items, ...opening.dictation.items].map(item => [item.id, item.feedback]));
    for (const { item, version, requestId } of previous) {
      const current = results.get(item.id);
      assert.equal(current.createdAt, time.toISOString());
      assert.equal(current.translation, wording.get(item.id).translation);
      if (version === dictation.version) {
        const oldTranslation = /^«([^»]+)»\.\s*/u.exec(item.explanation);
        assert.ok(oldTranslation);
        assert.equal(current.explanation, wording.get(item.id).explanation);
        assert.equal(current.explanation, item.explanation.slice(oldTranslation[0].length));
        assert.equal(current.explanation.includes(oldTranslation[1]), false);
        assert.equal(current.explanation.includes(current.translation), false);
      } else {
        assert.equal(current.explanation, item.explanation);
      }
      const response = await api(server, path, { profileId: opening.profileId, attemptContext: opening.attemptContext, attemptRevision: 0, version, itemId: item.id, requestId,
        ...(item.answerId ? { optionId: item.answerId } : { answer: item.accepted[0] }) });
      assert.deepEqual(response, { profileId: opening.profileId, version, itemId: item.id, feedback: current,
        recommendation: opening.recommendation });
    }
    assert.deepEqual(await api(server, 'progress/export'), history);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Рекомендация аудирования меняется после первых ответов на разные задания и переживает перезапуск', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-listening-recommendation-http-'));
  const mainProfile = join(workspace, 'main');
  const path = 'sensei-cafe/listening';
  const banks = { choice: content, dictation, comprehension, retell, colloquial, noise };
  let server;
  let profileId, attemptContext;
  function toItem(recommendation, mode) {
    assert.ok(recommendation);
    assert.deepEqual(Object.keys(recommendation).sort(), ['itemId', 'mode', 'reason', 'version']);
    assert.equal(recommendation.mode, mode);
    assert.equal(recommendation.version, banks[mode].version);
    assert.ok(typeof recommendation.reason === 'string' && recommendation.reason.trim().length > 0);
    const item = banks[mode].items.find(item => item.id === recommendation.itemId);
    assert.ok(item);
    return item;
  }
  function input(mode, item, answer) {
    return { profileId, attemptContext, attemptRevision: 0, version: banks[mode].version, itemId: item.id, requestId: randomUUID(),
      ...(item.options ? { optionId: answer ?? item.answerId } : { answer: answer ?? item.accepted?.[0] ?? item.expected }) };
  }
  async function send(request) {
    const saved = await api(server, path, request);
    assert.deepEqual(saved.recommendation, (await api(server, path)).recommendation);
    return saved;
  }
  function wrongRetell(item) {
    const [first, second] = item.criteria;
    return first.misconceptions[0] + ' ' + second.expected;
  }
  try {
    server = await launch(root, mainProfile);
    const before = await api(server, 'progress/export');
    const opening = await api(server, path);
    profileId = opening.profileId;
    attemptContext = opening.attemptContext;
    const firstChoice = toItem(opening.recommendation, 'choice');
    assert.deepEqual((await api(server, path)).recommendation, opening.recommendation);
    assert.deepEqual(await api(server, 'progress/export'), before);
    assert.deepEqual(Object.keys(opening).sort(),
      ['attemptContext', 'colloquial', 'comprehension', 'dictation', 'items', 'noise', 'preferences', 'profileId', 'recommendation', 'retell', 'version']);
    assert.equal(opening.items.find(item => item.id === firstChoice.id).feedback, null);

    for (const mode of ['dictation', 'colloquial']) {
      const saved = await send(input(mode, banks[mode].items[0]));
      assert.equal(saved.feedback.correct, true);
      assert.deepEqual(saved.recommendation, opening.recommendation);
    }

    const firstRequest = input('choice', firstChoice);
    const first = await send(firstRequest);
    assert.equal(first.feedback.correct, true);
    const secondChoice = toItem(first.recommendation, 'choice');
    assert.notEqual(secondChoice.id, firstChoice.id);
    assert.deepEqual(await send(firstRequest), first);
    assert.deepEqual((await send({ ...input('choice', firstChoice), attemptRevision: 1 })).recommendation, first.recommendation);

    const second = await send(input('choice', secondChoice));
    const reviewItem = toItem(second.recommendation, 'comprehension');
    const replay = await send(firstRequest);
    assert.deepEqual(replay.feedback, first.feedback);
    assert.deepEqual(replay.recommendation, second.recommendation);

    const review = await send(input('comprehension', reviewItem, 'Нужна дополнительная сверка.'));
    assert.equal(review.feedback.correct, null);
    const firstOpenItem = toItem(review.recommendation, 'comprehension');
    assert.notEqual(firstOpenItem.id, reviewItem.id);
    const reviewedAgain = await send({ ...input('comprehension', reviewItem), attemptRevision: 1 });
    assert.equal(reviewedAgain.feedback.correct, true);
    assert.deepEqual(reviewedAgain.recommendation, review.recommendation);

    const firstOpen = await send(input('comprehension', firstOpenItem));
    assert.equal(firstOpen.feedback.correct, true);
    const secondOpenItem = toItem(firstOpen.recommendation, 'comprehension');
    assert.ok(![firstOpenItem.id, reviewItem.id].includes(secondOpenItem.id));
    const secondOpen = await send(input('comprehension', secondOpenItem));
    assert.equal(secondOpen.feedback.correct, true);
    const firstRetell = toItem(secondOpen.recommendation, 'retell');
    assert.equal((await api(server, path)).retell.items.find(item => item.id === firstRetell.id).feedback, null);
    const firstRetellResult = await send(input('retell', firstRetell, wrongRetell(firstRetell)));
    assert.equal(firstRetellResult.feedback.correct, false);
    const secondRetell = toItem(firstRetellResult.recommendation, 'retell');
    assert.notEqual(firstRetell.id, secondRetell.id);
    const secondRetellResult = await send(input('retell', secondRetell, wrongRetell(secondRetell)));
    assert.equal(secondRetellResult.feedback.correct, false);
    const lower = toItem(secondRetellResult.recommendation, 'comprehension');
    assert.ok(![firstOpenItem.id, secondOpenItem.id, reviewItem.id].includes(lower.id));

    const after = await api(server, 'progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.equal(after.senseiCafe.attempts.length, 11);
    assert.equal(Object.hasOwn(after, 'recommendation'), false);

    await server.stop();
    server = await launch(root, mainProfile);
    const restored = await api(server, path);
    assert.equal(restored.profileId, profileId);
    assert.deepEqual(restored.recommendation, secondRetellResult.recommendation);
    assert.deepEqual(await api(server, 'progress/export'), after);
    const restoredReplay = await send({ ...firstRequest, attemptContext: restored.attemptContext });
    assert.deepEqual(restoredReplay.feedback, first.feedback);
    assert.deepEqual(restoredReplay.recommendation, restored.recommendation);
    assert.deepEqual(await api(server, 'progress/export'), after);

    await server.stop();
    server = await launch(root, join(workspace, 'fresh'));
    const unrelatedBefore = await api(server, 'progress/export');
    const isolated = await api(server, path);
    assert.notEqual(isolated.profileId, profileId);
    assert.deepEqual(isolated.recommendation, opening.recommendation);
    await api(server, path, firstRequest, 409);
    assert.deepEqual(await api(server, 'progress/export'), unrelatedBefore);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Рекомендация пропускает уже выполненные задания дополнительных режимов и заканчивается после исчерпания банка', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-listening-exhaustion-http-'));
  const path = 'sensei-cafe/listening';
  const course = loadCourse(join(root, 'public', 'course.json'));
  let server;
  try {
    const profile = openProgress(join(workspace, progressFilename), course);
    try {
      for (const bank of [content, comprehension, retell, noise, colloquial, dictation]) {
        const supplemental = bank === colloquial || bank === dictation;
        const finished = supplemental ? bank.items.slice(0, -1) : bank.items;
        for (const item of finished) {
          const result = profile.senseiCafeProgress.record({
            requestId: randomUUID(), sceneId: item.id, contentVersion: bank.version,
            answer: item.answerId ?? item.accepted?.[0] ?? item.expected, correct: true,
            ...(item.criteria ? { criteria: item.criteria.map(() => 'matched') } : {}),
          });
          assert.equal(result.correct, true);
        }
      }
    } finally {
      profile.close();
    }

    server = await launch(root, workspace);
    const opening = await api(server, path);
    const lastColloquial = colloquial.items.at(-1);
    const lastDictation = dictation.items.at(-1);
    assert.equal(opening.recommendation.mode, 'colloquial');
    assert.equal(opening.recommendation.itemId, lastColloquial.id);
    const base = { profileId: opening.profileId, attemptContext: opening.attemptContext, attemptRevision: 0 };
    const colloquialDone = await api(server, path, { ...base, requestId: randomUUID(), version: colloquial.version,
      itemId: lastColloquial.id, optionId: lastColloquial.answerId });
    assert.equal(colloquialDone.recommendation.mode, 'dictation');
    assert.equal(colloquialDone.recommendation.itemId, lastDictation.id);
    const dictationDone = await api(server, path, { ...base, requestId: randomUUID(), version: dictation.version,
      itemId: lastDictation.id, answer: lastDictation.accepted[0] });
    assert.equal(dictationDone.recommendation, null);
    assert.equal((await api(server, path)).recommendation, null);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
