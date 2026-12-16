import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { entryGuard } from './fixtures/plan.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const topicId = 'n4-requests-help-and-actions';
const skillId = 'grammar';
const baseId = 'practice-n4-minna-14-grammar';
const offerId = 'practice-variant-' + topicId + '-repair-offer';
const requestRepairId = 'practice-variant-' + topicId + '-repair-request';
const assessment = 'recovery?' + new URLSearchParams({ skill: skillId, level: 'N4', topic: topicId });
const practicePath = block => 'recovery-practice?' + new URLSearchParams({ block });

test('Грамматика Minna 14: ошибка в предложении помощи ведёт к целевой отработке на всех экранах', async t => {
  const authored = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n4-minna-14-grammar.json'), 'utf8'));
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-repair14-http-'));
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  server = await launch(root, dir);
  async function api(endpoint, body, status = 200, method = 'POST') {
    const response = await fetch(server.url + '/api/' + endpoint, body === undefined ? undefined : {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data).slice(0, 250));
    return data;
  }
  const act = (view, action, fields) => api('recovery', {
    profileId: view.profileId, attemptContext: view.attemptContext, skillId, action, requestId: randomUUID(),
    version: action === 'start' ? view.startVersion : view.version,
    revision: action === 'start' ? view.startRevision : view.revision, ...fields,
  });
  const practice = (view, answer) => ({
    profileId: view.profileId, exerciseId: view.block.exercise.id, blockId: view.block.id, version: view.block.version,
    requestId: randomUUID(), ...practiceBinding(view), answer,
  });
  const recommendation = async () => (await api(assessment)).result.recommendedBlocks.find(row => row.topicId === topicId);
  const workload = async () => (await api('n5-workload?level=N4')).topics.find(topic => topic.id === topicId)
    .skills.find(skill => skill.id === skillId);
  const step = async () => (await api('study-plan?mode=today')).steps[0];
  const { profileId } = await api('session');
  async function returning(target) {
    await api('learning-entry', { ...await entryGuard(server), profileId, path: 'returning', previousLevel: 'N4',
      ...(target && { target }) }, 200, 'PUT');
  }

  await returning();
  await api(practicePath(offerId), undefined, 409);
  const choice = { level: 'N4', topicId };
  let view = await act(await api(assessment), 'start', choice);
  const firstQuestion = view.question.id;
  assert.equal(view.question.prompt, authored.questions[0].prompt);
  view = await act(view, 'skip', { exerciseId: firstQuestion });
  view = await act(view, 'advance');
  assert.equal(view.question.prompt, authored.questions[1].prompt);
  view = await act(view, 'answer', { exerciseId: view.question.id, answer: '運んでください' });
  assert.equal(view.feedback.status, 'incorrect');
  view = await act(view, 'advance');
  assert.equal(view.step, 'complete');

  assert.equal((await step()).blockId, offerId);
  assert.equal((await recommendation()).practiceBlockId, offerId);
  assert.equal((await workload()).practice.id, offerId);
  await api(practicePath(requestRepairId), undefined, 409);
  const coverage = await api('coverage');
  const published = coverage.levels.find(level => level.id === 'N4').topics.find(topic => topic.id === topicId);
  assert.equal(published.skills.find(skill => skill.id === skillId).recoveryPracticeId, baseId);
  const original = await api(practicePath(baseId));
  assert.equal(original.block.exercise.id, authored.blocks[0].exercise.id);
  assert.equal(original.block.exercise.ja, authored.blocks[0].exercise.ja);
  assert.equal(original.repairPractice.id, offerId);
  const baseDone = await api('recovery-practice', practice(original, '聞いています'));
  assert.equal(baseDone.feedback.status, 'correct');
  assert.equal(baseDone.recheck, undefined);
  assert.equal(baseDone.repairPractice.id, offerId);
  assert.equal((await step()).blockId, offerId);
  assert.equal((await workload()).status, 'practice');
  await returning({ topicId, skillId });
  assert.equal((await step()).blockId, offerId);

  const target = await api(practicePath(offerId));
  assert.equal(target.block.exercise.ja, '猫の部屋を＿＿。');
  assert.equal(target.block.exercise.answers, undefined);
  assert.equal(target.variants.baseId, baseId);
  assert.equal(target.variants.basePassed, true);
  assert.equal(target.route, undefined);
  const run = Date.now() + '-' + randomUUID();
  const oldLink = 'sensei-session?' + new URLSearchParams({ minutes: 60, remaining: 60, run, spent: 0 });
  const session = await api(oldLink);
  assert.equal(session.steps[0].blockId, offerId);
  const cost = session.steps[0].minutes;
  const { start, proof } = session.senseiBudget;
  assert.ok(proof && cost > 0);
  const sensei = { run, duration: 60, start, proof };
  await api('recovery-practice', { ...practice(baseDone, '聞いています'), sensei }, 409);
  assert.equal((await api(oldLink)).senseiBudget.spent, 0);
  const submitted = { ...practice(target, '掃除しましょうか'), sensei };
  const before = await api('progress/export');
  const accepted = await api('recovery-practice', submitted);
  assert.equal(accepted.feedback.status, 'correct');
  assert.equal(accepted.recheck.id, topicId);
  assert.deepEqual(await api('recovery-practice', submitted), accepted);
  assert.equal(accepted.sensei.spent, cost);
  const resumed = await api(oldLink);
  assert.equal(resumed.senseiBudget.spent, cost);
  assert.equal(resumed.minutes, 60 - cost);
  const after = await api('progress/export');
  assert.deepEqual(after.recovery, before.recovery);
  assert.deepEqual(after.recoveryPractice.attempts.map(row => row.blockId), [baseId, offerId]);
  assert.equal(after.recoveryPractice.attempts[1].id, submitted.requestId);
  assert.equal((await step()).action, 'recheck');
  assert.equal((await recommendation()).reason, 'further-check');
  assert.equal((await workload()).status, 'recheck');
  await returning();
  assert.equal((await step()).action, 'recheck');
  const beforeRestart = await api('progress/export');

  await server.stop();
  server = await launch(root, dir);
  assert.equal((await api(practicePath(offerId))).feedback.status, 'correct');
  await api('recovery-practice', submitted, 409);
  assert.deepEqual(await api('progress/export'), beforeRestart);
  let fresh = await act(await api(assessment), 'start', choice);
  assert.equal(fresh.question.id, firstQuestion);
  assert.equal(fresh.question.practice, false);
  fresh = await act(fresh, 'answer', { exerciseId: fresh.question.id, answer: '開けましょうか' });
  assert.equal(fresh.feedback.status, 'incorrect');
  fresh = await act(fresh, 'advance');
  assert.equal(fresh.question.prompt, authored.questions[2].prompt);
  fresh = await act(fresh, 'skip', { exerciseId: fresh.question.id });
  fresh = await act(fresh, 'advance');
  assert.equal(fresh.step, 'complete');
  assert.equal((await step()).blockId, requestRepairId);
  assert.equal((await recommendation()).practiceBlockId, requestRepairId);
  assert.equal((await workload()).practice.id, requestRepairId);
  const oldRepair = await api(practicePath(offerId));
  assert.equal(oldRepair.recheck, undefined);
  assert.equal(oldRepair.repairPractice.id, requestRepairId);
  const request = await api(practicePath(requestRepairId));
  assert.equal(request.block.exercise.ja, 'バスの運転手さんを＿＿。');
  const fixed = await api('recovery-practice', practice(request, '呼んでください'));
  assert.equal(fixed.feedback.status, 'correct');
  assert.equal(fixed.recheck.id, topicId);
});
