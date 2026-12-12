import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { recoveryTextFiles } from '../lib/recovery-editions.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const catalogues = await Promise.all(recoveryTextFiles.map(async filename => {
  const raw = await readFile(join(root, 'knowledge', filename), 'utf8');
  return JSON.parse(raw.replace(/^\uFEFF/u, ''));
}));
const questions = new Map(catalogues.flatMap(data => data.questions.map(question => [question.id, question])));

async function call(server, path, body, status = 200) {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return data;
}

const skillPath = skill => 'recovery?' + new URLSearchParams({ skill });
const topicPath = (skill, level, topic) => 'recovery?' + new URLSearchParams({ skill, level, topic });
const overview = async (server, skillId) => (await call(server, 'recovery')).skills.find(skill => skill.id === skillId);

function command(view, action, changes) {
  const { profileId, version, skillId, revision, attemptContext } = view;
  return { profileId, version, skillId, revision, attemptContext, requestId: randomUUID(), action, ...changes };
}

function startCommand(view, changes) {
  return command(view, 'start', { version: view.startVersion, revision: view.startRevision, ...changes });
}

async function startTopic(server, skill, level, topicId) {
  const preview = await call(server, topicPath(skill, level, topicId));
  assert.ok(preview.target.remaining > 0);
  return call(server, 'recovery', startCommand(preview, { level, topicId }));
}

async function correctAnswer(server, view) {
  const question = questions.get(view.question.id);
  assert.ok(question);
  const feedback = await call(server, 'recovery', command(view, 'answer', { exerciseId: question.id, answer: question.answers[0] }));
  assert.equal(feedback.feedback.status, 'correct');
  return feedback;
}

async function finish(server, view, solve = correctAnswer) {
  let state = view;
  for (let index = 0; index < view.progress.limit && state.step !== 'complete'; index++) {
    assert.ok(['question', 'feedback'].includes(state.step));
    if (state.step === 'question') state = await solve(server, state);
    state = await call(server, 'recovery', command(state, 'advance'));
  }
  assert.equal(state.step, 'complete');
  return state;
}

function assertResults(skill, { general = null, topic = null, active = null, latest = null } = {}) {
  assert.deepEqual(skill.latestGeneral, general);
  assert.deepEqual(skill.latestTopic, topic);
  assert.deepEqual(skill.activeTopic, active);
  assert.deepEqual(skill.latest, latest);
}

test('Обзор раздельно сохраняет общий результат, результат по теме и текущую тематическую проверку', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-recovery-overview-'));
  const skill = 'grammar';
  const path = skillPath(skill);
  let server;
  try {
    server = await launch(root, profile);
    assertResults(await overview(server, skill));
    const empty = await call(server, path);
    let view = await call(server, 'recovery', startCommand(empty, { level: 'N4' }));
    assertResults(await overview(server, skill));
    view = await finish(server, view);
    const general = view.history[0];
    assert.ok(general.highestSupportedLevel);
    assert.equal(general.targetTopic ?? null, null);
    assertResults(await overview(server, skill), { general, latest: general });

    view = await startTopic(server, skill, 'N1', 'n1-argument-and-subtext');
    assert.equal(view.targetTopic.id, 'n1-argument-and-subtext');
    assert.equal(view.targetTopic.level, 'N1');
    assertResults(await overview(server, skill), { general, active: view.targetTopic, latest: general });
    view = await finish(server, view);
    const topic = view.history[0];
    assert.deepEqual(topic.targetTopic, view.targetTopic);
    assert.equal(topic.highestSupportedLevel, null);
    assertResults(await overview(server, skill), { general, topic, latest: topic });

    view = await startTopic(server, skill, 'N4', 'n4-te-form-and-requests');
    const active = view.targetTopic;
    assert.equal(active.level, 'N4');
    assert.notEqual(active.id, topic.targetTopic.id);
    assertResults(await overview(server, skill), { general, topic, active, latest: topic });
    view = await correctAnswer(server, view);
    assert.equal(view.step, 'feedback');
    const beforeRestart = await call(server, 'progress/export');
    assertResults(await overview(server, skill), { general, topic, active, latest: topic });
    assert.deepEqual(await call(server, 'progress/export'), beforeRestart);

    await server.stop();
    server = await launch(root, profile);
    assertResults(await overview(server, skill), { general, topic, active, latest: topic });
    const resumed = await call(server, path);
    assert.equal(resumed.step, 'feedback');
    assert.deepEqual(resumed.targetTopic, active);
    assert.deepEqual(resumed.feedback, view.feedback);
    await call(server, 'recovery', startCommand(resumed, { level: 'N5' }), 409);
    assert.deepEqual(await call(server, 'progress/export'), beforeRestart);

    view = await finish(server, resumed);
    const nextTopic = view.history[0];
    assert.deepEqual(nextTopic.targetTopic, active);
    assertResults(await overview(server, skill), { general, topic: nextTopic, latest: nextTopic });
    view = await call(server, 'recovery', startCommand(view, { level: 'N5' }));
    assert.equal(view.targetTopic ?? null, null);
    assertResults(await overview(server, skill), { general, topic: nextTopic, latest: nextTopic });
    view = await finish(server, view);
    const nextGeneral = view.history[0];
    assert.equal(nextGeneral.requestedLevel, 'N5');
    assert.deepEqual(view.history.slice(1, 4), [nextTopic, topic, general]);
    assertResults(await overview(server, skill), { general: nextGeneral, topic: nextTopic, latest: nextGeneral });
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Завершённая проверка темы сама не создаёт общего результата, а общий результат без подтверждения сохраняется', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-recovery-overview-topic-only-'));
  const skill = 'reading';
  let server;
  try {
    server = await launch(root, profile);
    let view = await startTopic(server, skill, 'N1', 'n1-argument-and-subtext');
    view = await finish(server, view);
    const topic = view.history[0];
    assert.ok(topic.attempts.every(item => item.status === 'correct'));
    assert.equal(topic.highestSupportedLevel, null);
    assertResults(await overview(server, skill), { topic, latest: topic });

    view = await call(server, 'recovery', startCommand(view, { level: 'N5' }));
    view = await finish(server, view, (instance, state) =>
      call(instance, 'recovery', command(state, 'skip', { exerciseId: state.question.id })));
    const general = view.history[0];
    assert.equal(general.highestSupportedLevel, null);
    assert.ok(general.attempts.every(item => item.status === 'skipped'));
    assert.equal(general.targetTopic ?? null, null);
    assertResults(await overview(server, skill), { general, topic, latest: general });
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
