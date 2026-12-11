import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');

async function json(url, path, method = 'GET', body) {
  const response = await fetch(url + '/api/' + path, {
    method,
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  return { status: response.status, body: await response.json() };
}

test('план адаптируется к диагностике, ошибкам и карточкам и помнит длительность после рестарта', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-plan-http-'));
  let server;
  const plan = async () => {
    const response = await json(server.url, 'study-plan');
    assert.equal(response.status, 200);
    return response.body;
  };
  const record = async (exerciseId, mode, answer) => {
    const response = await json(server.url, 'attempts', 'POST', { exerciseId, mode, answer, requestId: randomUUID() });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  try {
    server = await launch(root, data);
    const initial = await plan();
    assert.equal(initial.minutes, 60);
    assert.equal(initial.steps[0].kind, 'diagnostic');
    assert.ok(initial.remainingMinutes > 0);

    for (const invalid of ['10', 17, -1, null]) {
      assert.equal((await json(server.url, 'study-plan', 'PUT', { minutes: invalid })).status, 400);
    }
    assert.equal((await plan()).minutes, 60);
    const saved = await json(server.url, 'study-plan', 'PUT', { minutes: 10 });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.minutes, 10);
    await record('diagnostic-introductions', 'diagnostic', 'を・です');
    await record('diagnostic-cafe-order', 'diagnostic', 'を');
    await record('diagnostic-meeting-plans', 'diagnostic', 'に・で');
    const diagnosed = await plan();
    assert.ok(!diagnosed.steps.some(step => step.kind === 'diagnostic'));
    assert.equal(diagnosed.steps.find(step => step.kind === 'lesson').lessonId, 'introductions');

    await record('introductions-topic', 'lesson', 'を');
    const afterError = await plan();
    assert.ok(afterError.steps.some(step => step.kind === 'errors'));
    assert.equal(afterError.steps.find(step => step.kind === 'lesson').lessonId, 'introductions');
    assert.ok(afterError.usedMinutes <= 10);

    const fixed = await record('introductions-topic', 'review', 'は');
    assert.deepEqual(fixed.state.pending, ['diagnostic-introductions']);
    const afterFix = await plan();
    assert.equal(afterFix.steps.find(step => step.kind === 'cards').limit, 1);
    assert.equal(afterFix.usedMinutes + afterFix.remainingMinutes, 10);

    const { body: exported } = await json(server.url, 'progress/export');
    assert.equal(exported.preferences.studyMinutes, 10);
    await server.stop();
    server = await launch(root, data);
    assert.deepEqual(await plan(), afterFix);

    const longer = await json(server.url, 'study-plan', 'PUT', { minutes: 30 });
    assert.equal(longer.status, 200);
    assert.ok(longer.body.steps.filter(step => step.kind === 'lesson').length >
      afterFix.steps.filter(step => step.kind === 'lesson').length);
  } finally {
    if (server) await server.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('Сегодня после очереди продолжает оценку навыка и направляет от ошибки к практике и свежей пробе', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-plan-recovery-http-'));
  const topicId = 'n5-time-and-polite-verbs';
  const skillId = 'listening';
  const recovery = 'recovery?' + new URLSearchParams({ skill: skillId, level: 'N5', topic: topicId });
  const source = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-minna-listening-foundations.json'), 'utf8'));
  const block = source.blocks.find(item => item.topicId === topicId);
  let server = await launch(root, data);
  const request = async (path, method, body) => {
    const response = await json(server.url, path, method, body);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const today = () => request('study-plan?mode=today');
  const perform = (view, action, fields) => request('recovery', 'POST', {
    profileId: view.profileId, version: view.version, skillId, revision: view.revision,
    action, requestId: randomUUID(), ...fields,
  });
  const currentStep = async () => (await today()).steps.find(step => step.kind.startsWith('recovery-'));
  try {
    const { profileId } = await request('session');
    await request('learning-entry', 'PUT', { profileId, path: 'returning', previousLevel: 'N4' });
    await request('study-plan', 'PUT', { minutes: 10 });
    const initial = await request('progress/export');
    const initialStep = await currentStep();
    assert.equal(initialStep.action, 'start');
    assert.equal(initialStep.skillId, 'grammar');
    assert.equal(initialStep.minutes, 2);
    assert.ok(!(await today()).steps.some(step => step.kind === 'diagnostic'));
    assert.deepEqual((await request('progress/export')).recovery, initial.recovery);
    assert.equal((await request('recovery?skill=grammar')).requestedLevel, 'N4');
    assert.ok(!(await request('study-plan')).steps.some(step => step.kind.startsWith('recovery-')));
    assert.ok(!(await request('sensei-session?minutes=10')).steps.some(step => step.kind.startsWith('recovery-')));

    await request('attempts', 'POST', {
      exerciseId: 'diagnostic-introductions', mode: 'diagnostic', answer: 'を・です', requestId: randomUUID(),
    });
    const intro = await request(recovery);
    const opened = await perform(intro, 'start', { level: 'N5', topicId });
    const resumedPlan = await today();
    assert.deepEqual(resumedPlan.steps.map(step => step.kind), ['errors', 'recovery-check']);
    const [, resumedStep] = resumedPlan.steps;
    assert.deepEqual([resumedStep.action, resumedStep.skillId, resumedStep.topicId, resumedStep.level],
      ['resume', skillId, topicId, 'N5']);

    const exercise = source.questions.find(item => item.id === opened.question.id);
    const incorrect = exercise.options.find(option => !exercise.answers.includes(option));
    let active = await perform(opened, 'answer', { exerciseId: exercise.id, answer: incorrect });
    assert.equal(active.feedback.status, 'incorrect');
    active = await perform(active, 'advance');
    if (active.step === 'question') {
      const skipped = await perform(active, 'skip', { exerciseId: active.question.id });
      active = await perform(skipped, 'advance');
    }
    assert.equal(active.step, 'complete');
    const practiceStep = await currentStep();
    assert.equal(practiceStep.kind, 'recovery-practice');
    assert.equal(practiceStep.blockId, block.id);
    const practicePath = 'recovery-practice?block=' + block.id;
    const visible = await request(practicePath);
    assert.equal(visible.feedback, null);
    const practiced = await request('recovery-practice', 'POST', {
      profileId, blockId: block.id, exerciseId: block.exercise.id, version: visible.block.version,
      requestId: randomUUID(), answer: block.exercise.answers[0],
    });
    assert.equal(practiced.feedback.status, 'correct');
    const recheckStep = await currentStep();
    assert.equal(recheckStep.action, 'recheck');
    assert.equal(recheckStep.topicId, topicId);
    assert.equal(recheckStep.skillId, skillId);

    await server.stop();
    server = await launch(root, data);
    assert.equal((await today()).minutes, 10);
    assert.deepEqual(await currentStep(), recheckStep);
    const recheck = await request(recovery);
    assert.equal(recheck.target.remaining, 3);
    const updated = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n5-voice-recheck-listening-foundations.json'), 'utf8'));
    let checked = await perform(recheck, 'start', { level: 'N5', topicId });
    for (let count = 0; count < 2; count++) {
      assert.notEqual(checked.question.id, exercise.id);
      assert.equal(checked.question.practice, false);
      const authored = [...source.questions, ...updated.questions].find(item => item.id === checked.question.id);
      const accepted = await perform(checked, 'answer', { exerciseId: authored.id, answer: authored.answers[0] });
      checked = await perform(accepted, 'advance');
    }
    assert.equal(checked.result.targetTopic.id, topicId);
    assert.equal(checked.result.highestSupportedLevel, null);
    assert.equal((await currentStep()).action, 'start');
  } finally {
    await server?.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});
