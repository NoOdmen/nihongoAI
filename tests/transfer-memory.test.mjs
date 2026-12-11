import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { openProgress } from '../lib/progress.mjs';
import { progressSchemaVersion } from '../lib/schema.mjs';

const course = {
  version: 'test-v2',
  diagnostic: [{ id: 'diagnostic-first' }, { id: 'diagnostic-cafe' }, { id: 'diagnostic-meeting' }],
  lessons: ['first', 'cafe', 'meeting'].map(id => ({
    id, title: 'Пробный урок', exercises: [{ id: `${id}-one` }, { id: `${id}-two` }], points: [], examples: [],
  })),
  cards: [{ id: 'card-first', lessonId: 'first', exerciseId: 'first-one', prompt: '猫', answer: 'кошка' }],
};
const mapping = ['meeting', 'first', 'cafe'].map(lessonId => ({ lessonId, exerciseId: `transfer-${lessonId}` }));
const contentVersion = 'transfers-v1';
const requestId = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const hour = 60 * 60 * 1000;
const base = Date.parse('2026-03-07T21:15:00-05:00');
const at = (hours, milliseconds = 0) => new Date(base + hours * hour + milliseconds);

function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), 'nihongo-transfer-memory-'));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 3 }));
  return directory;
}

function open(path) {
  const progress = openProgress(path, course);
  return { ...progress, [Symbol.dispose]: () => progress.close() };
}

function attemptInWorker(path, input, now, barrier) {
  const moduleUrl = new URL('../lib/progress.mjs', import.meta.url).href;
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    (async () => {
      const { openProgress } = await import(workerData.moduleUrl);
      const profile = openProgress(workerData.path, workerData.course);
      try {
        const ready = new Int32Array(workerData.barrier);
        Atomics.add(ready, 0, 1);
        Atomics.notify(ready, 0);
        if (Atomics.wait(ready, 0, 1, 5000) === 'timed-out') throw new Error('Second writer did not start');
        parentPort.postMessage(profile.recordTransferAttempt(workerData.input, new Date(workerData.now)));
      } finally {
        profile.close();
      }
    })().catch(error => { throw error; });
  `, { eval: true, workerData: { moduleUrl, path, course, input, now: now.toISOString(), barrier } });
  return new Promise((resolve, reject) => {
    let result;
    worker.once('message', response => { result = response; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code === 0 && typeof result === 'boolean') resolve(result);
      else reject(new Error(`У процесса записи отсутствует результат (${code}).`));
    });
  });
}

test('перенос открывается ровно через 72 часа первого полного решения и возвращает статусы трёх сцен', t => {
  const path = join(workspace(t), 'progress.sqlite');
  using profile = open(path);
  using db = new DatabaseSync(path);
  const seed = db.prepare(`INSERT INTO attempts (request_id, exercise_id, mode, correct, created_at, content_version, scope_id)
    VALUES (?, ?, ?, ?, ?, 'test-v1', NULL)`);
  seed.run('one', 'first-one', 'lesson', 1, at(0).toISOString());
  seed.run('wrong', 'first-two', 'lesson', 0, at(1).toISOString());
  seed.run('diagnostic', 'first-two', 'diagnostic', 1, at(1).toISOString());
  assert.deepEqual(profile.transferStatus(contentVersion, mapping, at(73)),
    mapping.map(entry => ({ ...entry, status: 'locked', dueAt: null })));
  seed.run('two', 'first-two', 'review', 1, at(2).toISOString());
  seed.run('late-repeat', 'first-two', 'lesson', 1, at(70).toISOString());
  seed.run('backdated-repeat', 'first-two', 'lesson', 1, at(-2).toISOString());
  seed.run('cafe-one', 'cafe-one', 'lesson', 1, at(39).toISOString());
  seed.run('cafe-two', 'cafe-two', 'lesson', 1, at(40).toISOString());
  seed.run('meeting-one', 'meeting-one', 'lesson', 1, at(20).toISOString());

  const introDue = '2026-03-11T04:15:00.000Z';
  assert.equal(at(74).toISOString(), introDue);
  assert.deepEqual(profile.transferStatus(contentVersion, mapping, at(74, -1)), [
    { ...mapping[0], status: 'locked', dueAt: null },
    { ...mapping[1], status: 'waiting', dueAt: introDue },
    { ...mapping[2], status: 'waiting', dueAt: at(112).toISOString() },
  ]);
  const input = {
    ...mapping[1], requestId: requestId(1), contentVersion, answer: 'закрытый ответ', correct: false,
  };
  assert.equal(profile.recordTransferAttempt(input, at(74, -1)), false);
  assert.equal(Object.hasOwn(profile.exportHistory(), 'transfers'), false);
  assert.equal(profile.transferStatus(contentVersion, mapping, at(74))[1].status, 'due');
  assert.equal(profile.recordTransferAttempt(input, at(74)), true);
  assert.equal(profile.transferStatus(contentVersion, mapping, at(74))[1].status, 'due');
  seed.run('meeting-two', 'meeting-two', 'lesson', 1, at(21).toISOString());
  assert.deepEqual(profile.transferStatus(contentVersion, mapping, at(113)).map(({ status }) => status), ['due', 'due', 'due']);
  assert.deepEqual(profile.exportHistory().transfers.attempts, [{
    sequence: 1, id: input.requestId, lessonId: input.lessonId, exerciseId: input.exerciseId,
    contentVersion, correct: false, createdAt: introDue,
  }]);
  assert.doesNotMatch(JSON.stringify(profile.exportHistory()), /закрытый ответ/u);
});

test('при завершении переноса два соединения принимают только точный повтор и изолируют версии и профили', async t => {
  const directory = workspace(t);
  const path = join(directory, 'progress.sqlite');
  using primary = open(path);
  using peer = open(path);
  using other = open(join(directory, 'other.sqlite'));
  const { lessonId, exerciseId } = mapping[1];
  const input = { lessonId, exerciseId, requestId: requestId(2), contentVersion, answer: 'ですか', correct: true };
  assert.equal(primary.record({ requestId: 'recent-one', exerciseId: 'first-one', mode: 'lesson', correct: true }), true);
  assert.equal(primary.record({ requestId: 'recent-two', exerciseId: 'first-two', mode: 'lesson', correct: true }), true);
  const now = new Date();
  const [{ status, dueAt }] = peer.transferStatus(contentVersion, [mapping[1]], now);
  assert.equal(status, 'waiting');
  const due = new Date(dueAt);
  assert.equal(peer.recordTransferAttempt(input, now), false);
  assert.equal(other.recordTransferAttempt(input, due), false);
  assert.equal(other.transferStatus(contentVersion, [mapping[1]], due)[0].status, 'locked');
  for (const invalid of [{ requestId: 'invalid' }, { lessonId: 'unknown-lesson' }, { answer: ' ' }, { correct: 1 }]) {
    assert.equal(primary.recordTransferAttempt({ ...input, ...invalid }, due), false);
  }

  const baseline = primary.exportHistory();
  const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  const replay = await Promise.all([attemptInWorker(path, input, due, barrier), attemptInWorker(path, input, due, barrier)]);
  assert.deepEqual(replay, [true, true]);
  assert.equal(peer.recordTransferAttempt(input, new Date(due.getTime() + hour)), true);
  assert.equal(peer.recordTransferAttempt({ ...input, answer: 'ですか ' }, due), false);
  assert.equal(peer.recordTransferAttempt({ ...input, lessonId: 'cafe' }, due), false);
  assert.equal(peer.recordTransferAttempt({ ...input, requestId: requestId(3), correct: false }, due), false);
  assert.deepEqual(peer.transferStatus(contentVersion, [mapping[1]], due),
    [{ lessonId, exerciseId, status: 'complete', dueAt }]);
  assert.deepEqual(peer.transferStatus('transfers-v2', [mapping[1]], due),
    [{ lessonId, exerciseId, status: 'due', dueAt }]);
  const { transfers, ...unrelatedHistory } = primary.exportHistory();
  assert.deepEqual(unrelatedHistory, baseline);
  assert.equal(transfers.attempts.length, 1);
  using reopened = open(path);
  assert.equal(reopened.transferStatus(contentVersion, [mapping[1]], due)[0].status, 'complete');
  assert.deepEqual(reopened.exportHistory().transfers, transfers);
});

test('миграция v13 сохраняет учебный вход, основы, базовую историю и расписание, после чего перенос пишется отдельно', t => {
  const path = join(workspace(t), 'progress.sqlite');
  let before;
  {
    using profile = open(path);
    profile.setLearningEntry({ path: 'returning', previousLevel: 'N5' });
    assert.equal(profile.recordFoundationAttempt({ requestId: requestId(1), exerciseId: 'kana-a',
      contentVersion: 'foundations-v1', answer: 'あ', correct: true }), true);
    assert.equal(profile.record({ requestId: 'old-one', exerciseId: 'first-one', mode: 'lesson', correct: true }), true);
    assert.equal(profile.record({ requestId: 'old-two', exerciseId: 'first-two', mode: 'lesson', correct: true }), true);
    const now = new Date(Date.now() + 60_000);
    const { id: cardId, contentVersion: cardVersion, revision } = profile.listCards(now).cards[0];
    assert.ok(profile.reviewCard({ requestId: 'card-review', cardId, contentVersion: cardVersion, revision, rating: 'good' }, now));
    before = profile.exportHistory();
  }
  {
    using v13 = new DatabaseSync(path);
    v13.exec(`
      DROP TABLE sensei_listening_preferences;
      DROP TABLE sensei_preferences;
      DROP TABLE sensei_conversation_hints;
      DROP TABLE sensei_conversation_practice_attempts;
      DROP TABLE sensei_conversation_attempts;
      DROP TABLE sensei_conversation_sessions;
      DROP TABLE sensei_cafe_attempts;
      DROP TABLE recovery_practice_attempts;
      DROP TABLE recovery_events;
      DROP TABLE lesson_route_events;
      DROP TABLE lesson_route_preferences;
      DROP TABLE transfer_attempts;
      ALTER TABLE attempts DROP COLUMN active_answer_ms;
      PRAGMA user_version = 13;
    `);
  }
  using migrated = open(path);
  using db = new DatabaseSync(path);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
  assert.deepEqual(migrated.exportHistory(), before);
  const now = new Date(Date.now() + 73 * hour);
  const input = { ...mapping[1], requestId: requestId(2), contentVersion, answer: 'ですか', correct: true };
  db.exec(`CREATE TRIGGER reject_transfer BEFORE INSERT ON transfer_attempts
    BEGIN SELECT RAISE(ABORT, 'synthetic attempt error'); END;`);
  assert.throws(() => migrated.recordTransferAttempt(input, now), /synthetic attempt error/u);
  assert.deepEqual(migrated.exportHistory(), before);
  db.exec('DROP TRIGGER reject_transfer');
  assert.equal(migrated.recordTransferAttempt(input, now), true);
  assert.equal(migrated.transferStatus(contentVersion, [mapping[1]], now)[0].status, 'complete');
  const { transfers, ...unrelatedHistory } = migrated.exportHistory();
  assert.deepEqual(unrelatedHistory, before);
  assert.equal(transfers.attempts[0].id, input.requestId);
});
