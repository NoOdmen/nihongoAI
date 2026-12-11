import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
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
import { openSenseiConversationProgress } from '../lib/sensei-conversation-progress.mjs';

const version = 'sensei-conversation-v1';
const anotherVersion = 'sensei-conversation-v2';
const freeVersion = 'sensei-conversation-free-v1';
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

async function submitInParallel(file, deliveries, method = 'submit') {
  const moduleUrl = new URL('../lib/sensei-conversation-progress.mjs', import.meta.url).href;
  const gate = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  const source = `
    const { parentPort, workerData } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    const { file, gate, moduleUrl, method, input, now } = workerData;
    import(moduleUrl).then(({ openSenseiConversationProgress }) => {
      const database = new DatabaseSync(file, { timeout: 5000 });
      try {
        const progress = openSenseiConversationProgress(database);
        parentPort.postMessage('ready');
        Atomics.wait(gate, 0, 0, 10_000);
        parentPort.postMessage(progress[method](input, now));
      } finally {
        database.close();
      }
    });
  `;
  const workers = deliveries.map(input => new Worker(source, {
    eval: true, workerData: { file, gate, moduleUrl, method, input, now },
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

function practiceAttempt(sessionId, overrides = {}) {
  return { version: freeVersion, sessionId, requestId: randomUUID(), itemId: 'practice-tea',
    optionId: 'choice-for-local-test', correct: false, ...overrides };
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

test('факты свободного заказа применяются только после accepted, старый повтор не отменяет правки', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  assert.deepEqual(progress.snapshot(freeVersion), { session: null, facts: {} });
  const session = progress.start(sessionRequest(null, freeVersion), now);
  const legacy = progress.start(sessionRequest(), now);
  assert.deepEqual(progress.snapshot(freeVersion), { session, facts: {} });
  assert.deepEqual(progress.snapshot(version), { session: legacy, facts: {} });
  assert.equal(progress.submit(attempt(legacy.id, 0, { facts: { quantity: 1 } }), now), null);
  const base = attempt(session.id, 0, { version: freeVersion });
  for (const facts of [
    { drink: 'beer' }, { quantity: '1' }, { quantity: 3 }, { service: 'delivery' }, { sugar: null },
    { sugar: undefined }, { answer: privateAnswer }, [1], null, JSON.parse('{"__proto__":{}}'),
  ]) {
    assert.equal(progress.submit({ ...base, facts }, now), null);
  }
  for (const result of ['retry', 'review']) {
    assert.equal(progress.submit({ ...base, result, facts: { quantity: 1 } }, now), null);
  }
  const retry = attempt(session.id, 0, { version: freeVersion, result: 'retry', facts: {} });
  assert.deepEqual(progress.submit(retry, now),
    { session, feedback: { outcome: 'retry', stepId: 'step-1', assisted: false }, facts: {} });
  assert.deepEqual(progress.submit({ ...retry, facts: undefined }, later),
    { session, feedback: { outcome: 'retry', stepId: 'step-1', assisted: false }, facts: {} });

  const first = { ...base, facts: { quantity: 2, drink: 'hot-coffee' } };
  assert.deepEqual(progress.submit(first, now), {
    session: { ...session, stepIndex: 1 }, feedback: { outcome: 'accepted', stepId: 'step-1', assisted: false },
    facts: { drink: 'hot-coffee', quantity: 2 },
  });
  assert.deepEqual(progress.snapshot(freeVersion).facts, { drink: 'hot-coffee', quantity: 2 });
  const second = attempt(session.id, 1, {
    version: freeVersion, facts: { drink: 'iced-tea', service: 'takeaway', sugar: 'without' },
  });
  const complete = { ...session, status: 'completed', stepIndex: 2 };
  const expected = { drink: 'iced-tea', quantity: 2, service: 'takeaway', sugar: 'without' };
  assert.deepEqual(progress.submit(second, later), {
    session: complete, feedback: { outcome: 'accepted', stepId: 'step-2', assisted: false }, facts: expected,
  });
  assert.deepEqual(progress.submit({ ...first, facts: { drink: 'hot-coffee', quantity: 2 } }, later), {
    session: complete, feedback: { outcome: 'accepted', stepId: 'step-1', assisted: false }, facts: expected,
  });
  assert.equal(progress.submit({ ...first, facts: { drink: 'hot-tea', quantity: 2 } }, later), null);
  assert.equal(progress.submit({ ...first, facts: {} }, later), null);
  assert.deepEqual(progress.snapshot(freeVersion), { session: complete, facts: expected });
  const restarted = progress.start(sessionRequest(complete.id, freeVersion), later);
  assert.deepEqual(progress.snapshot(freeVersion), { session: restarted, facts: {} });
  const exported = progress.exportHistory();
  assert.deepEqual(exported.sessions[0].facts, expected);
  assert.equal(Object.hasOwn(exported.sessions[1], 'facts'), false);
  assert.equal(Object.hasOwn(exported.sessions[2], 'facts'), false);
  assert.equal(exported.attempts.length, 3);
  assert.ok(exported.attempts.every(row => !Object.hasOwn(row, 'facts')));
  assert.doesNotMatch(JSON.stringify(exported), /5ee07b1f|hash/u);
});

test('ошибка обновления заказа атомарно откатывает факт, попытку и курсор', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const session = progress.start(sessionRequest(null, freeVersion), now);
  const input = attempt(session.id, 0, { version: freeVersion, facts: { drink: 'hot-tea' } });
  database.exec(`
    CREATE TRIGGER reject_test_facts BEFORE UPDATE OF order_drink ON sensei_conversation_sessions
      WHEN NEW.order_drink IS NOT NULL BEGIN SELECT RAISE(ABORT, 'injected'); END;
  `);
  assert.throws(() => progress.submit(input, now), /injected/u);
  assert.deepEqual(progress.snapshot(freeVersion), { session, facts: {} });
  assert.deepEqual(progress.exportHistory().attempts, []);
  database.exec('DROP TRIGGER reject_test_facts;');
  assert.deepEqual(progress.submit(input, later).facts, input.facts);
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
        DROP TABLE sensei_conversation_practice_attempts;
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
      assert.equal(progressSchemaVersion, 21);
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

test('профиль v19 сохраняет прежние квитанции и факты после одновременной доставки и восстановления', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-order-'));
  const source = join(workspace, 'source');
  const file = join(source, progressFilename);
  const legacyCopy = join(workspace, 'snapshot-v19');
  const invalid = join(workspace, 'invalid');
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
  try {
    await mkdir(source);
    let unchanged;
    let legacySubmission;
    let legacyReceipt;
    const old = openProgress(file, course);
    try {
      const legacy = old.senseiConversationProgress.start(sessionRequest(), now);
      legacySubmission = attempt(legacy.id);
      legacyReceipt = old.senseiConversationProgress.submit(legacySubmission, now);
      unchanged = old.exportHistory();
    } finally {
      old.close();
    }

    {
      using database = new DatabaseSync(file);
      database.exec(`
        DROP TABLE sensei_conversation_practice_attempts;
        ALTER TABLE sensei_conversation_attempts DROP COLUMN facts_patch_sha256;
        ALTER TABLE sensei_conversation_sessions DROP COLUMN order_drink;
        ALTER TABLE sensei_conversation_sessions DROP COLUMN order_quantity;
        ALTER TABLE sensei_conversation_sessions DROP COLUMN order_service;
        ALTER TABLE sensei_conversation_sessions DROP COLUMN order_sugar;
        PRAGMA user_version = 20;
      `);
    }
    await assert.rejects(backupProfile(source, invalid), /order_drink/u);
    {
      using database = new DatabaseSync(file);
      database.exec('PRAGMA user_version = 19');
    }
    await backupProfile(source, legacyCopy);
    {
      using database = new DatabaseSync(join(legacyCopy, progressFilename), { readOnly: true });
      assert.equal(database.prepare('PRAGMA user_version').get().user_version, 19);
    }

    let savedHistory;
    let free;
    const profile = openProgress(file, course);
    try {
      const progress = profile.senseiConversationProgress;
      assert.deepEqual(profile.exportHistory(), unchanged);
      assert.deepEqual(progress.submit(legacySubmission, later), legacyReceipt);
      free = progress.start(sessionRequest(null, freeVersion), now);
      const draft = { drink: 'iced-coffee', quantity: 1 };
      const first = attempt(free.id, 0, { version: freeVersion, facts: draft });
      const [delivery, replay] = await submitInParallel(file, [first, first]);
      assert.deepEqual(delivery, replay);
      assert.deepEqual(delivery.facts, draft);
      assert.equal(profile.exportHistory().senseiConversation.attempts.length, 2);

      const second = attempt(free.id, 1, { version: freeVersion, facts: { service: 'here', sugar: 'with' } });
      const other = attempt(free.id, 1, { version: freeVersion, facts: { service: 'takeaway', sugar: 'without' } });
      const delivered = await submitInParallel(file, [second, other]);
      assert.equal(delivered.filter(Boolean).length, 1);
      const winner = delivered.find(Boolean);
      assert.deepEqual(progress.snapshot(freeVersion), { session: winner.session, facts: winner.facts });
      assert.deepEqual(progress.submit(first, later).facts, winner.facts);
      assert.deepEqual(progress.snapshot(freeVersion).facts, winner.facts);
      savedHistory = profile.exportHistory();
      assert.equal(savedHistory.senseiConversation.attempts.length, 3);
      assert.deepEqual(savedHistory.senseiConversation.sessions[1].facts, winner.facts);
      await backupProfile(source, snapshot);
    } finally {
      profile.close();
    }

    await restoreProfile(snapshot, restored);
    const restoredFile = join(restored, progressFilename);
    assert.equal((await readFile(restoredFile)).includes(Buffer.from(privateAnswer)), false);
    const reloaded = openProgress(restoredFile, course);
    try {
      assert.deepEqual(reloaded.exportHistory(), savedHistory);
      assert.deepEqual(reloaded.senseiConversationProgress.snapshot(freeVersion).facts, savedHistory.senseiConversation.sessions[1].facts);
      assert.deepEqual(reloaded.senseiConversationProgress.submit(legacySubmission, later), legacyReceipt);
    } finally {
      reloaded.close();
    }
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('разбор выбирает последнюю завершённую сессию нужной версии и возвращает только её факты и оценки', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  assert.equal(progress.report(freeVersion), null);
  const free = progress.start(sessionRequest(null, freeVersion), now);
  assert.equal(progress.report(freeVersion, free.id), null);
  assert.equal(progress.report(freeVersion), null);
  assert.equal(progress.submitPractice(practiceAttempt(free.id), now), null);
  const legacy = progress.start(sessionRequest(), now);
  progress.submit(attempt(legacy.id, 0, { stepCount: 1 }), now);
  progress.submit(attempt(free.id, 0, { version: freeVersion, result: 'review', assisted: true }), now);
  progress.submit(attempt(free.id, 0, { version: freeVersion, facts: { sugar: 'with' } }), now);
  progress.submit(attempt(free.id, 1, { version: freeVersion, facts: { service: 'here' } }), later);
  const expected = {
    sessionId: free.id, completedAt: later.toISOString(), facts: { service: 'here', sugar: 'with' },
    attempts: [
      { stepId: 'step-1', outcome: 'review', assisted: true },
      { stepId: 'step-1', outcome: 'accepted', assisted: false },
      { stepId: 'step-2', outcome: 'accepted', assisted: false },
    ],
    practice: [],
  };
  assert.deepEqual(progress.report(freeVersion), expected);
  assert.deepEqual(progress.report(freeVersion, free.id), expected);
  assert.equal(progress.report(freeVersion, legacy.id), null);
  assert.equal(progress.report(version, free.id), null);
  assert.equal(progress.report('invalid/version', free.id), null);
  assert.equal(progress.report(freeVersion, 'invalid-id'), null);
  assert.equal(progress.report(anotherVersion), null);
  assert.deepEqual(progress.report(version), {
    sessionId: legacy.id, completedAt: now.toISOString(), facts: {},
    attempts: [{ stepId: 'step-1', outcome: 'accepted', assisted: false }], practice: [],
  });
  assert.equal(Object.hasOwn(progress.exportHistory(), 'practiceAttempts'), false);

  const next = progress.start(sessionRequest(free.id, freeVersion), later);
  assert.equal(progress.report(freeVersion, next.id), null);
  assert.deepEqual(progress.report(freeVersion), expected);
  progress.submit(attempt(next.id, 0, { version: freeVersion, stepCount: 1 }), later);
  assert.equal(progress.report(freeVersion).sessionId, next.id);
  assert.deepEqual(progress.report(freeVersion, free.id), expected);
  assert.equal(progress.report(version).sessionId, legacy.id);
});

test('практика принимает точный повтор с прежней оценкой и актуальным счётчиком после зачёта', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const session = progress.start(sessionRequest(null, freeVersion), now);
  const lesson = attempt(session.id, 0, { version: freeVersion, stepCount: 1, assisted: true });
  progress.submit(lesson, now);
  const next = progress.start(sessionRequest(session.id, freeVersion), later);
  const wrong = practiceAttempt(session.id);
  for (const change of [
    { version }, { sessionId: randomUUID() }, { sessionId: next.id }, { requestId: 'not-uuid' },
    { requestId: session.id }, { requestId: lesson.requestId }, { itemId: 'bad/item' },
    { optionId: privateAnswer }, { optionId: 'o'.repeat(121) }, { correct: 0 },
  ]) {
    assert.equal(progress.submitPractice({ ...wrong, ...change }, now), null);
  }
  assert.equal(progress.submitPractice(wrong, new Date(NaN)), null);
  const fail = { itemId: wrong.itemId, correct: false, attempts: 1, passed: false };
  assert.deepEqual(progress.submitPractice(wrong, now), fail);
  assert.deepEqual(progress.submitPractice(wrong, later), fail);
  for (const change of [{ optionId: 'different' }, { itemId: 'another-item' }, { correct: true }]) {
    assert.equal(progress.submitPractice({ ...wrong, ...change }, now), null);
  }
  assert.equal(progress.submit(attempt(next.id, 0, { version: freeVersion, requestId: wrong.requestId }), now), null);
  assert.equal(progress.start({ ...sessionRequest(null, anotherVersion), requestId: wrong.requestId }, now), null);
  const correct = practiceAttempt(session.id, { optionId: 'other-choice-for-local-test', correct: true });
  const passed = { itemId: wrong.itemId, correct: true, attempts: 2, passed: true };
  assert.deepEqual(progress.submitPractice(correct, later), passed);
  assert.deepEqual(progress.submitPractice(wrong, later), { ...passed, correct: false });
  assert.deepEqual(progress.submitPractice(correct, now), passed);
  assert.equal(progress.submitPractice(practiceAttempt(session.id), later), null);
  assert.equal(progress.submitPractice(practiceAttempt(session.id, { correct: true }), later), null);
  const otherItem = practiceAttempt(session.id, { itemId: 'practice-sugar' });
  assert.deepEqual(progress.submitPractice(otherItem, later),
    { itemId: otherItem.itemId, correct: false, attempts: 1, passed: false });
  assert.deepEqual(progress.report(freeVersion, session.id).practice, [
    { itemId: wrong.itemId, attempts: 2, passed: true },
    { itemId: otherItem.itemId, attempts: 1, passed: false },
  ]);
  assert.equal(progress.report(freeVersion, next.id), null);
  const history = progress.exportHistory();
  assert.equal(history.attempts.length, 1);
  assert.equal(history.practiceAttempts.length, 3);
  assert.equal(history.practiceAttempts[0].createdAt, now.toISOString());
  assert.equal(history.practiceAttempts[1].createdAt, later.toISOString());
  assert.doesNotMatch(JSON.stringify(history), /choice-for-local-test|hash|5ee07b1f/u);
  const hashed = createHash('sha256').update(wrong.optionId).digest('hex');
  assert.equal(database.prepare(`
    SELECT option_sha256 AS fingerprint FROM sensei_conversation_practice_attempts WHERE request_id = ?
  `).get(wrong.requestId).fingerprint, hashed);
  assert.deepEqual(progress.current(freeVersion), next);
});

test('миграция v20 и резерв v21 сохраняют отчёты и параллельные квитанции практики', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-practice-'));
  const source = join(workspace, 'source');
  const file = join(source, progressFilename);
  const v20Snapshot = join(workspace, 'snapshot-v20');
  const v21Snapshot = join(workspace, 'snapshot-v21');
  const restored = join(workspace, 'restored');
  const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
  try {
    await mkdir(source);
    const previous = openProgress(file, course);
    let unchanged;
    let legacyId;
    try {
      const progress = previous.senseiConversationProgress;
      legacyId = progress.start(sessionRequest(), now).id;
      progress.submit(attempt(legacyId, 0, { stepCount: 1 }), now);
      unchanged = previous.exportHistory();
    } finally {
      previous.close();
    }

    {
      using database = new DatabaseSync(file);
      database.exec('DROP TABLE sensei_conversation_practice_attempts; PRAGMA user_version = 20');
    }
    await backupProfile(source, v20Snapshot);
    {
      using database = new DatabaseSync(join(v20Snapshot, progressFilename), { readOnly: true });
      assert.equal(database.prepare('PRAGMA user_version').get().user_version, 20);
    }

    const profile = openProgress(file, course);
    let savedHistory;
    let wrong;
    try {
      const progress = profile.senseiConversationProgress;
      assert.deepEqual(profile.exportHistory(), unchanged);
      assert.deepEqual(progress.report(version, legacyId).practice, []);
      wrong = practiceAttempt(legacyId, { version });
      const [delivery, replay] = await submitInParallel(file, [wrong, wrong], 'submitPractice');
      assert.deepEqual(delivery, replay);
      assert.deepEqual(delivery, { itemId: wrong.itemId, correct: false, attempts: 1, passed: false });

      const pass = practiceAttempt(legacyId, { version, correct: true, optionId: 'true-choice' });
      const other = practiceAttempt(legacyId, { version, correct: true, optionId: 'another-choice' });
      const delivered = await submitInParallel(file, [pass, other], 'submitPractice');
      assert.equal(delivered.filter(Boolean).length, 1);
      assert.deepEqual(progress.report(version, legacyId).practice, [{ itemId: wrong.itemId, attempts: 2, passed: true }]);
      savedHistory = profile.exportHistory();
      assert.equal(savedHistory.senseiConversation.practiceAttempts.length, 2);
      assert.deepEqual(savedHistory.senseiConversation.attempts, unchanged.senseiConversation.attempts);
      assert.deepEqual(savedHistory.memory, unchanged.memory);
      await backupProfile(source, v21Snapshot);
    } finally {
      profile.close();
    }

    await restoreProfile(v21Snapshot, restored);
    const restoredFile = join(restored, progressFilename);
    assert.equal((await readFile(restoredFile)).includes(Buffer.from(wrong.optionId)), false);
    const reloaded = openProgress(restoredFile, course);
    try {
      assert.deepEqual(reloaded.exportHistory(), savedHistory);
      assert.deepEqual(reloaded.senseiConversationProgress.submitPractice(wrong, later),
        { itemId: wrong.itemId, correct: false, attempts: 2, passed: true });
      assert.deepEqual(reloaded.senseiConversationProgress.report(version, legacyId).practice,
        [{ itemId: wrong.itemId, attempts: 2, passed: true }]);
      assert.deepEqual(reloaded.exportHistory(), savedHistory);
    } finally {
      reloaded.close();
    }
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
