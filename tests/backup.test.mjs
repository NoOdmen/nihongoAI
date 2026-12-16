import { entryGuard, planChange } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs, { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { backupProfile, restoreProfile, transferLocalProfile } from '../lib/backup.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { loadCourse } from '../lib/course.mjs';
import { openProgress } from '../lib/progress.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { openRecoveryPracticeProgress } from '../lib/recovery-practice-progress.mjs';
import { openRecoveryTransferProgress } from '../lib/recovery-transfer-progress.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

const root = resolve(import.meta.dirname, '..');
const checksumFilename = progressFilename + '.sha256';

function mockFilesystem(t, name, implementation) {
  const mocked = t.mock.method(fs, name, implementation);
  syncBuiltinESMExports();
  return () => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  };
}

async function seedBundle(profile) {
  await mkdir(profile);
  using database = new DatabaseSync(join(profile, progressFilename));
  migrateProgress(database);
  database.exec('PRAGMA journal_mode = WAL');
  openKnowledgeStore(join(profile, 'knowledge.sqlite')).close();
}

async function assertCannotLaunch(directory) {
  await assert.rejects(async () => {
    const server = await launch(root, directory);
    await server.stop();
  }, /Публикация копии профиля не завершена/u);
}

function runProgress(profileDir, args, appDir = root) {
  const result = spawnSync(process.execPath, [join(appDir, 'scripts', 'progress.mjs'), ...args], {
    env: { SystemRoot: process.env.SystemRoot, NIHONGO_DATA_DIR: profileDir },
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return result;
}

function readAttempts(directory, version = progressSchemaVersion) {
  const database = new DatabaseSync(join(directory, progressFilename), { readOnly: true });
  try {
    assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(database.prepare('PRAGMA user_version').get().user_version, version);
    return database.prepare('SELECT * FROM attempts ORDER BY sequence').all();
  } finally {
    database.close();
  }
}

async function submit(url, exerciseId, mode, answer) {
  const attempt = await bindAttempt(url, { requestId: randomUUID(), exerciseId, mode, answer });
  const response = await fetch(url + '/api/attempts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(attempt),
  });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  return result.state;
}

async function readState(url) {
  const response = await fetch(url + '/api/session');
  assert.equal(response.status, 200);
  return (await response.json()).state;
}

test('онлайн-копия сохраняет маршрут, начальные задания, перенос навыка и FSRS в чистой сборке', async context => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-backup-'));
  const source = join(workspace, 'source');
  const snapshot = join(workspace, 'backups', 'snapshot');
  const restored = join(workspace, 'restored');
  const build = join(workspace, 'release');
  let server;
  let restoredServer;
  try {
    execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build]);
    server = await launch(root, source);
    const { profileId } = await (await fetch(server.url + '/api/session')).json();
    assert.ok(profileId);
    const learningEntry = { path: 'returning', previousLevel: 'N4' };
    const entry = await fetch(server.url + '/api/learning-entry', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...await entryGuard(server), profileId, ...learningEntry }),
    });
    assert.equal(entry.status, 200);
    assert.deepEqual(await entry.json(), { profileId, learningEntry });
    const foundationVersion = 'foundations-v1';
    const foundationExerciseId = 'hiragana-letter-a';
    const foundationAttempts = [];
    for (const [answer, correct] of [['い', false], ['あ', true]]) {
      const requestId = randomUUID();
      const { attemptContext, attemptRevisions } = await (await fetch(server.url + '/api/foundations')).json();
      const response = await fetch(server.url + '/api/foundations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId, attemptContext, attemptRevision: attemptRevisions[foundationExerciseId] ?? 0, version: foundationVersion, exerciseId: foundationExerciseId, answer, requestId }),
      });
      assert.equal(response.status, 200);
      const { result, solvedIds } = await response.json();
      assert.equal(result.correct, correct);
      assert.deepEqual(solvedIds, correct ? [foundationExerciseId] : []);
      foundationAttempts.push({ id: requestId, exerciseId: foundationExerciseId, contentVersion: foundationVersion, correct });
    }
    const preference = await fetch(server.url + '/api/study-plan', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(await planChange(server, 20)),
    });
    assert.equal(preference.status, 200);
    assert.equal((await preference.json()).minutes, 20);
    const tutorRequest = { requestId: randomUUID(), exerciseId: 'introductions-topic', intent: 'hint' };
    const askTutor = (url, request) => fetch(url + '/api/tutor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    const hint = await askTutor(server.url, tutorRequest);
    assert.equal(hint.status, 200);
    const savedHint = await hint.json();
    await submit(server.url, 'diagnostic-introductions', 'diagnostic', 'は・です');
    await submit(server.url, 'introductions-topic', 'lesson', 'は');
    await submit(server.url, 'introductions-affirmative', 'lesson', '大学生です');
    await submit(server.url, 'introductions-question', 'lesson', 'ですか');
    const before = await submit(server.url, 'cafe-order-object', 'lesson', 'に');
    assert.deepEqual(before.completed, ['introductions']);
    assert.deepEqual(before.pending, ['cafe-order-object']);
    assert.deepEqual(before.diagnostics, { 'diagnostic-introductions': true });
    const transfer = { requestId: randomUUID(), lessonId: 'introductions', exerciseId: 'transfer-introductions-job',
      contentVersion: 'transfers-v1', answer: 'ですか', correct: true };
    const transferTime = new Date(Date.now() + 73 * 3_600_000);
    const course = loadCourse(join(root, 'public', 'course.json'));
    const activeProfile = openProgress(join(source, progressFilename), course);
    try {
      assert.equal(activeProfile.recordTransferAttempt(transfer, transferTime), true);
    } finally {
      activeProfile.close();
    }
    const attempts = readAttempts(source);
    const currentCards = await (await fetch(server.url + '/api/cards')).json();
    const firstCard = currentCards.cards.find(card => card.id === 'card-introductions-topic');
    const reviewed = await fetch(server.url + '/api/cards/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: randomUUID(), cardId: firstCard.id, revision: firstCard.revision,
        profileId: currentCards.profileId, attemptContext: currentCards.attemptContext,
        contentVersion: firstCard.contentVersion, rating: 'good',
      }),
    });
    assert.equal(reviewed.status, 200);
    const rated = await reviewed.json();
    const corrected = await fetch(server.url + '/api/cards/correct', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: randomUUID(), cardId: firstCard.id, revision: rated.card.revision,
        profileId: currentCards.profileId, attemptContext: currentCards.attemptContext,
        contentVersion: firstCard.contentVersion, reviewRequestId: rated.card.lastReview.requestId, rating: 'easy',
      }),
    });
    assert.equal(corrected.status, 200);
    const scheduled = await corrected.json();
    const exported = await (await fetch(server.url + '/api/progress/export')).json();
    assert.equal(exported.memory.reviews.length, 1);
    assert.equal(exported.memory.corrections[0].previous_rating, 'good');
    assert.equal(exported.memory.corrections[0].rating, 'easy');
    assert.deepEqual(exported.preferences.learningEntry, learningEntry);
    assert.deepEqual(exported.foundations.attempts.map(({ sequence, createdAt, ...attempt }) => attempt),
      foundationAttempts);
    assert.deepEqual(exported.transfers.attempts.map(({ sequence, createdAt, ...attempt }) => attempt), [{
      id: transfer.requestId, lessonId: transfer.lessonId, exerciseId: transfer.exerciseId,
      contentVersion: transfer.contentVersion, correct: true,
    }]);
    assert.equal(attempts.length, 5);
    assert.ok((await readdir(source)).includes(progressFilename + '-wal'));
    const onlyMainFile = join(workspace, 'without-wal.sqlite');
    await copyFile(join(source, progressFilename), onlyMainFile);
    const withoutJournal = new DatabaseSync(onlyMainFile, { readOnly: true });
    try {
      assert.equal(withoutJournal.prepare('SELECT count(*) AS count FROM attempts').get().count, 0);
    } finally {
      withoutJournal.close();
    }

    const saved = runProgress(source, ['backup', snapshot], build);
    assert.equal(saved.status, 0, saved.stderr);
    assert.deepEqual((await readdir(snapshot)).sort(), [progressFilename, checksumFilename]);
    const snapshotBytes = await readFile(join(snapshot, progressFilename));
    const checksum = createHash('sha256').update(snapshotBytes).digest('hex') + '\n';
    const hashFile = join(snapshot, checksumFilename);
    assert.equal(await readFile(hashFile, 'utf8'), checksum);
    assert.deepEqual(readAttempts(snapshot), attempts);

    // Changing only the fingerprint must reject even a structurally valid SQLite snapshot.
    await writeFile(hashFile, '0'.repeat(64) + '\n');
    const mismatch = runProgress(source, ['restore', snapshot, restored], build);
    assert.equal(mismatch.status, 1);
    assert.match(mismatch.stderr, /SHA-256 резервной копии не совпадает/u);
    assert.ok(!(await readdir(workspace)).includes('restored'));
    await writeFile(hashFile, checksum);

    const changed = await submit(server.url, 'cafe-order-object', 'review', 'を');
    assert.deepEqual(changed.pending, []);
    assert.deepEqual(await readState(server.url), changed);
    assert.equal(readAttempts(source).length, 6);

    const restoreStarted = performance.now();
    const recovery = runProgress(source, ['restore', snapshot, restored], build);
    assert.equal(recovery.status, 0, recovery.stderr);
    const restoreTime = performance.now() - restoreStarted;
    assert.deepEqual(await readFile(join(restored, progressFilename)), snapshotBytes);
    assert.deepEqual(readAttempts(restored), attempts);
    const bytes = await readFile(join(restored, progressFilename));
    const duplicate = runProgress(source, ['restore', snapshot, restored]);
    assert.equal(duplicate.status, 1);
    assert.match(duplicate.stderr, /новый каталог/u);
    assert.deepEqual(await readFile(join(restored, progressFilename)), bytes);

    const serverStarted = performance.now();
    restoredServer = await launch(build, restored);
    const recoveredProfile = openProgress(join(restored, progressFilename), course);
    try {
      assert.equal(recoveredProfile.recordTransferAttempt(transfer, transferTime), true);
      assert.equal(recoveredProfile.recordTransferAttempt({ ...transfer, answer: 'です', correct: false }, transferTime), false);
    } finally {
      recoveredProfile.close();
    }
    assert.deepEqual(await readState(restoredServer.url), before);
    assert.deepEqual(await (await fetch(restoredServer.url + '/api/progress/export')).json(), exported);
    assert.deepEqual(await (await fetch(restoredServer.url + '/api/learning-entry')).json(), { profileId, learningEntry });
    assert.deepEqual((await (await fetch(restoredServer.url + '/api/foundations')).json()).solvedIds, [foundationExerciseId]);
    assert.deepEqual(await (await askTutor(restoredServer.url, tutorRequest)).json(), savedHint);
    assert.equal((await askTutor(restoredServer.url, { ...tutorRequest, intent: 'explain' })).status, 403);
    assert.equal((await (await fetch(restoredServer.url + '/api/study-plan')).json()).minutes, 20);
    assert.equal((await (await fetch(restoredServer.url + '/api/cards')).json()).summary.nextDueAt,
      scheduled.card.dueAt);
    context.diagnostic('Копирование в новый профиль: ' + Math.round(restoreTime) +
      ' мс. Запуск и проверка API: ' + Math.round(performance.now() - serverStarted) + ' мс.');
    await restoredServer.stop();
    restoredServer = await launch(build, restored);
    assert.deepEqual(await readState(restoredServer.url), before);
    assert.deepEqual((await (await fetch(restoredServer.url + '/api/session')).json()).learningEntry, learningEntry);
    assert.deepEqual(await readState(server.url), changed);
  } finally {
    if (server) await server.stop();
    if (restoredServer) await restoredServer.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('восстановление v11 сохраняет историю, а миграция оставляет учебный маршрут без выбора', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-entry-v11-'));
  const source = join(workspace, 'source');
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  try {
    await mkdir(source);
    const course = loadCourse(join(root, 'public', 'course.json'));
    const sourcePath = join(source, progressFilename);
    const profile = openProgress(sourcePath, course);
    let history;
    try {
      assert.equal(profile.record({ requestId: randomUUID(), exerciseId: 'diagnostic-introductions',
        mode: 'diagnostic', correct: true }), true);
      assert.equal(profile.record({ requestId: randomUUID(), exerciseId: 'introductions-topic',
        mode: 'lesson', correct: true }), true);
      history = profile.exportHistory();
      assert.equal(history.attempts.length, 2);
      assert.equal(history.memory.cards.length, 1);
    } finally {
      profile.close();
    }
    {
      using database = new DatabaseSync(sourcePath);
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
        DROP TABLE lesson_route_events;
        DROP TABLE lesson_route_preferences;
        DROP TABLE transfer_attempts;
        DROP TABLE foundation_attempts;
        DROP TABLE learning_entry;
        ALTER TABLE attempts DROP COLUMN active_answer_ms;
        PRAGMA user_version = 11;
      `);
    }
    const attempts = readAttempts(source, 11);
    const saved = runProgress(source, ['backup', snapshot]);
    assert.equal(saved.status, 0, saved.stderr);
    const recovery = runProgress(source, ['restore', snapshot, restored]);
    assert.equal(recovery.status, 0, recovery.stderr);
    assert.deepEqual(readAttempts(restored, 11), attempts);

    const restoredPath = join(restored, progressFilename);
    const migrated = openProgress(restoredPath, course);
    try {
      assert.equal(migrated.learningEntry(), null);
      assert.deepEqual(migrated.exportHistory(), history);
    } finally {
      migrated.close();
    }
    const migratedAttempts = readAttempts(restored);
    for (const row of migratedAttempts) {
      assert.equal(row.active_answer_ms, null);
      delete row.active_answer_ms;
    }
    assert.deepEqual(migratedAttempts, attempts);
    using database = new DatabaseSync(restoredPath, { readOnly: true });
    assert.equal(database.prepare('SELECT count(*) AS total FROM learning_entry').get().total, 0);
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Миграция с v47 и резерв сохраняют обычную историю и серверные минуты Sensei', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-backup-sensei-budget-'));
  t.after(() => rm(workspace, { recursive: true, force: true, maxRetries: 3 }));
  const profile = join(workspace, 'profile');
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  await mkdir(profile);
  const path = join(profile, progressFilename);
  const run = Date.now() + '-' + randomUUID();
  let sensei, practiceHistory;
  {
    using db = new DatabaseSync(path);
    migrateProgress(db);
    const old = openRecoveryPracticeProgress(db);
    const prior = { requestId: randomUUID(), blockId: 'earlier-block', contentVersion: 'practice-v1',
      status: 'correct', answer: 'いち' };
    assert.ok(old.record(prior));
    const previous = old.exportHistory();
    const profileId = db.prepare('SELECT id FROM profile_metadata').get().id;
    sensei = { profileId, run, duration: 60, start: 60, cost: 2 };
    db.exec('DROP TABLE sensei_recovery_receipts; PRAGMA user_version = 47');
    migrateProgress(db);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
    const progress = openRecoveryPracticeProgress(db);
    assert.deepEqual(progress.exportHistory(), previous);
    assert.deepEqual(progress.senseiBalance(sensei), { run, spent: 0 });
    const current = { ...prior, requestId: randomUUID(), blockId: 'ongoing-block', sensei };
    assert.deepEqual(progress.record(current).sensei, { run, spent: 2 });
    assert.deepEqual(progress.exportHistory().attempts.slice(0, 1), previous.attempts);
    practiceHistory = progress.exportHistory();
  }
  await backupProfile(profile, snapshot);
  await restoreProfile(snapshot, restored);
  {
    using db = new DatabaseSync(join(restored, progressFilename));
    const progress = openRecoveryPracticeProgress(db);
    assert.deepEqual(progress.exportHistory(), practiceHistory);
    assert.deepEqual(progress.senseiBalance(sensei), { run, spent: 2 });
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.exec('DROP INDEX sensei_recovery_one_charge');
  }
  await assert.rejects(backupProfile(restored, join(workspace, 'invalid')), /схема квитанций занятия Sensei/u);
});

test('Резерв переноса v48 до и после миграции сохраняет зачёт, разбор и отпечаток условия', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-transfer-evidence-'));
  t.after(() => rm(workspace, { recursive: true, force: true, maxRetries: 3 }));
  const profile = join(workspace, 'profile');
  const snapshot48 = join(workspace, 'snapshot-48');
  const restored48 = join(workspace, 'restored-48');
  const snapshotCurrent = join(workspace, 'snapshot-upgraded');
  const restoredCurrent = join(workspace, 'restored-upgraded');
  const block = { id: 'legacy-block', version: 'v1' };
  const makeCheck = id => ({ topicId: 'legacy-topic', version: 'v1', requiredBlocks: [block],
    exercise: { id, prompt: 'Серверное условие。' } });
  const done = makeCheck('legacy-complete');
  const pending = makeCheck('legacy-review');
  const response = '書きました';
  const review = { requestId: randomUUID(), status: 'review', answer: response };
  const complete = { requestId: randomUUID(), status: 'independent', answer: response };
  const at = new Date('2026-03-30T00:00:00.000Z');
  const promptSha256 = createHash('sha256').update(pending.exercise.prompt, 'utf8').digest('hex');
  let originalProfile, oldRevision, upgradedHistory;
  await mkdir(profile);
  {
    using db = new DatabaseSync(join(profile, progressFilename));
    migrateProgress(db);
    db.exec('ALTER TABLE recovery_transfer_attempts DROP COLUMN prompt_sha256; PRAGMA user_version = 48');
    originalProfile = db.prepare('SELECT id FROM profile_metadata').get().id;
    const blocks = openRecoveryPracticeProgress(db);
    assert.ok(blocks.record({ requestId: randomUUID(), blockId: block.id, contentVersion: block.version,
      status: 'correct', answer: 'いち' }, new Date('2026-03-25T00:00:00.000Z')));
    const insert = db.prepare(`INSERT INTO recovery_transfer_attempts
      (request_id, topic_id, exercise_id, content_version, answer_sha256, status, review_answer, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const answerHash = createHash('sha256').update(response).digest('hex');
    insert.run(complete.requestId, done.topicId, done.exercise.id, done.version,
      answerHash, complete.status, null, at.toISOString());
    insert.run(review.requestId, pending.topicId, pending.exercise.id, pending.version,
      answerHash, review.status, response, at.toISOString());
    oldRevision = db.prepare('SELECT revision FROM study_revision').get().revision;
  }
  await backupProfile(profile, snapshot48);
  await restoreProfile(snapshot48, restored48);
  {
    using db = new DatabaseSync(join(restored48, progressFilename));
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 48);
    migrateProgress(db);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
    assert.equal(db.prepare('SELECT id FROM profile_metadata').get().id, originalProfile);
    assert.equal(db.prepare('SELECT revision FROM study_revision').get().revision, oldRevision);
    const store = openRecoveryTransferProgress(db);
    assert.equal(store.status(done, at).status, 'complete');
    assert.equal(store.revision(done), 1);
    assert.equal(store.status(pending, at).status, 'due');
    assert.deepEqual(store.latestReview(pending), { answer: response, createdAt: at.toISOString() });
    assert.deepEqual(store.record(pending, review, at), { status: 'review', createdAt: at.toISOString() });
    assert.deepEqual(store.exportHistory().attempts.map(row => [row.status, row.promptEvidence, row.promptSha256]),
      [['independent', 'legacy', undefined], ['review', 'legacy', undefined]]);
    assert.ok(store.record(pending, { ...complete, requestId: randomUUID(), attemptRevision: 1 }, at));
    upgradedHistory = store.exportHistory();
    assert.equal(upgradedHistory.attempts.at(-1).promptSha256, promptSha256);
  }
  await backupProfile(restored48, snapshotCurrent);
  await restoreProfile(snapshotCurrent, restoredCurrent);
  {
    using db = new DatabaseSync(join(restoredCurrent, progressFilename));
    const store = openRecoveryTransferProgress(db);
    assert.deepEqual(store.exportHistory(), upgradedHistory);
    assert.equal(store.status(pending, at).status, 'complete');
    assert.equal(db.prepare('SELECT revision FROM study_revision').get().revision, oldRevision + 1);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  }
  const databaseFile = join(restoredCurrent, progressFilename);
  const validDatabase = await readFile(databaseFile);
  const brokenDefinitions = ['', 'TEXT', 'TEXT CHECK (1)', "TEXT DEFAULT 'bogus'"];
  for (const [index, definition] of brokenDefinitions.entries()) {
    await writeFile(databaseFile, validDatabase);
    {
      using db = new DatabaseSync(databaseFile);
      db.exec('ALTER TABLE recovery_transfer_attempts DROP COLUMN prompt_sha256');
      if (definition) db.exec('ALTER TABLE recovery_transfer_attempts ADD COLUMN prompt_sha256 ' + definition);
      assert.throws(() => migrateProgress(db), /prompt_sha256/u);
    }
    await assert.rejects(backupProfile(restoredCurrent, join(workspace, 'invalid-v49-' + index)), /prompt_sha256/u);
    const bytes = await readFile(databaseFile);
    const checksum = createHash('sha256').update(bytes).digest('hex') + '\n';
    await writeFile(join(restoredCurrent, checksumFilename), checksum);
    await assert.rejects(restoreProfile(restoredCurrent, join(workspace, 'invalid-restore-v49-' + index)), /prompt_sha256/u);
  }
  using db = new DatabaseSync(databaseFile);
  db.exec('PRAGMA user_version = 48');
  assert.throws(() => migrateProgress(db), /prompt_sha256/u);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 48);
});

test('снимки v12–v46 с неполной схемой отклоняются при копировании и восстановлении', async t => {
  const template = await mkdtemp(join(tmpdir(), 'nihongo-complete-schema-'));
  t.after(() => rm(template, { recursive: true, force: true, maxRetries: 3 }));
  const complete = join(template, progressFilename);
  {
    using database = new DatabaseSync(complete);
    migrateProgress(database);
  }
  const pristine = await readFile(complete);
  for (const [version, requiredTable, requiredColumn] of [[12, 'learning_entry'], [13, 'foundation_attempts'],
    [14, 'transfer_attempts'], [15, 'lesson_route_events'], [15, 'lesson_route_preferences'],
    [16, 'recovery_events'], [17, 'recovery_practice_attempts'], [18, 'sensei_cafe_attempts'],
    [19, 'sensei_conversation_sessions'], [19, 'sensei_conversation_attempts'],
    [21, 'sensei_conversation_practice_attempts'], [22, 'sensei_conversation_sessions', 'meeting_place'],
    [23, 'sensei_conversation_hints'], [23, 'sensei_conversation_attempts', 'requested_assisted'],
    [24, 'sensei_preferences'], [24, 'sensei_preferences', 'updated_at'],
    [25, 'sensei_cafe_attempts', 'needs_review'], [26, 'sensei_cafe_attempts', 'criteria_json'],
    [27, 'sensei_listening_preferences'], [27, 'sensei_listening_preferences', 'retell_rate'],
    [32, 'card_collections'], [33, 'recovery_transfer_attempts'], [34, 'recovery_transfer_answer_times'],
    [35, 'recovery_answer_times', 'answer_mode'], [35, 'recovery_practice_answer_times', 'answer_mode'],
    [36, 'recovery_answer_times', 'playback_ms'], [36, 'recovery_practice_answer_times', 'playback_ms'],
    [37, 'recovery_speech_times'], [37, 'recovery_practice_speech_times'], [39, 'answer_drafts'],
    [40, 'answer_assessments'], [41, 'study_revision'], [42, 'recovery_guided_inputs'], [43, 'foundation_reveals'],
    [44, 'learning_entry', 'target_skill'], [45, 'particle_practice_facts'], [45, 'particle_practice_events'],
    [46, 'wishes_state'], [46, 'wishes_receipts']]) {
    const required = requiredColumn ?? requiredTable;
    await t.test(`v${version} без ${requiredColumn ? requiredTable + '.' + requiredColumn : requiredTable}`, async () => {
      const workspace = await mkdtemp(join(tmpdir(), 'nihongo-missing-table-'));
      const invalid = join(workspace, 'invalid');
      const restored = join(workspace, 'restored');
      const snapshot = join(workspace, 'snapshot');
      try {
        await mkdir(invalid);
        const file = join(invalid, progressFilename);
        await writeFile(file, pristine, { flag: 'wx' });
        {
          using database = new DatabaseSync(file);
          database.exec('BEGIN IMMEDIATE');
          if (version < 27) database.exec('DROP TABLE sensei_listening_preferences');
          if (version >= 18 && version < 26) database.exec('ALTER TABLE sensei_cafe_attempts DROP COLUMN criteria_json');
          if (version >= 18 && version < 25) database.exec('ALTER TABLE sensei_cafe_attempts DROP COLUMN needs_review');
          if (version < 24) database.exec('DROP TABLE sensei_preferences');
          if (version < 23) database.exec(`
            DROP TABLE sensei_conversation_hints;
            ALTER TABLE sensei_conversation_attempts DROP COLUMN requested_assisted;
          `);
          if (version >= 19 && version < 22) {
            database.exec(`
              ALTER TABLE sensei_conversation_sessions DROP COLUMN meeting_place;
              ALTER TABLE sensei_conversation_sessions DROP COLUMN meeting_time;
              ALTER TABLE sensei_conversation_sessions DROP COLUMN meeting_confirmed;
            `);
          }
          if (version < 21) database.exec('DROP TABLE sensei_conversation_practice_attempts');
          if (version < 19) database.exec('DROP TABLE sensei_conversation_attempts; DROP TABLE sensei_conversation_sessions;');
          if (version < 18) database.exec('DROP TABLE sensei_cafe_attempts');
          if (version < 17) database.exec('DROP TABLE recovery_practice_attempts');
          if (version < 16) database.exec('DROP TABLE recovery_events');
          if (version < 15) database.exec('DROP TABLE lesson_route_events; DROP TABLE lesson_route_preferences;');
          if (version < 14) database.exec('DROP TABLE transfer_attempts');
          if (version < 13) database.exec('DROP TABLE foundation_attempts');
          if (requiredColumn) database.exec(`ALTER TABLE ${requiredTable} DROP COLUMN ${requiredColumn}`);
          else database.exec(`DROP TABLE ${requiredTable}`);
          database.exec(`PRAGMA user_version = ${version}`);
          database.exec('COMMIT');
        }
        const checksum = createHash('sha256').update(await readFile(file)).digest('hex') + '\n';
        await writeFile(join(invalid, checksumFilename), checksum);
        const reason = new RegExp(required, 'u');
        const saved = runProgress(invalid, ['backup', snapshot]);
        assert.equal(saved.status, 1);
        assert.match(saved.stderr, reason);
        const recovery = runProgress(invalid, ['restore', invalid, restored]);
        assert.equal(recovery.status, 1);
        assert.match(recovery.stderr, reason);
        assert.deepEqual(await readdir(workspace), ['invalid']);
      } finally {
        await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
      }
    });
  }
});

test('снимок без SHA-256, повреждённая или несовместимая копия не устанавливаются', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-invalid-'));
  const invalid = join(workspace, 'invalid');
  const restored = join(workspace, 'restored');
  const file = join(invalid, progressFilename);
  try {
    await mkdir(invalid);
    await writeFile(file, 'Повреждённая копия');
    const args = ['restore', invalid, restored];
    const checksum = join(invalid, checksumFilename);
    const missing = runProgress(workspace, args);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /отсутствует файл/u);
    await writeFile(checksum, 'не SHA-256');
    const malformed = runProgress(workspace, args);
    assert.equal(malformed.status, 1);
    assert.match(malformed.stderr, /Неверный формат SHA-256/u);
    await writeFile(checksum, createHash('sha256').update(await readFile(file)).digest('hex') + '\n');
    assert.equal(runProgress(workspace, args).status, 1);
    assert.deepEqual(await readdir(workspace), ['invalid']);
    await rm(file);

    const database = new DatabaseSync(file);
    database.exec('PRAGMA user_version = ' + (progressSchemaVersion + 1));
    database.close();
    await writeFile(checksum, createHash('sha256').update(await readFile(file)).digest('hex') + '\n');
    const result = runProgress(workspace, args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Неподдерживаемая версия/u);
    assert.deepEqual(await readdir(workspace), ['invalid']);
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Единый комплект сохраняет FSRS, попытки, обе редакции Киото, заметку и доступный фрагмент', async t => {
  const { openKnowledgeStore } = await import('../lib/knowledge-store.mjs');
  const { extractSource } = await import('../lib/knowledge-extract.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-complete-'));
  let server, recovered;
  t.after(async () => {
    await Promise.all([server?.stop(), recovered?.stop()]);
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const profile = join(dir, 'profile');
  const snapshot = join(dir, 'snapshot');
  const restored = join(dir, 'restored');
  server = await launch(root, profile);
  await submit(server.url, 'introductions-topic', 'lesson', 'は');
  const cards = async url => (await (await fetch(url + '/api/cards')).json()).cards;
  const opened = await (await fetch(server.url + '/api/cards')).json();
  const card = opened.cards.find(row => row.id === 'card-introductions-topic');
  const rating = await fetch(server.url + '/api/cards/review', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: randomUUID(),
      cardId: card.id, revision: card.revision, contentVersion: card.contentVersion, rating: 'good',
      profileId: opened.profileId, attemptContext: opened.attemptContext }) });
  assert.equal(rating.status, 200);
  const expectedCards = await cards(server.url);
  const store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
  const text = '京都に行きます。';
  const bytes = Buffer.from(text);
  const id = randomUUID();
  let note, sourceId;
  try {
    ({ sourceId } = store.stage({ format: 'txt', displayName: 'Киото.txt', bytes,
      sha256: createHash('sha256').update(bytes).digest('hex') }));
    assert.ok(store.finish(store.claim(), extractSource('txt', bytes)));
    const { reviewToken, fragments: [first] } = store.inspect(sourceId);
    store.review({ sourceId, reviewToken, evidence: 'Авторский тестовый текст.' });
    const target = { sourceId, fragmentSha256: first.sha256, position: first.position };
    note = store.saveAnnotation({ ...target, kind: 'note', revision: 0, text: 'Поездка', requestId: randomUUID() }, new Date());
    for (const revision of [0, 1]) {
      const result = store.savePersonalLesson({ id, revision, requestId: randomUUID(), title: 'Киото',
        text: 'Вариант ' + revision, references: [{ ...target, kind: 'original' }], archived: false });
      assert.equal(result.status, 'ok');
    }
  } finally { store.close(); }
  const saved = runProgress(profile, ['backup-all', snapshot]);
  assert.equal(saved.status, 0, saved.stderr);
  assert.match(saved.stdout, /progress.sqlite .*схема \d+.*\nknowledge.sqlite .*схема \d+/u);
  const restore = () => runProgress(profile, ['restore-all', snapshot, restored]);
  const manifest = join(snapshot, 'profile-backup.json');
  const original = JSON.parse(await readFile(manifest, 'utf8'));
  const changed = structuredClone(original);
  changed.parts[1].schema++;
  await writeFile(manifest, JSON.stringify(changed));
  assert.equal(restore().status, 1);
  await writeFile(manifest, JSON.stringify(original));
  const knowledge = join(snapshot, 'knowledge.sqlite');
  const data = await readFile(knowledge);
  await rm(knowledge);
  assert.match(restore().stderr, /Найдено — progress.sqlite.*Отсутствует — knowledge.sqlite/u);
  await writeFile(knowledge, 'broken');
  assert.match(restore().stderr, /SHA-256/u);
  assert.ok(!(await readdir(dir)).includes('restored'));
  await writeFile(knowledge, data);
  const result = restore();
  assert.equal(result.status, 0, result.stderr);
  assert.match(restore().stderr, /новый каталог/u);
  assert.equal(runProgress(profile, ['restore-all', snapshot, profile]).status, 1);
  assert.deepEqual(await readFile(knowledge), data);
  recovered = await launch(root, restored);
  assert.deepEqual(readAttempts(restored), readAttempts(profile));
  assert.deepEqual(await cards(recovered.url), expectedCards);
  const library = openKnowledgeStore(join(restored, 'knowledge.sqlite'));
  try {
    assert.equal(library.annotation(note.id).annotation.text, 'Поездка');
    for (const revision of [1, 2]) {
      const { lesson } = library.personalLesson(id, { revision });
      assert.equal(lesson.text, 'Вариант ' + (revision - 1));
      assert.equal(lesson.references[0].available, true);
      assert.equal(library.libraryPage(lesson.references[0].sourceId).fragments[0].text, text);
    }
  } finally { library.close(); }
});

test('Комплект отклоняется без назначения при записи WAL или подмене файла между копиями', async t => {
  const workspace = await fs.realpath(await mkdtemp(join(tmpdir(), 'nihongo-backup-identity-')));
  const source = join(workspace, 'source');
  const walTarget = join(workspace, 'wal-target');
  const replacedTarget = join(workspace, 'replaced');
  t.after(() => rm(workspace, { recursive: true, force: true, maxRetries: 3 }));
  await seedBundle(source);
  using writer = new DatabaseSync(join(source, progressFilename), { timeout: 5000 });
  assert.equal(writer.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  const chmod = fs.chmod;
  const reports = [];
  let changed = false;
  const restoreCommitHook = mockFilesystem(t, 'chmod', async (path, mode) => {
    if (!changed && basename(path) === progressFilename) {
      writer.exec(`INSERT INTO study_preferences (singleton, minutes) VALUES (1, 30)
        ON CONFLICT(singleton) DO UPDATE SET minutes = excluded.minutes`);
      changed = true;
    }
    return chmod(path, mode);
  });
  try {
    await assert.rejects(transferLocalProfile(source, walTarget, false, report => reports.push(report)),
      /Данные изменились во время копирования/u);
  } finally { restoreCommitHook(); }
  assert.equal(changed, true);
  assert.deepEqual(reports, []);
  await assert.rejects(fs.lstat(walTarget), { code: 'ENOENT' });
  assert.equal(writer.prepare('SELECT minutes FROM study_preferences').get().minutes, 30);

  let replaced = false;
  const observedPath = join(source, 'knowledge.sqlite');
  const lstat = fs.lstat;
  const restoreStageHook = mockFilesystem(t, 'chmod', async (path, mode) => {
    replaced ||= basename(path) === progressFilename;
    return chmod(path, mode);
  });
  const restoreIdentityHook = mockFilesystem(t, 'lstat', async (path, options) => {
    const entry = await lstat(path, options);
    if (replaced && path === observedPath) entry.ino += 1n;
    return entry;
  });
  try {
    await assert.rejects(transferLocalProfile(source, replacedTarget, false, report => reports.push(report)),
      /Путь изменился во время подготовки копии.+knowledge\.sqlite/u);
  } finally {
    restoreIdentityHook();
    restoreStageHook();
  }
  assert.equal(replaced, true);
  assert.deepEqual(reports, []);
  await assert.rejects(fs.lstat(replacedTarget), { code: 'ENOENT' });
  const alias = join(workspace, 'source-alias');
  await symlink(source, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const aliasBackup = join(workspace, 'alias-backup');
  await transferLocalProfile(alias, aliasBackup, false);
  const otherSource = join(workspace, 'other');
  await seedBundle(otherSource);
  const realpath = fs.realpath;
  replaced = false;
  const restoreReparseStage = mockFilesystem(t, 'chmod', async (path, mode) => {
    replaced ||= basename(path) === progressFilename;
    return chmod(path, mode);
  });
  const restoreReparseHook = mockFilesystem(t, 'realpath', (path, options) =>
    realpath(replaced && path === alias ? otherSource : path, options));
  try {
    await assert.rejects(transferLocalProfile(alias, replacedTarget, false),
      /Путь изменился во время подготовки копии.+source-alias/u);
  } finally {
    restoreReparseHook();
    restoreReparseStage();
  }
  await assert.rejects(fs.lstat(replacedTarget), { code: 'ENOENT' });

  const destinationAlias = join(workspace, 'destination-alias');
  await symlink(otherSource, destinationAlias, process.platform === 'win32' ? 'junction' : 'dir');
  const targetName = 'alias-target';
  const link = fs.link;
  replaced = false;
  const restoreDestinationStage = mockFilesystem(t, 'link', async (from, to) => {
    await link(from, to);
    replaced ||= to === join(otherSource, targetName, 'knowledge.sqlite');
  });
  const restoreDestinationAlias = mockFilesystem(t, 'realpath', (path, options) =>
    realpath(replaced && path === destinationAlias ? source : path, options));
  try {
    await assert.rejects(transferLocalProfile(source, join(destinationAlias, targetName), false, part => reports.push(part)),
      /Путь изменился во время подготовки копии.+destination-alias/u);
  } finally {
    restoreDestinationAlias();
    restoreDestinationStage();
  }
  assert.equal(replaced, true);
  await assert.rejects(fs.lstat(join(otherSource, targetName)), { code: 'ENOENT' });
  await assert.rejects(fs.lstat(join(source, targetName)), { code: 'ENOENT' });
  assert.deepEqual(reports, []);
});

test('Профиль не открывается до завершения публикации, а существующие пути не перезаписываются', async t => {
  const workspace = await fs.realpath(await mkdtemp(join(tmpdir(), 'nihongo-publication-state-')));
  const source = join(workspace, 'source');
  const snapshot = join(workspace, 'snapshot');
  const interrupted = join(workspace, 'interrupted');
  const recovered = join(workspace, 'recovered');
  t.after(() => rm(workspace, { recursive: true, force: true, maxRetries: 3 }));
  await seedBundle(source);
  await transferLocalProfile(source, snapshot, false);

  const early = join(workspace, 'early');
  const createDirectory = fs.mkdir;
  const unlink = fs.unlink;
  const earlyMarker = join(workspace, '.early.nihongo-publishing');
  const restoreMkdirHook = mockFilesystem(t, 'mkdir', async (path, options) => {
    if (path === early) {
      await assertCannotLaunch(early);
      throw new Error('Синтетический обрыв до создания каталога');
    }
    return createDirectory(path, options);
  });
  const restoreEarlyMarkerHook = mockFilesystem(t, 'unlink', async path => {
    if (path === earlyMarker) throw new Error('Синтетический сбой отката');
    return unlink(path);
  });
  try {
    await assert.rejects(transferLocalProfile(snapshot, early, true), /Синтетический обрыв до создания каталога/u);
  } finally {
    restoreEarlyMarkerHook();
    restoreMkdirHook();
  }
  assert.ok((await readdir(workspace)).includes('.early.nihongo-publishing'));
  await assert.rejects(fs.lstat(early), { code: 'ENOENT' });

  const link = fs.link;
  const reports = [];
  const restoreLinkHook = mockFilesystem(t, 'link', async (from, to) => {
    if (to === join(interrupted, 'knowledge.sqlite')) throw new Error('Синтетический обрыв публикации');
    return link(from, to);
  });
  const restoreUnlinkHook = mockFilesystem(t, 'unlink', async path => {
    if (path === join(interrupted, progressFilename)) throw new Error('Синтетический сбой отката');
    return unlink(path);
  });
  try {
    await assert.rejects(transferLocalProfile(snapshot, interrupted, true, report => reports.push(report)),
      /Синтетический обрыв публикации/u);
  } finally {
    restoreUnlinkHook();
    restoreLinkHook();
  }
  assert.deepEqual(reports, []);
  assert.deepEqual((await readdir(interrupted)).sort(), ['.nihongo-publishing', progressFilename]);
  assert.ok((await readdir(workspace)).includes('.interrupted.nihongo-publishing'));
  await assertCannotLaunch(interrupted);
  for (const restoring of [false, true]) {
    await assert.rejects(transferLocalProfile(interrupted, recovered, restoring), /Публикация копии профиля не завершена/u);
  }
  const material = join(workspace, 'material.txt');
  await writeFile(material, 'Авторский синтетический фрагмент.');
  const run = (profile, script, args) => spawnSync(process.execPath, [join(root, 'scripts', script), ...args], {
    env: { SystemRoot: process.env.SystemRoot, NIHONGO_DATA_DIR: profile,
      NIHONGO_PYTHON: join(workspace, 'undefined.py'), NODE_NO_WARNINGS: '1' },
    encoding: 'utf8',
  });
  for (const [script, args, stream, property] of [
    ['knowledge.mjs', ['stage', material], 'stderr', 'error'],
    ['knowledge.mjs', ['list'], 'stderr', 'error'],
    ['anki-activate.mjs', ['0'.repeat(64)], 'stdout', 'code'],
    ['anki-export.mjs', ['csv', join(workspace, 'interrupted.csv')], 'stdout', 'code'],
    ['anki-export.mjs', ['apkg', join(workspace, 'interrupted.apkg')], 'stdout', 'code'],
    ['anki-memory.mjs', ['0'.repeat(64), '--anki-version', '26.11', '--apply'], 'stdout', 'code'],
  ]) {
    const result = run(interrupted, script, args);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(JSON.parse(result[stream])[property], 'profile_publication_incomplete');
  }
  const earlyStage = run(early, 'knowledge.mjs', ['stage', material]);
  assert.equal(earlyStage.status, 1);
  assert.equal(JSON.parse(earlyStage.stderr).error, 'profile_publication_incomplete');
  await assert.rejects(fs.lstat(early), { code: 'ENOENT' });

  const relocated = join(workspace, 'relocated');
  await rename(interrupted, relocated);
  await assertCannotLaunch(relocated);
  const alias = join(workspace, 'relocated-alias');
  await symlink(relocated, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assertCannotLaunch(alias);
  const existing = join(workspace, 'existing');
  const empty = join(workspace, 'empty');
  await writeFile(existing, 'Существующий файл');
  await mkdir(empty);
  for (const path of [existing, empty, alias]) {
    await assert.rejects(transferLocalProfile(snapshot, path, true), /Выберите новый каталог/u);
  }
  assert.equal(await readFile(existing, 'utf8'), 'Существующий файл');
  assert.deepEqual(await readdir(empty), []);
  assert.deepEqual((await readdir(relocated)).sort(), ['.nihongo-publishing', progressFilename]);

  const tampered = join(workspace, 'tampered');
  const foreignFile = join(tampered, progressFilename);
  const restoreTamperHook = mockFilesystem(t, 'link', async (from, to) => {
    await link(from, to);
    if (to === join(tampered, 'knowledge.sqlite')) {
      await unlink(foreignFile);
      await writeFile(foreignFile, 'Файл другого владельца', { flag: 'wx' });
    }
  });
  try {
    await assert.rejects(transferLocalProfile(snapshot, tampered, true), /Файл назначения изменился во время публикации/u);
  } finally { restoreTamperHook(); }
  assert.equal(await readFile(foreignFile, 'utf8'), 'Файл другого владельца');
  await assertCannotLaunch(tampered);

  const published = [];
  await transferLocalProfile(snapshot, recovered, true, part => published.push(part.filename));
  assert.deepEqual(published, [progressFilename, 'knowledge.sqlite']);
  assert.deepEqual((await readdir(recovered)).sort(), ['knowledge.sqlite', progressFilename]);
  const server = await launch(root, recovered);
  await server.stop();
  assert.ok(!(await readdir(workspace)).includes('.recovered.nihongo-publishing'));
});

test('Резерв v50 сохраняет устную сверку без текста и отклоняет несовместимую схему', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-voice-review-backup-'));
  t.after(() => rm(workspace, { recursive: true, force: true, maxRetries: 3 }));
  const profile = join(workspace, 'profile');
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  const block = { id: 'legacy-speech', version: 'v1' };
  const at = new Date('2026-01-02T03:04:05.000Z');
  const command = { blockId: block.id, contentVersion: block.version, requestId: randomUUID(), attemptRevision: 0,
    answer: 'voice:' + randomUUID(), status: 'review', voiceReview: true, speechDurationMs: 1250 };
  await mkdir(profile);
  let profileId, history, receipt;
  {
    using db = new DatabaseSync(join(profile, progressFilename));
    migrateProgress(db);
    profileId = db.prepare('SELECT id FROM profile_metadata').get().id;
    const store = openRecoveryPracticeProgress(db);
    receipt = store.record(command, at);
    assert.ok(receipt);
    history = store.exportHistory();
  }
  await backupProfile(profile, snapshot);
  await restoreProfile(snapshot, restored);
  {
    using db = new DatabaseSync(join(restored, progressFilename));
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
    assert.equal(db.prepare('SELECT id FROM profile_metadata').get().id, profileId);
    const store = openRecoveryPracticeProgress(db);
    assert.equal(store.passed(block), false);
    assert.deepEqual(store.exportHistory(), history);
    assert.deepEqual(store.replay(command), receipt);
    assert.equal(db.prepare('SELECT review_answer FROM recovery_practice_attempts').get().review_answer, null);
    const trigger = 'study_revision_recovery_practice_attempts_INSERT';
    const { sql } = db.prepare('SELECT sql FROM sqlite_schema WHERE name = ?').get(trigger);
    db.exec('DROP TRIGGER ' + trigger);
    assert.throws(() => migrateProgress(db), /схема устного ответа/u);
    db.exec(sql);
    db.exec('ALTER TABLE recovery_practice_attempts RENAME COLUMN voice_review TO obsolete_review');
    assert.throws(() => migrateProgress(db), /схема устного ответа/u);
  }
  await assert.rejects(backupProfile(restored, join(workspace, 'invalid-backup')), /схема устного ответа/u);
});
