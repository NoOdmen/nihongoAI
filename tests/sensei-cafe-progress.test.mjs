import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { loadCourse } from '../lib/course.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { openProgress } from '../lib/progress.mjs';
import { openRecoveryPracticeProgress } from '../lib/recovery-practice-progress.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';
import { openSenseiCafeProgress } from '../lib/sensei-cafe-progress.mjs';

const sceneId = 'cafe-order';
const contentVersion = 'sensei-cafe-v1';
const now = new Date('2026-12-11T12:00:00.000Z');
const later = new Date('2026-12-11T13:00:00.000Z');
const privateAnswer = 'Синтетический ответ 54b6';
const input = (correct, answer = privateAnswer) => ({ requestId: randomUUID(), sceneId, contentVersion, correct, answer });

test('квитанция сохраняет только хеш, точный повтор возвращает исходный результат и дату', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiCafeProgress(database);
  assert.equal(progress.latest(sceneId, contentVersion), null);
  assert.equal(progress.exportHistory(), null);
  const wrong = input(false);
  for (const change of [
    { requestId: 'invalid' }, { sceneId: '' }, { contentVersion: 'invalid/version' }, { correct: 0 },
    { answer: ' ' }, { answer: 'あ'.repeat(241) }, { answer: '\0' }, { answer: '\ud800' },
  ]) {
    assert.equal(progress.record({ ...wrong, ...change }, now), null);
  }
  assert.equal(progress.record(wrong, new Date(NaN)), null);
  const initial = { correct: false, createdAt: now.toISOString() };
  assert.deepEqual(progress.record(wrong, now), initial);
  const correct = input(true, '紅茶をください。');
  const next = { correct: true, createdAt: later.toISOString() };
  assert.deepEqual(progress.record(correct, later), next);
  assert.deepEqual(progress.record(wrong, later), initial);
  assert.deepEqual(progress.record(correct, now), next);
  for (const change of [
    { sceneId: 'different-scene' }, { contentVersion: 'sensei-cafe-v2' }, { correct: false }, { answer: correct.answer + ' ' },
  ]) {
    assert.equal(progress.record({ ...correct, ...change }, later), null);
  }
  assert.deepEqual(progress.latest(sceneId, contentVersion), next);
  assert.equal(progress.latest(sceneId, 'sensei-cafe-v2'), null);
  assert.equal(progress.latest('different-scene', contentVersion), null);
  assert.deepEqual(progress.exportHistory().attempts.map(row => row.correct), [false, true]);
  assert.doesNotMatch(JSON.stringify(progress.exportHistory()), /Синтетический ответ|紅茶をください|hash/u);
  const stored = database.prepare('SELECT answer_sha256 AS fingerprint FROM sensei_cafe_attempts ORDER BY sequence').all();
  assert.equal(stored.length, 2);
  assert.ok(stored.every(({ fingerprint }) => /^[a-f0-9]{64}$/u.test(fingerprint)));
});

test('откат сохраняет пустую историю и даёт повторить ту же отправку', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiCafeProgress(database);
  const attempt = input(true);
  database.exec(`
    CREATE TRIGGER reject_test_cafe BEFORE INSERT ON sensei_cafe_attempts
      BEGIN SELECT RAISE(ABORT, 'injected'); END;
  `);
  assert.throws(() => progress.record(attempt, now), /injected/u);
  assert.equal(progress.latest(sceneId, contentVersion), null);
  assert.equal(progress.exportHistory(), null);
  assert.equal(database.isTransaction, false);
  database.exec('DROP TRIGGER reject_test_cafe;');
  assert.deepEqual(progress.record(attempt, later), { correct: true, createdAt: later.toISOString() });
});

test('адаптация получает первые попытки заданий по версии в порядке записи', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiCafeProgress(database);
  const choice = 'sensei-listening-v1';
  const comprehension = 'sensei-comprehension-v1';
  const entries = [
    { sceneId: 'cafe-listening-01', contentVersion: choice, correct: false },
    { sceneId: 'cafe-order', contentVersion: 'sensei-cafe-v1', correct: true },
    { sceneId: 'sensei-comprehension-01', contentVersion: comprehension, correct: null },
    { sceneId: 'cafe-listening-01', contentVersion: choice, correct: true },
    { sceneId: 'cafe-listening-02', contentVersion: choice, correct: true },
    { sceneId: 'sensei-comprehension-01', contentVersion: comprehension, correct: true },
    { sceneId: 'cafe-listening-01', contentVersion: 'sensei-listening-v2', correct: true },
  ];
  for (const [index, entry] of entries.entries()) {
    assert.ok(progress.record({ ...input(entry.correct, 'Попытка ' + index), ...entry }, index % 2 ? now : later));
  }
  assert.deepEqual(progress.listeningEvidence([comprehension, choice, choice]), [0, 2, 4].map(index => ({
    sequence: index + 1, ...entries[index],
  })));
  assert.deepEqual(progress.listeningEvidence(['sensei-listening-v2']), [{ sequence: 7, ...entries[6] }]);
  assert.deepEqual(progress.listeningEvidence([]), []);
  assert.deepEqual(progress.listeningEvidence([choice, 'invalid/version']), []);
});

test('миграция v24 сохраняет прежнюю оценку и отличает ответ на сверку от ошибки', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const incorrect = input(false);
  const oldReceipt = openSenseiCafeProgress(database).record(incorrect, now);
  database.exec(`
    DROP TABLE sensei_listening_preferences;
    ALTER TABLE sensei_cafe_attempts DROP COLUMN criteria_json;
    ALTER TABLE sensei_cafe_attempts DROP COLUMN needs_review;
    ALTER TABLE attempts DROP COLUMN active_answer_ms;
    PRAGMA user_version = 24;
  `);
  migrateProgress(database);
  migrateProgress(database);

  const progress = openSenseiCafeProgress(database);
  assert.deepEqual(progress.latest(sceneId, contentVersion), oldReceipt);
  assert.deepEqual(progress.record(incorrect, later), oldReceipt);
  const pending = input(null, 'Произвольная формулировка для сверки');
  const result = { correct: null, createdAt: later.toISOString() };
  assert.deepEqual(progress.record(pending, later), result);
  assert.deepEqual(progress.record(pending, now), result);
  assert.equal(progress.record({ ...pending, correct: false }, later), null);
  assert.equal(progress.record({ ...pending, answer: 'Другая формулировка' }, later), null);
  assert.deepEqual(progress.latest(sceneId, contentVersion), result);
  assert.deepEqual(progress.exportHistory().attempts.map(row => row.correct), [false, null]);
  assert.doesNotMatch(JSON.stringify(progress.exportHistory()), /формулировка|hash/u);
  assert.throws(() => database.exec('UPDATE sensei_cafe_attempts SET correct = 1 WHERE needs_review = 1'), /CHECK/u);
});

test('миграция v25 и повтор пересказа сохраняют результаты по деталям без текста', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const oldAttempt = { ...input(null), sceneId: 'sensei-comprehension-01', contentVersion: 'sensei-comprehension-v1' };
  const oldReceipt = openSenseiCafeProgress(database).record(oldAttempt, now);
  database.exec(`
    DROP TABLE sensei_listening_preferences;
    ALTER TABLE sensei_cafe_attempts DROP COLUMN criteria_json;
    ALTER TABLE attempts DROP COLUMN active_answer_ms;
    PRAGMA user_version = 25;
  `);
  migrateProgress(database);
  migrateProgress(database);

  const progress = openSenseiCafeProgress(database);
  assert.deepEqual(progress.record(oldAttempt, later), oldReceipt);
  assert.deepEqual(progress.latest(oldAttempt.sceneId, oldAttempt.contentVersion), oldReceipt);
  const attempt = { ...input(null, 'Свободный пересказ ученика'), sceneId: 'sensei-retell-01',
    contentVersion: 'sensei-retell-v1', criteria: ['matched', 'review'] };
  for (const change of [{ criteria: ['matched'] }, { criteria: ['matched', 'unknown'] },
    { criteria: ['matched', , 'review'] }, { correct: false }, { correct: true }]) {
    assert.equal(progress.record({ ...attempt, ...change }, later), null);
  }
  const result = { correct: null, criteria: ['matched', 'review'], createdAt: later.toISOString() };
  assert.deepEqual(progress.record(attempt, later), result);
  assert.deepEqual(progress.record(attempt, now), result);
  assert.equal(progress.record({ ...attempt, criteria: ['review', 'matched'] }, later), null);
  assert.equal(progress.record({ ...attempt, criteria: undefined }, later), null);
  assert.deepEqual(progress.latest(attempt.sceneId, attempt.contentVersion), result);
  assert.deepEqual(progress.exportHistory().attempts.map(row => row.criteria), [undefined, result.criteria]);
  assert.doesNotMatch(JSON.stringify(progress.exportHistory()), /Свободный пересказ|Hash/u);
});

test('миграция v17 и резерв сохраняют FSRS, прежние ответы и квитанцию Sensei без исходного текста', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-cafe-progress-'));
  const source = join(workspace, 'source');
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  const file = join(source, progressFilename);
  const attempt = input(false);
  const pending = { ...input(null, 'Непроверенный ответ'), sceneId: 'sensei-comprehension-01',
    contentVersion: 'sensei-comprehension-v1' };
  const retell = { ...input(false, 'Пересказ с ошибкой'), sceneId: 'sensei-retell-01',
    contentVersion: 'sensei-retell-v1', criteria: ['different', 'matched'] };
  const retellResult = { correct: false, criteria: retell.criteria, createdAt: later.toISOString() };
  const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
  const card = course.cards[0];
  try {
    await mkdir(source);
    const prior = openProgress(file, course);
    let unchanged;
    try {
      assert.ok(prior.record({ requestId: randomUUID(), exerciseId: card.exerciseId, mode: 'lesson', correct: true }));
      assert.ok(prior.reviewCard({
        requestId: randomUUID(), cardId: card.id, contentVersion: course.version, revision: 0, rating: 'good',
      }));
      unchanged = prior.exportHistory();
      assert.equal(unchanged.memory.reviews.length, 1);
    } finally {
      prior.close();
    }

    let practiceHistory;
    {
      using database = new DatabaseSync(file);
      database.exec(`
        DROP TABLE sensei_listening_preferences;
        DROP TABLE sensei_preferences;
        DROP TABLE sensei_conversation_hints;
        DROP TABLE sensei_conversation_practice_attempts;
        DROP TABLE sensei_conversation_attempts;
        DROP TABLE sensei_conversation_sessions;
        DROP TABLE sensei_cafe_attempts;
        ALTER TABLE attempts DROP COLUMN active_answer_ms;
        PRAGMA user_version = 17;
      `);
      const recoveryPractice = openRecoveryPracticeProgress(database);
      assert.ok(recoveryPractice.record({
        requestId: randomUUID(), blockId: 'practice-test', contentVersion: 'recovery-practice-v1',
        status: 'correct', answer: 'Ответ для старой практики',
      }, now));
      practiceHistory = recoveryPractice.exportHistory();
    }

    let senseiHistory;
    {
      using database = new DatabaseSync(file);
      migrateProgress(database);
      assert.equal(database.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
      database.exec('PRAGMA journal_mode = WAL');
      const progress = openSenseiCafeProgress(database);
      using peerDatabase = new DatabaseSync(file);
      const peer = openSenseiCafeProgress(peerDatabase);
      assert.equal(peer.latest(sceneId, contentVersion), null);
      const accepted = peer.record(attempt, now);
      assert.deepEqual(progress.record(attempt, later), accepted);
      assert.deepEqual(progress.record(pending, later), { correct: null, createdAt: later.toISOString() });
      assert.deepEqual(progress.record(retell, later), retellResult);
      senseiHistory = progress.exportHistory();
      assert.deepEqual(senseiHistory.attempts.map(row => row.correct), [false, null, false]);
      await backupProfile(source, snapshot);
    }

    await restoreProfile(snapshot, restored);
    const restoredFile = join(restored, progressFilename);
    assert.equal((await readFile(restoredFile)).includes(Buffer.from(privateAnswer)), false);
    {
      using database = new DatabaseSync(restoredFile);
      const progress = openSenseiCafeProgress(database);
      assert.deepEqual(progress.exportHistory(), senseiHistory);
      assert.deepEqual(progress.record(attempt, later), { correct: false, createdAt: now.toISOString() });
      assert.deepEqual(progress.latest(pending.sceneId, pending.contentVersion), { correct: null, createdAt: later.toISOString() });
      assert.deepEqual(progress.latest(retell.sceneId, retell.contentVersion), retellResult);
      assert.deepEqual(openRecoveryPracticeProgress(database).exportHistory(), practiceHistory);
    }
    const reopened = openProgress(restoredFile, course);
    try {
      const history = reopened.exportHistory();
      assert.deepEqual(history.attempts, unchanged.attempts);
      assert.deepEqual(history.memory, unchanged.memory);
      assert.deepEqual(history.preferences, unchanged.preferences);
    } finally {
      reopened.close();
    }
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
