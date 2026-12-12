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
import { meetingVersion } from '../lib/sensei-meeting.mjs';

const version = 'sensei-conversation-v1';
const anotherVersion = 'sensei-conversation-v2';
const freeVersion = 'sensei-conversation-free-v1';
const cafeAssessment = 'sensei-assessment-cafe-v1';
const meetingAssessment = 'sensei-assessment-meeting-v1';
const now = new Date('2026-12-11T12:00:00.000Z');
const later = new Date('2026-12-11T13:00:00.000Z');
const privateAnswer = '合成テスト用の返事 5ee07b1f';
const transferDrink = 'sensei-transfer-drink';
const transferService = 'sensei-transfer-service';
const transferSugar = 'sensei-transfer-sugar';
const transferMeetingPlace = 'sensei-transfer-meeting-place';
const transferMeetingTime = 'sensei-transfer-meeting-time';
const transferMeetingConfirmation = 'sensei-transfer-meeting-confirmation';
const addHours = (date, hours) => new Date(date.getTime() + hours * 3600000);
const dropHintSchema = `
  ALTER TABLE attempts DROP COLUMN active_answer_ms;
  ALTER TABLE sensei_cafe_attempts DROP COLUMN criteria_json;
  ALTER TABLE sensei_cafe_attempts DROP COLUMN needs_review;
  DROP TABLE sensei_listening_preferences;
  DROP TABLE sensei_preferences;
  DROP TABLE sensei_conversation_hints;
  ALTER TABLE sensei_conversation_attempts DROP COLUMN requested_assisted;
`;
const dropMeetingColumns = `
  ALTER TABLE sensei_conversation_sessions DROP COLUMN meeting_place;
  ALTER TABLE sensei_conversation_sessions DROP COLUMN meeting_time;
  ALTER TABLE sensei_conversation_sessions DROP COLUMN meeting_confirmed;
`;

function sessionRequest(previousId = null, contentVersion = version) {
  return { version: contentVersion, requestId: randomUUID(), previousId };
}

function attempt(sessionId, stepIndex = 0, overrides = {}) {
  return { version, sessionId, stepId: `step-${stepIndex + 1}`, stepIndex, stepCount: 2,
    requestId: randomUUID(), answer: privateAnswer, assisted: false, result: 'accepted', ...overrides };
}

async function submitInParallel(file, deliveries, method = 'submit', when = now) {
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
  const workers = deliveries.map((input, index) => new Worker(source, {
    eval: true, workerData: { file, gate, moduleUrl, method: typeof method === 'string' ? method : method[index],
      input, now: when },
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

function transferAttempt(sessionId, overrides = {}) {
  return { sessionId, requestId: randomUUID(), itemId: transferDrink, answer: privateAnswer, correct: false, ...overrides };
}

test('подсказки открываются явно по очереди, учитываются при ответе и не смешиваются между сценами', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const cafe = progress.start(sessionRequest(), now);
  const free = progress.start(sessionRequest(null, freeVersion), now);
  const meeting = progress.start(sessionRequest(null, meetingVersion), now);
  const hint = { version, sessionId: cafe.id, stepId: 'order-tea', stepIndex: 0, level: 1 };
  assert.equal(Object.hasOwn(progress.exportHistory(), 'hints'), false);
  assert.equal(progress.recordHint({ ...hint, level: 2 }, now), null);
  for (const change of [{ version: freeVersion }, { sessionId: free.id }, { stepIndex: 1 }, { level: '1' }]) {
    assert.equal(progress.recordHint({ ...hint, ...change }, now), null);
  }
  assert.equal(progress.recordHint(hint, new Date(NaN)), null);

  const prior = attempt(cafe.id, 0, { stepId: 'order-tea', result: 'retry' });
  assert.equal(progress.submit(prior, now).feedback.assisted, false);
  assert.equal(progress.recordHint({ ...hint, stepId: 'takeaway' }, now), null);
  assert.equal(progress.recordHint(hint, now), 1);
  assert.equal(progress.recordHint(hint, later), 1);
  assert.equal(progress.recordHint({ ...hint, level: 2 }, later), 2);
  assert.equal(progress.recordHint(hint, later), 2);
  assert.equal(progress.recordHint({ ...hint, level: 2 }, later), 2);
  assert.deepEqual(progress.current(version), cafe);
  assert.equal(progress.hintLevel(cafe.id, 'order-tea'), 2);
  assert.equal(progress.hintLevel(free.id, 'order-tea'), 0);
  assert.equal(progress.hintLevel(meeting.id, 'order-tea'), 0);
  assert.equal(progress.exportHistory().attempts.length, 1);
  assert.equal(progress.submit(prior, later).feedback.assisted, false);
  assert.equal(progress.submit({ ...prior, assisted: true }, later), null);
  const accepted = attempt(cafe.id, 0, { stepId: 'order-tea' });
  assert.equal(progress.submit(accepted, later).feedback.assisted, true);
  assert.equal(progress.submit(accepted, later).feedback.assisted, true);
  assert.equal(progress.submit({ ...accepted, assisted: true }, later), null);
  assert.equal(progress.recordHint(hint, later), null);
  assert.equal(progress.recordHint({ ...hint, stepIndex: 1 }, later), null);
  assert.equal(progress.hintLevel(cafe.id, 'order-tea'), 0);
  assert.equal(progress.submit(attempt(cafe.id, 1, { stepId: 'takeaway', assisted: true }), later).feedback.assisted, true);
  assert.equal(progress.recordHint({ ...hint, stepId: 'takeaway', stepIndex: 1 }, later), null);

  const freeHint = { ...hint, version: freeVersion, sessionId: free.id };
  assert.equal(progress.recordHint(freeHint, now), 1);
  assert.equal(progress.submit(attempt(free.id, 0, { version: freeVersion, stepId: 'takeaway' }), now), null);
  const meetingHint = { ...hint, version: meetingVersion, sessionId: meeting.id, stepId: 'meeting-place' };
  assert.equal(progress.recordHint(meetingHint, now), 1);
  assert.equal(progress.submit(attempt(meeting.id, 0, {
    version: meetingVersion, stepId: 'meeting-place', stepCount: 1, facts: { meetingPlace: 'east-exit' },
  }), later).feedback.assisted, true);
  assert.deepEqual(progress.report(meetingVersion).attempts, [{ stepId: 'meeting-place', outcome: 'accepted', assisted: true }]);
  assert.ok(progress.transferSchedule(addHours(later, 72)).some(item =>
    item.sessionId === meeting.id && item.itemId === transferMeetingPlace && item.status === 'due'));
  const exported = progress.exportHistory();
  assert.deepEqual(exported.hints.map(({ sequence, ...event }) => event), [
    { sessionId: cafe.id, stepId: 'order-tea', stepIndex: 0, level: 1, createdAt: now.toISOString() },
    { sessionId: cafe.id, stepId: 'order-tea', stepIndex: 0, level: 2, createdAt: later.toISOString() },
    { sessionId: free.id, stepId: 'order-tea', stepIndex: 0, level: 1, createdAt: now.toISOString() },
    { sessionId: meeting.id, stepId: 'meeting-place', stepIndex: 0, level: 1, createdAt: now.toISOString() },
  ]);
  assert.equal(JSON.stringify(exported).includes(privateAnswer), false);
});

test('миграция v22, резерв и перезапуск сохраняют подсказку и прежние квитанции', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-hints-'));
  const source = join(workspace, 'source');
  const file = join(source, progressFilename);
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
  try {
    await mkdir(source);
    let prior;
    let assistedPrior;
    let hint;
    let unchanged;
    const previous = openProgress(file, course);
    try {
      const progress = previous.senseiConversationProgress;
      const { id } = progress.start(sessionRequest(null, freeVersion), now);
      const base = { version: freeVersion, stepId: 'order-tea', result: 'retry' };
      prior = attempt(id, 0, base);
      assistedPrior = attempt(id, 0, { ...base, assisted: true });
      progress.submit(prior, now);
      progress.submit(assistedPrior, now);
      hint = { version: freeVersion, sessionId: id, stepId: 'order-tea', stepIndex: 0, level: 1 };
      unchanged = previous.exportHistory();
    } finally {
      previous.close();
    }
    {
      using database = new DatabaseSync(file);
      database.exec(dropHintSchema);
      database.exec('PRAGMA user_version = 22');
    }
    const migrated = openProgress(file, course);
    try {
      assert.deepEqual(migrated.exportHistory(), unchanged);
      const progress = migrated.senseiConversationProgress;
      assert.equal(progress.recordHint(hint, later), 1);
      await backupProfile(source, snapshot);
    } finally {
      migrated.close();
    }
    await restoreProfile(snapshot, restored);
    for (const directory of [source, restored]) {
      const reloaded = openProgress(join(directory, progressFilename), course);
      try {
        const progress = reloaded.senseiConversationProgress;
        assert.equal(progress.hintLevel(hint.sessionId, hint.stepId), 1);
        assert.equal(progress.recordHint(hint, addHours(later, 1)), 1);
        assert.equal(progress.submit(prior, later).feedback.assisted, false);
        assert.equal(progress.submit(assistedPrior, later).feedback.assisted, true);
        assert.equal(progress.submit({ ...assistedPrior, assisted: false }, later), null);
        assert.equal(reloaded.exportHistory().senseiConversation.hints[0].createdAt, later.toISOString());
        const accepted = attempt(hint.sessionId, 0, { version: freeVersion, stepId: hint.stepId });
        assert.equal(progress.submit(accepted, later).feedback.assisted, true);
      } finally {
        reloaded.close();
      }
    }
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('параллельное открытие пишет один уровень, а гонка с ответом учитывает порядок транзакций', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-hints-race-'));
  const file = join(workspace, progressFilename);
  try {
    using database = new DatabaseSync(file);
    migrateProgress(database);
    const progress = openSenseiConversationProgress(database);
    const { id } = progress.start(sessionRequest(), now);
    const hint = { version, sessionId: id, stepId: 'order-tea', stepIndex: 0, level: 1 };
    assert.deepEqual(await submitInParallel(file, [hint, hint], 'recordHint'), [1, 1]);
    assert.equal(progress.exportHistory().hints.length, 1);
    assert.equal(progress.submit(attempt(id, 0, { stepId: 'order-tea' }), now).feedback.assisted, true);
    const nextHint = { ...hint, stepId: 'takeaway', stepIndex: 1 };
    const next = attempt(id, 1, { stepId: 'takeaway' });
    const [opened, accepted] = await submitInParallel(file, [nextHint, next], ['recordHint', 'submit'], later);
    assert.ok(opened === null || opened === 1);
    assert.equal(accepted.session.status, 'completed');
    assert.equal(accepted.feedback.assisted, opened === 1);
    assert.equal(progress.exportHistory().hints.length, opened === 1 ? 2 : 1);
    assert.equal(progress.submit(next, later).feedback.assisted, accepted.feedback.assisted);
    assert.equal(progress.recordHint(nextHint, later), null);
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('итоговая проверка сохраняет каждый исход один раз и разделяет итоги двух сцен и обучения', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const learning = progress.start(sessionRequest(), now);
  progress.submit(attempt(learning.id, 0, { result: 'retry' }), now);
  const cases = [
    [cafeAssessment, ['order-tea', 'takeaway', 'no-sugar']],
    [meetingAssessment, ['meeting-place', 'meeting-time', 'meeting-confirmation']],
  ];
  for (const [assessment, steps] of cases) {
    const active = progress.start(sessionRequest(null, assessment), now);
    const submissions = ['retry', 'review', 'accepted'].map((result, index) => attempt(active.id, index, {
      version: assessment, stepId: steps[index], stepCount: 3, result,
    }));
    const [first, second, third] = submissions;
    assert.equal(progress.recordHint({ ...first, level: 1 }, now), null);
    assert.equal(progress.submit({ ...first, assisted: true }, now), null);
    assert.equal(progress.submit({ ...first, stepCount: 2 }, now), null);
    assert.equal(progress.submit({ ...first, version }, now), null);
    assert.equal(progress.submit({ ...first, result: 'accepted', facts: { quantity: 1 } }, now), null);
    assert.deepEqual(progress.current(assessment), active);
    assert.equal(progress.submit(first, now).session.stepIndex, 1);
    assert.equal(progress.submit({ ...first, requestId: randomUUID() }, now), null);
    assert.equal(progress.submit({ ...first, answer: '別の返事' }, now), null);
    assert.equal(progress.submit({ ...first, result: 'accepted' }, now), null);
    assert.equal(progress.submit(first, later).feedback.outcome, 'retry');
    assert.equal(progress.submit(second, now).session.stepIndex, 2);
    assert.equal(progress.report(assessment), null);
    assert.equal(progress.report(assessment, active.id), null);
    const exportedDuring = progress.exportHistory().attempts;
    assert.equal(exportedDuring.find(row => row.sessionId === learning.id).outcome, 'retry');
    assert.deepEqual(exportedDuring.filter(row => row.sessionId === active.id).map(row => row.id), [first.requestId, second.requestId]);
    assert.ok(exportedDuring.filter(row => row.sessionId === active.id).every(row => !Object.hasOwn(row, 'outcome')));
    assert.equal(progress.submit({ ...second, requestId: randomUUID() }, now), null);
    const completed = progress.submit(third, later);
    assert.deepEqual(completed, {
      session: { id: active.id, status: 'completed', stepIndex: 3 },
      feedback: { outcome: 'accepted', stepId: third.stepId, assisted: false },
    });
    assert.deepEqual(progress.submit(third, later), completed);
    assert.deepEqual(progress.submit(first, later), {
      session: completed.session, feedback: { outcome: 'retry', stepId: first.stepId, assisted: false },
    });
    assert.deepEqual(progress.report(assessment), {
      sessionId: active.id, completedAt: later.toISOString(), facts: {}, practice: [],
      attempts: submissions.map(({ stepId, result }) => ({ stepId, outcome: result, assisted: false })),
    });
    assert.equal(progress.submitPractice(practiceAttempt(active.id, { version: assessment }), later), null);
    assert.equal(progress.submitTransfer(transferAttempt(active.id), addHours(later, 72)), null);
    const next = progress.start(sessionRequest(active.id, assessment), later);
    assert.equal(progress.submit(third, later), null);
    assert.deepEqual(progress.current(assessment), next);
    assert.equal(progress.report(assessment, active.id).sessionId, active.id);
    assert.equal(progress.report(version, active.id), null);
  }
  assert.deepEqual(progress.current(version), learning);
  assert.deepEqual(progress.transferSchedule(addHours(later, 72)), []);
  const exported = progress.exportHistory();
  assert.equal(exported.attempts.length, 7);
  assert.ok(exported.attempts.every(row => Object.hasOwn(row, 'outcome')));
  assert.equal(Object.hasOwn(exported, 'hints'), false);
  assert.equal(Object.hasOwn(exported, 'practiceAttempts'), false);
  assert.equal(JSON.stringify(exported).includes(privateAnswer), false);
});

test('при наличии зарегистрированной подсказки проверка отклоняет ответ', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const active = progress.start(sessionRequest(null, cafeAssessment), now);
  const first = attempt(active.id, 0, { version: cafeAssessment, stepCount: 3 });
  database.prepare(`INSERT INTO sensei_conversation_hints (session_id, step_id, step_index, level, created_at)
    VALUES (?, ?, 0, 1, ?)`).run(active.id, first.stepId, now.toISOString());
  assert.equal(progress.submit(first, now), null);
  assert.deepEqual(progress.current(cafeAssessment), active);
  assert.deepEqual(progress.exportHistory().attempts, []);
});

test('итоговая проверка возобновляется с прежнего шага после гонки запросов, резерва и перезапуска', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-assessment-'));
  const source = join(workspace, 'source');
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  const file = join(source, progressFilename);
  const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
  try {
    await mkdir(source);
    let active;
    let first;
    let middle;
    const profile = openProgress(file, course);
    try {
      const progress = profile.senseiConversationProgress;
      active = progress.start(sessionRequest(null, cafeAssessment), now);
      first = attempt(active.id, 0, { version: cafeAssessment, stepCount: 3, result: 'retry' });
      const [delivery, replay] = await submitInParallel(file, [first, first]);
      assert.deepEqual(replay, delivery);
      assert.equal(delivery.session.stepIndex, 1);
      middle = attempt(active.id, 1, { version: cafeAssessment, stepCount: 3, result: 'review' });
      const rival = { ...middle, requestId: randomUUID(), result: 'accepted' };
      const receipts = await submitInParallel(file, [middle, rival]);
      assert.equal(receipts.filter(Boolean).length, 1);
      if (!receipts[0]) middle = rival;
      assert.equal(progress.current(cafeAssessment).stepIndex, 2);
      assert.equal(profile.exportHistory().senseiConversation.attempts.length, 2);
      await backupProfile(source, snapshot);
    } finally {
      profile.close();
    }
    await restoreProfile(snapshot, restored);
    for (const directory of [source, restored]) {
      const reloaded = openProgress(join(directory, progressFilename), course);
      try {
        const progress = reloaded.senseiConversationProgress;
        assert.deepEqual(progress.current(cafeAssessment), { ...active, stepIndex: 2 });
        assert.equal(progress.report(cafeAssessment), null);
        assert.equal(progress.submit(first, later).feedback.outcome, 'retry');
        assert.equal(progress.submit(middle, later).feedback.outcome, middle.result);
        const final = attempt(active.id, 2, { version: cafeAssessment, stepCount: 3, result: 'review' });
        assert.equal(progress.submit(final, later).session.status, 'completed');
        assert.deepEqual(progress.report(cafeAssessment).attempts.map(item => item.outcome),
          ['retry', middle.result, 'review']);
      } finally {
        reloaded.close();
      }
    }
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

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
        ALTER TABLE sensei_cafe_attempts DROP COLUMN criteria_json;
        ALTER TABLE sensei_cafe_attempts DROP COLUMN needs_review;
        DROP TABLE sensei_listening_preferences;
        DROP TABLE sensei_preferences;
        DROP TABLE sensei_conversation_hints;
        DROP TABLE sensei_conversation_practice_attempts;
        DROP TABLE sensei_conversation_attempts;
        DROP TABLE sensei_conversation_sessions;
        ALTER TABLE attempts DROP COLUMN active_answer_ms;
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
      database.exec(dropHintSchema);
      database.exec(dropMeetingColumns);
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

test('миграция v20 и последующий резерв сохраняют отчёты и параллельные квитанции практики', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-practice-'));
  const source = join(workspace, 'source');
  const file = join(source, progressFilename);
  const v20Snapshot = join(workspace, 'snapshot-v20');
  const snapshot = join(workspace, 'snapshot');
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
      database.exec(dropHintSchema);
      database.exec(dropMeetingColumns);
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
      wrong = practiceAttempt(legacyId, { version, attemptRevision: 0 });
      const rivals = [wrong, { ...wrong, requestId: randomUUID() }];
      const receipts = await submitInParallel(file, rivals, 'submitPractice');
      assert.equal(receipts.filter(Boolean).length, 1);
      wrong = rivals[receipts.findIndex(Boolean)];
      const [delivery, replay] = await submitInParallel(file, [wrong, wrong], 'submitPractice');
      assert.deepEqual(delivery, replay);
      assert.deepEqual(delivery, { itemId: wrong.itemId, correct: false, attempts: 1, passed: false });

      const pass = practiceAttempt(legacyId, { version, attemptRevision: 1, correct: true, optionId: 'true-choice' });
      const other = practiceAttempt(legacyId, { version, attemptRevision: 1, correct: true, optionId: 'another-choice' });
      const delivered = await submitInParallel(file, [pass, other], 'submitPractice');
      assert.equal(delivered.filter(Boolean).length, 1);
      assert.deepEqual(progress.report(version, legacyId).practice, [{ itemId: wrong.itemId, attempts: 2, passed: true }]);
      savedHistory = profile.exportHistory();
      assert.equal(savedHistory.senseiConversation.practiceAttempts.length, 2);
      assert.deepEqual(savedHistory.senseiConversation.attempts, unchanged.senseiConversation.attempts);
      assert.deepEqual(savedHistory.memory, unchanged.memory);
      await backupProfile(source, snapshot);
    } finally {
      profile.close();
    }

    await restoreProfile(snapshot, restored);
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

test('перенос появляется после завершения разговора, ждёт 72 часа UTC и учитывает только трудности', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  assert.deepEqual(progress.transferSchedule(now), []);
  const other = progress.start(sessionRequest(null, anotherVersion), now);
  progress.submit(attempt(other.id, 0, {
    version: anotherVersion, stepId: 'no-sugar', stepCount: 1, assisted: true,
  }), now);
  const session = progress.start(sessionRequest(), now);
  const first = { stepId: 'order-tea', stepCount: 3 };
  const second = { stepId: 'takeaway', stepCount: 3 };
  const third = { stepId: 'no-sugar', stepCount: 3 };
  progress.submit(attempt(session.id, 0, { ...first, result: 'retry' }), now);
  progress.submit(attempt(session.id, 0, first), later);
  progress.submit(attempt(session.id, 1, { ...second, assisted: true }), later);
  progress.submit(attempt(session.id, 2, { ...third, assisted: true, result: 'review' }), later);
  const completed = addHours(now, 96);
  assert.deepEqual(progress.transferSchedule(completed), []);
  assert.equal(progress.canSubmitTransfer(transferAttempt(session.id), completed), false);
  assert.ok(progress.submit(attempt(session.id, 2, third), completed));

  const due = addHours(completed, 72);
  const waiting = [transferDrink, transferService].map(itemId => ({
    sessionId: session.id, itemId, status: 'waiting', dueAt: due.toISOString(),
  }));
  const next = progress.start(sessionRequest(null, freeVersion), completed);
  progress.submit(attempt(next.id, 0, { version: freeVersion, ...first, result: 'retry' }), completed);
  assert.deepEqual(progress.transferSchedule(completed), waiting);
  assert.deepEqual(progress.transferSchedule(new Date(due.getTime() - 1)), waiting);
  assert.deepEqual(progress.transferSchedule(due), waiting.map(row => ({ ...row, status: 'due' })));
  assert.equal(progress.canSubmitTransfer(transferAttempt(session.id), due), true);
  assert.equal(progress.canSubmitTransfer(transferAttempt(session.id, { itemId: transferSugar }), due), false);
  assert.equal(progress.canSubmitTransfer(transferAttempt(next.id), due), false);
  assert.equal(progress.canSubmitTransfer(transferAttempt(other.id, { itemId: transferSugar }), due), false);
  assert.deepEqual(progress.transferSchedule(new Date(NaN)), []);
  assert.equal(progress.submitPractice(practiceAttempt(session.id, { version, itemId: transferDrink }), due), null);
  assert.equal(progress.submitPractice(practiceAttempt(session.id, { version, itemId: 'sensei-transfer-other' }), due), null);
});

test('ранний и чужой ответ не принимаются, зачёт закрывает цикл, а поздняя завершённая сессия открывает следующий', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const normal = progress.start(sessionRequest(), now);
  const order = { stepId: 'order-tea', stepCount: 1 };
  progress.submit(attempt(normal.id, 0, { ...order, result: 'retry' }), now);
  progress.submit(attempt(normal.id, 0, order), later);
  const due = addHours(later, 72);
  const sameStep = progress.start(sessionRequest(normal.id), addHours(now, 20));
  progress.submit(attempt(sameStep.id, 0, { ...order, assisted: true }), addHours(now, 21));
  const waitsForCompletion = progress.start(sessionRequest(null, freeVersion), addHours(now, 25));
  progress.submit(attempt(waitsForCompletion.id, 0, {
    version: freeVersion, ...order, result: 'retry',
  }), addHours(now, 26));
  const wrong = transferAttempt(normal.id);
  const pass = transferAttempt(normal.id, { correct: true });
  assert.deepEqual(progress.transferSchedule(due), [{
    sessionId: normal.id, itemId: transferDrink, status: 'due', dueAt: due.toISOString(),
  }]);
  assert.equal(progress.canSubmitTransfer(wrong, new Date(due.getTime() - 1)), false);
  assert.equal(progress.submitTransfer(wrong, new Date(due.getTime() - 1)), null);
  assert.equal(progress.canSubmitTransfer({ ...wrong, sessionId: sameStep.id }, due), false);
  assert.equal(progress.submitTransfer({ ...wrong, sessionId: sameStep.id }, due), null);
  for (const change of [
    { answer: ' ' }, { answer: 'あ'.repeat(241) }, { correct: 'yes' },
    { requestId: normal.id }, { sessionId: 'bad' }, { itemId: 'practice-tea' }, { itemId: 'sensei-transfer-other' },
  ]) {
    assert.equal(progress.submitTransfer({ ...wrong, ...change }, due), null);
  }
  const first = { itemId: transferDrink, correct: false, attempts: 1, passed: false };
  const passed = { itemId: transferDrink, correct: true, attempts: 2, passed: true };
  assert.deepEqual(progress.submitTransfer(wrong, due), first);
  assert.deepEqual(progress.submitTransfer(wrong, due), first);
  assert.deepEqual(progress.submitTransfer(pass, due), passed);
  assert.deepEqual(progress.transferSchedule(due), [{
    sessionId: normal.id, itemId: transferDrink, status: 'complete', dueAt: due.toISOString(),
  }]);
  assert.equal(progress.canSubmitTransfer(transferAttempt(normal.id), due), false);
  assert.equal(progress.submitTransfer(transferAttempt(normal.id), due), null);
  assert.equal(progress.canSubmitTransfer(pass, due), true);
  assert.equal(progress.submitTransfer({ ...pass, answer: privateAnswer + ' ' }, due), null);

  // Completion exactly at the previous pass does not open a new cycle.
  const sameTime = progress.start(sessionRequest(sameStep.id), due);
  progress.submit(attempt(sameTime.id, 0, { ...order, assisted: true }), due);
  assert.equal(progress.transferSchedule(due)[0].status, 'complete');
  const nextCompletion = addHours(due, 1);
  progress.submit(attempt(waitsForCompletion.id, 0, { version: freeVersion, ...order }), nextCompletion);
  const nextDue = addHours(nextCompletion, 72);
  assert.deepEqual(progress.transferSchedule(nextCompletion), [{
    sessionId: waitsForCompletion.id, itemId: transferDrink, status: 'waiting', dueAt: nextDue.toISOString(),
  }]);
  const nextPass = transferAttempt(waitsForCompletion.id, { correct: true });
  assert.equal(progress.canSubmitTransfer(nextPass, nextCompletion), false);
  assert.equal(progress.submitTransfer(nextPass, nextCompletion), null);
  assert.equal(progress.canSubmitTransfer(wrong, nextCompletion), true);
  assert.deepEqual(progress.submitTransfer(wrong, nextCompletion), { ...passed, correct: false });
  assert.deepEqual(progress.submitTransfer(pass, nextCompletion), passed);
  assert.equal(progress.canSubmitTransfer({ ...pass, sessionId: waitsForCompletion.id }, nextDue), false);
  assert.equal(progress.submitTransfer({ ...pass, sessionId: waitsForCompletion.id }, nextDue), null);
  assert.deepEqual(progress.submitTransfer(nextPass, nextDue), { ...passed, attempts: 1 });
  assert.deepEqual(progress.transferSchedule(nextDue), [{
    sessionId: waitsForCompletion.id, itemId: transferDrink, status: 'complete', dueAt: nextDue.toISOString(),
  }]);
});

test('повторная доставка переноса атомарна, а его история сохраняется после перезапуска отдельно от разбора', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-transfer-'));
  const file = join(workspace, progressFilename);
  const due = addHours(now, 72);
  let session;
  try {
    {
      using database = new DatabaseSync(file);
      migrateProgress(database);
      const progress = openSenseiConversationProgress(database);
      session = progress.start(sessionRequest(null, freeVersion), now);
      progress.submit(attempt(session.id, 0, {
        version: freeVersion, stepId: 'no-sugar', stepCount: 1, assisted: true,
      }), now);
      assert.ok(progress.submitPractice(practiceAttempt(session.id, { itemId: 'practice-sugar' }), now));
    }

    const wrong = transferAttempt(session.id, { itemId: transferSugar });
    const [delivery, replay] = await submitInParallel(file, [wrong, wrong], 'submitTransfer', due);
    assert.deepEqual(delivery, replay);
    assert.deepEqual(delivery, { itemId: transferSugar, correct: false, attempts: 1, passed: false });
    const first = transferAttempt(session.id, { itemId: transferSugar, correct: true });
    const second = transferAttempt(session.id, { itemId: transferSugar, correct: true });
    const recorded = await submitInParallel(file, [first, second], 'submitTransfer', due);
    assert.equal(recorded.filter(Boolean).length, 1);

    using reopened = new DatabaseSync(file);
    const progress = openSenseiConversationProgress(reopened);
    assert.equal(reopened.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
    assert.deepEqual(progress.transferSchedule(due), [{
      sessionId: session.id, itemId: transferSugar, status: 'complete', dueAt: due.toISOString(),
    }]);
    assert.deepEqual(progress.report(freeVersion, session.id).practice,
      [{ itemId: 'practice-sugar', attempts: 1, passed: false }]);
    assert.deepEqual(progress.submitTransfer(wrong, due), { itemId: transferSugar, correct: false, attempts: 2, passed: true });
    const exported = progress.exportHistory();
    assert.deepEqual(exported.practiceAttempts.map(({ itemId }) => itemId), ['practice-sugar', transferSugar, transferSugar]);
    assert.doesNotMatch(JSON.stringify(exported), /5ee07b1f|hash/u);
    assert.equal((await readFile(file)).includes(Buffer.from(privateAnswer)), false);
    assert.equal(reopened.prepare(`
      SELECT option_sha256 AS fingerprint FROM sensei_conversation_practice_attempts WHERE request_id = ?
    `).get(wrong.requestId).fingerprint, createHash('sha256').update(privateAnswer).digest('hex'));
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('факты встречи отделены от заказа, сохраняются по шагам и возвращаются в прежних квитанциях', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const meeting = progress.start(sessionRequest(null, meetingVersion), now);
  const free = progress.start(sessionRequest(null, freeVersion), now);
  const guided = progress.start(sessionRequest(), now);
  assert.deepEqual(progress.snapshot(meetingVersion), { session: meeting, facts: {} });

  const place = { meetingPlace: 'station-front' };
  // Use a café step ID to verify transfer eligibility relies on the scene version as well.
  const first = attempt(meeting.id, 0, {
    version: meetingVersion, stepId: 'order-tea', stepCount: 3, assisted: true, facts: place,
  });
  assert.equal(progress.submit(attempt(free.id, 0, { version: freeVersion, facts: place }), now), null);
  assert.equal(progress.submit(attempt(guided.id, 0, { facts: place }), now), null);
  for (const facts of [
    { drink: 'hot-tea' }, { ...place, sugar: 'with' }, { meetingPlace: 'west-exit' }, { meetingTime: '4' },
    { meetingTime: 6 }, { meetingConfirmed: true }, { meetingConfirmed: 'declined' },
  ]) {
    assert.equal(progress.submit({ ...first, facts }, now), null);
  }
  for (const result of ['retry', 'review']) {
    assert.equal(progress.submit({ ...first, result }, now), null);
    const transient = { ...first, requestId: randomUUID(), facts: {}, result };
    assert.deepEqual(progress.submit(transient, now), {
      session: meeting, facts: {}, feedback: { outcome: result, stepId: 'order-tea', assisted: true },
    });
  }
  assert.deepEqual(progress.submit(first, now), {
    session: { ...meeting, stepIndex: 1 }, facts: place,
    feedback: { outcome: 'accepted', stepId: 'order-tea', assisted: true },
  });
  const correction = { meetingPlace: 'east-exit', meetingTime: 4 };
  const second = attempt(meeting.id, 1, {
    version: meetingVersion, stepId: 'meeting-time', stepCount: 3, assisted: true, facts: correction,
  });
  const next = { ...meeting, stepIndex: 2 };
  assert.deepEqual(progress.submit(second, later).facts, correction);
  assert.deepEqual(progress.snapshot(meetingVersion), { session: next, facts: correction });
  assert.deepEqual(progress.submit(first, later), {
    session: next, facts: correction, feedback: { outcome: 'accepted', stepId: 'order-tea', assisted: true },
  });
  assert.equal(progress.submit({ ...first, facts: { meetingPlace: 'east-exit' } }, later), null);
  assert.equal(progress.submit({ ...second, facts: { meetingTime: 5, meetingPlace: 'east-exit' } }, later), null);
  assert.equal(progress.report(meetingVersion, meeting.id), null);
  for (const [column, value] of [['meeting_place', 'west-exit'], ['meeting_time', 6], ['meeting_confirmed', 'declined']]) {
    const statement = database.prepare(`UPDATE sensei_conversation_sessions SET ${column} = ? WHERE id = ?`);
    assert.throws(() => statement.run(value, meeting.id), /CHECK constraint failed/u);
  }
  const confirmation = attempt(meeting.id, 2, {
    version: meetingVersion, stepId: 'meeting-confirmation', stepCount: 3, facts: { meetingConfirmed: 'confirmed' },
  });
  const complete = { ...meeting, status: 'completed', stepIndex: 3 };
  const all = { ...correction, meetingConfirmed: 'confirmed' };
  assert.deepEqual(progress.submit(confirmation, later).facts, all);
  assert.deepEqual(progress.snapshot(meetingVersion), { session: complete, facts: all });
  assert.deepEqual(progress.report(meetingVersion, meeting.id).facts, all);
  assert.equal(progress.report(freeVersion, meeting.id), null);
  assert.deepEqual(progress.snapshot(freeVersion), { session: free, facts: {} });
  assert.deepEqual(progress.snapshot(version), { session: guided, facts: {} });
  const due = addHours(later, 72);
  assert.deepEqual(progress.transferSchedule(due), [{
    sessionId: meeting.id, itemId: transferMeetingTime, status: 'due', dueAt: due.toISOString(),
  }]);
  const history = progress.exportHistory();
  assert.deepEqual(history.sessions[0].facts, all);
  assert.equal(Object.hasOwn(history.sessions[1], 'facts'), false);
  assert.equal(Object.hasOwn(history.sessions[2], 'facts'), false);
  assert.doesNotMatch(JSON.stringify(history), /5ee07b1f|hash/u);
});

test('перенос кафе и встречи сохраняет отдельные сроки, зачёты и новые циклы', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const cafe = progress.start(sessionRequest(null, freeVersion), now);
  const meeting = progress.start(sessionRequest(null, meetingVersion), now);
  const cafeStep = { version: freeVersion, stepId: 'order-tea', stepCount: 2 };
  progress.submit(attempt(cafe.id, 0, { ...cafeStep, result: 'retry' }), now);
  progress.submit(attempt(cafe.id, 0, cafeStep), now);
  progress.submit(attempt(cafe.id, 1, { ...cafeStep, stepId: 'meeting-place', assisted: true }), now);

  const meetingCompleted = addHours(now, 3);
  const meetingStep = { version: meetingVersion, stepCount: 3 };
  progress.submit(attempt(meeting.id, 0, { ...meetingStep, stepId: 'meeting-place', result: 'retry' }), now);
  progress.submit(attempt(meeting.id, 0, { ...meetingStep, stepId: 'meeting-place' }), now);
  progress.submit(attempt(meeting.id, 1, { ...meetingStep, stepId: 'meeting-time', assisted: true }), later);
  progress.submit(attempt(meeting.id, 2, {
    ...meetingStep, stepId: 'meeting-confirmation', assisted: true,
  }), meetingCompleted);

  const cafeDue = addHours(now, 72);
  const meetingDue = addHours(meetingCompleted, 72);
  const schedule = clock => Object.fromEntries(progress.transferSchedule(clock).map(row => [row.itemId, row]));
  const cafeDueRow = { sessionId: cafe.id, itemId: transferDrink, status: 'due', dueAt: cafeDue.toISOString() };
  const meetingDueRow = itemId => ({ sessionId: meeting.id, itemId, status: 'due', dueAt: meetingDue.toISOString() });
  assert.deepEqual(schedule(cafeDue), {
    [transferDrink]: cafeDueRow,
    [transferMeetingPlace]: { ...meetingDueRow(transferMeetingPlace), status: 'waiting' },
    [transferMeetingTime]: { ...meetingDueRow(transferMeetingTime), status: 'waiting' },
    [transferMeetingConfirmation]: { ...meetingDueRow(transferMeetingConfirmation), status: 'waiting' },
  });
  const cafeAnswer = transferAttempt(cafe.id, { correct: true });
  const meetingAnswer = transferAttempt(meeting.id, { itemId: transferMeetingPlace, correct: true });
  assert.equal(progress.canSubmitTransfer(meetingAnswer, cafeDue), false);
  assert.equal(progress.submitTransfer(meetingAnswer, cafeDue), null);
  for (const swapped of [{ ...cafeAnswer, sessionId: meeting.id }, { ...meetingAnswer, sessionId: cafe.id }]) {
    assert.equal(progress.canSubmitTransfer(swapped, meetingDue), false);
    assert.equal(progress.submitTransfer(swapped, meetingDue), null);
  }
  assert.equal(Object.hasOwn(progress.exportHistory(), 'practiceAttempts'), false);

  const meetingPass = { itemId: transferMeetingPlace, correct: true, attempts: 1, passed: true };
  const cafePass = { itemId: transferDrink, correct: true, attempts: 1, passed: true };
  assert.deepEqual(progress.submitTransfer(meetingAnswer, meetingDue), meetingPass);
  assert.deepEqual(schedule(meetingDue), {
    [transferDrink]: cafeDueRow,
    [transferMeetingPlace]: { ...meetingDueRow(transferMeetingPlace), status: 'complete' },
    [transferMeetingTime]: meetingDueRow(transferMeetingTime),
    [transferMeetingConfirmation]: meetingDueRow(transferMeetingConfirmation),
  });
  assert.deepEqual(progress.submitTransfer(cafeAnswer, meetingDue), cafePass);
  assert.deepEqual(schedule(meetingDue)[transferMeetingTime], meetingDueRow(transferMeetingTime));
  assert.deepEqual(schedule(meetingDue)[transferMeetingConfirmation], meetingDueRow(transferMeetingConfirmation));

  const reopenedAt = addHours(meetingDue, 1);
  const repeated = progress.start(sessionRequest(meeting.id, meetingVersion), reopenedAt);
  progress.submit(attempt(repeated.id, 0, {
    ...meetingStep, stepId: 'meeting-place', stepCount: 1, assisted: true,
  }), reopenedAt);
  const expected = schedule(reopenedAt);
  assert.deepEqual(expected[transferMeetingPlace], {
    sessionId: repeated.id, itemId: transferMeetingPlace, status: 'waiting', dueAt: addHours(reopenedAt, 72).toISOString(),
  });
  assert.deepEqual(expected[transferDrink], { ...cafeDueRow, status: 'complete' });
  assert.equal(progress.canSubmitTransfer(meetingAnswer, reopenedAt), true);
  assert.deepEqual(progress.submitTransfer(meetingAnswer, reopenedAt), meetingPass);
  assert.deepEqual(progress.submitTransfer(cafeAnswer, reopenedAt), cafePass);
  assert.deepEqual(schedule(reopenedAt), expected);
  assert.equal(progress.submitTransfer({ ...meetingAnswer, sessionId: repeated.id }, reopenedAt), null);
  assert.deepEqual(progress.exportHistory().practiceAttempts.map(row => row.itemId).sort(),
    [transferDrink, transferMeetingPlace]);
});

test('квитанция из неподходящей сцены не закрывает перенос и не принимается повторно', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const progress = openSenseiConversationProgress(database);
  const cafe = progress.start(sessionRequest(), now);
  progress.submit(attempt(cafe.id, 0, { stepCount: 1, stepId: 'meeting-place', assisted: true }), now);
  const meeting = progress.start(sessionRequest(null, meetingVersion), now);
  progress.submit(attempt(meeting.id, 0, {
    version: meetingVersion, stepCount: 1, stepId: 'meeting-place', assisted: true,
  }), now);
  const due = addHours(now, 72);
  const wrongScene = transferAttempt(cafe.id, { itemId: transferMeetingPlace, correct: true });
  database.prepare(`
    INSERT INTO sensei_conversation_practice_attempts (request_id, session_id, item_id, option_sha256, correct, created_at)
    VALUES (?, ?, ?, ?, 1, ?)
  `).run(wrongScene.requestId, cafe.id, wrongScene.itemId, createHash('sha256').update(wrongScene.answer).digest('hex'),
    due.toISOString());

  assert.deepEqual(progress.transferSchedule(due), [{
    sessionId: meeting.id, itemId: transferMeetingPlace, status: 'due', dueAt: due.toISOString(),
  }]);
  assert.equal(progress.canSubmitTransfer(wrongScene, due), false);
  assert.equal(progress.submitTransfer(wrongScene, due), null);
  const receipt = progress.submitTransfer(transferAttempt(meeting.id, {
    itemId: transferMeetingPlace, correct: true,
  }), due);
  assert.deepEqual(receipt, { itemId: transferMeetingPlace, correct: true, attempts: 1, passed: true });
});

test('миграция v21 и последующий резерв сохраняют детали кафе, текущую встречу и её завершение', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-meeting-'));
  const source = join(workspace, 'source');
  const file = join(source, progressFilename);
  const v21Snapshot = join(workspace, 'snapshot-v21');
  const snapshot = join(workspace, 'snapshot-current');
  const restored = join(workspace, 'restored');
  const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
  try {
    await mkdir(source);
    const previous = openProgress(file, course);
    let unchanged;
    let priorRequest;
    let priorReceipt;
    try {
      const progress = previous.senseiConversationProgress;
      const cafe = progress.start(sessionRequest(null, freeVersion), now);
      priorRequest = attempt(cafe.id, 0, {
        version: freeVersion, stepCount: 1, facts: { quantity: 2, drink: 'hot-tea' },
      });
      priorReceipt = progress.submit(priorRequest, now);
      assert.ok(progress.submitPractice(practiceAttempt(cafe.id), now));
      unchanged = previous.exportHistory();
    } finally {
      previous.close();
    }

    {
      using database = new DatabaseSync(file);
      database.exec(dropHintSchema);
      database.exec(dropMeetingColumns);
      database.exec('PRAGMA user_version = 21');
    }
    await backupProfile(source, v21Snapshot);
    {
      using database = new DatabaseSync(join(v21Snapshot, progressFilename), { readOnly: true });
      assert.equal(database.prepare('PRAGMA user_version').get().user_version, 21);
    }

    let meeting;
    const firstTwoFacts = { meetingPlace: 'station-front', meetingTime: 5 };
    const migrated = openProgress(file, course);
    try {
      assert.deepEqual(migrated.exportHistory(), unchanged);
      const progress = migrated.senseiConversationProgress;
      assert.deepEqual(progress.submit({ ...priorRequest, facts: { drink: 'hot-tea', quantity: 2 } }, later), priorReceipt);
      meeting = progress.start(sessionRequest(null, meetingVersion), later);
      progress.submit(attempt(meeting.id, 0, {
        version: meetingVersion, stepId: 'meeting-place', stepCount: 3, facts: { meetingPlace: 'station-front' },
      }), later);
      progress.submit(attempt(meeting.id, 1, {
        version: meetingVersion, stepId: 'meeting-time', stepCount: 3, facts: { meetingTime: 5 },
      }), later);
      assert.deepEqual(progress.snapshot(meetingVersion), { session: { ...meeting, stepIndex: 2 }, facts: firstTwoFacts });
    } finally {
      migrated.close();
    }

    const reloaded = openProgress(file, course);
    let history;
    try {
      const progress = reloaded.senseiConversationProgress;
      assert.deepEqual(progress.snapshot(meetingVersion), { session: { ...meeting, stepIndex: 2 }, facts: firstTwoFacts });
      progress.submit(attempt(meeting.id, 2, {
        version: meetingVersion, stepId: 'meeting-confirmation', stepCount: 3, facts: { meetingConfirmed: 'confirmed' },
      }), later);
      history = reloaded.exportHistory();
      assert.deepEqual(history.senseiConversation.practiceAttempts, unchanged.senseiConversation.practiceAttempts);
      await backupProfile(source, snapshot);
    } finally {
      reloaded.close();
    }

    await restoreProfile(snapshot, restored);
    const restoredFile = join(restored, progressFilename);
    assert.equal((await readFile(restoredFile)).includes(Buffer.from(privateAnswer)), false);
    {
      using database = new DatabaseSync(restoredFile);
      assert.equal(database.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
    }
    const restoredProfile = openProgress(restoredFile, course);
    try {
      assert.deepEqual(restoredProfile.exportHistory(), history);
      assert.deepEqual(restoredProfile.senseiConversationProgress.report(meetingVersion).facts,
        { ...firstTwoFacts, meetingConfirmed: 'confirmed' });
      assert.deepEqual(restoredProfile.senseiConversationProgress.report(freeVersion).facts, priorReceipt.facts);
    } finally {
      restoredProfile.close();
    }
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('конкурирующие ответы до исправления и разбора записываются один раз на ревизию реплики', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-reply-'));
  const file = join(directory, progressFilename);
  try {
    using database = new DatabaseSync(file);
    migrateProgress(database);
    const store = openSenseiConversationProgress(database);
    const session = store.start(sessionRequest(), now);
    for (const [attemptRevision, result] of ['retry', 'review'].entries()) {
      const first = attempt(session.id, 0, { attemptRevision, result });
      const deliveries = [first, { ...first, requestId: randomUUID() }];
      const receipts = await submitInParallel(file, deliveries);
      assert.equal(receipts.filter(Boolean).length, 1);
      const winner = receipts.findIndex(Boolean);
      assert.deepEqual(store.submit(deliveries[winner], later), receipts[winner]);
      assert.equal(store.attemptRevision(session.id, first.stepId), attemptRevision + 1);
    }
    assert.equal(store.submit(attempt(session.id, 0, { attemptRevision: 2 }), later).session.stepIndex, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
