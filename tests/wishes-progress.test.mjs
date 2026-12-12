import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { backupProfile, restoreProfile, transferLocalProfile } from '../lib/backup.mjs';
import { loadCourse } from '../lib/course.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { normalizedHistory } from '../lib/postgres-progress.mjs';
import { openProgress } from '../lib/progress.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { migrateProgress, progressSchemaVersion, wishesStateMaxBytes } from '../lib/schema.mjs';
import { openWishesProgress } from '../lib/wishes-progress.mjs';

const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
const empty = { revision: 0, state: null };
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

test('Миграция 45 → 46 сохраняет профиль и позволяет управлять пилотом из двух подключений', async t => {
  const directory = await workspace(t);
  const path = join(directory, progressFilename);
  let before;
  {
    using db = new DatabaseSync(path);
    migrateProgress(db);
    db.exec('DROP TABLE wishes_receipts; DROP TABLE wishes_state; PRAGMA user_version = 45');
    db.exec('INSERT INTO study_preferences (singleton, minutes) VALUES (1, 30) ON CONFLICT DO UPDATE SET minutes = 30');
    before = { id: profileId(db), revision: studyRevision(db) };
  }
  const progress = openProgress(path, course);
  try {
    using second = new DatabaseSync(path);
    const parallel = openWishesProgress(second);
    assert.equal(progressSchemaVersion, 46);
    assert.equal(second.prepare('PRAGMA user_version').get().user_version, 46);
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

test('Резерв всего профиля восстанавливает снимок и квитанции v46', async t => {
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
    const savedStudyRevision = first.stateRevision();
    await transferLocalProfile(source, snapshot, false);
    await transferLocalProfile(snapshot, restored, true);
    assert.ok(first.wishes.record(command(first.profileId(), 1), () => ({ status: 'finished' })));

    const reopened = openProgress(join(restored, progressFilename), course);
    try {
      assert.equal(reopened.profileId(), first.profileId());
      assert.equal(reopened.stateRevision(), savedStudyRevision);
      assert.deepEqual(reopened.wishes.get(), result);
      assert.deepEqual(reopened.wishes.record(input, shouldNotTransition), result);
      assert.equal(reopened.stateRevision(), savedStudyRevision);
      assert.equal(reopened.wishes.record({ ...input, action: 'changed' }, shouldNotTransition), null);
    } finally { reopened.close(); }
  } finally { first.close(); }
});

test('Копирование и восстановление v46 отклоняют VIEW вместо таблицы и отсутствие триггера', async t => {
  const directory = await workspace(t);
  for (const [name, invalidSchema, reason] of [
    ['view', `DROP TABLE wishes_state;
      CREATE VIEW wishes_state AS SELECT 'id' AS profile_id, 0 AS revision, '{}' AS state_json`, /таблица wishes_state/u],
    ['trigger', 'DROP TRIGGER study_revision_wishes_receipts_INSERT', /отсутствует триггер ревизии/u],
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
