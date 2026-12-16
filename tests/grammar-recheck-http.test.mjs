import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { applyRecoveryAction, grammarRecoveryForms, isGrammarRecheckId } from '../lib/recovery-flow.mjs';
import { openRecoveryPracticeProgress } from '../lib/recovery-practice-progress.mjs';
import { openRecoveryProgress } from '../lib/recovery-progress.mjs';
import { migrateProgress } from '../lib/schema.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { entryGuard } from './fixtures/plan.mjs';

const root = resolve(import.meta.dirname, '..');
const topicId = 'n5-wishes-and-purpose';
const skillId = 'grammar';
const level = 'N5';
const scope = { topicId, skillId, level };
const target = 'recovery?' + new URLSearchParams({ skill: skillId, level, topic: topicId });
const general = 'recovery?skill=grammar';
const baseId = 'practice-n5-wishes-grammar';
const repairId = 'practice-variant-' + topicId + '-repair-item-action';
const reserveIds = ['grammar-minna-13-item-action-01', 'grammar-minna-13-item-action-02'];

function seedOldProfile(dir) {
  const { recoveryEditions, recoveryVariants } = loadLearningContent(root);
  const old = recoveryEditions.get('recovery-v48');
  const current = recoveryEditions.get('recovery-v49');
  assert.ok(reserveIds.every(id => current.questions.has(id) && !old.questions.has(id)));
  const [first] = grammarRecoveryForms(topicId)[0].probeIds;
  using db = new DatabaseSync(join(dir, progressFilename));
  migrateProgress(db);
  const diagnostic = openRecoveryProgress(db);
  const errors = [];
  let revision = 0;
  const act = (action, data) => {
    const input = { skillId, action, ...data };
    const outcome = diagnostic.record(skillId, old.version, { requestId: randomUUID(),
      expectedRevision: revision++, signature: JSON.stringify(input) },
    (saved, at) => applyRecoveryAction(old, saved, input, at), new Date('2026-01-03T00:00:00.000Z'));
    assert.ok(outcome, action);
    return outcome.state;
  };

  for (let pair = 0; pair < 2; pair++) {
    let state = act('start', { topicId, level });
    while (state.step === 'question') {
      const question = old.questions.get(state.exerciseId);
      assert.equal(state.practice, false);
      const answer = question.id === first ? question.options.find(option => !question.answers.includes(option)) : question.answers[0];
      state = act('answer', { exerciseId: question.id, answer });
      if (state.feedback.status === 'incorrect') errors.push(question.id);
      state = act('advance');
    }
    assert.equal(state.step, 'complete');
  }
  assert.deepEqual(errors, [first]);

  const { block } = recoveryVariants.byId.get(repairId);
  assert.ok(openRecoveryPracticeProgress(db).record({ requestId: randomUUID(), blockId: block.id,
    contentVersion: block.version, answer: block.exercise.answers[0], status: 'correct' }, new Date('2026-01-04T00:00:00.000Z')));
  return reserveIds.map(id => current.questions.get(id));
}

async function openProfile(t) {
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-grammar-recheck-'));
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const [choice, written] = seedOldProfile(dir);
  server = await launch(root, dir);
  async function api(endpoint, body, status = 200, method = 'POST') {
    const response = await fetch(server.url + '/api/' + endpoint, body === undefined ? undefined : {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data).slice(0, 250));
    return data;
  }
  function command(view, action, data = {}) {
    return { profileId: view.profileId, attemptContext: view.attemptContext, skillId, requestId: randomUUID(), action,
      version: action === 'start' ? view.startVersion : view.version, revision: action === 'start' ? view.startRevision : view.revision,
      ...data };
  }
  const act = (view, action, data, status) => api('recovery', command(view, action, data), status);
  const workload = async () => (await api('n5-workload?level=N5')).topics.find(topic => topic.id === topicId)
    .skills.find(skill => skill.id === skillId);
  const grammarProgress = async () => (await api('skill-progress')).levels.find(item => item.id === level)
    .skills.find(item => item.id === skillId);
  const today = async () => (await api('study-plan?mode=today')).steps[0];
  async function restart() {
    await server.stop();
    server = await launch(root, dir);
  }
  const guard = () => entryGuard(server);
  return { choice, written, api, command, act, workload, grammarProgress, today, restart, guard };
}

test('Сохранённая отработка v48 открывает закрытую пару v49, с которой можно продолжить после перезапуска', async t => {
  const { choice, written, api, command, act, workload, grammarProgress, today, restart, guard } = await openProfile(t);
  const originalStats = await grammarProgress();
  assert.equal(originalStats.needsReview, 1);
  assert.equal(originalStats.attempted, 4);
  assert.equal(originalStats.correct, 3);
  const summary = await api(target);
  assert.equal(summary.version, 'recovery-v48');
  assert.equal(summary.result.bankVersion, 'recovery-v48');
  assert.equal(summary.startVersion, 'recovery-v49');
  assert.equal(summary.target.remaining, 2);
  assert.equal((await workload()).freshProbes, 2);
  const { profileId } = summary;
  await api('learning-entry', { ...await guard(), profileId, path: 'returning', previousLevel: level }, 200, 'PUT');
  assert.equal((await today()).topicId, topicId);
  assert.equal((await today()).action, 'recheck');

  const targeted = { topicId, level };
  let view = await act(await api(target), 'start', targeted);
  assert.equal(view.question.id, choice.id);
  assert.equal(view.question.practice, false);
  assert.equal(view.question.answers, undefined);
  const sentChoice = command(view, 'answer', { exerciseId: choice.id, answer: choice.answers[0] });
  view = await api('recovery', sentChoice);
  assert.deepEqual(view.feedback, { status: 'saved' });
  assert.deepEqual(await api('recovery', sentChoice), view);
  assert.equal((await api(target)).target.remaining, 1);
  assert.equal((await workload()).freshProbes, 1);
  assert.equal((await workload()).grammarResults, undefined);
  assert.deepEqual(await grammarProgress(), originalStats);
  const before = await api('progress/export');
  assert.ok(!JSON.stringify(before.recovery).includes(choice.id));

  const openGeneral = await api(general);
  assert.equal(openGeneral.question, undefined);
  assert.equal(openGeneral.feedback, undefined);
  assert.equal(openGeneral.grammarRecheckResume.id, topicId);
  await act(openGeneral, 'start', { level }, 409);
  await api('recovery-practice?block=' + baseId, undefined, 409);
  await api('recovery-practice?block=' + repairId, undefined, 409);
  const otherTopic = 'n4-requests-help-and-actions';
  const openOther = await api('recovery?skill=grammar&level=N4&topic=' + otherTopic);
  assert.equal(openOther.question, undefined);
  await act(openOther, 'start', { level: 'N4', topicId: otherTopic }, 409);

  await restart();
  const replay = await api('recovery', sentChoice, 409);
  assert.equal(replay.code, 'stale_session');
  view = await api(target);
  assert.deepEqual(view.feedback, { status: 'saved' });
  const repeated = await api('recovery', { ...sentChoice, attemptContext: view.attemptContext });
  assert.deepEqual(repeated.feedback, { status: 'saved' });
  assert.deepEqual(await api('progress/export'), before);
  assert.equal((await today()).action, 'resume');

  view = await act(view, 'advance');
  assert.equal(view.question.kind, 'input');
  assert.equal(view.question.id, written.id);
  assert.equal(view.question.options, undefined);
  assert.equal(view.question.explanation, undefined);
  const fullWidth = written.answers.find(answer => answer.includes('　'));
  assert.ok(fullWidth);
  view = await act(view, 'answer', { exerciseId: written.id, answer: fullWidth });
  assert.deepEqual(view.feedback, { status: 'saved' });
  assert.notEqual((await workload()).status, 'confirmed');
  assert.deepEqual(await grammarProgress(), originalStats);
  const finish = command(view, 'advance');
  view = await api('recovery', finish);
  assert.equal(view.step, 'complete');
  assert.equal(view.result.highestSupportedLevel, null);
  assert.deepEqual(view.result.attempts.map(({ exerciseId, status }) => [exerciseId, status]),
    reserveIds.map(id => [id, 'correct']));
  assert.deepEqual(await api('recovery', finish), view);
  assert.equal((await workload()).status, 'confirmed');
  assert.deepEqual(await grammarProgress(), { ...originalStats, attempted: 6, correct: 5, needsReview: 0 });
  assert.equal((await api(target)).target.remaining, 0);
  assert.equal((await api(general)).history.filter(item => item.bankVersion === 'recovery-v48').length, 2);
  const after = await api('progress/export');
  assert.deepEqual(after.recoveryPractice, before.recoveryPractice);
  await act(await api(target), 'start', targeted, 409);
  assert.deepEqual(await api('progress/export'), after);

  view = await act(await api(general), 'start', { level });
  while (view.step === 'question') {
    assert.equal(isGrammarRecheckId(view.question.id), false);
    view = await act(view, 'skip', { exerciseId: view.question.id });
    view = await act(view, 'advance');
  }
  assert.equal(view.step, 'complete');
  assert.ok(view.result.attempts.every(attempt => attempt.status === 'skipped'));
  assert.deepEqual(await grammarProgress(), { ...originalStats, attempted: 6, correct: 5, needsReview: 0 });
});

for (const [label, choiceStatus, writtenStatus] of [
  ['1/2, верен выбор', 'correct', 'incorrect'],
  ['1/2, верен ввод', 'incorrect', 'correct'],
  ['0/1, ввод пропущен', 'incorrect', 'skipped'],
]) {
  test('Грамматика не получает подтверждение и новую попытку пары при результате ' + label, async t => {
    const { choice, written, api, command, act, workload, grammarProgress } = await openProfile(t);
    const originalStats = await grammarProgress();
    const targeted = { topicId, level };
    let view = await act(await api(target), 'start', targeted);
    const wrongChoice = choice.options.find(option => !choice.answers.includes(option));
    view = await act(view, 'answer', { exerciseId: choice.id, answer: choiceStatus === 'correct' ? choice.answers[0] : wrongChoice });
    assert.deepEqual(view.feedback, { status: 'saved' });
    assert.deepEqual(await grammarProgress(), originalStats);
    view = await act(view, 'advance');
    if (writtenStatus === 'skipped') {
      view = await act(view, 'skip', { exerciseId: written.id });
      assert.deepEqual(view.feedback, { status: 'skipped' });
    } else {
      view = await act(view, 'answer', { exerciseId: written.id, answer: writtenStatus === 'correct' ? written.answers[0] : 'いりません' });
      assert.deepEqual(view.feedback, { status: 'saved' });
    }
    assert.deepEqual(await grammarProgress(), originalStats);
    const finish = command(view, 'advance');
    view = await api('recovery', finish);
    assert.deepEqual(view.result.attempts.map(({ status }) => status), [choiceStatus, writtenStatus]);
    assert.equal(view.result.highestSupportedLevel, null);
    assert.deepEqual(await api('recovery', finish), view);
    const remaining = await workload();
    assert.equal(remaining.status, 'recheck');
    assert.equal(remaining.freshProbes, 0);
    const skipped = Number(writtenStatus === 'skipped');
    assert.deepEqual(await grammarProgress(), { ...originalStats, attempted: 6 - skipped, correct: 4 - skipped, needsReview: 2 });
    const before = await api('progress/export');
    await act(await api(target), 'start', targeted, 409);
    assert.deepEqual(await api('progress/export'), before);
  });
}
