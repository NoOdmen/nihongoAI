import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { promisify } from 'node:util';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const run = promisify(execFile);
const digest = value => createHash('sha256').update(value).digest('hex');
const endpoint = '/api/library/exercises';

test('Локальные задания скрывают ключ до ответа и требуют действующую позицию при отправке и повторе', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-knowledge-practice-http-'));
  const profile = join(workspace, 'student');
  const database = join(profile, 'knowledge.sqlite');
  let server, otherServer, store;
  const profileId = instance => fetch(instance.url + '/api/session').then(response => response.json())
    .then(session => session.profileId);
  async function get(query = {}, instance = server) {
    const response = await fetch(instance.url + endpoint + '?' + new URLSearchParams(query));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  async function send(body, instance = server) {
    const response = await fetch(instance.url + endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  async function importExercise(file) {
    const result = await run(process.execPath, ['--disable-warning=ExperimentalWarning',
      join(root, 'scripts', 'knowledge.mjs'), 'exercise-import', file], {
      cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15_000,
      env: { SystemRoot: process.env.SystemRoot, NIHONGO_DATA_DIR: profile },
    });
    return JSON.parse(result.stdout);
  }
  function attempts() {
    using reader = new DatabaseSync(database, { readOnly: true });
    return reader.prepare('SELECT count(*) AS count FROM knowledge_practice_attempts').get().count;
  }
  try {
    server = await launch(root, profile);
    const firstProfileId = await profileId(server);
    assert.equal((await get()).status, 400);
    assert.equal((await get({ sourceId: 'source-' + 'a'.repeat(64), limit: 101 })).status, 400);
    assert.equal((await get({ sourceId: 'source-' + 'a'.repeat(64) })).status, 404);
    assert.equal((await send({})).status, 400);
    await assert.rejects(access(database), { code: 'ENOENT' });
    store = openKnowledgeStore(database);
    const bytes = Buffer.from('毎朝、駅まで歩きます。\n\n毎朝、駅まで歩きます。');
    const { sourceId } = store.stage({ format: 'txt', displayName: 'Короткий рассказ.txt', sha256: digest(bytes), bytes });
    assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
    const reviewed = () => store.review({
      sourceId, reviewToken: store.inspect(sourceId).reviewToken, evidence: 'Авторский синтетический текст.',
    });
    const { fragments } = store.inspect(sourceId);
    assert.equal(fragments.length, 2);
    assert.equal(fragments[0].sha256, fragments[1].sha256);
    const [optionA, optionB] = ['Пешком', 'На автобусе'];
    const definition = {
      sourceId, fragmentSha256: fragments[1].sha256, position: fragments[1].position,
      question: 'Как рассказчик добирается до станции?', options: [optionA, optionB], expected: optionA,
      explanation: '歩きます означает «иду пешком».',
    };
    const file = join(workspace, 'exercise.json');
    await writeFile(file, JSON.stringify(definition), 'utf8');
    await assert.rejects(importExercise(file), error => JSON.parse(error.stderr).error === 'exercise_source_unavailable');
    assert.equal((await get({ sourceId })).status, 404);
    assert.equal(reviewed().status, 'reviewed');
    const empty = await get({ sourceId });
    assert.match(empty.data.attemptContext, /^[a-f0-9]{64}$/u);
    assert.deepEqual(empty, {
      status: 200, data: { profileId: firstProfileId, attemptContext: empty.data.attemptContext, exercises: [], hasMore: false },
    });
    const imported = await importExercise(file);
    assert.equal(imported.status, 'imported');
    assert.deepEqual(await importExercise(file), { status: 'unchanged', exerciseId: imported.exerciseId });

    const lesson = await get({ sourceId, limit: 1 });
    assert.equal(lesson.status, 200);
    assert.equal(lesson.data.profileId, firstProfileId);
    assert.equal(lesson.data.hasMore, false);
    const [exercise] = lesson.data.exercises;
    assert.deepEqual(Object.keys(exercise).sort(), ['anchor', 'attemptRevision', 'id', 'options', 'question', 'version']);
    assert.equal(exercise.attemptRevision, 0);
    assert.deepEqual(exercise.anchor, { fragmentSha256: fragments[1].sha256,
      position: { kind: 'lines', startLine: 3, endLine: 3 }, offset: 1 });
    assert.deepEqual(exercise.options, definition.options);
    assert.equal(exercise.id, imported.exerciseId);
    assert.match(exercise.version, /^[a-f0-9]{64}$/u);
    assert.deepEqual((await get({ sourceId, offset: 1, limit: 1 })).data.exercises, []);

    const body = { profileId: firstProfileId, exerciseId: exercise.id,
      attemptContext: lesson.data.attemptContext, attemptRevision: exercise.attemptRevision,
      version: exercise.version, answer: optionB, requestId: randomUUID() };
    const unbound = await send({ ...body, attemptContext: undefined });
    assert.equal(unbound.status, 409);
    assert.equal(unbound.data.code, 'stale_session');
    assert.equal((await send({ ...body, answer: 'Неизвестный вариант' })).status, 400);
    assert.equal((await send({ ...body, version: 'b'.repeat(64) })).status, 409);
    assert.equal(attempts(), 0);
    const [wrong, replay] = await Promise.all([send(body), send(body)]);
    assert.equal(wrong.status, 200);
    assert.deepEqual(replay, wrong);
    assert.equal(wrong.data.profileId, firstProfileId);
    assert.deepEqual(wrong.data.result, { exerciseId: exercise.id, version: exercise.version, correct: false,
      expected: optionA, explanation: definition.explanation,
      source: { id: sourceId, displayName: 'Короткий рассказ.txt', ...exercise.anchor } });
    assert.equal(attempts(), 1);
    assert.equal((await send({ ...body, answer: optionA })).status, 409);
    const staleRevision = await send({ ...body, requestId: randomUUID(), answer: optionA });
    assert.equal(staleRevision.status, 409);
    assert.equal(staleRevision.data.code, 'library_exercise_changed');
    const next = (await get({ sourceId })).data.exercises[0];
    const revision = { ...body, attemptRevision: next.attemptRevision, answer: optionA };
    const competitors = [randomUUID(), randomUUID()];
    const outcomes = await Promise.all(competitors.map(requestId => send({ ...revision, requestId })));
    assert.deepEqual(outcomes.map(outcome => outcome.status).sort(), [200, 409]);
    const correct = outcomes.find(outcome => outcome.status === 200);
    assert.equal(correct.status, 200);
    assert.equal(correct.data.result.correct, true);
    assert.equal(attempts(), 2);

    otherServer = await launch(root, join(workspace, 'other'));
    assert.notEqual(await profileId(otherServer), firstProfileId);
    assert.equal((await get({ sourceId }, otherServer)).status, 404);
    assert.equal((await send(body, otherServer)).status, 409);
    const previousPort = new URL(server.url).port;
    await server.stop();
    server = await launch(root, profile, previousPort);
    assert.equal(await profileId(server), firstProfileId);
    const staleContext = await send(body);
    assert.equal(staleContext.status, 409);
    assert.equal(staleContext.data.code, 'stale_session');
    const renewedContext = (await get({ sourceId })).data.attemptContext;
    const originalReceipt = { ...body, attemptContext: renewedContext };
    assert.deepEqual(await send(originalReceipt), wrong);

    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    assert.equal((await get({ sourceId })).status, 404);
    const revoked = await send(originalReceipt);
    assert.equal(revoked.status, 404);
    assert.deepEqual(Object.keys(revoked.data), ['error']);
    assert.equal(reviewed().status, 'reviewed');
    const replacement = (await get({ sourceId })).data.exercises[0];
    assert.equal(replacement.id, exercise.id);
    assert.notEqual(replacement.version, exercise.version);
    assert.equal((await send(originalReceipt)).status, 409);
    assert.equal(attempts(), 2);
    assert.equal((await send({ ...originalReceipt, version: replacement.version,
      attemptRevision: replacement.attemptRevision, requestId: randomUUID() })).status, 200);
    assert.equal(attempts(), 3);
  } finally {
    store?.close();
    await Promise.all([server?.stop(), otherServer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Откат часов сохраняет монотонную ревизию ответа библиотеки', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-library-clock-rollback-'));
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  });
  server = await launch(root, profile);
  const database = join(profile, 'knowledge.sqlite');
  const future = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const originalId = randomUUID();
  const answer = '駅の前で会いましょう。';
  let sourceId, exerciseId, originalRevision;
  {
    const store = openKnowledgeStore(database);
    try {
      const bytes = Buffer.from('毎朝、駅まで歩きます。');
      ({ sourceId } = store.stage({ format: 'txt', displayName: 'Авторский пример.txt', sha256: digest(bytes), bytes }));
      assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
      const inspected = store.inspect(sourceId);
      assert.equal(store.review({ sourceId, reviewToken: inspected.reviewToken, evidence: 'Авторская синтетика.' }).status, 'reviewed');
      const [{ sha256: fragmentSha256, position }] = inspected.fragments;
      const imported = store.importPracticeExercise({ sourceId, fragmentSha256, position, kind: 'input',
        question: 'Предложите встретиться у станции.', answers: [answer, '駅で会いましょう。'], explanation: 'Указано место встречи.' });
      assert.equal(imported.status, 'imported');
      ({ exerciseId } = imported);
      const [{ version }] = store.practiceExercises(sourceId, { exerciseId }).exercises;
      // Simulate an existing answer captured before the system clock moved backward.
      const original = store.checkPracticeExercise({ exerciseId, version, attemptRevision: 0, requestId: originalId, answer }, future);
      assert.equal(original.status, 'ok');
      originalRevision = original.attemptRevision;
    } finally { store.close(); }
  }
  const url = server.url + endpoint;
  async function getForm() {
    const response = await fetch(url + '?' + new URLSearchParams({ sourceId, exerciseId }));
    assert.equal(response.status, 200);
    const { profileId, attemptContext, exercises: [{ version, attemptRevision }] } = await response.json();
    return { profileId, attemptContext, exerciseId, version, attemptRevision };
  }
  async function send(body) {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }
  const opened = await getForm();
  assert.equal(opened.attemptRevision, originalRevision);
  const commands = Array.from({ length: 2 }, () => ({ ...opened, answer, requestId: randomUUID() }));
  const outcomes = await Promise.all(commands.map(send));
  assert.deepEqual(outcomes.map(({ status }) => status).sort(), [200, 409]);
  const winner = outcomes.findIndex(({ status }) => status === 200);
  const saved = outcomes[winner];
  assert.equal(outcomes[1 - winner].data.code, 'library_exercise_changed');
  assert.ok(saved.data.attemptRevision > originalRevision);
  const current = await getForm();
  assert.equal(current.attemptRevision, saved.data.attemptRevision);
  assert.deepEqual(await send(commands[winner]), saved);

  const preview = form => fetch(url + '/voice', {
    method: 'POST', body: Buffer.alloc(60), headers: {
      'Content-Type': 'audio/wav', 'X-Nihongo-Profile-Id': form.profileId, 'X-Nihongo-Source-Id': sourceId,
      'X-Nihongo-Exercise-Id': exerciseId, 'X-Nihongo-Version': form.version, 'X-Nihongo-Attempt-Context': form.attemptContext,
      'X-Nihongo-Attempt-Revision': String(form.attemptRevision),
    },
  });
  const staleVoice = await preview(opened);
  assert.equal(staleVoice.status, 409);
  assert.equal((await staleVoice.json()).code, 'library_exercise_changed');
  assert.equal((await preview(current)).status, 503);

  const response = await fetch(server.url + '/api/library/reading-history?' + new URLSearchParams({ sourceId }));
  assert.equal(response.status, 200);
  const { attempts } = await response.json();
  assert.deepEqual(attempts.map(({ requestId }) => requestId), [commands[winner].requestId, originalId]);
  assert.ok(Date.parse(attempts[0].answeredAt) < +future);
  assert.equal(attempts[1].answeredAt, future.toISOString());
});
