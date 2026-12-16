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

async function fixture(t) {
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
  const act = (view, action, fields, status = 200) => api('recovery', {
    profileId: view.profileId, attemptContext: view.attemptContext, skillId, action, requestId: randomUUID(),
    version: action === 'start' ? view.startVersion : view.version,
    revision: action === 'start' ? view.startRevision : view.revision, ...fields,
  }, status);
  const practice = (view, answer) => ({
    profileId: view.profileId, exerciseId: view.block.exercise.id, blockId: view.block.id, version: view.block.version,
    requestId: randomUUID(), ...practiceBinding(view), answer,
  });
  const recommendation = async () => (await api(assessment)).result.recommendedBlocks.find(row => row.topicId === topicId);
  const workload = async () => (await api('n5-workload?level=N4')).topics.find(topic => topic.id === topicId)
    .skills.find(skill => skill.id === skillId);
  const grammarCounts = async () => {
    const { attempted, correct, needsReview } = (await api('skill-progress')).levels.find(level => level.id === 'N4')
      .skills.find(skill => skill.id === skillId);
    return { attempted, correct, needsReview };
  };
  const step = async () => (await api('study-plan?mode=today')).steps[0];
  const { profileId } = await api('session');
  async function returning(target) {
    await api('learning-entry', { ...await entryGuard(server), profileId, path: 'returning', previousLevel: 'N4',
      ...(target && { target }) }, 200, 'PUT');
  }

  async function restart() {
    await server.stop();
    server = await launch(root, dir);
  }
  await returning();
  return { authored, api, act, practice, recommendation, workload, grammarCounts, step, returning, restart };
}

test('Грамматика Minna 14: ошибка в предложении помощи ведёт к целевой отработке на всех экранах', async t => {
  const { authored, api, act, practice, recommendation, workload, step, returning, restart } = await fixture(t);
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

  await restart();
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

test('Верные ответы по другим формам Minna 14 не закрывают ошибку в просьбе', async t => {
  const { authored, api, act, practice, recommendation, workload, grammarCounts, step, returning } = await fixture(t);
  const choice = { level: 'N4', topicId };
  const submit = (view, answer) => act(view, 'answer', { exerciseId: view.question.id, answer });
  const start = async () => act(await api(assessment), 'start', choice);
  const expectPractice = async id => {
    assert.equal((await step()).blockId, id);
    assert.equal((await recommendation()).practiceBlockId, id);
    assert.equal((await workload()).practice.id, id);
    assert.equal((await workload()).status, 'practice');
  };
  let view = await start();
  view = await submit(view, '開けましょうか');
  assert.equal(view.feedback.status, 'incorrect');
  assert.equal((await step()).action, 'resume');
  const blocked = await api(practicePath(requestRepairId), undefined, 409);
  assert.equal(blocked.code, 'recovery_active');
  assert.equal(blocked.block, undefined);
  const blockedBase = await api(practicePath(baseId), undefined, 409);
  assert.equal(blockedBase.code, 'recovery_active');
  assert.equal(blockedBase.block, undefined);
  const activeWorkload = await workload();
  assert.equal(activeWorkload.practice, null);
  assert.equal(activeWorkload.activeCheck, true);
  view = await act(view, 'advance');
  assert.equal(view.question.prompt, authored.questions[1].prompt);
  view = await submit(view, authored.questions[1].answers[0]);
  assert.equal(view.feedback.status, 'correct');
  await act(view, 'advance');
  await expectPractice(requestRepairId);
  const base = await api(practicePath(baseId));
  assert.equal(base.repairPractice.id, requestRepairId);
  const doneBase = await api('recovery-practice', practice(base, '聞いています'));
  assert.equal(doneBase.recheck, undefined);
  await expectPractice(requestRepairId);

  await returning({ topicId, skillId });
  assert.equal((await step()).blockId, requestRepairId);
  let fresh = await start();
  for (const index of [2, 3]) {
    assert.equal(fresh.question.prompt, authored.questions[index].prompt);
    fresh = await submit(fresh, authored.questions[index].answers[0]);
    fresh = await act(fresh, 'advance');
  }
  assert.equal(fresh.step, 'complete');
  await expectPractice(requestRepairId);
  const locked = await api(assessment);
  assert.equal(locked.target.remaining, 0);
  assert.equal((await act(locked, 'start', choice, 409)).code, 'recovery_exhausted');
  const target = await api(practicePath(requestRepairId));
  const saved = await api('recovery-practice', practice(target, '呼んでください'));
  assert.equal(saved.feedback.status, 'correct');
  assert.equal(saved.recheck.remaining, 2);
  assert.equal((await recommendation()).reason, 'further-check');
  assert.equal((await recommendation()).check.remaining, 2);
  assert.equal((await workload()).status, 'recheck');
  assert.equal((await workload()).freshProbes, 2);
  let reserve = await start();
  for (const suffix of ['01', '02']) {
    assert.equal(reserve.question.id, 'grammar-minna-14-request-' + suffix);
    reserve = await act(reserve, 'skip', { exerciseId: reserve.question.id });
    assert.deepEqual(reserve.feedback, { status: 'skipped' });
    reserve = await act(reserve, 'advance');
  }
  assert.equal(reserve.step, 'complete');
  assert.deepEqual(await grammarCounts(), { attempted: 4, correct: 3, needsReview: 1 });
  assert.equal((await workload()).status, 'recheck');
  assert.equal((await workload()).freshProbes, 0);
  const plan = await api('study-plan?mode=today');
  assert.equal(plan.ending.status, 'entry-check-exhausted');
  assert.ok(!plan.steps.some(step => step.blockId === requestRepairId || step.topicId === topicId));
  await returning();
  const ordinaryPlan = await api('study-plan?mode=today');
  assert.ok(!ordinaryPlan.steps.some(step => step.blockId === requestRepairId ||
    step.kind === 'recovery-check' && step.topicId === topicId && step.skillId === skillId));
  const before = await api('progress/export');
  await act(await api(assessment), 'start', choice, 409);
  assert.deepEqual(await api('progress/export'), before);
});

test('Две ошибки Minna 14 требуют двух отработок, открытая проба прячет даже сохранённый разбор', async t => {
  const { authored, api, act, practice, recommendation, workload, grammarCounts, step } = await fixture(t);
  const choice = { level: 'N4', topicId };
  const start = async () => act(await api(assessment), 'start', choice);
  const submit = (view, answer) => act(view, 'answer', { exerciseId: view.question.id, answer });
  const expectPractice = async id => {
    assert.equal((await step()).blockId, id);
    assert.equal((await recommendation()).practiceBlockId, id);
    assert.equal((await workload()).practice.id, id);
    assert.equal((await workload()).status, 'practice');
  };
  let view = await start();
  for (const wrong of ['開けましょうか', '運んでください']) {
    view = await submit(view, wrong);
    assert.equal(view.feedback.status, 'incorrect');
    view = await act(view, 'advance');
  }
  await expectPractice(requestRepairId);
  await api(practicePath(offerId), undefined, 409);
  const request = await api(practicePath(requestRepairId));
  assert.equal(request.block.example.ja, 'この紙を切ってください。');
  const command = practice(request, '呼んでください');
  const fixed = await api('recovery-practice', command);
  assert.equal(fixed.feedback.status, 'correct');
  assert.equal(fixed.recheck, undefined);
  assert.equal(fixed.repairPractice.id, offerId);
  await expectPractice(offerId);

  const offer = await api(practicePath(offerId));
  const offerCommand = practice(offer, '掃除しましょうか');
  const offered = await api('recovery-practice', offerCommand);
  assert.equal(offered.recheck.id, topicId);
  assert.equal((await step()).action, 'recheck');
  assert.equal((await workload()).status, 'recheck');
  assert.equal((await recommendation()).reason, 'further-check');

  const baseBeforeCheck = await api(practicePath(baseId));
  const baseCommand = practice(baseBeforeCheck, '聞いています');
  const baseReceipt = await api('recovery-practice', baseCommand);
  let fresh = await start();
  assert.equal(fresh.question.prompt, authored.questions[2].prompt);
  const duringCheck = await api('progress/export');
  assert.equal((await api(practicePath(offerId), undefined, 409)).code, 'recovery_active');
  assert.equal((await api(practicePath(baseId), undefined, 409)).code, 'recovery_active');
  const baseReplay = await api('recovery-practice', baseCommand, 409);
  assert.equal(baseReplay.code, 'practice_already_saved');
  assert.equal(baseReplay.block, undefined);
  const freshBase = { ...baseCommand, requestId: randomUUID(), attemptRevision: baseReceipt.attemptRevision };
  assert.equal((await api('recovery-practice', freshBase, 409)).code, 'recovery_active');
  const replay = await api('recovery-practice', offerCommand, 409);
  assert.equal(replay.code, 'practice_already_saved');
  assert.equal(replay.block, undefined);
  assert.equal(replay.feedback, undefined);
  const stale = await api('recovery-practice', { ...offerCommand, requestId: randomUUID(),
    attemptRevision: offered.attemptRevision }, 409);
  assert.equal(stale.code, 'recovery_active');
  assert.deepEqual(await api('progress/export'), duringCheck);

  fresh = await submit(fresh, '作りましょうか');
  assert.equal(fresh.feedback.status, 'incorrect');
  assert.equal((await api(practicePath(baseId), undefined, 409)).code, 'recovery_active');
  assert.equal((await workload()).practice, null);
  fresh = await act(fresh, 'advance');
  assert.equal(fresh.question.prompt, authored.questions[3].prompt);
  assert.equal((await api(practicePath(baseId), undefined, 409)).code, 'recovery_active');
  fresh = await submit(fresh, authored.questions[3].answers[0]);
  assert.equal(fresh.feedback.status, 'correct');
  await act(fresh, 'advance');
  assert.deepEqual(await grammarCounts(), { attempted: 4, correct: 1, needsReview: 2 });
  await expectPractice(baseId);
  const base = await api(practicePath(baseId));
  const previous = await api('recovery-practice', baseCommand);
  assert.equal(previous.feedback.status, 'correct');
  assert.equal(previous.recheck, undefined);
  const saved = await api('recovery-practice', practice(base, '聞いています'));
  assert.equal(saved.feedback.status, 'correct');
  assert.equal(saved.recheck.remaining, 2);
  assert.equal((await workload()).status, 'recheck');
  assert.equal((await recommendation()).reason, 'further-check');
  assert.equal((await api('recovery-practice', offerCommand)).feedback.status, 'correct');
});
