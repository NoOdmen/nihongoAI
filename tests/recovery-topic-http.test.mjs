import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { recoveryTextFiles } from '../lib/recovery-editions.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const generalPath = 'recovery?skill=grammar';

async function call(server, path, body, status = 200) {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return data;
}

function command(view, action, changes) {
  const { profileId, version, skillId, revision, attemptContext } = view;
  return { profileId, version, skillId, revision, attemptContext, requestId: randomUUID(), action, ...changes };
}

function startCommand(view, changes) {
  return command(view, 'start', { version: view.startVersion, revision: view.startRevision, level: 'N5', ...changes });
}

test('Целевая диагностика N5 проверяет выбранную пару, исключает раскрытые вопросы и возобновляется по обычному адресу', async () => {
  const catalogs = await Promise.all(recoveryTextFiles.map(async filename => {
    const raw = await readFile(join(root, 'knowledge', filename), 'utf8');
    return JSON.parse(raw.replace(/^\uFEFF/u, '')).questions;
  }));
  const questions = new Map(catalogs.flat().map(question => [question.id, question]));
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-topic-recovery-http-'));
  let server;
  try {
    server = await launch(root, profile);
    const baseline = await call(server, 'n5-workload');
    const intro = await call(server, generalPath);
    const ordinary = await call(server, 'recovery', startCommand(intro));
    assert.equal(ordinary.step, 'question');
    assert.equal(ordinary.question.level, 'N5');
    assert.equal(ordinary.question.practice, false);
    assert.equal(ordinary.targetTopic ?? null, null);
    const topicId = ordinary.question.topicId;
    const advertised = baseline.topics.find(topic => topic.id === topicId);
    const advertisedSkill = advertised.skills.find(skill => skill.id === 'grammar');
    const workloadSkill = async () => (await call(server, 'n5-workload')).topics.find(topic => topic.id === topicId)
      .skills.find(skill => skill.id === 'grammar');
    const expectedTarget = { id: topicId, title: advertised.title, level: 'N5' };
    const targetPath = generalPath + '&' + new URLSearchParams({ level: 'N5', topic: topicId });
    const pauseExport = await call(server, 'progress/export');
    const targetWhileOrdinary = await call(server, targetPath);
    assert.equal(targetWhileOrdinary.target.id, topicId);
    await call(server, 'recovery', startCommand(ordinary, { topicId }), 409);
    assert.deepEqual((await call(server, generalPath)).question, ordinary.question);
    assert.deepEqual(await call(server, 'progress/export'), pauseExport);

    const disclosedExercise = questions.get(ordinary.question.id);
    assert.ok(disclosedExercise);
    const wrong = disclosedExercise.options?.find(option => !disclosedExercise.answers.includes(option)) ?? 'れんしゅうちゅう';
    let view = await call(server, 'recovery', command(ordinary, 'answer', { exerciseId: disclosedExercise.id, answer: wrong }));
    assert.equal(view.feedback.status, 'incorrect');
    assert.ok(view.feedback.expected);
    for (let attempts = 0; attempts < view.progress.limit && view.step !== 'complete'; attempts++) {
      view = await call(server, 'recovery', command(view, 'advance'));
      if (view.step === 'question') view = await call(server, 'recovery', command(view, 'skip', { exerciseId: view.question.id }));
    }
    assert.equal(view.step, 'complete');
    assert.equal(view.result.targetTopic ?? null, null);
    const ordinarySession = view.history[0];
    assert.ok(ordinarySession.attempts.some(item => item.exerciseId === disclosedExercise.id && item.status === 'incorrect'));

    const afterOrdinary = await call(server, targetPath);
    assert.deepEqual(afterOrdinary.target, { ...expectedTarget, remaining: advertisedSkill.freshProbes - 1 });
    assert.ok(afterOrdinary.target.remaining >= 3);
    await call(server, generalPath + '&topic=' + topicId, undefined, 400);
    await call(server, generalPath + '&level=N4&topic=' + topicId, undefined, 400);
    await call(server, generalPath + '&level=N5&topic=n5-kana-and-input', undefined, 400);
    await call(server, 'recovery', startCommand(afterOrdinary, { topicId, level: 'N4' }), 400);
    await call(server, 'recovery', startCommand(afterOrdinary, { topicId: 'n5-kana-and-input' }), 400);

    const seen = new Set([disclosedExercise.id]);
    let targeted = afterOrdinary;
    let firstTarget;
    while (targeted.target.remaining > 0) {
      const expectedLimit = Math.min(2, targeted.target.remaining);
      const start = startCommand(targeted, { topicId });
      view = await call(server, 'recovery', start);
      assert.deepEqual(view.targetTopic, expectedTarget);
      assert.equal(view.progress.limit, expectedLimit);
      assert.deepEqual(await call(server, 'recovery', start), view);
      if (!firstTarget) {
        await server.stop();
        server = await launch(root, profile);
        const resumed = await call(server, generalPath);
        assert.deepEqual(resumed.question, view.question);
        assert.deepEqual(resumed.targetTopic, expectedTarget);
        assert.equal(resumed.revision, view.revision);
        view = resumed;
      }

      for (let index = 0; index < expectedLimit; index++) {
        assert.equal(view.step, 'question');
        assert.equal(view.question.level, 'N5');
        assert.equal(view.question.topicId, topicId);
        assert.equal(view.question.practice, false);
        assert.ok(!seen.has(view.question.id));
        const exercise = questions.get(view.question.id);
        assert.ok(exercise);
        seen.add(exercise.id);
        const answer = command(view, 'answer', { exerciseId: exercise.id, answer: exercise.answers[0] });
        view = await call(server, 'recovery', answer);
        assert.equal(view.feedback.status, 'correct');
        assert.deepEqual(await call(server, 'recovery', answer), view);
        const fromPlan = await workloadSkill();
        assert.equal(fromPlan.activeCheck, true);
        assert.equal(fromPlan.freshProbes, advertisedSkill.freshProbes - seen.size);
        view = await call(server, 'recovery', command(view, 'advance'));
      }
      assert.equal(view.step, 'complete');
      assert.deepEqual(view.targetTopic, expectedTarget);
      assert.deepEqual(view.result.targetTopic, expectedTarget);
      assert.equal(view.result.highestSupportedLevel, null);
      assert.equal(view.result.attempts.length, expectedLimit);
      assert.deepEqual(view.history.at(-1), ordinarySession);
      firstTarget ??= view.result;
      assert.equal((await workloadSkill()).activeCheck, undefined);
      targeted = await call(server, targetPath);
      assert.deepEqual(targeted.target, { ...expectedTarget, remaining: advertisedSkill.freshProbes - seen.size });
    }
    assert.equal(targeted.target.remaining, 0);
    assert.equal((await workloadSkill()).status, 'confirmed');
    assert.ok(targeted.history.some(session => session.targetTopic?.id === topicId &&
      session.attempts.length === firstTarget.attempts.length));
    const exhaustedExport = await call(server, 'progress/export');
    await call(server, 'recovery', startCommand(targeted, { topicId }), 409);
    assert.deepEqual(await call(server, 'progress/export'), exhaustedExport);
    const ordinaryAgain = await call(server, 'recovery', startCommand(targeted));
    assert.equal(ordinaryAgain.step, 'question');
    assert.equal(ordinaryAgain.targetTopic ?? null, null);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
