import { planChange } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { progressFilename } from '../lib/profile.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

const root = resolve(import.meta.dirname, '..');
const hour = 3600000;

async function call(server, path, payload, method = payload === undefined ? 'GET' : 'POST') {
  const response = await fetch(server.url + '/api/' + path, {
    method,
    ...(payload === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

function ageCompletedLesson(profile, date) {
  using database = new DatabaseSync(join(profile, progressFilename));
  const update = database.prepare("UPDATE attempts SET created_at = ? WHERE mode = 'lesson' AND scope_id = 'introductions' AND correct = 1");
  assert.equal(update.run(date).changes, 3);
}

test('Отложенная проверка открывается по сроку и повтор ответа сохраняет прежний прогресс', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-transfers-http-'));
  const profile = join(workspace, 'profile');
  let server, peer;
  const get = async path => {
    const response = await call(server, path);
    assert.equal(response.status, 200);
    return response.data;
  };
  const post = (body, instance = server) => call(instance, 'transfers', body);
  const schedule = data => data.schedule.find(item => item.lessonId === 'introductions');
  try {
    server = await launch(root, profile);
    const locked = await get('transfers');
    const { profileId } = await get('session');
    assert.equal(locked.profileId, profileId);
    assert.deepEqual(locked.units, []);
    assert.deepEqual(locked.solvedIds, []);
    assert.equal(locked.schedule.length, 3);
    assert.ok(locked.schedule.every(item => item.status === 'locked' && item.dueAt === null));
    const answer = { profileId, attemptRevision: 0, attemptContext: locked.attemptContext, version: locked.version, exerciseId: schedule(locked).exerciseId, answer: 'ですか', requestId: randomUUID() };
    assert.equal((await post(answer)).status, 409);

    for (const [exerciseId, value] of [
      ['introductions-topic', 'は'],
      ['introductions-affirmative', '大学生です'],
      ['introductions-question', 'ですか'],
    ]) {
      const saved = await call(server, 'attempts',
        await bindAttempt(server.url, { exerciseId, mode: 'lesson', answer: value, requestId: randomUUID() }));
      assert.equal(saved.status, 200);
      assert.equal(saved.data.result.correct, true);
    }

    const now = Date.now();
    ageCompletedLesson(profile, new Date(now - 71 * hour).toISOString());
    const waiting = await get('transfers');
    const dueAt = new Date(now + hour).toISOString();
    assert.deepEqual(schedule(waiting), { ...schedule(locked), status: 'waiting', dueAt });
    assert.deepEqual(waiting.units, []);
    assert.equal((await post(answer)).status, 409);
    assert.deepEqual((await get('study-plan?mode=today')).transfers, { due: 0, nextDueAt: dueAt });
    assert.ok(!(await get('study-plan?mode=today')).steps.some(step => step.kind === 'transfers'));

    ageCompletedLesson(profile, new Date(now - 73 * hour).toISOString());
    const ready = await get('transfers');
    assert.equal(schedule(ready).status, 'due');
    assert.equal(schedule(ready).dueAt, new Date(now - hour).toISOString());
    assert.deepEqual(ready.units.map(unit => unit.id), ['introductions']);
    const [question] = ready.units[0].exercises;
    assert.equal(question.id, answer.exerciseId);
    assert.equal(Object.hasOwn(question, 'answers'), false);
    assert.equal(Object.hasOwn(question, 'explanation'), false);
    const today = await get('study-plan?mode=today');
    assert.deepEqual(today.transfers, { due: 1, nextDueAt: null });
    assert.equal(today.steps.find(step => step.kind === 'transfers').limit, 1);
    assert.equal((await call(server, 'study-plan?mode=today', await planChange(server, 20), 'PUT')).status, 200);
    assert.equal((await get('study-plan')).minutes, 20);
    assert.equal((await post({ ...answer, version: 'transfers-v0' })).status, 409);
    const before = await get('progress/export');

    assert.equal((await post({ ...answer, attemptRevision: undefined })).status, 409);
    assert.equal(ready.attemptRevisions[answer.exerciseId], 0);
    const race = await Promise.all([1, 2].map(() => post({ ...answer, requestId: randomUUID(), answer: 'です' })));
    assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
    const wrong = race.find(r => r.status === 200);
    assert.equal(wrong.status, 200);
    assert.equal(wrong.data.result.correct, false);
    assert.deepEqual(wrong.data.solvedIds, []);
    assert.equal(schedule(await get('transfers')).status, 'due');
    assert.equal((await post(answer)).status, 409);
    answer.attemptRevision = wrong.data.attemptRevision;
    assert.equal(answer.attemptRevision, 1);
    const [accepted, replay] = await Promise.all([post(answer), post(answer)]);
    assert.equal(accepted.status, 200);
    assert.deepEqual(replay, accepted);
    assert.equal(accepted.data.profileId, profileId);
    assert.equal(accepted.data.result.correct, true);
    assert.equal(accepted.data.result.expected, answer.answer);
    assert.equal(accepted.data.result.source.chapterId, 'introductions');
    assert.equal(accepted.data.result.source.position.kind, 'json-pointer');
    assert.deepEqual(accepted.data.solvedIds, [question.id]);
    assert.equal((await post({ ...answer, answer: 'です' })).status, 409);
    assert.equal((await post({ ...answer, requestId: randomUUID() })).status, 409);
    const done = await get('transfers');
    assert.equal(schedule(done).status, 'complete');
    assert.deepEqual(done.units, []);
    assert.deepEqual(done.solvedIds, [question.id]);

    peer = await launch(root, join(workspace, 'peer'));
    assert.notEqual((await call(peer, 'session')).data.profileId, profileId);
    assert.equal((await post(answer, peer)).status, 409);
    assert.deepEqual((await call(peer, 'transfers')).data.solvedIds, []);
    await server.stop();
    server = await launch(root, profile);
    const reopened = await get('transfers');
    assert.notEqual(reopened.attemptContext, done.attemptContext);
    assert.deepEqual(reopened, { ...done, attemptContext: reopened.attemptContext });
    assert.equal((await post(answer)).status, 409);
    answer.attemptContext = reopened.attemptContext;
    assert.deepEqual(await post(answer), accepted);
    const restored = await get('progress/export');
    assert.deepEqual(restored.attempts, before.attempts);
    assert.deepEqual(restored.memory, before.memory);
    assert.deepEqual(restored.preferences, before.preferences);
    assert.deepEqual(restored.transfers.attempts.map(item => item.correct), [false, true]);
    assert.ok(restored.transfers.attempts.every(item => !Object.hasOwn(item, 'answer')));
  } finally {
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Отложенная практика Sensei входит в Сегодня один раз и переоткрывается после новой трудности', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-transfer-http-'));
  const profile = join(workspace, 'profile');
  let server;
  const endpoint = 'sensei-conversation';
  const get = async path => {
    const response = await call(server, path);
    assert.equal(response.status, 200, JSON.stringify(response.data));
    return response.data;
  };
  const post = (body) => call(server, 'transfers', body);
  const conversationRows = data => data.schedule.filter(item => item.senseiTransfer);

  async function completeConversation(free) {
    const scene = await get(endpoint + (free ? '?mode=free' : ''));
    const envelope = { profileId: scene.profileId, version: scene.scene.version, attemptContext: scene.attemptContext };
    const start = await call(server, endpoint, { ...envelope, action: 'start', requestId: randomUUID(),
      previousId: scene.session?.id ?? null });
    assert.equal(start.status, 200);
    const sessionId = start.data.session.id;
    let step = start.data.step;
    async function answer(stepId, text) {
      const saved = await call(server, endpoint, { ...envelope, action: 'submit', requestId: randomUUID(),
        sessionId, stepId, attemptRevision: step.attemptRevision, answer: text, assisted: false });
      assert.equal(saved.status, 200, JSON.stringify(saved.data));
      step = saved.data.step;
      return saved.data;
    }
    assert.equal((await answer('order-tea', free ? '店内でお願いします。' : 'ホットティーをください。')).feedback.outcome, 'retry');
    assert.equal((await answer('order-tea', 'アイスティーをください。')).feedback.outcome, 'accepted');
    assert.equal((await answer('takeaway', '持ち帰りでお願いします。')).feedback.outcome, 'accepted');
    const finished = await answer('no-sugar', '砂糖はいりません。');
    assert.equal(finished.session.status, 'completed');
    return finished.report;
  }

  try {
    server = await launch(root, profile);
    const original = await get('transfers');
    const first = await completeConversation(false);
    const second = await completeConversation(true);
    const waiting = await get('transfers');
    assert.equal(waiting.profileId, original.profileId);
    assert.deepEqual(waiting.schedule.filter(item => !item.senseiTransfer), original.schedule);
    const [item] = conversationRows(waiting);
    assert.deepEqual(conversationRows(waiting), [item]);
    assert.equal(item.senseiTransfer, 'sensei-transfer-drink');
    assert.equal(item.exerciseId, 'sensei-transfer-drink-' + first.sessionId);
    assert.equal(item.lessonId, item.exerciseId);
    assert.equal(item.status, 'waiting');
    assert.equal(item.dueAt, new Date(Date.parse(first.completedAt) + 72 * hour).toISOString());
    assert.ok(!waiting.units.some(unit => unit.id === item.lessonId));
    assert.deepEqual((await get('study-plan?mode=today')).transfers, { due: 0, nextDueAt: item.dueAt });
    assert.equal((await get('study-plan')).transfers, undefined);

    const answer = { profileId: original.profileId, attemptRevision: 0, attemptContext: original.attemptContext, version: original.version, exerciseId: item.exerciseId,
      answer: '温かい紅茶を二杯お願いします。', requestId: randomUUID() };
    assert.equal((await post(answer)).status, 409);
    assert.equal((await post({ ...answer, answer: 'よくわかりません。' })).status, 409);

    await server.stop();
    const aged = Date.now() - 73 * hour;
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      assert.equal(database.prepare('UPDATE sensei_conversation_sessions SET completed_at = ? WHERE id = ?')
        .run(new Date(aged).toISOString(), first.sessionId).changes, 1);
    }
    server = await launch(root, profile);
    const ready = await get('transfers');
    assert.equal((await post(answer)).status, 409);
    answer.attemptContext = ready.attemptContext;
    assert.deepEqual(conversationRows(ready), [{ ...item, status: 'due', dueAt: new Date(aged + 72 * hour).toISOString() }]);
    const unit = ready.units.find(row => row.id === item.lessonId);
    assert.match(unit.intro, /киоск/u);
    assert.deepEqual(unit.exercises, [{ id: item.exerciseId, kind: 'input', prompt: 'Попроси по-японски две чашки горячего чёрного чая.', ja: '' }]);
    assert.ok(!JSON.stringify(unit).includes(answer.answer));
    const today = await get('study-plan?mode=today');
    assert.deepEqual(today.transfers, { due: 1, nextDueAt: null });
    assert.deepEqual(today.steps.filter(step => step.kind === 'transfers').map(step => [step.minutes, step.limit]), [[2, 1]]);
    assert.equal((await post({ ...answer, profileId: randomUUID() })).status, 409);
    assert.equal((await post({ ...answer, exerciseId: 'sensei-transfer-drink-' + second.sessionId })).status, 409);
    const before = await get('progress/export');
    assert.equal((await post({ ...answer, answer: 'よくわかりません。' })).status, 400);
    assert.deepEqual(await get('progress/export'), before);

    const wrong = await post({ ...answer, requestId: randomUUID(), answer: '温かい紅茶を一杯お願いします。' });
    assert.equal(wrong.status, 200);
    assert.equal(wrong.data.result.correct, false);
    assert.equal(Object.hasOwn(wrong.data.result, 'expected'), false);
    assert.equal(conversationRows(await get('transfers'))[0].status, 'due');
    assert.equal((await post({ ...answer, requestId: randomUUID(), answer: '温かい紅茶を一杯お願いします。' })).status, 409);
    answer.attemptRevision = wrong.data.attemptRevision;
    assert.equal(answer.attemptRevision, 1);
    const [accepted, replay] = await Promise.all([post(answer), post(answer)]);
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    assert.deepEqual(accepted, replay);
    assert.equal(accepted.data.result.correct, true);
    assert.equal(accepted.data.result.expected, answer.answer);
    assert.ok(accepted.data.solvedIds.includes(item.exerciseId));
    assert.equal((await post({ ...answer, answer: '温かい紅茶を一杯お願いします。' })).status, 409);
    assert.equal((await post({ ...answer, requestId: randomUUID() })).status, 409);
    assert.equal(conversationRows(await get('transfers'))[0].status, 'complete');
    assert.equal((await get('study-plan?mode=today')).transfers, undefined);
    assert.equal((await get(endpoint)).report.practice.find(row => row.id === 'cafe-review-drink').passed, false);

    const renewed = await completeConversation(false);
    const scheduled = conversationRows(await get('transfers'));
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].status, 'waiting');
    assert.equal(scheduled[0].exerciseId, 'sensei-transfer-drink-' + renewed.sessionId);
    assert.deepEqual(await post(answer), accepted);
    const history = await get('progress/export');
    assert.deepEqual(history.attempts, before.attempts);
    assert.deepEqual(history.memory, before.memory);
    assert.equal(history.transfers, before.transfers);
    assert.deepEqual(history.senseiConversation.practiceAttempts.map(row => [row.sessionId, row.itemId, row.correct]), [
      [first.sessionId, item.senseiTransfer, false], [first.sessionId, item.senseiTransfer, true],
    ]);
    assert.ok(!JSON.stringify(history).includes(answer.answer));
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Отложенные проверки встречи и кафе делят время в плане и закрываются независимо', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-meeting-transfer-http-'));
  const profile = join(workspace, 'profile');
  let server;
  const endpoint = 'sensei-conversation';
  const get = async path => {
    const response = await call(server, path);
    assert.equal(response.status, 200, JSON.stringify(response.data));
    return response.data;
  };

  async function completeConversation(mode, answers) {
    const scene = await get(endpoint + (mode ? '?mode=' + mode : ''));
    const envelope = { profileId: scene.profileId, version: scene.scene.version, attemptContext: scene.attemptContext };
    const start = await call(server, endpoint, { ...envelope, action: 'start', requestId: randomUUID(),
      previousId: scene.session?.id ?? null });
    assert.equal(start.status, 200, JSON.stringify(start.data));
    const sessionId = start.data.session.id;
    for (const [stepId, answer, assisted = false] of answers) {
      const saved = await call(server, endpoint, { ...envelope, action: 'submit', requestId: randomUUID(),
        sessionId, stepId, answer, assisted });
      assert.equal(saved.status, 200, JSON.stringify(saved.data));
      assert.equal(saved.data.feedback.outcome, 'accepted', answer);
    }
    const finished = await get(endpoint + (mode ? '?mode=' + mode : ''));
    assert.equal(finished.session.status, 'completed');
    return finished.report;
  }

  try {
    server = await launch(root, profile);
    const cafe = await completeConversation('', [
      ['order-tea', 'アイスティーをください。', true],
      ['takeaway', '持ち帰りでお願いします。'],
      ['no-sugar', '砂糖はいりません。'],
    ]);
    const meeting = await completeConversation('meeting', [
      ['meeting-place', '駅の前で会いましょう。'],
      ['meeting-time', '午後四時に会いましょう。'],
      ['meeting-confirmation', 'はい、大丈夫です。', true],
    ]);
    for (const [exerciseId, answer] of [
      ['introductions-topic', 'は'], ['introductions-affirmative', '大学生です'], ['introductions-question', 'ですか'],
    ]) {
      const submission = await bindAttempt(server.url, { exerciseId, mode: 'lesson', answer, requestId: randomUUID() });
      assert.equal((await call(server, 'attempts', submission)).status, 200);
    }
    assert.equal((await call(server, 'study-plan?mode=today', await planChange(server, 10), 'PUT')).status, 200);

    const cafeItem = 'sensei-transfer-drink';
    const meetingItem = 'sensei-transfer-meeting-confirmation';
    const cafeId = cafeItem + '-' + cafe.sessionId;
    const meetingId = meetingItem + '-' + meeting.sessionId;
    const waiting = await get('transfers');
    const selected = rows => rows.schedule.filter(item => item.senseiTransfer);
    assert.deepEqual(selected(waiting).map(item => [item.exerciseId, item.status, item.dueAt]), [
      [cafeId, 'waiting', new Date(Date.parse(cafe.completedAt) + 72 * hour).toISOString()],
      [meetingId, 'waiting', new Date(Date.parse(meeting.completedAt) + 72 * hour).toISOString()],
    ]);

    await server.stop();
    const clock = Date.now();
    const ordinaryDueAt = new Date(clock + hour).toISOString();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const reorder = database.prepare('UPDATE sensei_conversation_sessions SET completed_at = ? WHERE id = ?');
      assert.equal(reorder.run(new Date(clock - 75 * hour).toISOString(), cafe.sessionId).changes, 1);
      assert.equal(reorder.run(new Date(clock - 74 * hour).toISOString(), meeting.sessionId).changes, 1);
    }
    ageCompletedLesson(profile, new Date(clock - 71 * hour).toISOString());
    server = await launch(root, profile);

    const due = await get('transfers');
    assert.deepEqual(due.units.map(unit => unit.id), [cafeId, meetingId]);
    assert.deepEqual(selected(due).map(item => item.status), ['due', 'due']);
    const meetingUnit = due.units.find(unit => unit.id === meetingId);
    const intended = '図書館の前で午後六時で大丈夫です。';
    assert.match(meetingUnit.intro, /библиотек/u);
    assert.match(meetingUnit.exercises[0].prompt, /явно подтверди/u);
    assert.ok(!JSON.stringify(meetingUnit).includes(intended));
    const today = await get('study-plan?mode=today');
    assert.deepEqual(today.transfers, { due: 2, nextDueAt: ordinaryDueAt });
    assert.deepEqual(today.steps.filter(item => item.kind === 'transfers').map(item => [item.minutes, item.limit]), [[4, 2]]);
    const manual = await get('study-plan');
    assert.equal(manual.minutes, 10);
    assert.equal(manual.transfers, undefined);

    const input = (exerciseId, answer) => ({ profileId: due.profileId, attemptRevision: due.attemptRevisions[exerciseId] ?? 0, attemptContext: due.attemptContext, version: due.version, exerciseId, answer,
      requestId: randomUUID() });
    const post = body => call(server, 'transfers', body);
    const correct = input(meetingId, intended);
    assert.equal((await post(input(meetingItem + '-' + cafe.sessionId, intended))).status, 409);
    assert.equal((await post(input(cafeItem + '-' + meeting.sessionId, '温かい紅茶を二杯お願いします。'))).status, 409);
    const before = await get('progress/export');
    assert.equal((await post(input(meetingId, '図書館の前で大丈夫です。'))).status, 400);
    assert.deepEqual(await get('progress/export'), before);
    const wrong = await post(input(meetingId, '図書館の前で午後五時で大丈夫です。'));
    assert.equal(wrong.status, 200, JSON.stringify(wrong.data));
    assert.equal(wrong.data.result.correct, false);
    assert.equal(Object.hasOwn(wrong.data.result, 'expected'), false);

    assert.equal((await post(correct)).status, 409);
    correct.attemptRevision = wrong.data.attemptRevision;
    const [passed, replay] = await Promise.all([post(correct), post(correct)]);
    assert.equal(passed.status, 200, JSON.stringify(passed.data));
    assert.equal(passed.data.result.correct, true);
    assert.deepEqual(passed, replay);
    assert.deepEqual(passed.data.solvedIds, [meetingId]);
    const halfway = await get('study-plan?mode=today');
    assert.deepEqual(halfway.transfers, { due: 1, nextDueAt: ordinaryDueAt });
    assert.deepEqual(halfway.steps.filter(item => item.kind === 'transfers').map(item => [item.minutes, item.limit]), [[2, 1]]);
    assert.deepEqual((await get('transfers')).units.map(unit => unit.id), [cafeId]);

    assert.equal((await post(input(cafeId, '温かい紅茶を二杯お願いします。'))).data.result.correct, true);
    const end = await get('study-plan?mode=today');
    assert.deepEqual(end.transfers, { due: 0, nextDueAt: ordinaryDueAt });
    assert.ok(!end.steps.some(item => item.kind === 'transfers'));
    assert.equal(end.stateRevision, manual.stateRevision + 3);
    assert.deepEqual(await get('study-plan'), { ...manual, stateRevision: end.stateRevision });
    const history = await get('progress/export');
    assert.deepEqual(history.attempts, before.attempts);
    assert.deepEqual(history.memory, before.memory);
    assert.equal(history.transfers, before.transfers);
    assert.deepEqual(history.senseiConversation.practiceAttempts.map(row => [row.sessionId, row.itemId, row.correct]), [
      [meeting.sessionId, meetingItem, false], [meeting.sessionId, meetingItem, true], [cafe.sessionId, cafeItem, true],
    ]);
    assert.ok(!JSON.stringify(history).includes(intended));

    await server.stop();
    server = await launch(root, profile);
    assert.deepEqual(selected(await get('transfers')).map(item => [item.exerciseId, item.status]), [
      [cafeId, 'complete'], [meetingId, 'complete'],
    ]);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
