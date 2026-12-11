import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { loadCourse } from '../lib/course.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { openProgress } from '../lib/progress.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';
import { openSenseiConversationProgress } from '../lib/sensei-conversation-progress.mjs';

const version = 'sensei-conversation-v1';
const anotherVersion = 'sensei-conversation-v2';
const now = new Date('2026-12-11T12:00:00.000Z');
const later = new Date('2026-12-11T13:00:00.000Z');
const privateAnswer = '合成テスト用の返事 5ee07b1f';

function sessionRequest(previousId = null, contentVersion = version) {
  return { version: contentVersion, requestId: randomUUID(), previousId };
}

function attempt(sessionId, stepIndex = 0, overrides = {}) {
  return { version, sessionId, stepId: `step-${stepIndex + 1}`, stepIndex, stepCount: 2,
    requestId: randomUUID(), answer: privateAnswer, assisted: false, result: 'accepted', ...overrides };
}

test('запуск и повтор используют CAS текущего прохождения и разделяют версии', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const first = sessionRequest();
  const other = sessionRequest(null, anotherVersion);
  const initial = { id: first.requestId, status: 'active', stepIndex: 0 };
  assert.equal(progress.current(version), null);
  assert.equal(progress.current('invalid/version'), null);
  assert.equal(progress.exportHistory(), null);
  assert.equal(progress.start(sessionRequest(randomUUID()), now), null);
  assert.equal(progress.start({ ...first, previousId: undefined }, now), null);
  assert.deepEqual(progress.start(first, now), initial);
  assert.deepEqual(progress.start(first, later), initial);
  assert.equal(progress.start({ ...first, previousId: randomUUID() }, now), null);
  assert.equal(progress.start(sessionRequest(), now), null);
  assert.equal(progress.start(sessionRequest(first.requestId), now), null);
  assert.equal(progress.start({ ...first, version: anotherVersion }, now), null);
  assert.equal(progress.start(sessionRequest(first.requestId, anotherVersion), now), null);
  assert.deepEqual(progress.start(other, now), { id: other.requestId, status: 'active', stepIndex: 0 });
  assert.deepEqual(progress.current(version), initial);
});

test('только accepted двигает курсор, повтор возвращает свежий курсор и исходную квитанцию', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const first = sessionRequest();
  progress.start(first, now);
  const initial = { id: first.requestId, status: 'active', stepIndex: 0 };
  const retry = attempt(initial.id, 0, { result: 'retry' });
  const review = attempt(initial.id, 0, { assisted: true, result: 'review' });
  const accepted = attempt(initial.id, 0, { assisted: true });

  assert.deepEqual(progress.submit(retry, now),
    { session: initial, feedback: { outcome: 'retry', stepId: 'step-1', assisted: false } });
  assert.deepEqual(progress.submit(review, now),
    { session: initial, feedback: { outcome: 'review', stepId: 'step-1', assisted: true } });
  assert.equal(progress.submit(attempt(initial.id, 1), now), null);
  assert.equal(progress.submit({ ...accepted, requestId: initial.id }, now), null);
  assert.equal(progress.submit({ ...accepted, stepCount: 3 }, now), null);
  assert.equal(progress.submit({ ...accepted, stepId: 'another-step' }, now), null);
  assert.equal(progress.submit({ ...accepted, sessionId: randomUUID() }, now), null);
  for (const change of [
    { answer: ' ' }, { answer: 'あ'.repeat(241) }, { answer: '\0' }, { answer: '\ud800' },
    { stepId: 'invalid/step' }, { stepIndex: -1 }, { assisted: 1 }, { result: 'correct' },
    { requestId: 'not-a-uuid' }, { version: anotherVersion },
  ]) {
    assert.equal(progress.submit({ ...accepted, ...change }, now), null);
  }
  assert.equal(progress.submit(accepted, new Date(NaN)), null);
  const onSecond = { ...initial, stepIndex: 1 };
  assert.deepEqual(progress.submit(accepted, now),
    { session: onSecond, feedback: { outcome: 'accepted', stepId: 'step-1', assisted: true } });
  assert.deepEqual(progress.submit(review, later),
    { session: onSecond, feedback: { outcome: 'review', stepId: 'step-1', assisted: true } });
  assert.deepEqual(progress.start(first, later), onSecond);
  for (const change of [
    { answer: privateAnswer + ' ' }, { assisted: false }, { result: 'retry' }, { stepId: 'another-step' },
    { stepCount: 3 }, { version: anotherVersion }, { stepIndex: 1 },
  ]) {
    assert.equal(progress.submit({ ...accepted, ...change }, now), null);
  }
  assert.equal(progress.submit(attempt(initial.id, 0), now), null);
  assert.equal(progress.submit(attempt(initial.id, 1, { stepId: 'step-1' }), now), null);
  assert.equal(progress.start({ ...sessionRequest(null, anotherVersion), requestId: accepted.requestId }, now), null);

  const last = attempt(initial.id, 1);
  const complete = { ...initial, status: 'completed', stepIndex: 2 };
  const finalReceipt = { session: complete, feedback: { outcome: 'accepted', stepId: 'step-2', assisted: false } };
  assert.deepEqual(progress.submit(last, later), finalReceipt);
  assert.deepEqual(progress.submit(last, now), finalReceipt);
  assert.deepEqual(progress.start(first, later), complete);
  assert.equal(progress.submit(attempt(initial.id, 1), now), null);
  assert.equal(progress.start(sessionRequest(), now), null);

  const second = sessionRequest(initial.id);
  const next = { id: second.requestId, status: 'active', stepIndex: 0 };
  assert.deepEqual(progress.start(second, later), next);
  assert.deepEqual(progress.start(second, now), next);
  assert.equal(progress.start(first, now), null);
  assert.equal(progress.submit(last, now), null);
  assert.equal(progress.submit({ ...last, sessionId: second.requestId }, now), null);
  assert.deepEqual(progress.current(version), next);

  const exported = progress.exportHistory();
  assert.deepEqual(exported.sessions.map(({ id, previousId, status, stepIndex }) => ({ id, previousId, status, stepIndex })), [
    { id: initial.id, previousId: null, status: 'completed', stepIndex: 2 },
    { id: next.id, previousId: initial.id, status: 'active', stepIndex: 0 },
  ]);
  assert.deepEqual(exported.attempts.map(({ outcome }) => outcome), ['retry', 'review', 'accepted', 'accepted']);
  const fingerprints = database.prepare('SELECT DISTINCT answer_sha256 AS fingerprint FROM sensei_conversation_attempts').all();
  const hashed = createHash('sha256').update(privateAnswer).digest('hex');
  assert.deepEqual(fingerprints.map(({ fingerprint }) => fingerprint), [hashed]);
  assert.ok(!JSON.stringify(exported).includes(privateAnswer));
  assert.ok(!JSON.stringify(exported).includes(hashed));
});

test('исключение между записью и продвижением откатывает обе операции', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const session = progress.start(sessionRequest(), now);
  const submission = attempt(session.id);
  database.exec(`
    CREATE TRIGGER reject_test_conversation BEFORE UPDATE ON sensei_conversation_sessions
      BEGIN SELECT RAISE(ABORT, 'injected'); END;
  `);
  assert.throws(() => progress.submit(submission, now), /injected/u);
  assert.deepEqual(progress.current(version), session);
  assert.deepEqual(progress.exportHistory().attempts, []);
  assert.equal(database.isTransaction, false);
  database.exec('DROP TRIGGER reject_test_conversation;');
  assert.equal(progress.submit(submission, later).session.stepIndex, 1);
  assert.equal(progress.exportHistory().attempts[0].createdAt, later.toISOString());
});

test('миграция с v18, второе соединение, перезапуск и SQLite-снимок сохраняют сессии и старую историю', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-conversation-'));
  const source = join(workspace, 'source');
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  const file = join(source, progressFilename);
  const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
  const card = course.cards[0];
  try {
    await mkdir(source);
    let unchanged;
    const old = openProgress(file, course);
    try {
      assert.equal(old.record({ requestId: randomUUID(), exerciseId: card.exerciseId, mode: 'lesson', correct: true }), true);
      assert.ok(old.reviewCard({
        requestId: randomUUID(), cardId: card.id, contentVersion: course.version, revision: 0, rating: 'good',
      }));
      assert.ok(old.senseiCafeProgress.record({
        requestId: randomUUID(), sceneId: 'cafe-order', contentVersion: 'sensei-cafe-v1',
        answer: '紅茶をください', correct: true,
      }, now));
      unchanged = old.exportHistory();
    } finally {
      old.close();
    }

    {
      using database = new DatabaseSync(file);
      database.exec(`
        DROP TABLE sensei_conversation_attempts;
        DROP TABLE sensei_conversation_sessions;
        PRAGMA user_version = 18;
      `);
    }

    const profile = openProgress(file, course);
    let history;
    let submitted;
    try {
      assert.deepEqual(profile.exportHistory(), unchanged);
      using peerDatabase = new DatabaseSync(file);
      assert.equal(peerDatabase.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
      assert.equal(progressSchemaVersion, 19);
      const peer = openSenseiConversationProgress(peerDatabase);
      const request = sessionRequest();
      const initial = profile.senseiConversationProgress.start(request, now);
      assert.equal(peer.start(sessionRequest(), now), null);
      assert.deepEqual(peer.start(request, later), initial);
      submitted = attempt(initial.id);
      const receipt = peer.submit(submitted, now);
      assert.equal(receipt.session.stepIndex, 1);
      assert.deepEqual(profile.senseiConversationProgress.submit(submitted, later), receipt);
      assert.equal(profile.senseiConversationProgress.submit(attempt(initial.id), later), null);
      history = profile.exportHistory();
      assert.deepEqual(history.senseiConversation, peer.exportHistory());
      assert.equal(history.senseiConversation.attempts.length, 1);
      await backupProfile(source, snapshot);
    } finally {
      profile.close();
    }

    await restoreProfile(snapshot, restored);
    for (const directory of [source, restored]) {
      const path = join(directory, progressFilename);
      assert.equal((await readFile(path)).includes(Buffer.from(privateAnswer)), false);
      const reloaded = openProgress(path, course);
      try {
        assert.deepEqual(reloaded.exportHistory(), history);
        const progress = reloaded.senseiConversationProgress;
        assert.deepEqual(progress.current(version), { id: submitted.sessionId, status: 'active', stepIndex: 1 });
        assert.deepEqual(progress.submit(submitted, later).feedback, { outcome: 'accepted', stepId: 'step-1', assisted: false });
        assert.deepEqual(reloaded.exportHistory(), history);
      } finally {
        reloaded.close();
      }
    }
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
