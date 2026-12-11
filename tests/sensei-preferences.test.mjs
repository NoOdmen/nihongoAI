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
import { openSenseiListeningPreferences, openSenseiPreferences } from '../lib/sensei-preferences.mjs';

const defaults = { focus: 'lesson', scene: 'any', revision: 0, updatedAt: null };
const listeningDefaults = { showJapanese: false, showRussian: false,
  rates: { choice: 1, dictation: 1, comprehension: 1, retell: 1 }, revision: 0, updatedAt: null };
const now = new Date('2026-12-11T12:00:00.000Z');
const later = new Date('2026-12-11T13:00:00.000Z');

async function updateInParallel(file, deliveries, openStore = 'openSenseiPreferences') {
  const moduleUrl = new URL('../lib/sensei-preferences.mjs', import.meta.url).href;
  const gate = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  const source = `
    const { parentPort, workerData } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    const { file, gate, moduleUrl, openStore, input, now } = workerData;
    import(moduleUrl).then(stores => {
      const database = new DatabaseSync(file, { timeout: 5000 });
      try {
        const preferences = stores[openStore](database);
        parentPort.postMessage('ready');
        Atomics.wait(gate, 0, 0, 10000);
        parentPort.postMessage(preferences.update(input, now));
      } finally {
        database.close();
      }
    });
  `;
  const workers = deliveries.map(input => new Worker(source, {
    eval: true, workerData: { file, gate, moduleUrl, openStore, input, now },
  }));
  try {
    await Promise.all(workers.map(worker => once(worker, 'message')));
    const receipts = workers.map(worker => once(worker, 'message'));
    Atomics.store(gate, 0, 1);
    Atomics.notify(gate, 0);
    return (await Promise.all(receipts)).map(([receipt]) => receipt);
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
  }
}

test('настройки проверяются по списку и сохраняются целиком с одной ревизией', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const preferences = openSenseiPreferences(database);
  assert.deepEqual(preferences.get(), defaults);
  assert.deepEqual(preferences.update(defaults, now), { status: 'saved', preferences: defaults });
  assert.equal(database.prepare('SELECT count(*) AS total FROM sensei_preferences').get().total, 0);
  for (const changes of [{ focus: 'focus' }, { focus: 'Lesson' }, { scene: 'local' }, { revision: -1 }, { revision: 1.5 },
    { revision: '0' }, { revision: Number.MAX_SAFE_INTEGER + 1 }, { revision: null }]) {
    assert.deepEqual(preferences.update({ ...defaults, ...changes }, now), { status: 'invalid' });
  }
  assert.deepEqual(preferences.update(null, now), { status: 'invalid' });
  assert.deepEqual(preferences.update(defaults, new Date(NaN)), { status: 'invalid' });
  assert.deepEqual(preferences.get(), defaults);

  const input = { focus: 'conversation', scene: 'cafe', revision: 0, note: 'лишнее поле' };
  const saved = { focus: 'conversation', scene: 'cafe', revision: 1, updatedAt: now.toISOString() };
  assert.deepEqual(preferences.update(input, now), { status: 'saved', preferences: saved });
  assert.deepEqual(preferences.update(input, later), { status: 'saved', preferences: saved });
  assert.deepEqual(preferences.update(saved, later), { status: 'saved', preferences: saved });
  assert.deepEqual(preferences.update({ ...input, scene: 'meeting' }, later), { status: 'conflict', preferences: saved });
  assert.deepEqual(preferences.update({ ...input, revision: 9 }, later), { status: 'conflict', preferences: saved });
  const reset = { ...defaults, revision: 2, updatedAt: later.toISOString() };
  assert.deepEqual(preferences.update({ ...defaults, revision: 1 }, later), { status: 'saved', preferences: reset });
  assert.deepEqual(preferences.update(input, later), { status: 'conflict', preferences: reset });
  assert.deepEqual(preferences.update(defaults, later), { status: 'conflict', preferences: reset });

  for (const [index, focus] of ['assessment', 'listening', 'pronunciation', 'review'].entries()) {
    const revision = index + 2;
    assert.deepEqual(preferences.update({ focus, scene: 'meeting', revision }, now), { status: 'saved',
      preferences: { focus, scene: 'meeting', revision: revision + 1, updatedAt: now.toISOString() } });
  }
});

test('два соединения не затирают изменения и точный повтор не добавляет ревизию', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-preferences-race-'));
  const file = join(workspace, progressFilename);
  try {
    using database = new DatabaseSync(file);
    migrateProgress(database);
    const preferences = openSenseiPreferences(database);
    const first = { focus: 'listening', scene: 'cafe', revision: 0 };
    const second = { focus: 'assessment', scene: 'meeting', revision: 0 };
    const receipts = await updateInParallel(file, [first, second]);
    assert.deepEqual(receipts.map(item => item.status).sort(), ['conflict', 'saved']);
    const winning = receipts.find(receipt => receipt.status === 'saved').preferences;
    assert.ok([first, second].some(({ focus, scene }) => winning.focus === focus && winning.scene === scene));
    assert.deepEqual(receipts[0].preferences, winning);
    assert.deepEqual(receipts[1].preferences, winning);
    const next = { focus: 'review', scene: 'any', revision: 1 };
    const replay = await updateInParallel(file, [next, next]);
    assert.deepEqual(replay, Array(2).fill({ status: 'saved',
      preferences: { ...next, revision: 2, updatedAt: now.toISOString() } }));
    assert.deepEqual(preferences.get(), replay[0].preferences);
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('изменение настроек после миграции v23 переживает резерв и не меняет историю и FSRS', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-preferences-'));
  const source = join(workspace, 'source');
  const file = join(source, progressFilename);
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
  try {
    await mkdir(source);
    const previous = openProgress(file, course);
    let unchanged;
    try {
      assert.equal(previous.record({ requestId: randomUUID(), exerciseId: 'introductions-topic',
        mode: 'lesson', correct: true }), true);
      unchanged = previous.exportHistory();
      assert.equal(unchanged.memory.cards.length, 1);
      assert.equal(Object.hasOwn(unchanged, 'senseiPreferences'), false);
    } finally {
      previous.close();
    }
    {
      using database = new DatabaseSync(file);
      database.exec(`
        ALTER TABLE sensei_cafe_attempts DROP COLUMN criteria_json;
        ALTER TABLE sensei_cafe_attempts DROP COLUMN needs_review;
        DROP TABLE sensei_listening_preferences;
        DROP TABLE sensei_preferences;
        ALTER TABLE attempts DROP COLUMN active_answer_ms;
        PRAGMA user_version = 23;
      `);
    }
    let saved;
    const migrated = openProgress(file, course);
    try {
      assert.deepEqual(migrated.senseiPreferences.get(), defaults);
      assert.deepEqual(migrated.exportHistory(), unchanged);
      saved = migrated.senseiPreferences.update({ focus: 'pronunciation', scene: 'meeting', revision: 0 }, now).preferences;
      assert.deepEqual(migrated.exportHistory(), { ...unchanged, senseiPreferences: saved });
      await backupProfile(source, snapshot);
    } finally {
      migrated.close();
    }
    await restoreProfile(snapshot, restored);
    for (const directory of [source, restored]) {
      const path = join(directory, progressFilename);
      using database = new DatabaseSync(path, { readOnly: true });
      assert.equal(database.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
      const reloaded = openProgress(path, course);
      try {
        assert.deepEqual(reloaded.senseiPreferences.get(), saved);
        const reset = reloaded.senseiPreferences.update({ ...defaults, revision: 1 }, later);
        assert.deepEqual(reset, { status: 'saved', preferences: { ...defaults, revision: 2, updatedAt: later.toISOString() } });
        assert.deepEqual(reloaded.exportHistory(), { ...unchanged, senseiPreferences: reset.preferences });
      } finally {
        reloaded.close();
      }
    }
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('настройки аудирования принимают два независимых переключателя и четыре допустимых темпа', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const listening = openSenseiListeningPreferences(database);
  assert.deepEqual(listening.get(), listeningDefaults);
  assert.deepEqual(listening.update(listeningDefaults, now), { status: 'saved', preferences: listeningDefaults });
  assert.equal(database.prepare('SELECT count(*) AS total FROM sensei_listening_preferences').get().total, 0);
  for (const change of [{ showJapanese: 'true' }, { showRussian: 1 }, { revision: NaN }, { rates: null },
    { rates: { ...listeningDefaults.rates, extra: 1 } }, { rates: { ...listeningDefaults.rates, choice: 1.15 } },
    { rates: { choice: 1, dictation: 1, retell: 1, other: 1 } }, { rates: [1, 1, 1, 1] }]) {
    assert.deepEqual(listening.update({ ...listeningDefaults, ...change }, now), { status: 'invalid' });
  }
  const changed = { ...listeningDefaults, showJapanese: true, rates: { choice: 0.8, dictation: 1, comprehension: 0.8, retell: 1 } };
  const receipt = { status: 'saved', preferences: { ...changed, revision: 1, updatedAt: now.toISOString() } };
  assert.deepEqual(listening.update(changed, now), receipt);
  assert.deepEqual(listening.update(changed, later), receipt);
  assert.deepEqual(listening.update({ ...changed, showRussian: true }, later), { status: 'conflict', preferences: receipt.preferences });
  assert.deepEqual(openSenseiPreferences(database).get(), defaults);
  assert.deepEqual(listening.get(), receipt.preferences);
});

test('миграция v26 и резерв сохраняют настройки аудирования независимо от Sensei и истории', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-listening-preferences-'));
  const source = join(workspace, 'source');
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
  const file = join(source, progressFilename);
  try {
    await mkdir(source);
    const original = openProgress(file, course);
    let unchanged;
    try {
      original.senseiPreferences.update({ focus: 'listening', scene: 'meeting', revision: 0 }, now);
      original.senseiCafeProgress.record({ requestId: randomUUID(), sceneId: 'sensei-retell-01',
        contentVersion: 'sensei-retell-v1', answer: 'Пробный пересказ', correct: null, criteria: ['matched', 'review'] }, now);
      unchanged = original.exportHistory();
      assert.equal(Object.hasOwn(unchanged, 'senseiListeningPreferences'), false);
    } finally { original.close(); }
    {
      using database = new DatabaseSync(file);
      database.exec(`
        DROP TABLE sensei_listening_preferences;
        ALTER TABLE attempts DROP COLUMN active_answer_ms;
        PRAGMA user_version = 26;
      `);
    }

    const upgraded = openProgress(file, course);
    let expected;
    try {
      assert.deepEqual(upgraded.exportHistory(), unchanged);
      const deliveries = [{ ...listeningDefaults, showJapanese: true }, { ...listeningDefaults, showRussian: true }];
      const receipts = await updateInParallel(file, deliveries, 'openSenseiListeningPreferences');
      assert.deepEqual(receipts.map(receipt => receipt.status).sort(), ['conflict', 'saved']);
      assert.deepEqual(receipts[0].preferences, receipts[1].preferences);
      const next = { ...receipts[0].preferences, rates: { choice: 0.8, dictation: 1, comprehension: 1, retell: 0.8 } };
      const saved = upgraded.senseiListeningPreferences.update(next, later);
      assert.equal(saved.preferences.revision, 2);
      expected = { ...unchanged, senseiListeningPreferences: saved.preferences };
      assert.deepEqual(upgraded.exportHistory(), expected);
      await backupProfile(source, snapshot);
    } finally { upgraded.close(); }
    await restoreProfile(snapshot, restored);
    const recovered = openProgress(join(restored, progressFilename), course);
    try {
      assert.deepEqual(recovered.exportHistory(), expected);
      assert.deepEqual(recovered.senseiListeningPreferences.get(), expected.senseiListeningPreferences);
    } finally { recovered.close(); }
  } finally { await rm(workspace, { recursive: true, force: true, maxRetries: 3 }); }
});
