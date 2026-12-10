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
import { loadRecoveryBank } from '../lib/recovery-bank.mjs';
import { applyRecoveryAction } from '../lib/recovery-flow.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const knowledge = join(root, 'knowledge');
const course = loadCourse(join(root, 'public', 'course.json'));
const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
const oldBank = loadRecoveryBank(join(knowledge, 'recovery.json'), coverage, registry);
const skillId = 'grammar';
const urlPath = 'recovery?skill=' + skillId;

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
  profileId: view.profileId, version: view.version, skillId, revision: view.revision,
  requestId: randomUUID(), action, ...changes,
});

function seedPriorProfile(directory) {
  const progress = openProgress(join(directory, progressFilename), course);
  const store = progress.recoveryProgress;
  const profileId = progress.profileId();
  let state;
  try {
    const accept = (action, extra) => {
      const request = command({ profileId, version: oldBank.version, revision: state?.revision ?? 0 }, action, extra);
      const signature = JSON.stringify([action, action === 'start' ? request.level : request.exerciseId,
        action === 'answer' ? request.answer : null]);
      state = store.record(skillId, oldBank.version, { requestId: request.requestId, expectedRevision: request.revision, signature },
        (saved, time) => applyRecoveryAction(oldBank, saved, request, time)).state;
      return request;
    };
    accept('start', { level: 'N5' });
    const exerciseId = state.exerciseId;
    const firstAnswer = accept('answer', { exerciseId, answer: oldBank.questions.get(exerciseId).answers[0] });
    return { profileId, state, firstAnswer };
  } finally {
    progress.close();
  }
}

test('Открытая проверка завершается в прежнем банке, а новая продолжает с прежними свидетельствами', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-upgrade-'));
  const profile = join(workspace, 'profile');
  await mkdir(profile);
  const previous = seedPriorProfile(profile);
  let server = await launch(root, profile);
  try {
    const overview = await ok(server, 'recovery');
    let view = await ok(server, urlPath);
    assert.equal(overview.version, 'recovery-v2');
    assert.equal(view.version, 'recovery-v1');
    assert.equal(view.profileId, previous.profileId);
    assert.equal(view.step, 'feedback');
    assert.deepEqual(view.feedback, previous.state.feedback);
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
    assert.equal(view.version, 'recovery-v1');
    assert.equal(view.history.length, 1);
    assert.ok(view.result.evidenceBands.some(band => band.level === 'N5' && band.correct === 2));
    const firstSession = view.history[0];
    const start = command(view, 'start', { version: view.startVersion, revision: view.startRevision, level: 'N5' });
    const [expanded, repeated] = await Promise.all([ok(server, 'recovery', start), ok(server, 'recovery', start)]);
    assert.equal(expanded.version, 'recovery-v2');
    assert.equal(expanded.question.level, 'N5');
    assert.equal(expanded.question.practice, false);
    assert.ok(!oldBank.questions.has(expanded.question.id));
    assert.deepEqual(repeated.question, expanded.question);

    const delayedReceipt = await ok(server, 'recovery', previous.firstAnswer);
    assert.equal(delayedReceipt.version, 'recovery-v1');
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
    assert.deepEqual(exported.recovery.sessions.map(item => item.version), ['recovery-v1', 'recovery-v2']);
  } finally {
    await server.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
