import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { openLessonRouteProgress } from '../lib/lesson-route-progress.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { recoveryKanaQuestionRevealId } from '../lib/recovery-flow.mjs';
import { openRecoveryProgress } from '../lib/recovery-progress.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';

const skill = 'grammar';
const version = 'recovery-v1';
const now = new Date('2026-12-11T12:00:00.000Z');
const request = (expectedRevision, signature = 'assessment') => ({ requestId: randomUUID(), expectedRevision, signature });

test('журнал оценки возобновляет ревизию, возвращает исходный результат повтора и откатывает неудачную запись', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openRecoveryProgress(database);
  assert.equal(progress.get(skill, version), null);
  assert.equal(progress.exportHistory(), null);
  assert.deepEqual(progress.history(skill), []);

  const start = request(0, 'start');
  const begun = progress.record(skill, version, start, previous => {
    assert.equal(previous, null);
    return { state: { phase: 'active', index: 0 } };
  }, now);
  assert.deepEqual(begun, { state: { phase: 'active', index: 0, revision: 1 } });
  const submit = request(1, 'ответ ученика');
  assert.throws(() => progress.record(skill, version, submit, () => {
    throw new Error('injected');
  }, now), /injected/u);
  assert.deepEqual(progress.get(skill, version), begun.state);

  const outcome = progress.record(skill, version, submit, (previous, clock) => {
    assert.deepEqual(previous, begun.state);
    return { state: { phase: 'complete' }, summary: { completedAt: clock.toISOString(), correct: 1 } };
  }, now);
  assert.deepEqual(outcome, { state: { phase: 'complete', revision: 2 } });
  const noUpdate = () => assert.fail('Повтор и конфликт не меняют состояние.');
  assert.deepEqual(progress.record(skill, version, start, noUpdate, new Date()), begun);
  assert.deepEqual(progress.record(skill, version, submit, noUpdate, new Date()), outcome);
  assert.equal(progress.record(skill, version, { ...submit, signature: 'другой ответ' }, noUpdate, now), null);
  assert.equal(progress.record(skill, version, { ...submit, expectedRevision: 2 }, noUpdate, now), null);
  assert.equal(progress.record(skill, version, request(1), noUpdate, now), null);
  assert.equal(progress.record('reading', version, submit, noUpdate, now), null);
  assert.equal(progress.record(skill, 'recovery-v2', submit, noUpdate, now), null);
  assert.deepEqual(progress.get(skill, version), outcome.state);
  assert.deepEqual(progress.history(skill), [{ version, completedAt: now.toISOString(), correct: 1 }]);

  const exported = progress.exportHistory();
  assert.deepEqual(exported, {
    sessions: [{ skillId: skill, version, completedAt: now.toISOString(), correct: 1 }],
    events: [
      { skillId: skill, version, revision: 1, createdAt: now.toISOString(), completed: false },
      { skillId: skill, version, revision: 2, createdAt: now.toISOString(), completed: true },
    ],
  });
  const stored = database.prepare('SELECT signature_sha256, state_json, summary_json FROM recovery_events').all();
  assert.match(stored[1].signature_sha256, /^[a-f0-9]{64}$/u);
  assert.doesNotMatch(JSON.stringify(stored), /ответ ученика/u);
});

test('завершённые переоценки всех версий сохраняются отдельно, выдача по навыку ограничена', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openRecoveryProgress(database);
  for (let index = 0; index < 52; index++) {
    assert.ok(progress.record(skill, version, request(index), () => ({
      state: { phase: 'complete' }, summary: { session: index },
    }), now));
  }
  assert.ok(progress.record(skill, 'recovery-v2', request(0), () => ({
    state: { phase: 'complete' }, summary: { session: 52 },
  }), now));
  assert.ok(progress.record('reading', version, request(0), () => ({
    state: { phase: 'complete' }, summary: { session: 0 },
  }), now));
  assert.deepEqual(progress.history(skill, 2), [{ version: 'recovery-v2', session: 52 }, { version, session: 51 }]);
  assert.equal(progress.history(skill).length, 10);
  assert.equal(progress.history(skill, 100000).length, 50);
  assert.deepEqual(progress.history(skill, 0), []);
  assert.deepEqual(progress.history(skill, '10'), []);
  assert.deepEqual(progress.history(null), []);
  assert.deepEqual(progress.history('reading'), [{ version, session: 0 }]);
  assert.equal(progress.exportHistory().sessions.length, 54);
});

test('последняя сводка навыка выбирается по типу за пределами окна истории', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openRecoveryProgress(database);
  const latestVersion = 'recovery-v2';
  const save = (skillId, edition, revision, summary) =>
    assert.ok(progress.record(skillId, edition, request(revision), () => ({
      state: { step: summary ? 'complete' : 'question' }, summary,
    }), now));
  const olderGeneral = { highestSupportedLevel: 'N5', completedAt: now.toISOString() };
  const targetTopic = { id: 'travel', title: 'Путешествие', level: 'N5' };
  save(skill, version, 0, olderGeneral);
  for (let index = 0; index < 52; index++) {
    save(skill, latestVersion, index, { targetTopic, index });
  }
  save(skill, latestVersion, 52);
  save('reading', latestVersion, 0, { highestSupportedLevel: 'N4', targetTopic: null });
  assert.equal(progress.history(skill, 50).some(entry => entry.highestSupportedLevel), false);
  assert.deepEqual(progress.latestSummary(skill, { targeted: false }), { ...olderGeneral, version });
  assert.deepEqual(progress.latestSummary(skill, { targeted: true }), { targetTopic, index: 51, version: latestVersion });
  assert.deepEqual(progress.latestSummary('reading', { targeted: false }),
    { highestSupportedLevel: 'N4', targetTopic: null, version: latestVersion });
  assert.equal(progress.latestSummary('reading', { targeted: true }), null);
  assert.equal(progress.latestSummary('writing', { targeted: false }), null);
  assert.equal(progress.latestSummary(skill), null);
  assert.equal(progress.latestSummary(skill, { targeted: 0 }), null);
});

test('раскрытые задания учитываются по завершённым оценкам всех выпусков отдельно для каждого навыка', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openRecoveryProgress(database);
  const latestVersion = 'recovery-v4';
  const complete = (skillId, edition, revision, attempts) => {
    assert.ok(progress.record(skillId, edition, request(revision), () => ({
      state: { step: 'complete' }, summary: { attempts },
    }), now));
  };
  complete(skill, version, 0, [
    { exerciseId: 'old-skipped', status: 'skipped', practice: false },
    { exerciseId: 'seen-before-skipping', status: 'incorrect', practice: false },
    { exerciseId: 'old-reviewed', status: 'correct', practice: false },
  ]);
  complete(skill, latestVersion, 0, [
    { exerciseId: 'seen-before-skipping', status: 'skipped', practice: true },
    { exerciseId: 'practice-with-review', status: 'correct', practice: true },
    { exerciseId: 'practice-skipped', status: 'skipped', practice: true },
    { exerciseId: 'old-reviewed', status: 'incorrect', practice: true },
    { exerciseId: 'not-an-exercise', status: 'unverified' },
    { exerciseId: '../invalid', status: 'correct' },
    { exerciseId: 42, status: 'correct' },
    { status: 'incorrect' },
    'legacy-value',
  ]);
  complete('reading', latestVersion, 0, [{ exerciseId: 'reading-only', status: 'correct' }]);
  assert.ok(progress.record(skill, latestVersion, request(1), () => ({
    state: { step: 'feedback', attempts: [{ exerciseId: 'unfinished-session', status: 'correct' }] },
  }), now));
  const history = progress.exportHistory();
  assert.deepEqual(progress.reviewedExerciseIds(skill), ['old-reviewed', 'practice-with-review', 'seen-before-skipping']);
  assert.deepEqual(progress.reviewedExerciseIds('reading'), ['reading-only']);
  assert.deepEqual(progress.reviewedExerciseIds('kanji'), []);
  assert.deepEqual(progress.reviewedExerciseIds(null), []);
  assert.deepEqual(progress.exportHistory(), history);
});

test('Пауза раскрытия учитывает закрытие разбора и возобновлённый пропуск ペン', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openRecoveryProgress(database);
  const skillId = 'kana';
  const archive = 'recovery-v26';
  const current = 'recovery-v27';
  const readId = 'recovery-n5-kana-confusable-read-ne';
  const penId = recoveryKanaQuestionRevealId;
  const save = (edition, revision, state, at) =>
    assert.ok(progress.record(skillId, edition, request(revision), () => ({ state }), new Date(at)));
  const initial = '2026-12-10T12:00:00.000Z';
  const reviewedAgain = '2026-12-12T12:00:00.000Z';
  const penSkipped = '2026-12-14T12:00:00.000Z';
  const revealsAt = at => Object.fromEntries(progress.recentProbeReveals(skillId, new Date(at))
    .map(({ exerciseId, at }) => [exerciseId, at]));

  save(archive, 0, { step: 'feedback', feedback: { exerciseId: readId, expected: 'ne' } }, initial);
  save(current, 0, { step: 'question', exerciseId: 'other-probe' }, reviewedAgain);
  assert.deepEqual(revealsAt(reviewedAgain), {});
  save(archive, 1, { step: 'question', exerciseId: penId }, reviewedAgain);
  assert.deepEqual(revealsAt(reviewedAgain), { [readId]: reviewedAgain, [penId]: reviewedAgain });
  save(archive, 2, { step: 'feedback', feedback: { exerciseId: penId, status: 'skipped' } }, penSkipped);
  assert.deepEqual(revealsAt('2026-12-15T11:59:59.999Z'), { [penId]: penSkipped });
  assert.deepEqual(revealsAt('2026-12-15T12:00:00.000Z'), {});
});

test('миграция v15 сохраняет прежний профиль, а резерв v16 восстанавливает оценки и незаконченный сеанс', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-progress-'));
  const source = join(workspace, 'source');
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  const pendingRequest = request(1);
  try {
    await mkdir(source);
    {
      using database = new DatabaseSync(join(source, progressFilename));
      migrateProgress(database);
      database.exec(`
        DROP TABLE sensei_listening_preferences;
        DROP TABLE sensei_preferences;
        DROP TABLE sensei_conversation_hints;
        DROP TABLE sensei_conversation_practice_attempts;
        DROP TABLE sensei_conversation_attempts;
        DROP TABLE sensei_conversation_sessions;
        DROP TABLE sensei_cafe_attempts;
        DROP TABLE recovery_practice_attempts;
        DROP TABLE recovery_events;
        ALTER TABLE attempts DROP COLUMN active_answer_ms;
        PRAGMA user_version = 15;
      `);
      const routes = openLessonRouteProgress(database);
      routes.setFuriganaMode('on-demand');
      routes.record('meeting-plans', 'lesson-routes-v1', request(0), () => ({ state: { step: 'kanji' } }), now);
    }

    let history;
    {
      using database = new DatabaseSync(join(source, progressFilename));
      migrateProgress(database);
      assert.equal(database.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
      database.exec('PRAGMA journal_mode = WAL');
      const progress = openRecoveryProgress(database);
      assert.equal(progress.exportHistory(), null);
      progress.record(skill, version, request(0), () => ({
        state: { phase: 'complete' }, summary: { correct: 1 },
      }), now);
      progress.record(skill, version, pendingRequest, () => ({ state: { phase: 'active' } }), now);
      history = progress.exportHistory();
      await backupProfile(source, snapshot);
    }

    await restoreProfile(snapshot, restored);
    using database = new DatabaseSync(join(restored, progressFilename));
    const restoredProgress = openRecoveryProgress(database);
    assert.deepEqual(restoredProgress.get(skill, version), { phase: 'active', revision: 2 });
    assert.deepEqual(restoredProgress.exportHistory(), history);
    assert.deepEqual(restoredProgress.record(skill, version, pendingRequest, () => assert.fail(), now),
      { state: { phase: 'active', revision: 2 } });
    const routes = openLessonRouteProgress(database);
    assert.equal(routes.furiganaMode(), 'on-demand');
    assert.deepEqual(routes.get('meeting-plans', 'lesson-routes-v1'), { step: 'kanji', revision: 1 });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
