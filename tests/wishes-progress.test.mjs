import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { backupProfile, restoreProfile, transferLocalProfile } from '../lib/backup.mjs';
import { loadCourse } from '../lib/course.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { normalizedHistory } from '../lib/postgres-progress.mjs';
import { openProgress } from '../lib/progress.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { legacyWishesLessonKey, migrateProgress, progressSchemaVersion, wishesStateMaxBytes } from '../lib/schema.mjs';
import { openWishesProgress } from '../lib/wishes-progress.mjs';

const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
const empty = { revision: 0, state: null };
const secondLesson = 'n4-requests-help-and-actions';
const profileId = database => database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1').get().id;
const studyRevision = database => database.prepare('SELECT revision FROM study_revision WHERE singleton = 1').get().revision;
const shouldNotTransition = () => assert.fail('Переход не должен выполняться.');
const command = (profileId, revision, fields = {}) => ({ profileId, revision, requestId: randomUUID(), ...fields });

function memoryProfile() {
  const database = new DatabaseSync(':memory:');
  migrateProgress(database);
  return database;
}

async function workspace(t) {
  const temporary = await realpath(tmpdir());
  const directory = await mkdtemp(join(temporary, 'nihongo-wishes-'));
  assert.equal(dirname(directory), temporary);
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  return directory;
}

test('Снимок пилота и квитанции защищают ревизию, профиль и точный повтор команды', () => {
  using db = memoryProfile();
  using anotherDb = memoryProfile();
  const firstProfileId = profileId(db);
  const secondProfileId = profileId(anotherDb);
  const wishes = openWishesProgress(db);
  const another = openWishesProgress(anotherDb);
  const initialStudyRevision = studyRevision(db);
  assert.notEqual(firstProfileId, secondProfileId);
  assert.deepEqual(wishes.get(), empty);

  const first = command(firstProfileId, 0, {
    action: 'answer', answer: '合成テストの入力', questionId: 'item-01',
    attemptContext: 'generation-a', details: { hint: false, order: [1, 2] },
  });
  assert.equal(another.record(first, shouldNotTransition), null);
  const question = { question: { id: 'item-02' }, issued: ['item-01', 'item-02'] };
  const accepted = wishes.record(first, (previous, now) => {
    assert.equal(previous, null);
    assert.ok(now instanceof Date && Number.isFinite(now.getTime()));
    return question;
  });
  assert.deepEqual(accepted, { revision: 1, state: question });
  accepted.state.issued.push('unsaved');
  assert.deepEqual(wishes.get(), { revision: 1, state: question });
  assert.equal(studyRevision(db), initialStudyRevision + 1);

  const { details, ...sameCommand } = first;
  const equivalent = { details: { order: details.order, hint: details.hint }, ...sameCommand, omitted: undefined };
  assert.deepEqual(wishes.record(equivalent, shouldNotTransition), wishes.get());
  assert.equal(wishes.record({ ...first, answer: '違う答え' }, shouldNotTransition), null);
  assert.equal(wishes.record({ ...first, attemptContext: 'generation-b' }, shouldNotTransition), null);
  assert.equal(wishes.record({ ...first, revision: 1 }, shouldNotTransition), null);
  assert.equal(wishes.record(command(firstProfileId, 0), shouldNotTransition), null);
  assert.equal(wishes.record(command(firstProfileId, 2), shouldNotTransition), null);
  assert.equal(studyRevision(db), initialStudyRevision + 1);

  const next = { ...question, status: 'complete' };
  assert.deepEqual(wishes.record(command(firstProfileId, 1), previous => {
    assert.deepEqual(previous, question);
    return next;
  }), { revision: 2, state: next });
  assert.deepEqual(wishes.record(first, shouldNotTransition), { revision: 2, state: next });
  assert.equal(studyRevision(db), initialStudyRevision + 2);
  assert.equal(db.prepare('SELECT count(*) AS total FROM wishes_receipts').get().total, 2);
  for (const row of db.prepare('SELECT fingerprint FROM wishes_receipts').all()) {
    assert.match(row.fingerprint, /^[a-f0-9]{64}$/u);
  }
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM wishes_receipts').all()).includes(first.answer));
  assert.ok(!db.prepare('SELECT state_json FROM wishes_state').get().state_json.includes(first.answer));
  assert.deepEqual(another.get(), empty);
  assert.deepEqual(another.record({ ...first, profileId: secondProfileId }, () => ({ status: 'separate' })),
    { revision: 1, state: { status: 'separate' } });
});

test('Поиск работы в уроках учитывает только активный профиль и запрошенные темы', () => {
  using db = memoryProfile();
  const wishes = openWishesProgress(db);
  const id = profileId(db);
  const thirdLesson = 'n4-permission-and-state';
  const save = db.prepare('INSERT INTO wishes_state (profile_id, lesson_key, revision, state_json) VALUES (?, ?, 1, ?)');
  save.run(randomUUID(), thirdLesson, JSON.stringify({ step: 'feedback' }));
  assert.deepEqual(wishes.get(secondLesson), empty);
  assert.equal(wishes.hasWorkIn([secondLesson, thirdLesson]), false);

  wishes.record(command(id, 0), () => ({ step: 'intro', courseFinalDeclined: 'requests-v1' }), secondLesson);
  wishes.record(command(id, 0), () => ({ step: 'intro', preparation: { version: 'old-deck', round: 1 } }));
  assert.equal(wishes.hasWorkIn([secondLesson, thirdLesson]), false);
  assert.equal(wishes.hasWorkIn([legacyWishesLessonKey]), true);
  assert.equal(wishes.hasWorkIn([]), false);

  wishes.record(command(id, 1), () => ({ step: 'summary' }), secondLesson);
  const revision = studyRevision(db);
  assert.equal(wishes.hasWorkIn([thirdLesson]), false);
  assert.equal(wishes.hasWorkIn([thirdLesson, secondLesson]), true);
  assert.equal(studyRevision(db), revision);
});

test('Отказ перехода, некорректный JSON и ошибка квитанции откатывают запись', () => {
  using db = memoryProfile();
  const wishes = openWishesProgress(db);
  const initialStudyRevision = studyRevision(db);
  const input = command(profileId(db), 0);
  const cyclic = {};
  cyclic.self = cyclic;
  for (const rejected of [null, [], { media: Buffer.from('audio') }, cyclic, { value: Infinity }, Promise.resolve({})]) {
    assert.equal(wishes.record(input, () => rejected), null);
  }
  assert.equal(wishes.record({ ...input, payload: cyclic }, shouldNotTransition), null);
  assert.throws(() => wishes.record(input, () => { throw new Error('Сбой перехода'); }), /Сбой перехода/u);

  db.exec("CREATE TRIGGER reject_test_receipt BEFORE INSERT ON wishes_receipts BEGIN SELECT raise(ABORT, 'Сбой квитанции'); END");
  assert.throws(() => wishes.record(input, () => ({ status: 'started' })), /Сбой квитанции/u);
  assert.deepEqual(wishes.get(), empty);
  assert.equal(studyRevision(db), initialStudyRevision);
  assert.equal(db.prepare('SELECT count(*) AS total FROM wishes_receipts').get().total, 0);
  db.exec('DROP TRIGGER reject_test_receipt');

  const payloadBytes = wishesStateMaxBytes - Buffer.byteLength(JSON.stringify({ value: '' }));
  const value = 'あ'.repeat(Math.floor(payloadBytes / 3)) + 'x'.repeat(payloadBytes % 3);
  assert.equal(wishes.record(input, () => ({ value: value + 'x' })), null);
  assert.equal(wishes.record(input, () => ({ value })).revision, 1);
  assert.equal(db.prepare('SELECT length(CAST(state_json AS BLOB)) AS bytes FROM wishes_state').get().bytes,
    wishesStateMaxBytes);
  assert.equal(studyRevision(db), initialStudyRevision + 1);
});

test('Миграция v45 сохраняет профиль и позволяет управлять пилотом из двух подключений', async t => {
  const directory = await workspace(t);
  const path = join(directory, progressFilename);
  let before;
  {
    using db = new DatabaseSync(path);
    migrateProgress(db);
    db.exec('DROP TABLE sensei_recovery_receipts; DROP TABLE wishes_receipts; DROP TABLE wishes_state; PRAGMA user_version = 45');
    db.exec('INSERT INTO study_preferences (singleton, minutes) VALUES (1, 30) ON CONFLICT DO UPDATE SET minutes = 30');
    before = { id: profileId(db), revision: studyRevision(db) };
  }
  const progress = openProgress(path, course);
  try {
    using second = new DatabaseSync(path);
    const parallel = openWishesProgress(second);
    assert.equal(second.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
    assert.equal(progress.profileId(), before.id);
    assert.equal(second.prepare('SELECT minutes FROM study_preferences').get().minutes, 30);
    assert.equal(progress.stateRevision(), before.revision);
    assert.doesNotThrow(() => normalizedHistory(progress.exportHistory()));
    assert.deepEqual(progress.wishes.get(), empty);
    assert.deepEqual(parallel.get(), empty);

    const input = command(before.id, 0);
    const result = { revision: 1, state: { question: { id: 'item-01' } } };
    assert.deepEqual(progress.wishes.record(input, () => result.state), result);
    assert.deepEqual(parallel.record(input, shouldNotTransition), result);
    assert.equal(parallel.record(command(before.id, 0), shouldNotTransition), null);
    const history = progress.exportHistory();
    assert.deepEqual(history.wishes, { revision: 1 });
    assert.throws(() => normalizedHistory(history), /export\.wishes.+Импорт остановлен/u);
  } finally { progress.close(); }
});

test('Резерв всего профиля восстанавливает снимки, квитанции и свидетельство практики', async t => {
  const directory = await workspace(t);
  const source = join(directory, 'source');
  const snapshot = join(directory, 'snapshot');
  const restored = join(directory, 'restored');
  await mkdir(source);
  const first = openProgress(join(source, progressFilename), course);
  try {
    openKnowledgeStore(join(source, 'knowledge.sqlite')).close();
    const input = command(first.profileId(), 0, { action: 'start' });
    const result = first.wishes.record(input, () => ({ issued: ['item-01'], status: 'in-progress' }));
    const secondInput = command(first.profileId(), 0, { requestId: input.requestId, action: 'start-lesson-14' });
    const secondResult = first.wishes.record(secondInput, () => ({ question: 'lesson-14-item' }), secondLesson);
    assert.deepEqual(secondResult, { revision: 1, state: { question: 'lesson-14-item' } });
    const presence = 'n5-presence-and-location';
    const practiceInput = command(first.profileId(), 0, { action: 'answer' });
    const practiceState = { lessonVersion: 'presence-v1', step: 'summary', seen: ['presence-intro-01'],
      hybridPracticeAttempts: { catalogHash: 'a'.repeat(64), ids: ['presence-intro-01'] } };
    const practiceResult = first.wishes.record(practiceInput, () => practiceState, presence);
    assert.deepEqual(practiceResult, { revision: 1, state: practiceState });
    const savedStudyRevision = first.stateRevision();
    await transferLocalProfile(source, snapshot, false);
    await transferLocalProfile(snapshot, restored, true);
    assert.ok(first.wishes.record(command(first.profileId(), 1), () => ({ status: 'finished' })));
    assert.ok(first.wishes.record(command(first.profileId(), 1), () => ({ status: 'next' }), secondLesson));

    const reopened = openProgress(join(restored, progressFilename), course);
    try {
      assert.equal(reopened.profileId(), first.profileId());
      assert.equal(reopened.stateRevision(), savedStudyRevision);
      assert.deepEqual(reopened.wishes.get(), result);
      assert.deepEqual(reopened.wishes.record(input, shouldNotTransition), result);
      assert.deepEqual(reopened.wishes.get(secondLesson), secondResult);
      assert.deepEqual(reopened.wishes.record(secondInput, shouldNotTransition, secondLesson), secondResult);
      assert.deepEqual(reopened.wishes.get(presence), practiceResult);
      assert.deepEqual(reopened.wishes.record(practiceInput, shouldNotTransition, presence), practiceResult);
      assert.equal(reopened.stateRevision(), savedStudyRevision);
      assert.equal(reopened.wishes.record({ ...input, action: 'changed' }, shouldNotTransition), null);
    } finally { reopened.close(); }
  } finally { first.close(); }
});

test('Копирование и восстановление отклоняют VIEW, отсутствие триггера v47 и старый первичный ключ', async t => {
  const directory = await workspace(t);
  for (const [name, invalidSchema, reason] of [
    ['view', `DROP TABLE wishes_state;
      CREATE VIEW wishes_state AS SELECT 'id' AS profile_id, 0 AS revision, '{}' AS state_json`, /таблица wishes_state/u],
    ['trigger', 'DROP TRIGGER study_revision_wishes_receipts_INSERT', /отсутствует триггер ревизии/u],
    ['primary-key', `DROP TABLE wishes_state;
      CREATE TABLE wishes_state (profile_id TEXT PRIMARY KEY, lesson_key TEXT, revision INTEGER, state_json TEXT) STRICT
    `, /неверный состав ключа wishes_state/u],
  ]) {
    const source = join(directory, name);
    await mkdir(source);
    const path = join(source, progressFilename);
    {
      using db = new DatabaseSync(path);
      migrateProgress(db);
      db.exec(invalidSchema);
    }
    const digest = createHash('sha256').update(await readFile(path)).digest('hex');
    await writeFile(path + '.sha256', digest + '\n');
    await assert.rejects(backupProfile(source, join(source, 'backup')), reason);
    await assert.rejects(restoreProfile(source, join(source, 'restore')), reason);
  }
});

function restoreV46Schema(db) {
  db.exec(`
    DROP TABLE wishes_receipts;
    DROP TABLE wishes_state;
    CREATE TABLE wishes_state (
      profile_id TEXT PRIMARY KEY NOT NULL,
      revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
      state_json TEXT NOT NULL CHECK (length(CAST(state_json AS BLOB)) <= 262144 AND json_type(state_json) = 'object')
    ) STRICT;
    CREATE TABLE wishes_receipts (
      profile_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64),
      PRIMARY KEY (profile_id, request_id)
    ) STRICT;
    CREATE TRIGGER study_revision_wishes_receipts_INSERT AFTER INSERT ON wishes_receipts BEGIN
      UPDATE study_revision SET revision = revision + 1 WHERE singleton = 1;
    END;
    DROP TABLE sensei_recovery_receipts;
    PRAGMA user_version = 46;
  `);
}

test('Снимок v46 с историей и квитанциями проходит резерв, восстановление и миграцию без изменений', async t => {
  const directory = await workspace(t);
  const legacy = join(directory, 'legacy');
  const snapshot = join(directory, 'snapshot');
  const restored = join(directory, 'restored');
  await mkdir(legacy);
  const stateJson = '{ "question": "saved-item", "issued": ["older-item", "saved-item"], "dueAt": "2026-12-16T00:00:00.000Z" }';
  let id, early, later, savedStudyRevision, fingerprints;
  {
    using db = new DatabaseSync(join(legacy, progressFilename));
    migrateProgress(db);
    restoreV46Schema(db);
    id = profileId(db);
    early = { action: 'start', profileId: id, requestId: randomUUID(), revision: 0 };
    later = { action: 'next', profileId: id, requestId: randomUUID(), revision: 1 };
    const insert = db.prepare('INSERT INTO wishes_receipts (profile_id, request_id, fingerprint) VALUES (?, ?, ?)');
    for (const input of [early, later]) {
      insert.run(id, input.requestId, createHash('sha256').update(JSON.stringify(input)).digest('hex'));
    }
    fingerprints = db.prepare('SELECT request_id, fingerprint FROM wishes_receipts ORDER BY request_id').all();
    db.prepare('INSERT INTO wishes_state (profile_id, revision, state_json) VALUES (?, ?, ?)').run(id, 2, stateJson);
    savedStudyRevision = studyRevision(db);
  }
  await backupProfile(legacy, snapshot);
  const restoredPath = await restoreProfile(snapshot, restored);
  const progress = openProgress(restoredPath, course);
  try {
    using db = new DatabaseSync(restoredPath);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
    assert.equal(progress.profileId(), id);
    assert.equal(progress.stateRevision(), savedStudyRevision);
    const head = { revision: 2, state: JSON.parse(stateJson) };
    assert.deepEqual(progress.wishes.get(), head);
    assert.deepEqual(progress.wishes.get(legacyWishesLessonKey), head);
    assert.deepEqual(progress.wishes.record(early, shouldNotTransition), head);
    assert.deepEqual(progress.wishes.record(later, shouldNotTransition), head);
    assert.equal(progress.wishes.record({ ...later, action: 'changed' }, shouldNotTransition), null);
    assert.equal(progress.stateRevision(), savedStudyRevision);
    assert.equal(db.prepare('SELECT state_json FROM wishes_state WHERE lesson_key = ?').get(legacyWishesLessonKey).state_json,
      stateJson);
    assert.deepEqual(db.prepare('SELECT request_id, fingerprint FROM wishes_receipts WHERE lesson_key = ? ORDER BY request_id')
      .all(legacyWishesLessonKey), fingerprints);
    assert.deepEqual(progress.wishes.get(secondLesson), empty);
    assert.deepEqual(progress.wishes.record(command(id, 2), () => ({ question: 'next' })),
      { revision: 3, state: { question: 'next' } });
    assert.equal(progress.stateRevision(), savedStudyRevision + 1);
  } finally { progress.close(); }
});

test('Отдельная область проверяет ключ и блокирует перенос в PostgreSQL даже при пустом пилоте', async t => {
  const directory = await workspace(t);
  const path = join(directory, progressFilename);
  const progress = openProgress(path, course);
  try {
    const input = command(progress.profileId(), 0);
    const initialStudyRevision = progress.stateRevision();
    for (const key of [null, 1, '', 'N5', 'x--a', 'x-', 'a_b', '2-b', 'a\n', 'a\0b', 'a'.repeat(121)]) {
      assert.equal(progress.wishes.get(key), null);
      assert.equal(progress.wishes.record(input, shouldNotTransition, key), null);
    }
    assert.equal(progress.stateRevision(), initialStudyRevision);
    assert.doesNotThrow(() => normalizedHistory(progress.exportHistory()));
    assert.deepEqual(progress.wishes.record(input, () => ({ source: 'only-other-lesson' }), secondLesson),
      { revision: 1, state: { source: 'only-other-lesson' } });
    assert.deepEqual(progress.wishes.get(), empty);
    assert.deepEqual(progress.exportHistory().wishes, { scoped: true });
    assert.throws(() => normalizedHistory(progress.exportHistory()), /export\.wishes.+Импорт остановлен/u);

    using db = new DatabaseSync(path);
    const insert = db.prepare('INSERT INTO wishes_state (profile_id, lesson_key, revision, state_json) VALUES (?, ?, ?, ?)');
    assert.throws(() => insert.run(progress.profileId(), 'a\0b', 1, '{}'), /CHECK constraint failed/u);
    db.prepare('DELETE FROM wishes_state WHERE lesson_key = ?').run(secondLesson);
    assert.throws(() => normalizedHistory(progress.exportHistory()), /export\.wishes.+Импорт остановлен/u);
  } finally { progress.close(); }
});

test('Два подключения к одной области принимают только один ответ с той же ревизией', { timeout: 10000 }, async t => {
  const directory = await workspace(t);
  const path = join(directory, progressFilename);
  const progress = openProgress(path, course);
  const gate = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  const moduleUrl = new URL('../lib/wishes-progress.mjs', import.meta.url).href;
  const workerSource = `
    const { parentPort, workerData } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    (async () => {
      const { openWishesProgress } = await import(workerData.moduleUrl);
      const database = new DatabaseSync(workerData.path, { timeout: 5000 });
      try {
        const wishes = openWishesProgress(database);
        parentPort.postMessage('ready');
        Atomics.wait(workerData.gate, 0, 0, 5000);
        const result = wishes.record(workerData.input, () => ({ answerId: workerData.answerId }), workerData.lessonKey);
        parentPort.postMessage(result);
      } finally { database.close(); }
    })().catch(error => { throw error; });
  `;
  const clients = ['first', 'second'].map(answerId => ({
    answerId, input: command(progress.profileId(), 0, { answerId }),
  }));
  const clientsById = new Map(clients.map(client => [client.answerId, client.input]));
  const workers = clients.map(({ answerId, input }) => new Worker(workerSource, {
    eval: true, workerData: { moduleUrl, path, input, gate, lessonKey: secondLesson, answerId },
  }));
  try {
    const revision = progress.stateRevision();
    const ready = await Promise.all(workers.map(worker => once(worker, 'message')));
    assert.deepEqual(ready, [['ready'], ['ready']]);
    const responses = Promise.all(workers.map(worker => once(worker, 'message')));
    Atomics.store(gate, 0, 1);
    Atomics.notify(gate, 0);
    const outcomes = (await responses).flat();
    assert.equal(outcomes.filter(result => result === null).length, 1);
    const winner = outcomes.find(Boolean);
    assert.equal(winner.revision, 1);
    assert.equal(progress.stateRevision(), revision + 1);
    const winningInput = clientsById.get(winner.state.answerId);
    assert.deepEqual(progress.wishes.record(winningInput, shouldNotTransition, secondLesson), winner);
    assert.equal(progress.stateRevision(), revision + 1);
    assert.deepEqual(progress.wishes.get(), empty);
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
    progress.close();
  }
});
