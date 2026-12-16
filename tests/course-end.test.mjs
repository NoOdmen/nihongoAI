import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadCourse } from '../lib/course.mjs';
import { minnaCoursePositions } from '../lib/minna-sequence.mjs';
import { coursePracticeRoute, selectCourseContinuation } from '../lib/recovery-next-step.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { buildStudyPlan } from '../lib/study-plan.mjs';
import { isStudyRouteNotice, studyEnding } from '../public/sensei-session.js';

const course = loadCourse(new URL('../public/course.json', import.meta.url));
const starter = { attempted: [], completed: [], diagnostics: {}, pending: [], solved: [] };
const future = '2026-12-19T13:00:00.000Z';
const skills = ['grammar', 'reading', 'writing', 'listening', 'speaking'];
const oldTopicId = 'n3-conditions-and-assumptions';
const identity = block => block.id + ':' + block.version;
const publishedPositions = minnaCoursePositions();

function fixture() {
  const topics = new Map(), blocks = new Map(), bySkill = new Map(), written = new Map();
  const passed = new Set(), pendingFinals = new Set(), writtenOnly = new Set();
  function addTopic(id, level, title, enabledSkills) {
    topics.set(id, { id, level, title });
    const practice = enabledSkills.map(skillId => {
      const block = { id: id + '-' + skillId, title: title + ' · ' + skillId, skillId, version: 'v1' };
      blocks.set(block.id, block);
      bySkill.set(recoveryPracticeKey(id, skillId), block);
      return block;
    });
    written.set(id, practice.slice(0, 3));
    return practice;
  }
  const positions = publishedPositions.map(position => {
    const { lesson, title } = position;
    const topicId = lesson === 14 ? 'n4-requests-help-and-actions' : 'minna-' + lesson;
    for (const block of addTopic(topicId, lesson < 14 ? 'N5' : 'N4', title, skills)) passed.add(identity(block));
    return { ...position, topicIds: [topicId] };
  });
  const thirdLevel = addTopic(oldTopicId, 'N3', 'Старая тема N3', skills.slice(0, 3));
  passed.add(identity(thirdLevel[0]));
  const select = ({ voiceAvailable = true, entry, ...options } = {}) => selectCourseContinuation({
    topics, positions, blocks, passed: block => passed.has(identity(block)),
    latest: () => undefined,
    getRoute: (topic, ordered) => coursePracticeRoute({
      topic, written: written.get(topic.id), byTopicSkill: bySkill, voiceAvailable,
      writtenOnly: ordered && writtenOnly.has(topic.id),
    }),
    getN4EntryCheck: () => entry ?? { kind: 'entry-check-confirmed' },
    hasPendingCourseFinal: topic => pendingFinals.has(topic.id),
    attemptRevision: block => block.id === thirdLevel[0].id ? 1 : 0,
    ...options,
  });
  return { positions, passed, bySkill, pendingFinals, writtenOnly, select };
}

function endPlan(notice, { mode = 'today', automaticCourse, transfers, ...options } = {}) {
  return buildStudyPlan({ course, state: starter, minutes: 20, mode, automaticCourse, transfers,
    entryNotice: notice, ...options });
}

test('В конце всех 50 позиций обе ветки прекращают автоматические рекомендации Minna', () => {
  const { select } = fixture();
  for (const resumeOnly of [false, true]) {
    const notice = select({ resumeOnly });
    assert.equal(notice.kind, 'course-end');
    assert.equal(notice.atCourseEnd, true);
    for (const mode of ['today', 'session', 'manual']) {
      const plan = endPlan(notice, { mode, automaticCourse: !resumeOnly });
      assert.deepEqual(plan.steps, []);
      assert.equal(plan.nextLesson, undefined);
      assert.equal(plan.nextRecovery, undefined);
      assert.equal(plan.ending.status, 'course-end');
      assert.ok(isStudyRouteNotice(plan.ending));
      const view = studyEnding(plan.ending, course);
      assert.equal(view.href, '#/progress');
      assert.doesNotMatch(view.text, /владе|освоен|уровень N4/iu);
    }
  }
  // An explicit choice of scope is intentional even if the course route was traversed.
  const selected = { kind: 'recovery-check', topicId: oldTopicId, level: 'N3',
    skillId: 'grammar', action: 'start', selected: true, title: 'Выбранная тема', reason: 'Ручной выбор.' };
  const chosen = buildStudyPlan({ course, state: starter, mode: 'today', minutes: 20, recoveryStep: selected });
  assert.equal(chosen.steps[0].topicId, oldTopicId);
  assert.equal(chosen.ending, undefined);
});

test('До подтверждения всех позиций сохраняются пробелы, вход в N4 и прежнее продолжение выбранного пути', () => {
  const { select, positions, passed, bySkill } = fixture();
  const beforeRelease = positions.map(position => position.lesson === 50 ? { ...position, topicIds: [] } : position);
  const gap = select({ positions: beforeRelease });
  assert.equal(gap.kind, 'course-gap');
  assert.equal(gap.minna.lesson, 50);
  assert.notEqual(select({ positions: positions.slice(1) })?.kind, 'course-end');
  assert.equal(select({ entry: { kind: 'recovery-check', action: 'start' } }).kind, 'recovery-check');
  assert.equal(select({ resumeOnly: true, entry: { kind: 'recovery-check', action: 'start' } }).kind, 'course-end');

  const block = bySkill.get(recoveryPracticeKey('minna-50', 'writing'));
  passed.delete(identity(block));
  passed.add(identity({ ...block, version: 'v0' }));
  assert.equal(select().blockId, block.id);
  assert.equal(select({ resumeOnly: true }).topicId, oldTopicId);
});

test('Наступившие переносы сохраняют приоритет, а будущий срок доступен и в обычном плане', () => {
  const notice = fixture().select();
  for (const mode of ['today', 'session', 'manual']) {
    const waiting = endPlan(notice, { mode, transfers: [{ status: 'waiting', dueAt: future }] });
    assert.deepEqual(waiting.steps, []);
    assert.deepEqual(waiting.transfers, { due: 0, nextDueAt: future });
    assert.equal(waiting.ending.nextAt, future);
    const nextCardAt = '2026-12-18T13:00:00.000Z';
    const mixedDates = endPlan(notice, { mode, transfers: [{ status: 'waiting', dueAt: future }],
      memory: { summary: { due: 0, new: 0, nextDueAt: nextCardAt } } });
    assert.equal(mixedDates.ending.nextAt, nextCardAt);
    assert.equal(mixedDates.transfers.nextDueAt, future);
    const due = endPlan(notice, { mode, transfers: [{ status: 'waiting', dueAt: future }, { status: 'due' }],
      memory: { summary: { due: 30, new: 0 } } });
    assert.equal(due.steps[0].kind, 'transfers');
    assert.equal(due.steps[0].limit, 1);
    assert.deepEqual(due.transfers, { due: 1, nextDueAt: future });
    assert.equal(due.deferred.transfers, 0);
    assert.equal(due.ending.status, 'course-end');
  }
  const short = endPlan(notice, { mode: 'session', minutes: 1, transfers: [{ status: 'due' }] });
  assert.deepEqual(short.steps, []);
  assert.equal(short.deferred.transfers, 1);
});

test('Незачтённые речь, аудирование и итог остаются видимыми у последнего урока', () => {
  const { select, passed, bySkill, pendingFinals, writtenOnly } = fixture();
  const last = 'minna-50';
  const speaking = bySkill.get(recoveryPracticeKey(last, 'speaking'));
  passed.delete(identity(speaking));
  for (const resumeOnly of [false, true]) {
    const voice = select({ resumeOnly });
    assert.equal(voice.blockId, speaking.id);
    assert.equal(voice.atCourseEnd, true);
    assert.equal(voice.action, resumeOnly ? 'resume' : 'course');
    for (const mode of ['today', 'session', 'manual']) {
      const afterTransfers = buildStudyPlan({ course, state: { ...starter, lastLesson: course.lessons[0].id },
        minutes: 20, mode, automaticCourse: !resumeOnly, recoveryStep: voice,
        transfers: [{ status: 'due' }], memory: { summary: { due: 40, new: 0 } } });
      assert.deepEqual(afterTransfers.steps.map(step => step.kind), ['transfers', 'cards', 'recovery-practice']);
      assert.equal(afterTransfers.steps.at(-1).blockId, speaking.id);
    }
    const deferred = select({ resumeOnly, voiceAvailable: false });
    assert.equal(deferred.kind, 'course-follow-up');
    assert.match(deferred.reason, /говорение/u);
    const plan = endPlan(deferred, { automaticCourse: !resumeOnly, transfers: [{ status: 'due' }] });
    assert.equal(plan.steps[0].kind, 'transfers');
    assert.equal(plan.ending.status, 'course-follow-up');
    assert.equal(studyEnding(plan.ending, course).href, '#/course');
  }
  passed.delete(identity(bySkill.get(recoveryPracticeKey(last, 'listening'))));
  writtenOnly.add(last);
  pendingFinals.add(last);
  const textRoute = select();
  assert.equal(textRoute.kind, 'course-follow-up');
  assert.match(textRoute.reason, /аудирование, говорение, итоговые задания/u);
  assert.equal(passed.has(identity(speaking)), false);
});

test('Профиль на последнем уроке видит незачтённую речь и сроки в трёх HTTP-планах', async t => {
  assert.equal(publishedPositions.at(-1).lesson, 50);
  assert.deepEqual(publishedPositions.at(-1).topicIds, ['n4-humble-messages']);
  const { DatabaseSync } = await import('node:sqlite');
  const { loadLearningContent } = await import('../lib/learning-content.mjs');
  const { progressFilename } = await import('../lib/profile.mjs');
  const { openRecoveryPracticeProgress } = await import('../lib/recovery-practice-progress.mjs');
  const { migrateProgress } = await import('../lib/schema.mjs');
  const { launch } = await import('../scripts/qa-server.mjs');
  const root = resolve(import.meta.dirname, '..');
  const { recoveryPractice } = loadLearningContent(root);
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-course-end-'));
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  const now = Date.now();
  const recent = new Date(now - 60_000);
  const beforeTransfer = new Date(now - 4 * 86_400_000);
  const db = new DatabaseSync(join(dir, progressFilename));
  try {
    migrateProgress(db);
    const practice = openRecoveryPracticeProgress(db);
    function pass(block, at) {
      assert.equal(practice.record({ requestId: randomUUID(), blockId: block.id,
        contentVersion: block.version, answer: 'テスト', status: 'correct' }, at)?.status, 'correct');
    }
    for (const { lesson, topicIds } of publishedPositions) {
      for (const topicId of topicIds) {
        for (const skill of skills) {
          const block = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(topicId, skill));
          if (block && !(lesson === 50 && skill === 'speaking')) pass(block, lesson === 49 ? beforeTransfer : recent);
        }
      }
    }
    pass(recoveryPractice.byTopicSkill.get(recoveryPracticeKey(oldTopicId, 'grammar')), recent);
  } finally {
    db.close();
  }

  server = await launch(root, dir);
  async function api(endpoint, update) {
    const response = await fetch(server.url + '/api/' + endpoint, update && {
      method: endpoint === 'learning-entry' ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(update),
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data).slice(0, 200));
    return data;
  }
  async function selectEntry(previousLevel, target) {
    const { profileId, attemptContext, learningEntry: previousEntry } = await api('session');
    return api('learning-entry', { profileId, attemptContext, previousEntry, path: 'returning', previousLevel,
      ...(target ? { target } : {}) });
  }
  await selectEntry('N4');
  const before = await api('progress/export');
  for (const endpoint of ['study-plan?mode=today', 'study-plan', 'sensei-session']) {
    const plan = await api(endpoint);
    assert.equal(plan.ending?.status, 'course-follow-up', endpoint);
    assert.match(plan.ending.reason, /говорение.*итоговые задания/u);
    assert.equal(plan.steps[0]?.kind, 'transfers', endpoint);
    assert.ok(Date.parse(plan.transfers?.nextDueAt) > now, endpoint);
    assert.equal(plan.nextLesson, undefined, endpoint);
    assert.equal(plan.nextRecovery, undefined, endpoint);
    assert.ok(plan.steps.every(step => step.level !== 'N3'), endpoint);
  }
  await selectEntry('N3', { topicId: oldTopicId, skillId: 'writing' });
  const selected = (await api('study-plan?mode=today')).steps.find(step => step.selected);
  assert.equal(selected?.kind, 'recovery-check');
  assert.equal(selected.topicId, oldTopicId);
  const diagnosticPath = 'recovery?skill=writing&level=N3&topic=' + oldTopicId;
  const preview = await api(diagnosticPath);
  const started = await api(diagnosticPath, {
    profileId: preview.profileId, attemptContext: preview.attemptContext,
    version: preview.startVersion, revision: preview.startRevision, skillId: 'writing',
    requestId: randomUUID(), action: 'start', topicId: oldTopicId, level: 'N3',
  });
  assert.equal(started.step, 'question');
  await selectEntry('N4');
  const pending = await api('study-plan?mode=today');
  assert.equal(pending.ending?.status, 'course-follow-up');
  assert.equal(pending.steps[0]?.kind, 'transfers');
  const resumed = pending.steps.find(step => step.kind === 'recovery-check');
  assert.equal(resumed?.action, 'resume');
  assert.equal(resumed?.topicId, oldTopicId);
  const saved = await api(diagnosticPath);
  assert.equal(saved.question?.id, started.question?.id);
  assert.equal(saved.revision, started.revision);
  assert.deepEqual((await api('progress/export')).recoveryPractice, before.recoveryPractice);
});
