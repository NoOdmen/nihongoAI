import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { openRecoveryPracticeProgress } from '../lib/recovery-practice-progress.mjs';
import { openRecoveryProgress } from '../lib/recovery-progress.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';

const blockId = 'practice-meeting';
const contentVersion = 'recovery-practice-v1';
const now = new Date('2026-12-11T12:00:00.000Z');
const later = new Date('2026-12-11T13:00:00.000Z');
const input = (status, answer) => ({ requestId: randomUUID(), blockId, contentVersion, status, answer });

test('показ формы отделён от результата, учитывает профиль и ревизию, переживает переход с v41', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  database.exec('DROP TABLE recovery_guided_inputs; PRAGMA user_version = 41');
  const before = openRecoveryPracticeProgress(database);
  before.record(input('incorrect', 'ぬ'), now);
  const profileId = database.prepare('SELECT id FROM profile_metadata').get().id;
  const stateRevision = () => database.prepare('SELECT revision FROM study_revision').get().revision;
  const initial = stateRevision();
  migrateProgress(database);
  const store = openRecoveryPracticeProgress(database);
  const block = { id: blockId, skillId: 'kana', version: contentVersion };
  const lesson = { blockId, skillId: 'kana', version: 'kana-guided-v1' };
  const request = { requestId: randomUUID(), profileId, attemptRevision: store.revision(blockId, contentVersion) };
  const show = (fields, at = now) => store.revealGuidedInput({ ...request, ...fields }, block, lesson, at);
  assert.equal(show({ profileId: randomUUID() }), null);
  assert.equal(show({ attemptRevision: 0 }), null);
  assert.equal(stateRevision(), initial);
  assert.deepEqual(show(), { createdAt: now.toISOString() });
  assert.deepEqual(show(), { createdAt: now.toISOString() });
  assert.equal(show({}, later), null);
  assert.equal(stateRevision(), initial + 1);
  assert.equal(store.passed(block), false);
  assert.equal(store.revision(blockId, contentVersion), request.attemptRevision);
  assert.equal(store.exportHistory().attempts.length, 1);
  assert.equal(store.exportHistory().guidedInputs.length, 1);
  const checks = openRecoveryProgress(database);
  for (const [expectedRevision, step] of ['question', 'feedback'].entries()) {
    checks.record('kana', 'bank-v1', { requestId: randomUUID(), expectedRevision, signature: step },
      () => ({ state: { step } }), now);
    assert.deepEqual(show(), { active: true });
    assert.deepEqual(show({ requestId: randomUUID() }), { active: true });
  }
  assert.equal(store.exportHistory().guidedInputs.length, 1);
});

test('запись практики делает точный повтор и отделяет варианты на разбор от общих результатов', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openRecoveryPracticeProgress(database);
  assert.equal(progress.latest(blockId, contentVersion), null);
  assert.equal(progress.exportHistory(), null);
  assert.deepEqual(progress.reviews(blockId, contentVersion), []);

  const correct = input('correct', 'первый личный ответ');
  for (const change of [
    { requestId: 'invalid' }, { blockId: '' }, { contentVersion: 'invalid/version' }, { status: null },
    { answer: ' ' }, { answer: 'あ'.repeat(241) }, { answer: '\0' }, { answer: '\ud800' },
  ]) {
    assert.equal(progress.record({ ...correct, ...change }, now), null);
  }
  assert.equal(progress.record(correct, new Date(NaN)), null);
  const initial = { status: 'correct', createdAt: now.toISOString() };
  assert.deepEqual(progress.record(correct, now), initial);
  assert.deepEqual(progress.replay(correct), initial);
  assert.equal(progress.replay({ ...correct, answer: 'другой билет' }), null);
  assert.equal(progress.replay({ ...correct, blockId: 'other-block' }), null);
  const sentForReview = input('review', 'вариант ученика на разбор');
  const review = { status: 'review', createdAt: later.toISOString() };
  assert.deepEqual(progress.record(sentForReview, later), review);
  assert.deepEqual(progress.record(correct, later), initial);
  assert.deepEqual(progress.record(sentForReview, now), review);
  for (const change of [
    { blockId: 'other-block' }, { contentVersion: 'recovery-practice-v2' },
    { status: 'incorrect' }, { answer: sentForReview.answer + ' ' },
  ]) {
    assert.equal(progress.record({ ...sentForReview, ...change }, later), null);
  }
  assert.deepEqual(progress.latest(blockId, contentVersion), review);
  assert.equal(progress.latest(blockId, 'recovery-practice-v2'), null);
  assert.deepEqual(progress.reviews(blockId, contentVersion),
    [{ answer: sentForReview.answer, createdAt: later.toISOString() }]);
  assert.deepEqual(progress.reviews('other-block', contentVersion), []);

  const previousDated = new Date('2026-12-11T09:00:00.000Z');
  const incorrect = input('incorrect', 'другой личный ответ');
  // The insertion sequence is authoritative when the wall clock changes.
  const correction = { status: 'incorrect', createdAt: previousDated.toISOString() };
  assert.deepEqual(progress.record(incorrect, previousDated), correction);
  assert.deepEqual(progress.latest(blockId, contentVersion), correction);
  assert.deepEqual(progress.exportHistory().attempts.map(row => row.status), ['correct', 'review', 'incorrect']);
  assert.doesNotMatch(JSON.stringify(progress.exportHistory()), /личный|вариант ученика|hash/u);
  const stored = database.prepare('SELECT review_answer AS answer, answer_sha256 AS fingerprint FROM recovery_practice_attempts ORDER BY sequence').all();
  assert.deepEqual(stored.map(row => row.answer), [null, sentForReview.answer, null]);
  assert.ok(stored.every(({ fingerprint }) => /^[a-f0-9]{64}$/u.test(fingerprint)));
});

test('откат записи оставляет запрос свободным для безопасного повтора', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openRecoveryPracticeProgress(database);
  const attempt = input('review', 'ответ для разбора');
  database.exec(`
    CREATE TRIGGER reject_test_practice BEFORE INSERT ON recovery_practice_attempts
      BEGIN SELECT RAISE(ABORT, 'injected'); END;
  `);
  assert.throws(() => progress.record(attempt, now), /injected/u);
  assert.equal(progress.latest(blockId, contentVersion), null);
  assert.equal(progress.exportHistory(), null);
  assert.equal(database.isTransaction, false);
  database.exec('DROP TRIGGER reject_test_practice;');
  assert.deepEqual(progress.record(attempt, later), { status: 'review', createdAt: later.toISOString() });
});

test('Квитанция занятия Sensei атомарна с учебной попыткой и списывает блок один раз за сеанс', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openRecoveryPracticeProgress(database);
  const profileId = database.prepare('SELECT id FROM profile_metadata').get().id;
  const run = Date.now() + '-' + randomUUID();
  const sensei = { profileId, run, duration: 60, start: 60, cost: 2 };
  const attempt = { ...input('incorrect', 'вариант ответа'), attemptRevision: 0, sensei };
  const revision = () => database.prepare('SELECT revision FROM study_revision').get().revision;
  const initialRevision = revision();
  const balance = spent => ({ run, spent });
  database.exec(`
    CREATE TRIGGER reject_test_sensei BEFORE INSERT ON sensei_recovery_receipts
      BEGIN SELECT RAISE(ABORT, 'injected'); END;
  `);
  assert.throws(() => progress.record(attempt, now), /injected/u);
  assert.equal(progress.latest(blockId, contentVersion), null);
  assert.deepEqual(progress.senseiBalance(sensei), balance(0));
  assert.equal(revision(), initialRevision);
  database.exec('DROP TRIGGER reject_test_sensei');

  const accepted = { status: 'incorrect', createdAt: now.toISOString(), sensei: balance(2) };
  assert.deepEqual(progress.record(attempt, now), accepted);
  assert.deepEqual(progress.record(attempt, later), accepted);
  assert.equal(progress.record({ ...attempt, requestId: randomUUID() }, later), null);
  assert.equal(progress.record({ ...attempt, sensei: undefined }, later), null);
  assert.equal(progress.record({ ...attempt, sensei: { ...sensei, run: Date.now() + '-' + randomUUID() } }, later), null);
  assert.equal(progress.senseiBalance({ ...sensei, profileId: randomUUID() }), null);
  assert.equal(progress.senseiBalance({ ...sensei, start: 50 }), null);
  const repeat = { ...input('correct', 'новая попытка'), attemptRevision: progress.revision(blockId, contentVersion), sensei };
  assert.deepEqual(progress.record(repeat, later), { status: 'correct', createdAt: later.toISOString(), sensei: balance(2) });
  assert.deepEqual(progress.senseiBalance(sensei), balance(2));
  assert.equal(progress.exportHistory().attempts.length, 2);
  assert.equal(revision(), initialRevision + 2);
});

test('резерв v17 восстанавливает частный разбор, повторы и прежнюю оценку навыка', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-practice-progress-'));
  const source = join(workspace, 'source');
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  const attempt = input('review', 'вариант для последующего разбора');
  const skill = 'grammar';
  const diagnosticVersion = 'recovery-v1';
  const summary = { status: 'confirmed' };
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
        ALTER TABLE attempts DROP COLUMN active_answer_ms;
        PRAGMA user_version = 16;
      `);
      const diagnostic = openRecoveryProgress(database);
      assert.ok(diagnostic.record(skill, diagnosticVersion,
        { requestId: randomUUID(), expectedRevision: 0, signature: 'complete' },
        () => ({ state: { phase: 'complete' }, summary }), now));
    }

    let history;
    {
      using database = new DatabaseSync(join(source, progressFilename));
      migrateProgress(database);
      assert.equal(database.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
      database.exec('PRAGMA journal_mode = WAL');
      const progress = openRecoveryPracticeProgress(database);
      using peerDatabase = new DatabaseSync(join(source, progressFilename));
      const peer = openRecoveryPracticeProgress(peerDatabase);
      assert.equal(peer.latest(blockId, contentVersion), null);
      const result = peer.record(attempt, now);
      assert.deepEqual(progress.record(attempt, later), result);
      history = progress.exportHistory();
      await backupProfile(source, snapshot);
    }

    await restoreProfile(snapshot, restored);
    using database = new DatabaseSync(join(restored, progressFilename));
    const progress = openRecoveryPracticeProgress(database);
    assert.deepEqual(progress.exportHistory(), history);
    assert.deepEqual(progress.record(attempt, later), { status: 'review', createdAt: now.toISOString() });
    assert.deepEqual(progress.reviews(blockId, contentVersion), [{ answer: attempt.answer, createdAt: now.toISOString() }]);
    assert.deepEqual(openRecoveryProgress(database).history(skill), [{ ...summary, version: diagnosticVersion }]);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
