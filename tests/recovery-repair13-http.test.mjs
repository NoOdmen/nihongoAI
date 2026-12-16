import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { openRecoveryProgress } from '../lib/recovery-progress.mjs';
import { migrateProgress } from '../lib/schema.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { entryGuard } from './fixtures/plan.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const topicId = 'n5-wishes-and-purpose';
const skillId = 'grammar';
const baseId = 'practice-n5-wishes-grammar';
const variantIds = Object.fromEntries(['item-action', 'purpose', 'question-negative']
  .map(form => [form, 'practice-variant-' + topicId + '-repair-' + form]));
const general = 'recovery?' + new URLSearchParams({ skill: skillId });
const target = 'recovery?' + new URLSearchParams({ skill: skillId, level: 'N5', topic: topicId });
const practicePath = block => 'recovery-practice?' + new URLSearchParams({ block });

async function verifyGrammarRecovery(t, correctThirdInGeneral) {
  const authored = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n5-wishes-grammar.json'), 'utf8'));
  const { recoveryBank: bank, recoveryVariants } = loadLearningContent(root);
  const variants = new Map(Object.values(variantIds).map(id => {
    const variant = recoveryVariants.byId.get(id);
    assert.ok(variant, 'Не подключена форма ' + id);
    return [id, variant.block.exercise.answers[0]];
  }));
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-repair13-http-'));
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const unrelated = [...bank.questions.values()].filter(question => question.skillId === skillId && question.topicId !== topicId);
  {
    using db = new DatabaseSync(join(dir, progressFilename));
    migrateProgress(db);
    const store = openRecoveryProgress(db);
    // Keep a general check independent and land on the four Minna 13 probes in their authored order.
    const seen = unrelated.map(({ id }) => ({ exerciseId: id, status: 'correct', practice: true }));
    assert.ok(store.record(skillId, bank.version, { requestId: randomUUID(), expectedRevision: 0, signature: 'fixture' },
      () => ({ state: { skillId, bankVersion: bank.version, step: 'complete', evidence: [], attempts: [], seenIds: [] },
        summary: { attempts: seen } })));
  }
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
  const baseAnswer = authored.blocks[0].exercise.answers[0];
  const recommendation = async () => (await api(general)).result.recommendedBlocks.find(row => row.topicId === topicId);
  const workload = async () => (await api('n5-workload?level=N5')).topics.find(topic => topic.id === topicId)
    .skills.find(skill => skill.id === skillId);
  const step = async () => (await api('study-plan?mode=today')).steps[0];
  const { profileId } = await api('session');
  await api('learning-entry', { ...await entryGuard(server), profileId, path: 'returning', previousLevel: 'N5' }, 200, 'PUT');
  const base = await api(practicePath(baseId));
  const command = practice(base, baseAnswer);
  const accepted = await api('recovery-practice', command);

  const firstVariant = variantIds['item-action'];
  await api(practicePath(firstVariant), undefined, 409);
  let view = await act(await api(general), 'start', { level: 'N5' });
  assert.equal(view.targetTopic, undefined);
  assert.equal(view.question.prompt, authored.questions[0].prompt);
  assert.equal(view.question.practice, false);
  view = await act(view, 'answer', { exerciseId: view.question.id, answer: authored.questions[0].options[1] });
  assert.equal(view.feedback.status, 'incorrect');
  const locked = await api(practicePath(baseId), undefined, 409);
  assert.equal(locked.code, 'recovery_active');
  assert.equal(locked.block, undefined);
  assert.equal((await api(practicePath(firstVariant), undefined, 409)).code, 'recovery_active');
  assert.equal((await api('recovery-practice', command, 409)).code, 'practice_already_saved');
  const freshCommand = { ...command, requestId: randomUUID(), attemptRevision: accepted.attemptRevision };
  assert.equal((await api('recovery-practice', freshCommand, 409)).code, 'recovery_active');
  assert.equal((await workload()).practice, null);
  view = await act(view, 'advance');
  assert.equal(view.question.prompt, authored.questions[1].prompt);
  view = await act(view, 'answer', { exerciseId: view.question.id, answer: authored.questions[1].answers[0] });
  assert.equal(view.feedback.status, 'correct');
  view = await act(view, 'advance');
  if (correctThirdInGeneral) {
    assert.equal(view.question.prompt, authored.questions[2].prompt);
    assert.equal(view.question.practice, false);
    view = await act(view, 'answer', { exerciseId: view.question.id, answer: authored.questions[2].answers[0] });
    assert.equal(view.feedback.status, 'correct');
    view = await act(view, 'advance');
  }
  while (view.step === 'question') {
    view = await act(view, 'skip', { exerciseId: view.question.id });
    view = await act(view, 'advance');
  }
  assert.equal(view.step, 'complete');

  async function expectRepair(id) {
    assert.equal((await step()).blockId, id);
    assert.equal((await recommendation()).practiceBlockId, id);
    const load = await workload();
    assert.equal(load.status, 'practice');
    assert.equal(load.practice.id, id);
  }
  async function solveRepair(id) {
    const opened = await api(practicePath(id));
    assert.equal(opened.block.exercise.answers, undefined);
    const input = practice(opened, variants.get(id));
    const saved = await api('recovery-practice', input);
    assert.equal(saved.feedback.status, 'correct');
    assert.deepEqual(await api('recovery-practice', input), saved);
    return saved;
  }
  await expectRepair(firstVariant);
  const returned = await api('recovery-practice', command);
  assert.equal(returned.repairPractice.id, firstVariant);
  assert.equal(returned.recheck, undefined);
  const firstRepair = await solveRepair(firstVariant);
  assert.equal(firstRepair.recheck.id, topicId);
  assert.equal((await step()).action, 'recheck');
  assert.equal((await recommendation()).reason, 'further-check');

  let next = await act(await api(target), 'start', { level: 'N5', topicId });
  for (const index of correctThirdInGeneral ? [3] : [2, 3]) {
    const probe = authored.questions[index];
    assert.equal(next.question.prompt, probe.prompt);
    assert.equal(next.question.practice, false);
    next = await act(next, 'answer', { exerciseId: next.question.id, answer: probe.options.find(option => !probe.answers.includes(option)) });
    assert.equal(next.feedback.status, 'incorrect');
    next = await act(next, 'advance');
  }
  assert.equal(next.step, 'complete');
  const blocks = [baseId, firstVariant];
  if (!correctThirdInGeneral) {
    const third = variantIds['question-negative'];
    await expectRepair(third);
    assert.equal((await solveRepair(third)).recheck, undefined);
    blocks.push(third);
  }
  await expectRepair(variantIds.purpose);
  assert.equal((await solveRepair(variantIds.purpose)).recheck.remaining, 2);
  assert.equal((await workload()).status, 'recheck');
  // The estimate covers the entire queue, while the link opens one fresh pair.
  assert.equal((await workload()).freshProbes, correctThirdInGeneral ? 4 : 6);
  assert.equal((await recommendation()).check.remaining, 2);
  const before = await api('progress/export');
  assert.deepEqual(before.recoveryPractice.attempts.map(row => row.blockId), [...blocks, variantIds.purpose]);
  const reserved = await act(await api(target), 'start', { level: 'N5', topicId });
  assert.equal(reserved.question.id, 'grammar-minna-13-item-action-01');
  assert.equal(reserved.question.practice, false);
}

test('Грамматика Minna 13 использует общую очередь и защищает открытую самостоятельную пробу', t =>
  verifyGrammarRecovery(t, false));

test('Общая диагностика Minna 13 сохраняет ошибку по одной форме после двух чужих верных', t =>
  verifyGrammarRecovery(t, true));
