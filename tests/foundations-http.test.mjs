import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';
import { entryGuard } from './fixtures/plan.mjs';

const root = resolve(import.meta.dirname, '..');

test('Ответ по кане сохраняется один раз, а тренажёр продолжает с оставшихся заданий', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-foundations-http-'));
  const profile = join(workspace, 'student');
  let server, peer;
  async function get(path, instance = server) {
    const response = await fetch(instance.url + '/api/' + path);
    assert.equal(response.status, 200);
    return response.json();
  }
  async function submit(body, instance = server) {
    const response = await fetch(instance.url + '/api/foundations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  try {
    server = await launch(root, profile);
    const before = await get('progress/export');
    const { profileId, version, units, solvedIds, attemptContext, attemptRevisions } = await get('foundations');
    assert.deepEqual(solvedIds, []);
    assert.equal(units.length, 3);
    assert.equal(profileId, (await get('session')).profileId);
    const options = units[0].exercises[0].options;
    assert.ok(options.includes('あ'));
    assert.deepEqual(attemptRevisions, {});
    const body = { profileId, version, attemptContext, attemptRevision: 0, exerciseId: 'hiragana-letter-a', answer: 'あ', requestId: randomUUID() };
    assert.equal((await submit({ ...body, answer: 'unknown' })).status, 400);
    assert.equal((await submit({ ...body, version: 'foundations-v0' })).status, 409);
    assert.equal((await submit({ ...body, exerciseId: 'unknown' })).status, 404);
    const wrong = { ...body, requestId: randomUUID(), answer: options.find(option => option !== 'あ') };
    assert.equal((await submit({ ...body, attemptContext: undefined })).status, 409);
    assert.equal((await submit({ ...body, attemptRevision: undefined })).status, 409);
    const rival = { ...wrong, requestId: randomUUID() };
    const pair = await Promise.all([submit(wrong), submit(rival)]);
    assert.deepEqual(pair.map(item => item.status).sort(), [200, 409]);
    if (pair[1].status === 200) wrong.requestId = rival.requestId;
    const incorrect = await submit(wrong);
    assert.equal(incorrect.status, 200);
    assert.equal(incorrect.data.result.correct, false);
    assert.deepEqual(incorrect.data.solvedIds, []);
    assert.equal((await submit(body)).status, 409);
    body.attemptRevision = incorrect.data.attemptRevision;
    assert.equal(body.attemptRevision, (await get('foundations')).attemptRevisions[body.exerciseId]);
    const [accepted, replay] = await Promise.all([submit(body), submit(body)]);
    assert.equal(accepted.status, 200);
    assert.deepEqual(replay, accepted);
    assert.equal(accepted.data.result.correct, true);
    assert.equal(accepted.data.result.expected, 'あ');
    assert.deepEqual(accepted.data.result.source.position, { kind: 'json-pointer', pointer: '/units/0/exercises/0' });
    assert.deepEqual(accepted.data.solvedIds, ['hiragana-letter-a']);
    assert.equal((await submit({ ...body, answer: wrong.answer })).status, 409);
    const history = await get('progress/export');
    assert.deepEqual(history.attempts, before.attempts);
    assert.deepEqual(history.memory, before.memory);
    assert.deepEqual(history.foundations.attempts.map(({ id, correct }) => ({ id, correct })), [
      { id: wrong.requestId, correct: false }, { id: body.requestId, correct: true },
    ]);
    assert.ok(history.foundations.attempts.every(item => !Object.hasOwn(item, 'answer')));

    peer = await launch(root, join(workspace, 'peer'));
    assert.equal((await submit(body, peer)).status, 409);
    assert.deepEqual((await get('foundations', peer)).solvedIds, []);
    const port = new URL(server.url).port;
    await server.stop();
    server = await launch(root, profile, port);
    assert.deepEqual((await get('foundations')).solvedIds, ['hiragana-letter-a']);
    assert.equal((await submit(body)).status, 409);
    const reopened = await get('foundations');
    assert.notEqual(reopened.attemptContext, attemptContext);
    assert.deepEqual(await submit({ ...body, attemptContext: reopened.attemptContext }), accepted);
    assert.equal((await get('progress/export')).foundations.attempts.length, 2);
  } finally {
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Новый маршрут сохраняет v1, открывает учебный ряд после ошибки и закрывает пробу один раз', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-foundations-route-http-'));
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  });
  server = await launch(root, workspace);
  const path = 'foundations?route=kana';
  async function send(endpoint, body, method = 'POST') {
    const response = await fetch(server.url + '/api/' + endpoint, body && {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  async function ok(...args) {
    const { status, data } = await send(...args);
    assert.equal(status, 200, JSON.stringify(data).slice(0, 250));
    return data;
  }
  function attempt(view, item, answer = item.answers[0]) {
    return {
      profileId: view.profileId, version: view.version, attemptContext: view.attemptContext,
      attemptRevision: view.attemptRevisions[item.id] ?? 0, requestId: randomUUID(), exerciseId: item.id, answer,
    };
  }
  async function bank(file) {
    return JSON.parse(await readFile(join(root, file), 'utf8'));
  }
  const legacy = await bank('knowledge/foundations.json');
  const reading = await bank('knowledge/foundations-reading.json');
  const [first, second] = reading.units;
  const { profileId } = await ok('session');
  await ok('learning-entry', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null }, 'PUT');
  assert.equal((await ok('study-plan?mode=today')).steps[0].kind, 'foundations');
  let old = await ok('foundations');
  let view = await ok(path);
  assert.equal(old.version, legacy.version);
  assert.deepEqual(old.units.map(unit => unit.id), legacy.units.map(unit => unit.id));
  assert.equal(view.version, 'foundations-route-v1');
  assert.equal(view.nextUnitId, 'hiragana-vowels');
  assert.equal(view.units.at(-1).id, 'first-phrases');
  assert.notEqual(view.attemptContext, old.attemptContext);
  const v1Answer = attempt(old, legacy.units[0].exercises[0]);
  assert.equal((await send(path, v1Answer)).status, 409);
  const defaultReceipt = await ok('foundations', v1Answer);
  old = await ok('foundations');
  view = await ok(path);
  assert.deepEqual(view.solvedIds, old.solvedIds);
  assert.equal(view.attemptRevisions[v1Answer.exerciseId], defaultReceipt.attemptRevision);

  for (const [index, unit] of legacy.units.slice(0, 2).entries()) {
    for (const item of unit.exercises.slice(index === 0 ? 1 : 0)) await ok(path, attempt(view, item));
  }
  view = await ok(path);
  assert.equal(view.nextUnitId, first.id);
  const unopened = view.units.find(unit => unit.id === first.id);
  assert.equal(unopened.stage, 'probe');
  assert.equal(unopened.exercises.length, 1);
  assert.ok(!Object.hasOwn(unopened, 'examples'));
  assert.ok(!Object.hasOwn(unopened, 'intro'));
  assert.ok(!Object.hasOwn(unopened.exercises[0], 'options'));
  assert.equal((await send(path, attempt(view, first.exercises[1]))).status, 409);
  const body = attempt(view, first.exercises[0]);
  assert.equal((await send(path, { ...body, attemptContext: old.attemptContext })).status, 409);
  const receipt = await ok(path, body);
  assert.deepEqual(await ok(path, body), receipt);
  assert.equal(receipt.route.remaining, view.remaining - 1);
  assert.equal(receipt.route.nextUnitId, second.id);
  assert.equal(receipt.route.units.find(unit => unit.id === first.id).stage, 'skipped');
  assert.equal(receipt.result.source.version, reading.version);
  assert.ok(!receipt.route.solvedIds.includes(first.exercises[1].id));
  const rerun = { ...body, requestId: randomUUID(), attemptRevision: receipt.attemptRevision };
  assert.equal((await send(path, rerun)).status, 409);
  assert.equal((await send(path, attempt(view, first.exercises[1]))).status, 409);

  view = await ok(path);
  const wrong = attempt(view, second.exercises[0], 'あ');
  const race = await Promise.all([send(path, wrong), send(path, { ...wrong, requestId: randomUUID() })]);
  assert.deepEqual(race.map(response => response.status).sort(), [200, 409]);
  view = await ok(path);
  assert.equal((await ok('study-plan?mode=today')).steps[0].kind, 'foundations');
  assert.equal(view.nextUnitId, second.id);
  const unlocked = view.units.find(unit => unit.id === second.id);
  assert.equal(unlocked.stage, 'study');
  assert.equal(unlocked.revealRequired, true);
  assert.equal(unlocked.examples, undefined);
  const { examples } = await ok('foundations/reveal?route=kana', {
    profileId, version: view.version, attemptContext: view.attemptContext, unitId: second.id, requestId: randomUUID(),
  });
  assert.ok(examples.length > 0);
  assert.deepEqual(unlocked.exercises.map(item => item.id), [second.exercises[1].id]);
  assert.equal((await send(path, attempt(view, second.exercises[0]))).status, 409);
  const practice = attempt(view, second.exercises[1]);
  await ok(path, practice);
  view = await ok(path);
  assert.equal(view.nextUnitId, reading.units[2].id);
  assert.equal((await send(path, attempt(view, second.exercises[1]))).status, 409);
  assert.deepEqual((await ok('foundations')).solvedIds, legacy.units.slice(0, 2).flatMap(unit => unit.exercises.map(({ id }) => id)));
  const history = (await ok('progress/export')).foundations.attempts;
  assert.deepEqual(history.slice(0, 6).map(row => row.contentVersion), Array(6).fill(legacy.version));
  assert.deepEqual(history.slice(6).map(({ contentVersion, exerciseId, correct }) => [contentVersion, exerciseId, correct]), [
    [reading.version, first.exercises[0].id, true],
    [reading.version, second.exercises[0].id, false],
    [reading.version, second.exercises[1].id, true],
  ]);
  assert.ok(history.every(row => !Object.hasOwn(row, 'answer')));
  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(root, workspace, port);
  assert.equal((await send(path, practice)).status, 409);
  view = await ok(path);
  assert.equal(view.nextUnitId, reading.units[2].id);
  assert.equal((await ok(path, { ...practice, attemptContext: view.attemptContext })).result.correct, true);
  assert.equal((await ok('progress/export')).foundations.attempts.length, history.length);

  const starter = await bank('public/course.json');
  const [started] = starter.lessons[0].exercises;
  await ok('attempts', await bindAttempt(server.url, { requestId: randomUUID(),
    mode: 'lesson', exerciseId: started.id, answer: started.answers[0] }));
  assert.notEqual((await ok('study-plan?mode=today')).steps[0].kind, 'foundations');
  assert.notEqual((await ok('sensei-workspace')).recommendation.actionId, 'foundations');
  assert.equal((await ok(path)).nextUnitId, reading.units[2].id);
  for (const unit of reading.units.slice(2)) {
    for (const item of unit.probeId ? [unit.exercises[0]] : unit.exercises) {
      await ok(path, attempt(view, item));
    }
  }
  view = await ok(path);
  assert.equal(view.nextUnitId, 'first-phrases');
  assert.equal(view.remaining, 2);
  for (const item of legacy.units.at(-1).exercises) await ok(path, attempt(view, item));
  view = await ok(path);
  assert.equal(view.nextUnitId, null);
  assert.equal(view.remaining, 0);
});
