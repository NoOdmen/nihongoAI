import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

test('очередь, завершение урока и идемпотентность сохраняются в новой сессии сервера', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-api-'));
  const root = resolve(import.meta.dirname, '..');
  let server;
  const prepare = (exerciseId, mode, answer, requestId = randomUUID()) =>
    bindAttempt(server.url, { exerciseId, mode, answer, requestId });
  async function send(attempt) {
    const response = await fetch(server.url + '/api/attempts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(attempt),
    });
    return { status: response.status, ...(await response.json()) };
  }

  try {
    server = await launch(root, data);
    assert.equal((await fetch(server.url)).status, 200);
    const initial = await (await fetch(server.url + '/api/session')).json();
    assert.equal(initial.state.attempts, 0);
    const id = 'introductions-topic';
    const requestId = randomUUID();
    const wrong = await prepare(id, 'lesson', 'を', requestId);
    const error = await send(wrong);
    assert.equal(error.result.correct, false);
    assert.equal(error.result.expected, 'は');
    assert.ok(error.result.explanation);
    assert.deepEqual(error.state.pending, [id]);

    const duplicate = await send(wrong);
    assert.equal(duplicate.state.attempts, 1);
    assert.equal((await send({ ...wrong, answer: 'は' })).status, 409);
    assert.equal((await send(await prepare(id, 'lesson', ''))).status, 400);
    assert.equal((await send(await prepare('introductions-question', 'review', 'ですか'))).status, 409);
    const written = await prepare('introductions-affirmative', 'lesson', 'だいがくせいです');
    const writtenRequests = [written, { ...written, requestId: randomUUID() }];
    const writtenResults = await Promise.all(writtenRequests.map(send));
    assert.deepEqual(writtenResults.map(result => result.status).sort(), [200, 409]);
    const writtenWinner = writtenResults.findIndex(result => result.status === 200);
    const good = writtenResults[writtenWinner];
    assert.equal(good.result.correct, true);
    assert.deepEqual(good.state.pending, [id]);
    const accepted = writtenRequests[writtenWinner];
    assert.equal((await send(accepted)).state.attempts, 2);
    assert.equal((await send({ ...accepted, answer: '大学生です' })).status, 409);
    assert.equal((await send(await prepare('introductions-question', 'lesson', 'ですか'))).result.correct, true);
    await server.stop();

    server = await launch(root, data);
    const restored = await (await fetch(server.url + '/api/session')).json();
    assert.equal(restored.state.attempts, 3);
    assert.deepEqual(restored.state.pending, [id]);
    const reviewAttempt = await prepare(id, 'review', 'は');
    const reviews = await Promise.all([send(reviewAttempt), send({ ...reviewAttempt, requestId: randomUUID() })]);
    assert.deepEqual(reviews.map(result => result.status).sort(), [200, 409]);
    const review = reviews.find(result => result.status === 200);
    assert.equal(review.result.correct, true);
    assert.deepEqual(review.state.pending, []);
    assert.deepEqual(review.state.completed, ['introductions']);
    await server.stop();

    server = await launch(root, data);
    const final = await (await fetch(server.url + '/api/session')).json();
    assert.deepEqual(final.state, review.state);
    const exportResponse = await fetch(server.url + '/api/progress/export');
    assert.equal(exportResponse.headers.get('content-disposition'), 'attachment; filename="nihongoai-progress.json"');
    const exported = await exportResponse.json();
    assert.equal(exported.formatVersion, 1);
    assert.match(exported.profile.id, /^[a-f0-9]{32}$/u);
    assert.deepEqual(exported.attempts.map(attempt => attempt.id).slice(0, 1), [requestId]);
    assert.deepEqual(exported.attempts.map(attempt => attempt.sequence), [1, 2, 3, 4]);
    assert.equal(exported.attempts[0].correct, false);
    assert.equal(exported.attempts[3].mode, 'review');
    for (const attempt of exported.attempts) {
      assert.equal(attempt.contentVersion, 'starter-v1');
      assert.equal(attempt.scopeId, 'introductions');
      assert.ok(!('answer' in attempt));
    }
    await server.stop();
    server = await launch(root, data);
    assert.deepEqual(await (await fetch(server.url + '/api/progress/export')).json(), exported);
  } finally {
    if (server) await server.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('черновик переживает перезапуск, защищает правки другого окна и удаляется после ответа', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-draft-api-'));
  const data = join(workspace, 'profile');
  const root = resolve(import.meta.dirname, '..');
  let server = await launch(root, data);
  const request = async (path, method, body) => {
    const response = await fetch(server.url + '/api/' + path, body === undefined ? undefined : {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, ...(await response.json()) };
  };
  try {
    const { profileId, draftCourseVersion: version, attemptContext } = await request('session');
    const exerciseId = 'introductions-affirmative';
    const binding = { profileId, mode: 'lesson', exerciseId, version };
    const path = 'answer-draft?' + new URLSearchParams(binding);
    const [firstWriter, secondWriter] = [randomUUID(), randomUUID()];
    const initial = await request(path);
    assert.deepEqual(initial.draft, { revision: 0, generation: 0, text: null, previousText: null });
    const first = { ...binding, attemptContext, revision: initial.draft.revision, writer: firstWriter, text: 'だいがく' };
    assert.equal((await request('answer-draft', 'PUT', { ...first, profileId: 'other' })).status, 409);
    assert.equal((await request('answer-draft', 'PUT', { ...first, version: 'old-version' })).status, 409);
    assert.equal((await request('answer-draft', 'PUT', { ...first, exerciseId: 'introductions-topic' })).status, 404);
    const saved = await request('answer-draft', 'PUT', first);
    assert.equal(saved.draft.text, first.text);
    assert.deepEqual(await request('answer-draft', 'PUT', first), saved);
    assert.equal((await request('progress/export')).attempts.length, 0);

    await server.stop();
    server = await launch(root, data);
    assert.deepEqual((await request(path)).draft, saved.draft);
    assert.equal((await request('answer-draft', 'PUT', { ...first, revision: saved.draft.revision })).status, 409);
    first.attemptContext = (await request('session')).attemptContext;
    const second = { ...first, writer: secondWriter, text: '下書きの一時文です' };
    assert.equal((await request('answer-draft', 'PUT', second)).status, 409);
    const newer = await request('answer-draft', 'PUT', { ...second, revision: saved.draft.revision });
    assert.equal(newer.draft.text, second.text);
    const format = await bindAttempt(server.url, {
      requestId: randomUUID(), exerciseId, mode: 'lesson', answer: '大学生です。',
      draft: { profileId, writer: secondWriter, revision: newer.draft.revision, generation: newer.draft.generation },
    });
    const [formatResult, formatReplay] = await Promise.all([
      request('attempts', 'POST', format), request('attempts', 'POST', format),
    ]);
    assert.deepEqual(formatReplay, formatResult);
    assert.equal(formatResult.result.status, 'format');
    assert.equal(formatResult.result.correct, null);
    assert.equal(formatResult.result.assessment.entered, format.answer);
    assert.equal((await request('progress/export')).attempts.length, 0);
    assert.deepEqual((await request(path)).draft, newer.draft);
    assert.equal((await request('attempts', 'POST', { ...format, answer: '大学生です' })).status, 409);
    const recent = await request('answer-assessments');
    assert.equal(recent.profileId, profileId);
    assert.equal(recent.entries.length, 1);
    assert.equal(recent.entries[0].entered, format.answer);
    const submission = await bindAttempt(server.url, {
      requestId: randomUUID(), exerciseId, mode: 'lesson', answer: 'だいがくせいです',
      draft: { profileId, writer: firstWriter, revision: saved.draft.revision, generation: saved.draft.generation },
    });
    const result = await request('attempts', 'POST', submission);
    assert.equal(result.result.correct, true);
    const cleared = await request(path);
    assert.deepEqual(cleared.draft, { generation: 1, revision: 3, text: null, previousText: second.text });
    assert.equal((await request('answer-draft', 'PUT', { ...second, revision: newer.draft.revision })).status, 409);
    const staleDraft = await bindAttempt(server.url, { ...submission, requestId: randomUUID() });
    assert.equal((await request('attempts', 'POST', staleDraft)).status, 409);
    const later = await request('answer-draft', 'PUT', { ...first, revision: cleared.draft.revision, text: '別の下書きです' });
    assert.equal(later.draft.text, '別の下書きです');
    assert.equal((await request('attempts', 'POST', submission)).state.attempts, 1);
    assert.deepEqual((await request(path)).draft, later.draft);
    const history = await request('progress/export');
    assert.equal(history.attempts.length, 1);
    assert.doesNotMatch(JSON.stringify(history), /下書きの一時文です|別の下書きです/u);
    const backup = join(workspace, 'backup');
    const restored = join(workspace, 'restored');
    await backupProfile(data, backup);
    await restoreProfile(backup, restored);
    await server.stop();
    server = await launch(root, restored);
    assert.deepEqual((await request(path)).draft, later.draft);
    assert.deepEqual(await request('progress/export'), history);
    assert.deepEqual((await request('answer-assessments')).entries.map(({ entered, status }) => [entered, status]),
      [[submission.answer, 'correct'], [format.answer, 'format']]);
  } finally {
    await server.stop();
    await rm(workspace, { force: true, recursive: true, maxRetries: 3 });
  }
});
