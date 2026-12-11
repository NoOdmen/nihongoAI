import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { loadCourse } from '../lib/course.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { openProgress } from '../lib/progress.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';
import { senseiRepairVersion } from '../lib/sensei-repair.mjs';
import { openSenseiRepairProgress } from '../lib/sensei-repair-progress.mjs';

const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
const lessonIds = new Map(course.lessons.flatMap(lesson => lesson.exercises.map(({ id }) => [id, lesson.id])));
const original = 'introductions-topic';
const otherExercise = 'introductions-affirmative';
const base = Date.parse('2026-03-07T21:15:00-05:00');
const at = (hours, milliseconds = 0) => new Date(base + hours * 3600000 + milliseconds);
const checkId = (exerciseId, correctionId) => `sensei-repair-${exerciseId}-${correctionId}`;

function addAttempt(database) {
  const insert = database.prepare(`INSERT INTO attempts
    (request_id, exercise_id, mode, correct, created_at, content_version, scope_id) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  return ({ exerciseId = original, mode = 'lesson', correct = false, now = at(0), version = course.version,
    lessonId = lessonIds.get(exerciseId) } = {}) => {
    const requestId = randomUUID();
    insert.run(requestId, exerciseId, mode, Number(correct), now.toISOString(), version, lessonId ?? null);
    return requestId;
  };
}

async function submitInParallel(file, deliveries, now) {
  const moduleUrl = new URL('../lib/sensei-repair-progress.mjs', import.meta.url).href;
  const gate = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  const source = `
    const { parentPort, workerData } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    const { file, gate, moduleUrl, input, now, courseVersion, lessonIds } = workerData;
    import(moduleUrl).then(({ openSenseiRepairProgress }) => {
      const database = new DatabaseSync(file, { timeout: 5000 });
      try {
        const repair = openSenseiRepairProgress(database, courseVersion, lessonIds);
        parentPort.postMessage('ready');
        Atomics.wait(gate, 0, 0, 10000);
        parentPort.postMessage(repair.submit(input, now));
      } finally {
        database.close();
      }
    });
  `;
  const workers = deliveries.map(input => new Worker(source, { eval: true,
    workerData: { file, gate, moduleUrl, input, now, courseVersion: course.version, lessonIds } }));
  try {
    await Promise.all(workers.map(worker => once(worker, 'message')));
    const results = workers.map(worker => once(worker, 'message'));
    Atomics.store(gate, 0, 1);
    Atomics.notify(gate, 0);
    return (await Promise.all(results)).map(([result]) => result);
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
  }
}

test('первая корректировка после ошибки задаёт ровно 72 часа и не сдвигается до переноса', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const repair = openSenseiRepairProgress(database, course.version, lessonIds);
  const add = addAttempt(database);
  add({ mode: 'diagnostic' });
  add({ mode: 'review', correct: true, now: at(1) });
  add({ version: 'unknown-v1', now: at(2) });
  add({ version: 'unknown-v1', mode: 'review', correct: true, now: at(3) });
  add({ now: at(4) });
  add({ mode: 'lesson', correct: true, now: at(5) });
  add({ mode: 'review', correct: true, now: at(6) });
  add({ exerciseId: 'diagnostic-introductions', now: at(7) });
  add({ exerciseId: 'diagnostic-introductions', mode: 'review', correct: true, now: at(8) });
  assert.deepEqual(repair.schedule([original, 'diagnostic-introductions', 'missing'], at(10)), []);
  add({ mode: 'review', now: at(9), lessonId: null });
  const correction = add({ mode: 'review', correct: true, now: at(10), lessonId: null });
  const exerciseId = checkId(original, correction);
  add({ now: at(12) });
  add({ mode: 'review', correct: true, now: at(13) });
  const dueAt = at(82).toISOString();
  const check = { originalExerciseId: original, exerciseId, dueAt, status: 'waiting' };
  assert.deepEqual(repair.schedule([original, original, 'missing'], at(82, -1)), [check]);
  assert.deepEqual(repair.schedule([original], at(82)), [{ ...check, status: 'due' }]);
  assert.deepEqual(repair.schedule(original, at(82)), []);
  assert.deepEqual(repair.schedule([original], new Date(NaN)), []);
  const input = { originalExerciseId: original, exerciseId, requestId: randomUUID(), correct: false, answer: '私の返事' };
  assert.equal(repair.submit(input, at(82, -1)), false);
  assert.equal(repair.submit({ ...input, originalExerciseId: otherExercise }, at(82)), false);
  assert.equal(repair.submit({ ...input, exerciseId: checkId(original, randomUUID()) }, at(82)), false);
  assert.equal(repair.submit({ ...input, requestId: 'legacy-id' }, at(82)), false);
  assert.equal(repair.submit({ ...input, answer: 'x'.repeat(241) }, at(82)), false);
  assert.equal(repair.submit(input, at(82)), true);
  assert.equal(repair.submit(input, at(82)), true);
  assert.equal(repair.submit({ ...input, correct: true }, at(82)), false);
  assert.deepEqual(repair.schedule([original], at(82)), [{ ...check, status: 'due' }]);

  const pass = { ...input, requestId: randomUUID(), correct: true };
  assert.equal(repair.submit(pass, at(83)), true);
  assert.equal(repair.submit(pass, at(84)), true);
  assert.equal(repair.submit({ ...pass, requestId: randomUUID() }, at(84)), false);
  assert.equal(repair.submit({ ...pass, answer: '違う答え' }, at(84)), false);
  assert.deepEqual(repair.schedule([original], at(84)), [{ ...check, status: 'complete' }]);
  add({ now: at(83, -1) });
  add({ mode: 'review', correct: true, now: at(83) });
  assert.deepEqual(repair.schedule([original], at(85)), [{ ...check, status: 'complete' }]);

  add({ now: at(83, 1) });
  const next = add({ mode: 'review', correct: true, now: at(84) });
  assert.deepEqual(repair.schedule([original], at(85)), [{ originalExerciseId: original,
    exerciseId: checkId(original, next), status: 'waiting', dueAt: at(156).toISOString() }]);
  assert.equal(repair.submit(pass, at(85)), true);
  assert.equal(repair.submit({ ...pass, requestId: randomUUID() }, at(156)), false);
});

test('обычное повторение планирует все девять упражнений только своего профиля', () => {
  const profile = openProgress(':memory:', course);
  const other = openProgress(':memory:', course);
  try {
    assert.equal(lessonIds.size, 9);
    for (const exerciseId of lessonIds.keys()) {
      assert.equal(profile.record({ requestId: randomUUID(), exerciseId, mode: 'lesson', correct: false }), true);
      assert.equal(profile.record({ requestId: randomUUID(), exerciseId, mode: 'review', correct: true }), true);
    }
    const now = new Date(Date.now() + 72 * 3600000);
    const ids = [...lessonIds.keys()];
    const queue = profile.senseiRepairProgress.schedule(ids, now);
    assert.deepEqual(queue.map(item => item.originalExerciseId), ids);
    assert.ok(queue.every(item => item.status === 'due'));
    assert.deepEqual(other.senseiRepairProgress.schedule(ids, now), []);
    assert.equal(other.senseiRepairProgress.submit({ ...queue[0], requestId: randomUUID(), correct: true, answer: 'はい' }, now), false);
    assert.equal(Object.hasOwn(profile.exportHistory(), 'transfers'), false);
  } finally {
    profile.close();
    other.close();
  }
});

test('зачёт атомарен при двух соединениях, а его квитанция и история переживают резерв', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-repair-'));
  const source = join(workspace, 'source');
  const file = join(source, progressFilename);
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  try {
    await mkdir(source);
    const profile = openProgress(file, course);
    let winning;
    let before;
    let saved;
    try {
      using database = new DatabaseSync(file);
      const add = addAttempt(database);
      add();
      const correction = add({ mode: 'review', correct: true, now: at(1) });
      const exerciseId = checkId(original, correction);
      database.prepare(`INSERT INTO transfer_attempts
        (request_id, lesson_id, exercise_id, content_version, answer, correct, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)`)
        .run(randomUUID(), lessonIds.get(original), exerciseId, 'another-v1', '前の答え', at(72).toISOString());
      // Reopening first projects the classic attempts inserted directly by this fixture.
      openProgress(file, course).close();
      before = profile.exportHistory();
      assert.equal(profile.senseiRepairProgress.schedule([original], at(73))[0].status, 'due');
      const input = { originalExerciseId: original, exerciseId, requestId: randomUUID(), answer: '合成テスト用', correct: true };
      const rival = { ...input, requestId: randomUUID() };
      const results = await submitInParallel(file, [input, rival], at(73));
      assert.deepEqual(results.filter(Boolean), [true]);
      winning = results[0] ? input : rival;
      assert.deepEqual(await submitInParallel(file, [winning, winning], at(75)), [true, true]);
      saved = profile.exportHistory();
      assert.deepEqual(saved.attempts, before.attempts);
      assert.deepEqual(saved.memory, before.memory);
      assert.deepEqual(saved.preferences, before.preferences);
      assert.equal(saved.transfers.attempts.length, before.transfers.attempts.length + 1);
      assert.deepEqual(saved.transfers.attempts.at(-1), { sequence: 2, id: winning.requestId,
        lessonId: lessonIds.get(original), exerciseId, contentVersion: senseiRepairVersion, correct: true,
        createdAt: at(73).toISOString() });
      assert.equal(JSON.stringify(saved).includes(winning.answer), false);
      await backupProfile(source, snapshot);
    } finally {
      profile.close();
    }
    await restoreProfile(snapshot, restored);
    for (const directory of [source, restored]) {
      const path = join(directory, progressFilename);
      using database = new DatabaseSync(path, { readOnly: true });
      assert.equal(database.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
      const reloaded = openProgress(path, course);
      try {
        assert.deepEqual(reloaded.exportHistory(), saved);
        assert.equal(reloaded.senseiRepairProgress.schedule([original], at(75))[0].status, 'complete');
        assert.equal(reloaded.senseiRepairProgress.submit(winning, at(75)), true);
        assert.equal(reloaded.senseiRepairProgress.submit({ ...winning, requestId: randomUUID() }, at(75)), false);
      } finally {
        reloaded.close();
      }
    }
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
