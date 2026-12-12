import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { recoveryTextFiles } from '../lib/recovery-editions.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const pathForSkill = skill => 'recovery?' + new URLSearchParams({ skill });
const pathForBlock = block => 'recovery-practice?' + new URLSearchParams({ block });
const pathForTopic = (skill, { id: topic, level }) => 'recovery?' + new URLSearchParams({ skill, topic, level });

async function catalog(filename) {
  const raw = await readFile(join(root, 'knowledge', filename), 'utf8');
  return JSON.parse(raw.replace(/^\uFEFF/u, ''));
}

const catalogues = await Promise.all(recoveryTextFiles.map(catalog));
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

function command(view, action, changes) {
  const { profileId, version, skillId, revision, attemptContext } = view;
  return { profileId, version, skillId, revision, attemptContext, requestId: randomUUID(), action, ...changes };
}

function startCommand(view, changes) {
  return command(view, 'start', { version: view.startVersion, revision: view.startRevision, ...changes });
}

function practiceCommand(view, answer) {
  const { profileId, block } = view;
  return { profileId, blockId: block.id, exerciseId: block.exercise.id, version: block.version,
    requestId: randomUUID(), answer, ...practiceBinding(view) };
}

test('Правильная практика N4 открывает явную проверку той же темы, включая последний активный вопрос', async () => {
  const { blocks } = await catalog('recovery-practice-basics.json');
  const source = blocks.find(block => block.id === 'practice-n4-te-request');
  const writing = blocks.find(block => block.id === 'practice-n4-write-request');
  const practicePath = pathForBlock(source.id);
  const skillPath = pathForSkill(source.skillId);
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-practice-recheck-http-'));
  let server;
  try {
    server = await launch(root, profile);
    const originalDiagnosis = await call(server, skillPath);
    const initialExport = await call(server, 'progress/export');
    const clean = await call(server, practicePath);
    assert.equal(clean.feedback, null);
    assert.equal(Object.hasOwn(clean, 'recheck'), false);
    assert.equal(clean.block.level, 'N4');
    const wrong = source.exercise.options.find(option => !source.exercise.answers.includes(option));
    const incorrect = await call(server, 'recovery-practice', practiceCommand(clean, wrong));
    assert.equal(incorrect.feedback.status, 'incorrect');
    assert.equal(Object.hasOwn(incorrect, 'recheck'), false);
    const writingView = await call(server, pathForBlock(writing.id));
    assert.equal(writing.exercise.reviewUnlisted, true);
    const review = await call(server, 'recovery-practice', practiceCommand(writingView, 'ここは図書館です。'));
    assert.equal(review.feedback.status, 'review');
    assert.equal(Object.hasOwn(review, 'recheck'), false);

    const ready = await call(server, practicePath);
    const correctInput = practiceCommand(ready, source.exercise.answers[0]);
    const practiced = await call(server, 'recovery-practice', correctInput);
    assert.equal(practiced.feedback.status, 'correct');
    const topic = { id: source.topicId, title: clean.block.topicTitle, level: 'N4' };
    const remaining = 4;
    const expectedTarget = { ...topic, remaining };
    assert.deepEqual(practiced.recheck, { ...expectedTarget, active: false });
    assert.deepEqual(await call(server, 'recovery-practice', correctInput), practiced);
    assert.deepEqual(await call(server, skillPath), originalDiagnosis);
    const afterPractice = await call(server, 'progress/export');
    assert.deepEqual(afterPractice.recovery, initialExport.recovery);
    assert.equal(afterPractice.recoveryPractice.attempts.length, 3);

    const targetPath = pathForTopic(source.skillId, expectedTarget);
    const preview = await call(server, targetPath);
    assert.deepEqual(preview.target, expectedTarget);
    assert.equal(preview.step, 'intro');
    assert.deepEqual(await call(server, 'progress/export'), afterPractice);
    let view = preview;
    const seen = new Set();
    for (let session = 0; session < remaining / 2; session++) {
      const start = startCommand(view, { level: topic.level, topicId: topic.id });
      view = await call(server, 'recovery', start);
      assert.deepEqual(view.targetTopic, topic);
      assert.equal(view.progress.limit, 2);
      if (session === 0) assert.deepEqual(await call(server, 'recovery', start), view);
      for (let index = 0; index < 2; index++) {
        assert.equal(view.step, 'question');
        assert.equal(view.skillId, source.skillId);
        assert.equal(view.question.level, 'N4');
        assert.equal(view.question.topicId, source.topicId);
        assert.equal(view.question.practice, false);
        assert.ok(!seen.has(view.question.id));
        seen.add(view.question.id);
        const offered = await call(server, practicePath);
        assert.deepEqual(offered.recheck, { ...topic, remaining: remaining - seen.size, active: true });
        if (seen.size === remaining) {
          await server.stop();
          server = await launch(root, profile);
          const restored = await call(server, practicePath);
          assert.deepEqual(restored, { ...offered, attemptContext: restored.attemptContext });
          const resumed = await call(server, skillPath);
          assert.deepEqual(resumed.question, view.question);
          assert.deepEqual(resumed.targetTopic, topic);
          view = resumed;
        }
        const answer = questions.get(view.question.id).answers[0];
        view = await call(server, 'recovery', command(view, 'answer', { exerciseId: view.question.id, answer }));
        assert.equal(view.feedback.status, 'correct');
        view = await call(server, 'recovery', command(view, 'advance'));
      }
      assert.equal(view.step, 'complete');
      assert.deepEqual(view.result.targetTopic, topic);
      assert.equal(view.result.highestSupportedLevel, null);
    }
    assert.equal(seen.size, remaining);
    const exhausted = await call(server, practicePath);
    assert.deepEqual(exhausted.recheck, { ...topic, remaining: 0, active: false });
    assert.deepEqual(await call(server, 'recovery-practice', { ...correctInput, ...practiceBinding(exhausted) }), exhausted);
    const final = await call(server, 'progress/export');
    assert.deepEqual(final.recoveryPractice, afterPractice.recoveryPractice);
    assert.equal(final.recovery.sessions.length, 2);
    await call(server, 'recovery', startCommand(view, { level: 'N4', topicId: topic.id }), 409);
    const ordinary = await call(server, 'recovery', startCommand(view, { level: 'N4' }));
    assert.equal(ordinary.step, 'question');
    assert.equal(ordinary.targetTopic ?? null, null);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Обычная оценка предлагает свежую проверку темы и прежний блок практики', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-recommended-recheck-http-'));
  let server;
  try {
    server = await launch(root, profile);
    const skillId = 'vocabulary';
    const path = pathForSkill(skillId);
    const initial = await call(server, path);
    let view = await call(server, 'recovery', startCommand(initial, { level: 'N4' }));
    for (let index = 0; index < view.progress.limit && view.step !== 'complete'; index++) {
      assert.equal(view.step, 'question');
      const question = questions.get(view.question.id);
      assert.ok(question);
      view = await call(server, 'recovery', command(view, 'answer', { exerciseId: question.id, answer: question.answers[0] }));
      view = await call(server, 'recovery', command(view, 'advance'));
    }
    assert.equal(view.step, 'complete');
    const recommendation = view.result.recommendedBlocks.find(block => block.reason === 'further-check');
    assert.ok(recommendation);
    assert.equal(recommendation.check.id, recommendation.topicId);
    assert.equal(recommendation.check.title, recommendation.title);
    assert.equal(recommendation.check.level, recommendation.level);
    assert.ok(recommendation.check.remaining > 0);
    const coverage = await call(server, 'coverage');
    const topic = coverage.levels.find(level => level.id === recommendation.level).topics.find(item => item.id === recommendation.topicId);
    assert.ok(recommendation.practiceBlockId);
    assert.equal(recommendation.practiceBlockId, topic.skills.find(skill => skill.id === skillId).recoveryPracticeId);
    const practice = await call(server, pathForBlock(recommendation.practiceBlockId));
    assert.equal(practice.block.topicId, recommendation.topicId);
    const before = await call(server, 'progress/export');
    const target = await call(server, pathForTopic(skillId, recommendation.check));
    assert.deepEqual(target.target, recommendation.check);
    assert.deepEqual(await call(server, 'progress/export'), before);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
