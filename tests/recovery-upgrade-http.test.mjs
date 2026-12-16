import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { openProgress } from '../lib/progress.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { loadRecoveryEditions } from '../lib/recovery-editions.mjs';
import { applyRecoveryAction } from '../lib/recovery-flow.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const knowledge = join(root, 'knowledge');
const course = loadCourse(join(root, 'public', 'course.json'));
const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
const { current, editions } = loadRecoveryEditions(knowledge, coverage, registry);

async function request(server, path, input) {
  const response = await fetch(server.url + '/api/' + path, input === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  return { status: response.status, data: await response.json() };
}

async function ok(server, path, input) {
  const response = await request(server, path, input);
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data;
}

const command = (view, action, changes) => ({
  profileId: view.profileId, version: view.version, skillId: view.skillId, revision: view.revision,
  attemptContext: view.attemptContext, requestId: randomUUID(), action, ...changes,
});

function seedPriorProfile(directory, oldBank, skillId, { level = 'N5', topicId, exhaust = false, measure = false, startOnly = false } = {}) {
  const progress = openProgress(join(directory, progressFilename), course);
  const store = progress.recoveryProgress;
  const profileId = progress.profileId();
  let state;
  try {
    const accept = (action, extra) => {
      const request = command({ profileId, skillId, version: oldBank.version, revision: state?.revision ?? 0 }, action, extra);
      const signatureFields = [action, action === 'start' ? request.level : request.exerciseId,
        action === 'answer' ? request.answer : null];
      if (request.topicId) signatureFields.push(request.topicId);
      const record = { requestId: request.requestId, expectedRevision: request.revision, signature: JSON.stringify(signatureFields),
        ...(measure && action === 'answer' ? { activeAnswerMs: 1250 } : {}) };
      state = store.record(skillId, oldBank.version, record,
        (saved, time) => applyRecoveryAction(oldBank, saved, request, time)).state;
      return request;
    };
    const start = () => accept('start', { level, ...(topicId ? { topicId } : {}) });
    if (exhaust) {
      const oldQuestions = new Set([...oldBank.questions.values()].filter(question =>
        question.level === level && question.skillId === skillId && (!topicId || question.topicId === topicId)).map(question => question.id));
      const seen = new Set();
      while (seen.size < oldQuestions.size) {
        start();
        while (state.step === 'question') {
          const question = oldBank.questions.get(state.exerciseId);
          assert.ok(oldQuestions.has(question.id) && !seen.has(question.id));
          assert.equal(state.practice, false);
          const wrong = question.options?.find(option => !question.answers.includes(option)) ?? 'れんしゅうちゅう';
          accept('answer', { exerciseId: question.id, answer: wrong });
          assert.equal(state.feedback.status, 'incorrect');
          seen.add(question.id);
          accept('advance');
        }
        assert.equal(state.step, 'complete');
      }
      return { profileId, history: store.history(skillId), seen };
    }
    start();
    if (startOnly) return { profileId, state };
    const exerciseId = state.exerciseId;
    const firstAnswer = accept('answer', { exerciseId, answer: oldBank.questions.get(exerciseId).answers[0] });
    return { profileId, state, firstAnswer };
  } finally {
    progress.close();
  }
}

for (const [lesson, topicId, version] of [
  [14, 'n4-requests-help-and-actions', 'recovery-v48'],
  [15, 'n4-permission-and-state', 'recovery-v49'],
  [16, 'n4-sequences-and-descriptions', 'recovery-v49'],
  [17, 'n4-negative-requests-and-obligations', 'recovery-v49'],
]) test(`Открытая грамматика урока ${lesson} из ${version} завершается в своей редакции, v50 продолжает с новых вопросов`, async t => {
  const skillId = 'grammar';
  const level = 'N4';
  const path = 'recovery?' + new URLSearchParams({ skill: skillId, level, topic: topicId });
  const old = editions.get(version);
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-grammar-upgrade-'));
  const profile = join(workspace, 'profile');
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5 });
  });
  await mkdir(profile);
  const previous = seedPriorProfile(profile, old, skillId, { level, topicId, startOnly: true });
  server = await launch(root, profile);
  const send = (view, action, changes) => ok(server, 'recovery', command(view, action, changes));
  const openNew = view => command(view, 'start', { version: view.startVersion, revision: view.startRevision, level, topicId });
  let view = await ok(server, path);
  assert.equal(view.profileId, previous.profileId);
  assert.equal(view.version, old.version);
  assert.equal(view.startVersion, current.version);
  assert.equal(view.question.id, previous.state.exerciseId);
  assert.equal((await request(server, 'recovery', openNew(view))).status, 409);
  const oldIds = [...old.questions.values()].filter(q => q.topicId === topicId && q.skillId === skillId).map(q => q.id);
  assert.equal(oldIds.length, 4);
  for (let n = 0; n < 4; n++) {
    if (n === 2) {
      const completed = view;
      assert.equal(completed.result.bankVersion, old.version);
      await server.stop();
      server = await launch(root, profile);
      const resume = await ok(server, path);
      assert.equal(resume.target.remaining, 2);
      view = await ok(server, 'recovery', openNew(resume));
    }
    const exerciseId = oldIds[n];
    assert.equal(view.step, 'question');
    assert.equal(view.question.id, exerciseId);
    assert.equal(view.question.practice, false);
    assert.equal(view.version, n < 2 ? old.version : current.version);
    assert.equal(view.question.answers, undefined);
    const answer = old.questions.get(exerciseId).answers[0];
    const feedback = await send(view, 'answer', { exerciseId, answer });
    assert.equal(feedback.feedback.status, 'correct');
    view = await send(feedback, 'advance');
  }
  assert.equal(view.result.bankVersion, current.version);
  const sessions = (await ok(server, 'progress/export')).recovery.sessions;
  assert.deepEqual(sessions.map(session => session.version), [old.version, current.version]);
  assert.deepEqual(sessions.flatMap(session => session.attempts.map(row => row.exerciseId)), oldIds);
  assert.equal((await ok(server, path)).target.remaining, 0);
  assert.equal((await request(server, 'recovery', openNew(view))).status, 409);
  assert.deepEqual((await ok(server, 'progress/export')).recovery.sessions, sessions);
});

const archivedVersions = [
  'recovery-v1', 'recovery-v2', 'recovery-v3', 'recovery-v4', 'recovery-v5',
  'recovery-v6', 'recovery-v7', 'recovery-v8', 'recovery-v9',
];
for (const version of archivedVersions) test(`Открытая проверка ${version} сохраняется при переходе на v10`, async () => {
  const oldBank = editions.get(version);
  const skillId = version === 'recovery-v3' ? 'listening' : 'grammar';
  const urlPath = 'recovery?skill=' + skillId;
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-upgrade-'));
  const profile = join(workspace, 'profile');
  await mkdir(profile);
  const measured = ['recovery-v6', 'recovery-v7', 'recovery-v8', 'recovery-v9'].includes(version);
  const previous = seedPriorProfile(profile, oldBank, skillId, { measure: measured });
  let server = await launch(root, profile);
  try {
    const overview = await ok(server, 'recovery');
    let view = await ok(server, urlPath);
    assert.equal(overview.version, current.version);
    assert.equal(view.version, version);
    assert.equal(view.profileId, previous.profileId);
    assert.equal(view.step, 'feedback');
    assert.deepEqual(view.feedback, previous.state.feedback);
    if (measured) {
      const workload = await ok(server, 'n5-workload?timeZone=UTC');
      assert.equal(workload.workload.checks.samples, 1);
      assert.equal(workload.workload.checks.days, 1);
    }
    const premature = command(view, 'start', { version: view.startVersion, revision: view.startRevision, level: 'N5' });
    assert.equal((await request(server, 'recovery', premature)).status, 409);

    view = await ok(server, 'recovery', command(view, 'advance'));
    for (let attempts = 0; view.step !== 'complete' && attempts < 6; attempts++) {
      const exerciseId = view.question.id;
      const answer = oldBank.questions.get(exerciseId).answers[0];
      view = await ok(server, 'recovery', command(view, 'answer', { exerciseId, answer }));
      view = await ok(server, 'recovery', command(view, 'advance'));
    }
    assert.equal(view.step, 'complete');
    assert.equal(view.version, version);
    assert.equal(view.history.length, 1);
    assert.ok(view.result.evidenceBands.some(band => band.level === 'N5' && band.correct === 2));
    const firstSession = view.history[0];
    const start = command(view, 'start', { version: view.startVersion, revision: view.startRevision, level: 'N5' });
    const [expanded, repeated] = await Promise.all([ok(server, 'recovery', start), ok(server, 'recovery', start)]);
    assert.equal(expanded.version, current.version);
    assert.equal(expanded.question.level, 'N5');
    assert.equal(expanded.question.practice, false);
    assert.ok(!firstSession.attempts.some(attempt => attempt.exerciseId === expanded.question.id));
    assert.deepEqual(repeated.question, expanded.question);

    const delayedReceipt = await ok(server, 'recovery', { ...previous.firstAnswer, attemptContext: view.attemptContext });
    assert.equal(delayedReceipt.version, version);
    assert.deepEqual(delayedReceipt.feedback, previous.state.feedback);
    assert.deepEqual((await ok(server, urlPath)).question, expanded.question);

    await server.stop();
    server = await launch(root, profile);
    view = await ok(server, urlPath);
    assert.deepEqual(view.question, expanded.question);
    for (let attempts = 0; view.step !== 'complete' && attempts < 6; attempts++) {
      view = await ok(server, 'recovery', command(view, 'skip', { exerciseId: view.question.id }));
      view = await ok(server, 'recovery', command(view, 'advance'));
    }
    assert.equal(view.step, 'complete');
    assert.equal(view.history.length, 2);
    assert.deepEqual(view.history[1], firstSession);
    assert.deepEqual(view.result.evidenceBands, firstSession.evidenceBands);
    const exported = await ok(server, 'progress/export');
    assert.deepEqual(exported.recovery.sessions.map(item => item.version), [version, current.version]);
  } finally {
    await server.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('После исчерпания проб v5 открываются новые независимые вопросы N5 с прежней историей', async () => {
  const skillId = 'kana';
  const urlPath = 'recovery?skill=' + skillId;
  const oldBank = editions.get('recovery-v5');
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-recheck-'));
  const profile = join(workspace, 'profile');
  let server;
  try {
    await mkdir(profile);
    const previous = seedPriorProfile(profile, oldBank, skillId, { exhaust: true });
    assert.equal(previous.seen.size, 12);
    server = await launch(root, profile);
    const completed = await ok(server, urlPath);
    assert.deepEqual(completed.history, previous.history);
    let view = await ok(server, 'recovery', command(completed, 'start', {
      version: completed.startVersion, revision: completed.startRevision, level: 'N5',
    }));
    const fresh = new Set();
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal(view.version, current.version);
      assert.equal(view.question.level, 'N5');
      assert.equal(view.question.practice, false);
      assert.ok(!oldBank.questions.has(view.question.id) && !fresh.has(view.question.id));
      fresh.add(view.question.id);
      const question = current.questions.get(view.question.id);
      view = await ok(server, 'recovery', command(view, 'answer', { exerciseId: question.id, answer: question.answers[0] }));
      assert.equal(view.feedback.status, 'correct');
      assert.equal(view.feedback.practice, false);
      view = await ok(server, 'recovery', command(view, 'advance'));
    }
    while (view.step === 'question') {
      view = await ok(server, 'recovery', command(view, 'skip', { exerciseId: view.question.id }));
      view = await ok(server, 'recovery', command(view, 'advance'));
    }
    assert.equal(view.step, 'complete');
    assert.equal(view.result.highestSupportedLevel, 'N5');
    assert.deepEqual(view.history.slice(1), previous.history);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

for (const [level, topicId, version] of [
  ['N4', 'n4-te-form-and-requests', 'recovery-v6'],
  ['N3', 'n3-reported-speech', 'recovery-v7'],
  ['N2', 'n2-multiple-materials', 'recovery-v8'],
  ['N1', 'n1-source-synthesis', 'recovery-v9'],
]) test(`После двух использованных проб ${level} из ${version} открываются две новые по той же теме`, async () => {
  const skillId = 'writing';
  const oldBank = editions.get(version);
  const path = 'recovery?' + new URLSearchParams({ skill: skillId, level, topic: topicId });
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-recovery-topic-recheck-'));
  let server;
  try {
    const previous = seedPriorProfile(profile, oldBank, skillId, { level, topicId, exhaust: true });
    assert.equal(previous.seen.size, 2);
    server = await launch(root, profile);
    const saved = await ok(server, path);
    assert.equal(saved.version, oldBank.version);
    assert.equal(saved.target.remaining, 2);
    assert.deepEqual(saved.history, previous.history);
    let view = await ok(server, 'recovery', command(saved, 'start', {
      version: saved.startVersion, revision: saved.startRevision, level, topicId,
    }));
    assert.equal(view.version, current.version);
    assert.equal(view.progress.limit, 2);
    const fresh = new Set();
    for (let index = 0; index < 2; index++) {
      const { id, kind, practice } = view.question;
      assert.equal(view.question.topicId, topicId);
      assert.equal(view.question.level, level);
      assert.equal(kind, 'input');
      assert.equal(practice, false);
      assert.ok(!oldBank.questions.has(id) && !fresh.has(id));
      fresh.add(id);
      const answer = current.questions.get(id).answers[0];
      view = await ok(server, 'recovery', command(view, 'answer', { exerciseId: id, answer }));
      assert.equal(view.feedback.status, 'correct');
      view = await ok(server, 'recovery', command(view, 'advance'));
    }
    assert.equal(view.step, 'complete');
    assert.equal(view.result.targetTopic.id, topicId);
    assert.deepEqual(view.history.slice(1), previous.history);
    assert.equal((await ok(server, path)).target.remaining, 0);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
