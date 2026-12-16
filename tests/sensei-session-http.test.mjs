import { entryGuard, planChange } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';
import { preparationOrigin, practiceResumeHref, readSenseiBudget, studyStep } from '../public/sensei-session.js';

const root = resolve(import.meta.dirname, '..');
const course = JSON.parse(await readFile(join(root, 'public', 'course.json'), 'utf8'));
const endpoint = 'sensei-session';

async function call(server, path, body, method = 'POST') {
  const options = body === undefined ? undefined : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  };
  const response = await fetch(server.url + '/api/' + path, options);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

async function ok(server, path, body, method) {
  const { status, data } = await call(server, path, body, method);
  assert.equal(status, 200, JSON.stringify(data));
  return data;
}

test('Оценка времени Sensei ограничивает задания и сохраняет ручную длительность после перезапуска', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'nihongo-session-http-'));
  let server;
  try {
    server = await launch(root, temp);
    const opening = await ok(server, endpoint);
    const original = await ok(server, 'progress/export');
    assert.equal(opening.profileId, original.profile.id);
    assert.equal(opening.duration, 60);
    assert.equal(opening.minutes, 60);
    assert.deepEqual(opening.durations, [5, 10, 20, 30, 60, 90, 120]);
    for (const suffix of ['minutes=05', 'minutes=4', 'minutes=Infinity', 'minutes=7', 'minutes=0',
      'remaining=', 'minutes=5&remaining=6', 'minutes=5&remaining=-1', 'minutes=5&remaining=1.5',
      'minutes=5&remaining=00', 'minutes=5&minutes=10', 'minutes=5&remaining=1&remaining=2']) {
      assert.equal((await call(server, endpoint + '?' + suffix)).status, 400, suffix);
    }
    const short = await ok(server, endpoint + '?minutes=5');
    assert.equal(short.duration, 5);
    assert.equal(short.usedMinutes, 4);
    assert.equal(short.remainingMinutes, 1);
    assert.deepEqual(short.steps.map(({ kind, minutes, limit }) => [kind, minutes, limit]), [['diagnostic', 4, 2]]);
    assert.deepEqual(await ok(server, 'progress/export'), original);

    for (const question of course.diagnostic.slice(0, short.steps[0].limit)) {
      await ok(server, 'attempts', await bindAttempt(server.url,
        { requestId: randomUUID(), exerciseId: question.id, mode: 'diagnostic', answer: question.answers[0] }));
    }
    for (const remaining of [0, 1]) {
      const exhausted = await ok(server, endpoint + '?minutes=5&remaining=' + remaining);
      assert.equal(exhausted.duration, 5);
      assert.equal(exhausted.minutes, remaining);
      assert.equal(exhausted.usedMinutes, 0);
      assert.deepEqual(exhausted.steps, []);
    }
    const replanned = await ok(server, endpoint + '?minutes=10&remaining=2');
    assert.deepEqual(replanned.steps.map(({ kind, minutes, limit }) => [kind, minutes, limit]), [['diagnostic', 2, 1]]);
    const question = course.lessons[0].exercises[0];
    await ok(server, 'attempts', await bindAttempt(server.url,
      { requestId: randomUUID(), exerciseId: question.id, mode: 'lesson', answer: question.answers[0] }));
    const smallLesson = await ok(server, endpoint + '?minutes=5');
    assert.deepEqual(smallLesson.steps.map(({ kind, minutes, exerciseId, lessonId }) => [kind, minutes, exerciseId, lessonId]),
      [['exercise', 2, course.lessons[0].exercises[1].id, course.lessons[0].id]]);
    const full = await ok(server, endpoint + '?minutes=10');
    assert.equal(full.steps[0].kind, 'lesson');
    assert.equal(full.steps[0].lessonId, course.lessons[0].id);
    const manual = await ok(server, 'study-plan?mode=today&minutes=5');
    assert.equal(manual.minutes, 60);
    assert.equal(manual.durations.includes(5), false);
    assert.equal((await call(server, 'study-plan?mode=today', { minutes: 5 }, 'PUT')).status, 400);
    await ok(server, 'study-plan', await planChange(server, 30), 'PUT');
    await server.stop();
    server = await launch(root, temp);
    assert.equal((await ok(server, endpoint)).duration, 30);
    const updated = await ok(server, endpoint + '?minutes=5');
    assert.ok(updated.stateRevision > smallLesson.stateRevision);
    assert.notEqual(updated.attemptContext, smallLesson.attemptContext);
    assert.deepEqual(updated, { ...smallLesson, stateRevision: updated.stateRevision, attemptContext: updated.attemptContext });
    assert.equal((await ok(server, 'study-plan')).minutes, 30);
    assert.equal((await ok(server, 'progress/export')).preferences.studyMinutes, 30);
  } finally {
    await server?.stop();
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Короткое занятие новичка берёт посильную порцию каны', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'nihongo-session-beginner-'));
  let server;
  try {
    server = await launch(root, temp);
    const { profileId } = await ok(server, 'session');
    await ok(server, 'learning-entry', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null }, 'PUT');
    const before = await ok(server, 'progress/export');
    const plan = await ok(server, endpoint + '?minutes=5');
    assert.deepEqual(plan.steps.map(({ kind, minutes, limit }) => [kind, minutes, limit]), [['foundations', 4, 2]]);
    assert.deepEqual(await ok(server, 'progress/export'), before);
    const today = await ok(server, 'study-plan?mode=today');
    assert.equal(today.minutes, 60);
    assert.deepEqual(today.steps.map(({ kind, minutes, limit }) => [kind, minutes, limit]), [['foundations', 6, 3]]);
  } finally {
    await server?.stop();
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Обычный шаг Sensei сохраняет серверные минуты в том же сеансе между клиентами', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'nihongo-session-recovery-budget-'));
  let server;
  try {
    server = await launch(root, temp);
    const { profileId } = await ok(server, 'session');
    await ok(server, 'learning-entry', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null }, 'PUT');
    for (const lesson of course.lessons) for (const exercise of lesson.exercises) {
      await ok(server, 'attempts', await bindAttempt(server.url, { requestId: randomUUID(), mode: 'lesson',
        exerciseId: exercise.id, answer: exercise.answers[0] }));
    }

    const run = Date.now() + '-' + randomUUID();
    const planPath = (remaining, spent = 0, id = run) =>
      endpoint + '?' + new URLSearchParams({ minutes: 60, remaining, run: id, spent });
    const oldLink = planPath(59);
    const first = await ok(server, oldLink);
    const prepare = async (plan, skillId) => {
      const { blocks: [block] } = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n5-identity-' + skillId + '.json')));
      assert.equal(plan.steps[0].blockId, block.id);
      assert.equal(plan.steps[0].minutes, 2);
      const view = await ok(server, 'recovery-practice?block=' + block.id);
      assert.ok(plan.senseiBudget.proof);
      const { run, start, proof } = plan.senseiBudget;
      return { profileId, blockId: block.id, version: view.block.version, exerciseId: block.exercise.id,
        answer: block.exercise.answers[0], attemptContext: view.attemptContext, attemptRevision: view.attemptRevision,
        requestId: randomUUID(), sensei: { run, duration: plan.duration, start, proof } };
    };
    const answer = await prepare(first, 'grammar');
    assert.equal(first.minutes, 59);
    assert.equal(first.senseiBudget.spent, 0);
    assert.equal((await ok(server, oldLink)).minutes, 59);
    for (const rejected of [
      { ...answer, profileId: randomUUID() },
      { ...answer, attemptRevision: answer.attemptRevision + 1 },
      { ...answer, sensei: { ...answer.sensei, run: Date.now() + '-' + randomUUID() } },
      { ...answer, sensei: { ...answer.sensei, proof: answer.sensei.proof.replace(/^2\./u, '3.') } },
    ]) assert.equal((await call(server, 'recovery-practice', rejected)).status, 409);
    assert.equal((await call(server, 'recovery-practice', { ...answer, answer: '' })).status, 400);
    assert.equal((await ok(server, oldLink)).minutes, 59);
    const competitor = { ...answer, requestId: randomUUID() };
    const results = await Promise.all([answer, competitor].map(body => call(server, 'recovery-practice', body)));
    assert.deepEqual(results.map(item => item.status).sort(), [200, 409]);
    const winner = results[0].status === 200 ? answer : competitor;
    const saved = await ok(server, 'recovery-practice', winner);
    assert.equal(saved.feedback.status, 'correct');
    assert.deepEqual(saved.sensei, { run, spent: 2 });
    assert.equal((await call(server, 'recovery-practice', { ...winner, sensei: undefined })).status, 409);
    const oldView = await ok(server, oldLink);
    assert.equal(oldView.minutes, 57);
    assert.equal(oldView.senseiBudget.run, run);
    const fromLaterSnapshot = await ok(server, planPath(55, 4));
    assert.equal(fromLaterSnapshot.minutes, 57);
    assert.equal(fromLaterSnapshot.senseiBudget.spent, 2);
    assert.equal((await ok(server, planPath(57, 2))).minutes, 57);
    const fromZero = await ok(server, planPath(0, 4) + '&cap=3');
    assert.equal(fromZero.minutes, 1);
    assert.equal(fromZero.senseiBudget.cap, undefined);
    assert.equal((await ok(server, planPath(1, 2))).minutes, 1);
    const mixedLink = planPath(56, 2);
    const next = await ok(server, mixedLink);
    assert.equal(next.minutes, 56);
    const reading = await prepare(next, 'reading');
    const budget = { duration: next.duration, remaining: next.minutes, ...next.senseiBudget,
      step: randomUUID(), cost: 2, item: 0 };
    const deep = studyStep(next.steps[0], course, budget).href;
    const accepts = id => id === reading.blockId;
    const lessonBudget = { ...budget, step: undefined, proof: undefined };
    const preparation = preparationOrigin(deep, accepts, lessonBudget, 'identity');
    const resumed = practiceResumeHref('identity', preparation, accepts, lessonBudget);
    const nested = new URLSearchParams(resumed.split('?')[1]).get('origin');
    assert.ok(nested.startsWith('#/recovery-practice/' + reading.blockId));
    const { proof, start, spent, remaining } = readSenseiBudget(new URLSearchParams(nested.split('?')[1]), 'session');
    assert.deepEqual({ proof, start, spent, remaining }, { proof: reading.sensei.proof, start: 60, spent: 2, remaining: 56 });
    assert.deepEqual((await ok(server, 'recovery-practice', { ...reading, sensei: { ...reading.sensei, proof } })).sensei,
      { run, spent: 4 });
    assert.equal((await ok(server, mixedLink)).minutes, 54);
    assert.equal((await ok(server, planPath(54, 4))).minutes, 54);
    const empty = await ok(server, planPath(0, 4));
    assert.equal(empty.minutes, 0);
    assert.equal(empty.senseiBudget.proof, undefined);
    assert.equal((await ok(server, planPath(3))).senseiBudget.cap, 3);
    assert.equal((await ok(server, endpoint)).minutes, 60);
    assert.equal((await ok(server, planPath(60, 0, Date.now() + '-' + randomUUID()))).minutes, 60);
    const beforeRestart = await prepare(await ok(server, mixedLink), 'writing');
    const history = await ok(server, 'progress/export');
    assert.equal(history.recoveryPractice.attempts.length, 2);

    await server.stop();
    server = await launch(root, temp);
    assert.equal((await ok(server, mixedLink)).minutes, 54);
    assert.equal((await call(server, 'recovery-practice', reading)).status, 409);
    assert.deepEqual(await ok(server, 'progress/export'), history);
    const reopened = await prepare(await ok(server, mixedLink), 'writing');
    const stale = await call(server, 'recovery-practice', { ...reopened, sensei: beforeRestart.sensei });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'sensei_step_changed');
    assert.equal((await ok(server, mixedLink)).minutes, 54);
    assert.deepEqual((await ok(server, 'recovery-practice', reopened)).sensei, { run, spent: 6 });
    assert.equal((await ok(server, planPath(52, 6))).minutes, 52);
  } finally {
    await server?.stop();
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
