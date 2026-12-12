import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');

async function call(server, path, body) {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

async function ok(server, path, body) {
  const response = await call(server, path, body);
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data;
}

test('Блок из карты принимает проверенный вариант, хранит незнакомую фразу для разбора и сохраняет отдельную историю', async () => {
  const raw = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-practice-advanced.json'), 'utf8'));
  const item = raw.blocks.find(block => block.exercise.reviewUnlisted);
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-practice-http-'));
  const profile = join(workspace, 'profile');
  const getPath = 'recovery-practice?block=' + item.id;
  const submitPath = 'recovery-practice';
  let server = await launch(root, profile);
  let peer;
  try {
    const coverage = await ok(server, 'coverage');
    const topic = coverage.levels.flatMap(level => level.topics).find(topic => topic.id === item.topicId);
    assert.equal(topic.skills.find(skill => skill.id === item.skillId).recoveryPracticeId, item.id);

    const before = await ok(server, 'progress/export');
    const practice = await ok(server, getPath);
    assert.equal(practice.block.topicTitle, topic.title);
    assert.equal(practice.block.example.ja, item.example.ja);
    assert.deepEqual(practice.reviews, []);
    assert.equal(practice.feedback, null);
    assert.equal(Object.hasOwn(practice.block.exercise, 'answers'), false);
    assert.equal(Object.hasOwn(practice.block.exercise, 'explanation'), false);

    const request = {
      profileId: practice.profileId, blockId: item.id, exerciseId: practice.block.exercise.id,
      version: practice.block.version, requestId: randomUUID(), answer: item.exercise.answers[1], activeAnswerMs: 4800,
      ...practiceBinding(practice),
    };
    assert.equal((await call(server, submitPath, { ...request, activeAnswerMs: 0 })).status, 400);
    const [valid, replay] = await Promise.all([ok(server, submitPath, request), ok(server, submitPath, request)]);
    assert.deepEqual(replay, valid);
    assert.deepEqual(await ok(server, submitPath, { ...request, activeAnswerMs: 1000 }), valid);
    assert.equal(valid.feedback.status, 'correct');
    assert.equal(valid.feedback.source.fragmentId, item.id);
    assert.equal(valid.feedback.source.position.kind, 'json-pointer');
    assert.equal((await call(server, submitPath, { ...request, answer: 'ちがう答えです' })).status, 409);

    const alternative = 'この文章の書き方について確認したいです。';
    const fresh = await ok(server, getPath);
    const pending = await ok(server, submitPath, {
      ...request, requestId: randomUUID(), answer: alternative, activeAnswerMs: undefined, ...practiceBinding(fresh),
    });
    assert.equal(pending.feedback.status, 'review');
    assert.equal(Object.hasOwn(pending.feedback, 'expected'), false);
    assert.equal(pending.reviews[0].answer, alternative);
    const current = await ok(server, getPath);
    const invalid = { ...request, requestId: randomUUID(), answer: 'no Japanese', ...practiceBinding(current) };
    assert.equal((await call(server, submitPath, invalid)).status, 400);

    const after = await ok(server, 'progress/export');
    for (const key of ['attempts', 'memory', 'preferences', 'recovery']) assert.deepEqual(after[key], before[key]);
    assert.deepEqual(after.recoveryPractice.attempts.map(entry => entry.status), ['correct', 'review']);
    assert.equal(after.recoveryPractice.attempts[0].activeAnswerMs, 4800);
    assert.equal(Object.hasOwn(after.recoveryPractice.attempts[1], 'activeAnswerMs'), false);
    assert.ok(!JSON.stringify(after).includes(alternative));

    await server.stop();
    server = await launch(root, profile);
    const restored = await ok(server, getPath);
    assert.equal(restored.feedback.status, 'review');
    assert.equal(restored.reviews[0].answer, alternative);
    assert.deepEqual((await ok(server, 'progress/export')).recoveryPractice, after.recoveryPractice);
    const { days, pace } = await ok(server, 'study-activity');
    assert.deepEqual(days.flatMap(day => day.answerTime ?? []), [{ attempts: 1, activeMs: 4800 }]);
    assert.deepEqual(pace.periods[7].filter(row => row.samples).map(row => [row.kind, row.samples]), [['skillPractice', 1]]);

    peer = await launch(root, join(workspace, 'peer'));
    assert.equal((await call(peer, submitPath, request)).status, 409);
    assert.deepEqual((await ok(peer, getPath)).reviews, []);
  } finally {
    await Promise.all([server.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
