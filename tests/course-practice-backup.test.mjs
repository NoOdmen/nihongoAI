import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { transferLocalProfile } from '../lib/backup.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { createLessonPreparation } from '../lib/lesson-preparation.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { migrateProgress } from '../lib/schema.mjs';
import { advanceRequests, advanceWishes, initialRequests, initialWishes, requestsTopic, requestsView,
  wishesTopic, wishesView } from '../lib/wishes.mjs';
import { openWishesProgress } from '../lib/wishes-progress.mjs';

const root = resolve(import.meta.dirname, '..');
const hour = 3600000;
const startAt = new Date('2026-01-02T10:00:00Z');
const failReplay = () => assert.fail('Повтор квитанции не должен выполнять переход.');

function profile(database) {
  const id = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1').get().id;
  return { database, id, store: openWishesProgress(database), lastCommands: new Map() };
}

function snapshot(profile, lessons) {
  return {
    id: profile.id,
    studyRevision: profile.database.prepare('SELECT revision FROM study_revision WHERE singleton = 1').get().revision,
    topics: lessons.map(({ topicId }) => profile.store.get(topicId)),
    receipts: profile.database.prepare(
      'SELECT profile_id, lesson_key, request_id, fingerprint FROM wishes_receipts ORDER BY lesson_key, request_id',
    ).all(),
  };
}

function command(profile, lesson, fields, requestId = randomUUID()) {
  return { profileId: profile.id, topicId: lesson.topicId, revision: profile.store.get(lesson.topicId).revision,
    requestId, ...fields };
}

function record(profile, lesson, input, transition) {
  const result = profile.store.record(input, transition, lesson.topicId);
  assert.ok(result, lesson.topicId + ' ' + input.action);
  assert.equal(result.revision, input.revision + 1);
  profile.lastCommands.set(lesson.topicId, input);
  return result.state;
}

const stateOf = (profile, lesson) => profile.store.get(lesson.topicId).state;
const preparationView = (profile, lesson) => lesson.preparation.view(stateOf(profile, lesson)?.preparation ?? null);
const practiceView = (profile, lesson, time) => lesson.view(lesson.bank, stateOf(profile, lesson), time);

function preparationStep(profile, lesson, action, answer, requestId) {
  const { itemId } = preparationView(profile, lesson);
  const input = command(profile, lesson, { action, itemId, ...(answer !== undefined && { answer }) }, requestId);
  record(profile, lesson, input, previous => {
    const preparation = lesson.preparation.advance(previous?.preparation ?? null, input);
    if (!preparation) return null;
    return { ...(previous ?? lesson.initial()), preparation, preparationOrigin: lesson.origin };
  });
  return input;
}

function practiceStep(profile, lesson, time, action, fields) {
  const input = command(profile, lesson, { action, ...fields });
  return record(profile, lesson, input, previous => lesson.advance(lesson.bank, previous, input, time));
}

function answerPractice(profile, lesson, time) {
  const item = lesson.bank.get(practiceView(profile, lesson, time).question.id);
  if (item.kind === 'speak') practiceStep(profile, lesson, time, 'reveal');
  else practiceStep(profile, lesson, time, 'answer', { questionId: item.id, answer: item.answers[0] });
}

function finishPractice(profile, lesson, time) {
  for (let remaining = lesson.bank.size * 2; ; remaining--) {
    const view = practiceView(profile, lesson, time);
    if (view.step === 'summary') return view;
    assert.ok(remaining > 0, lesson.topicId);
    if (view.step === 'feedback') practiceStep(profile, lesson, time, 'next');
    else answerPractice(profile, lesson, time);
  }
}

test('Резерв профиля сохраняет места подготовки и зачёта Minna I/2 13 и 14', async t => {
  const { wishes, requests, lessonSound } = loadLearningContent(root);
  const lessons = [
    { topicId: wishesTopic, bank: wishes.bank, initial: initialWishes, advance: advanceWishes, view: wishesView,
      origin: '#/wishes' },
    { topicId: requestsTopic, bank: requests.bank, initial: initialRequests, advance: advanceRequests, view: requestsView,
      origin: '#/requests' },
  ].map(lesson => {
    const deck = lessonSound.decks.get(lesson.topicId);
    return { ...lesson, preparation: createLessonPreparation(lesson.topicId, deck),
      firstKanji: deck.find(card => card.kanji.length).kanji[0] };
  });

  const tmp = await realpath(tmpdir());
  const directory = await mkdtemp(join(tmp, 'nihongo-course-practice-backup-'));
  assert.equal(dirname(directory), tmp);
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const source = join(directory, 'source');
  await mkdir(source);
  using database = new DatabaseSync(join(source, progressFilename));
  migrateProgress(database);
  openKnowledgeStore(join(source, 'knowledge.sqlite')).close();
  const active = profile(database);
  const sharedRequestId = randomUUID();
  const firstReceipts = lessons.map(lesson => preparationStep(active, lesson, 'next', undefined, sharedRequestId));

  async function checkpoint(name, time, resume) {
    await t.test(name, async () => {
      const expected = snapshot(active, lessons);
      const backup = join(directory, name + '-backup');
      const restored = join(directory, name + '-restored');
      await transferLocalProfile(source, backup, false);
      await transferLocalProfile(backup, restored, true);
      using restoredDb = new DatabaseSync(join(restored, progressFilename));
      const copy = profile(restoredDb);
      assert.deepEqual(snapshot(copy, lessons), expected);
      assert.equal(expected.receipts.filter(row => row.request_id === sharedRequestId).length, lessons.length);
      for (const [index, lesson] of lessons.entries()) {
        assert.deepEqual(preparationView(copy, lesson), preparationView(active, lesson));
        assert.deepEqual(practiceView(copy, lesson, time), practiceView(active, lesson, time));
        assert.equal(stateOf(copy, lesson).preparationOrigin, lesson.origin);
        const last = active.lastCommands.get(lesson.topicId);
        assert.deepEqual(copy.store.record(firstReceipts[index], failReplay, lesson.topicId), expected.topics[index]);
        assert.deepEqual(copy.store.record(last, failReplay, lesson.topicId), expected.topics[index]);
      }
      assert.equal(copy.store.record(firstReceipts[0], failReplay, lessons[1].topicId), null);
      assert.deepEqual(snapshot(copy, lessons), expected);

      for (const lesson of lessons) {
        const other = lessons.find(entry => entry !== lesson);
        const previousOther = copy.store.get(other.topicId);
        resume(copy, lesson);
        assert.deepEqual(copy.store.get(other.topicId), previousOther);
      }
      assert.deepEqual(snapshot(active, lessons), expected);
    });
  }

  await checkpoint('word', startAt, (copy, lesson) => {
    const view = preparationView(copy, lesson);
    assert.deepEqual([view.phase, view.step], ['words', 'study']);
    preparationStep(copy, lesson, 'next');
    assert.equal(preparationView(copy, lesson).position, view.position + 1);
  });

  for (const lesson of lessons) preparationStep(active, lesson, 'skip-phase');
  await checkpoint('kanji', startAt, (copy, lesson) => {
    const view = preparationView(copy, lesson);
    assert.deepEqual([view.phase, view.step], ['kanji', 'study']);
    assert.ok(view.card.kanji.length);
    preparationStep(copy, lesson, 'next');
    assert.notEqual(preparationView(copy, lesson).itemId, view.itemId);
  });

  for (const lesson of lessons) {
    while (preparationView(active, lesson).step === 'study') preparationStep(active, lesson, 'next');
    const { question } = preparationView(active, lesson);
    assert.ok(question.options.includes(lesson.firstKanji.meaning));
    const wrong = question.options.find(option => option !== lesson.firstKanji.meaning);
    preparationStep(active, lesson, 'answer', wrong);
  }
  await checkpoint('preparation-feedback', startAt, (copy, lesson) => {
    const view = preparationView(copy, lesson);
    assert.deepEqual([view.phase, view.step, view.feedback.status], ['kanji', 'feedback', 'review']);
    assert.equal(view.feedback.expected, lesson.firstKanji.meaning);
    preparationStep(copy, lesson, 'next');
    assert.equal(preparationView(copy, lesson).step, 'question');
  });

  for (const lesson of lessons) {
    preparationStep(active, lesson, 'next');
    preparationStep(active, lesson, 'skip-phase');
    practiceStep(active, lesson, startAt, 'start');
  }
  await checkpoint('practice-question', startAt, (copy, lesson) => {
    const view = practiceView(copy, lesson, startAt);
    assert.equal(view.step, 'question');
    assert.equal(lesson.bank.get(view.question.id).section, 'intro');
    assert.equal(preparationView(copy, lesson).step, 'summary');
    answerPractice(copy, lesson, startAt);
    assert.equal(practiceView(copy, lesson, startAt).step, 'feedback');
  });

  for (const lesson of lessons) answerPractice(active, lesson, startAt);
  await checkpoint('practice-feedback', startAt, (copy, lesson) => {
    const view = practiceView(copy, lesson, startAt);
    assert.equal(view.step, 'feedback');
    assert.equal(view.feedback.status, 'correct');
    practiceStep(copy, lesson, startAt, 'next');
    assert.notEqual(practiceView(copy, lesson, startAt).question.id, view.question.id);
  });

  for (const lesson of lessons) {
    finishPractice(active, lesson, startAt);
    practiceStep(active, lesson, startAt, 'test');
    answerPractice(active, lesson, startAt);
  }
  await checkpoint('final-in-progress', startAt, (copy, lesson) => {
    const view = practiceView(copy, lesson, startAt);
    assert.equal(lesson.bank.get(view.question.id).section, 'final');
    assert.equal(stateOf(copy, lesson).run.length, 1);
    assert.equal(view.stats.finalPassed, false);
    assert.equal(view.feedback, undefined);
    const summary = finishPractice(copy, lesson, startAt);
    assert.equal(summary.stats.finalPassed, true);
    assert.equal(stateOf(copy, lesson).runs.at(-1).items.length, 9);
  });

  for (const lesson of lessons) finishPractice(active, lesson, startAt);
  const due = new Date(+startAt + 72 * hour);
  const beforeDue = new Date(+due - 1);
  await checkpoint('before-due', beforeDue, (copy, lesson) => {
    const view = practiceView(copy, lesson, beforeDue);
    assert.equal(view.stats.finalPassed, true);
    assert.equal(view.dueAt, due.toISOString());
    assert.ok(!view.actions.includes('delayed'));
    const early = command(copy, lesson, { action: 'delayed' });
    const before = snapshot(copy, lessons);
    assert.equal(copy.store.record(early, state => lesson.advance(lesson.bank, state, early, beforeDue), lesson.topicId), null);
    assert.deepEqual(snapshot(copy, lessons), before);
    practiceStep(copy, lesson, due, 'delayed');
    assert.equal(lesson.bank.get(practiceView(copy, lesson, due).question.id).section, 'delayed');
  });

  const weekLate = new Date(+due + 7 * 24 * hour);
  await checkpoint('week-overdue', weekLate, (copy, lesson) => {
    const view = practiceView(copy, lesson, weekLate);
    assert.equal(view.dueAt, due.toISOString());
    assert.ok(view.actions.includes('delayed'));
    practiceStep(copy, lesson, weekLate, 'delayed');
    const summary = finishPractice(copy, lesson, weekLate);
    assert.equal(summary.stats.mastered, true);
    const state = stateOf(copy, lesson);
    assert.equal(state.runs.at(-1).items.length, 6);
    assert.equal(new Set(state.runs.flatMap(run => run.items.map(item => item.id))).size, 15);
  });
});
