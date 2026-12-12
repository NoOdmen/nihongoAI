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
const homeTimeZone = 'Asia/Krasnoyarsk';
const zero = { practice: 0, diagnostic: 0, cards: 0 };

async function request(server, path, input, { status = 200, method = input === undefined ? 'GET' : 'POST' } = {}) {
  const response = await fetch(server.url + '/api/' + path, input === undefined ? { method } : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return body;
}

function localDate(timeZone, date) {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date);
  const value = type => parts.find(part => part.type === type).value;
  return [value('year'), value('month'), value('day')].join('-');
}

function shiftDay(day, offset) {
  const date = new Date(day + 'T00:00:00.000Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function activity(server, profileId, timeZone) {
  const start = new Date();
  const path = timeZone ? 'study-activity?' + new URLSearchParams({ timeZone }) : 'study-activity';
  const result = await request(server, path);
  const end = new Date();
  const expectedTimeZone = timeZone ?? 'UTC';
  assert.deepEqual(Object.keys(result).sort(), ['days', 'formatVersion', 'pace', 'profileId', 'scope', 'timeZone']);
  assert.equal(result.formatVersion, 1);
  assert.equal(result.profileId, profileId);
  assert.equal(result.scope, 'local');
  assert.equal(result.timeZone, expectedTimeZone);
  assert.equal(result.days.length, 30);
  const last = result.days.at(-1).date;
  assert.ok([localDate(expectedTimeZone, start), localDate(expectedTimeZone, end)].includes(last), last);
  assert.deepEqual(result.days.map(day => day.date), Array.from({ length: 30 }, (_, index) => shiftDay(last, index - 29)));
  for (const day of result.days) {
    const fields = ['cards', 'date', 'diagnostic', 'practice'];
    if (day.cardTime !== undefined) fields.unshift('cardTime');
    if (day.answerTime !== undefined) fields.unshift('answerTime');
    assert.deepEqual(Object.keys(day).sort(), fields);
    for (const field of Object.keys(zero)) assert.ok(Number.isSafeInteger(day[field]) && day[field] >= 0);
  }
  return result.days;
}

function assertActivity(days, expected) {
  for (const day of days) assert.deepEqual(day, { date: day.date, ...zero, ...expected[day.date] });
  for (const date of Object.keys(expected)) assert.ok(days.some(day => day.date === date), date);
}

function totals(days) {
  return days.reduce((sum, day) => ({
    practice: sum.practice + day.practice, diagnostic: sum.diagnostic + day.diagnostic, cards: sum.cards + day.cards,
  }), zero);
}

const attempt = (server, exerciseId, mode, answer) =>
  bindAttempt(server.url, { exerciseId, mode, answer, requestId: randomUUID() });

test('Сводка показывает ровно 30 дней и отклоняет неверный часовой пояс; выбранные минуты не считаются', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-activity-empty-'));
  let server;
  try {
    server = await launch(root, workspace);
    const { profileId } = await request(server, 'session');
    assert.equal(typeof profileId, 'string');
    assert.notEqual(profileId, '');
    assertActivity(await activity(server, profileId), {});
    assertActivity(await activity(server, profileId, homeTimeZone), {});
    for (const path of ['study-activity?timeZone=', 'study-activity?timeZone', 'study-activity?timeZone=Mars%2FOlympus']) {
      const { error } = await request(server, path, undefined, { status: 400 });
      assert.equal(typeof error, 'string');
      assert.ok(error.trim());
    }

    assert.equal((await request(server, 'study-plan', await planChange(server, 20), { method: 'PUT' })).minutes, 20);
    const before = await request(server, 'progress/export');
    assert.equal(before.preferences.studyMinutes, 20);
    assertActivity(await activity(server, profileId, homeTimeZone), {});
    assert.deepEqual(await request(server, 'progress/export'), before);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Сводка разделяет практику и диагностику, учитывает пояс и переживает повтор и перезапуск', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-activity-attempts-'));
  let server;
  try {
    server = await launch(root, workspace);
    const { profileId } = await request(server, 'session');
    const failed = await attempt(server, 'introductions-topic', 'lesson', 'を');
    const accepted = await request(server, 'attempts', failed);
    assert.equal(accepted.result.correct, false);
    assert.deepEqual(await request(server, 'attempts', failed), accepted);
    await request(server, 'attempts', { ...failed, answer: 'は' }, { status: 409 });
    const corrected = await attempt(server, 'introductions-topic', 'review', 'は');
    assert.equal((await request(server, 'attempts', corrected)).result.correct, true);
    const diagnostic = await attempt(server, 'diagnostic-introductions', 'diagnostic', 'を・です');
    assert.equal((await request(server, 'attempts', diagnostic)).result.correct, false);
    const old = await attempt(server, 'introductions-topic', 'lesson', 'を');
    assert.equal((await request(server, 'attempts', old)).result.correct, false);
    assert.deepEqual(totals(await activity(server, profileId, homeTimeZone)), { practice: 3, diagnostic: 1, cards: 0 });

    const utcToday = localDate('UTC', new Date());
    const utcDay = shiftDay(utcToday, -5);
    const expired = shiftDay(utcToday, -31);
    await server.stop();
    {
      // Move only the four synthetic fixtures to check midnight in a fixed-offset IANA zone.
      using database = new DatabaseSync(join(workspace, progressFilename));
      const write = database.prepare('UPDATE attempts SET created_at = ? WHERE request_id = ?');
      for (const item of [failed, corrected, diagnostic]) {
        assert.equal(write.run(utcDay + 'T19:30:00.000Z', item.requestId).changes, 1);
      }
      assert.equal(write.run(expired + 'T19:30:00.000Z', old.requestId).changes, 1);
    }
    server = await launch(root, workspace);
    const expected = { practice: 2, diagnostic: 1, cards: 0 };
    assertActivity(await activity(server, profileId), { [utcDay]: expected });
    assertActivity(await activity(server, profileId, homeTimeZone), { [shiftDay(utcDay, 1)]: expected });
    const history = await request(server, 'progress/export');
    assert.equal(history.attempts.length, 4);
    await request(server, 'attempts', await bindAttempt(server.url, failed));
    assertActivity(await activity(server, profileId, homeTimeZone), { [shiftDay(utcDay, 1)]: expected });
    assert.deepEqual(await request(server, 'progress/export'), history);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Повторная доставка и отмена оценки карточки согласованы со сводкой активности', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-activity-cards-'));
  let server;
  try {
    server = await launch(root, workspace);
    const { profileId } = await request(server, 'session');
    const successful = await attempt(server, 'introductions-topic', 'lesson', 'は');
    assert.equal((await request(server, 'attempts', successful)).result.correct, true);
    const cards = await request(server, 'cards');
    const card = cards.cards.find(item => item.id === 'card-introductions-topic');
    assert.ok(card);
    const proof = { profileId, attemptContext: cards.attemptContext, cardId: card.id, contentVersion: card.contentVersion };
    await request(server, 'cards/reveal', { cardId: card.id, activeReviewMs: 500 }, { status: 400 });
    await request(server, 'cards/reveal', { ...proof, revision: card.revision });
    const beforeReview = await activity(server, profileId, homeTimeZone);
    assert.deepEqual(totals(beforeReview), { practice: 1, diagnostic: 0, cards: 0 });
    assert.deepEqual(beforeReview.flatMap(day => day.cardTime ?? []), []);

    const rating = {
      ...proof, revision: card.revision, rating: 'good', requestId: randomUUID(),
      activeReviewMs: 4_300,
    };
    await request(server, 'cards/review', { ...rating, early: true }, { status: 400 });
    await request(server, 'cards/review', { ...rating, activeReviewMs: null }, { status: 400 });
    const saved = await request(server, 'cards/review', rating);
    assert.deepEqual(await request(server, 'cards/review', { ...rating, activeReviewMs: 500 }), saved);
    const afterReview = await activity(server, profileId, homeTimeZone);
    const ratedDay = localDate(homeTimeZone, new Date(saved.reviewedAt));
    assert.deepEqual(afterReview.find(day => day.date === ratedDay).cardTime, { reviews: 1, activeMs: 4_300 });
    assert.deepEqual(totals(afterReview), { practice: 1, diagnostic: 0, cards: 1 });
    const cardsPace = async () => (await request(server, 'study-activity')).pace.periods[7].find(row => row.kind === 'cards');
    assert.deepEqual(await cardsPace(), { kind: 'cards', samples: 1, days: 1, estimate: null });

    const correction = {
      ...proof, revision: saved.card.revision,
      rating: 'hard', reviewRequestId: rating.requestId, requestId: randomUUID(),
    };
    const corrected = await request(server, 'cards/correct', correction);
    const afterCorrection = await activity(server, profileId, homeTimeZone);
    assert.deepEqual(afterCorrection.flatMap(day => day.cardTime ?? []), [{ reviews: 1, activeMs: 4_300 }]);
    const undo = { ...proof, revision: corrected.card.revision,
      requestId: randomUUID(), reviewRequestId: rating.requestId };
    const undone = await request(server, 'cards/undo', undo);
    assert.deepEqual(await request(server, 'cards/undo', undo), undone);
    const afterUndo = await activity(server, profileId, homeTimeZone);
    assert.deepEqual(totals(afterUndo), { practice: 1, diagnostic: 0, cards: 0 });
    assert.deepEqual(afterUndo.flatMap(day => day.cardTime ?? []), []);
    await server.stop();
    server = await launch(root, workspace);
    await request(server, 'cards/undo', undo, { status: 409 });
    await request(server, 'cards/review', rating, { status: 409 });
    const current = await request(server, 'cards');
    assert.equal(current.profileId, profileId);
    const receipt = { attemptContext: current.attemptContext, receiptOnly: true };
    assert.deepEqual(await request(server, 'cards/undo', { ...undo, ...receipt }), undone);
    assert.deepEqual(await request(server, 'cards/review', { ...rating, ...receipt }), saved);
    const afterRestart = await activity(server, profileId, homeTimeZone);
    assert.deepEqual(totals(afterRestart), { practice: 1, diagnostic: 0, cards: 0 });
    assert.deepEqual(afterRestart.flatMap(day => day.cardTime ?? []), []);
    assert.deepEqual(await cardsPace(), { kind: 'cards', samples: 0, days: 0, estimate: null });
    const { memory } = await request(server, 'progress/export');
    assert.equal(memory.reviews.find(review => review.request_id === rating.requestId).activeReviewMs, 4_300);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Принятый ответ сохраняет первый замер и передаёт его в сводку и экспорт после перезапуска', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-activity-answer-time-'));
  let server;
  try {
    server = await launch(root, workspace);
    const { profileId } = await request(server, 'session');
    const timed = await attempt(server, 'introductions-topic', 'lesson', 'を');
    for (const activeAnswerMs of [null, 0, -1, 1.5, '2000', 900_001]) {
      await request(server, 'attempts', { ...timed, activeAnswerMs }, { status: 400 });
    }
    assertActivity(await activity(server, profileId, homeTimeZone), {});
    const withoutTiming = await attempt(server, 'diagnostic-introductions', 'diagnostic', 'を・です');
    await request(server, 'attempts', withoutTiming);
    const receipt = await request(server, 'attempts', { ...timed, activeAnswerMs: 12_500 });
    assert.deepEqual(await request(server, 'attempts', { ...timed, activeAnswerMs: 25_000 }), receipt);
    await request(server, 'attempts', { ...withoutTiming, activeAnswerMs: 1 });
    await request(server, 'attempts', { ...timed, answer: 'は', activeAnswerMs: 500 }, { status: 409 });

    const history = await request(server, 'progress/export');
    assert.equal(history.attempts[1].activeAnswerMs, 12_500);
    assert.equal(Object.hasOwn(history.attempts[0], 'activeAnswerMs'), false);

    await server.stop();
    server = await launch(root, workspace);
    assert.deepEqual(await request(server, 'progress/export'), history);
    const days = await activity(server, profileId, homeTimeZone);
    const expectedDate = localDate(homeTimeZone, new Date(history.attempts[1].createdAt));
    const measured = days.filter(day => day.answerTime).map(({ date, answerTime }) => ({ date, answerTime }));
    assert.deepEqual(measured, [{ date: expectedDate, answerTime: { attempts: 1, activeMs: 12_500 } }]);
    assert.deepEqual(totals(days), { practice: 1, diagnostic: 1, cards: 0 });
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Сводка определяет темп по датам и первым замерам разных заданий из журнала', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-activity-pace-'));
  let server;
  try {
    server = await launch(root, workspace);
    const { profileId } = await request(server, 'session');
    await server.stop();
    {
      using database = new DatabaseSync(join(workspace, progressFilename));
      const today = localDate('UTC', new Date());
      const insert = database.prepare(`
        INSERT INTO attempts (request_id, exercise_id, mode, correct, created_at, content_version, active_answer_ms)
        VALUES (?, ?, 'lesson', 0, ?, 'starter-v1', ?)
      `);
      for (const [exerciseId, dayOffset, activeMs] of [
        ['introductions-topic', -4, 1000],
        ['introductions-affirmative', -4, 2000],
        ['introductions-question', -3, 3000],
        ['cafe-order-object', -3, 4000],
        ['cafe-order-request', -2, 5000],
        ['introductions-topic', -2, 50],
        ['cafe-order-water', -12, 8000],
        ['meeting-plans-time', -1, null],
        ['meeting-plans-place', -31, 300],
        ['meeting-plans-combine', 1, 200],
      ]) insert.run(randomUUID(), exerciseId, shiftDay(today, dayOffset) + 'T09:00:00.000Z', activeMs);
    }

    server = await launch(root, workspace);
    const report = await request(server, 'study-activity');
    assert.equal(report.profileId, profileId);
    assert.deepEqual(report.pace.periods[7][0], {
      kind: 'lesson', samples: 5, days: 3, estimate: { medianMs: 3000, lowerMs: 2000, upperMs: 4000 },
    });
    assert.deepEqual(report.pace.periods[30][0], {
      kind: 'lesson', samples: 6, days: 4, estimate: { medianMs: 3500, lowerMs: 2250, upperMs: 4750 },
    });
    for (const period of [7, 30]) {
      assert.deepEqual(report.pace.periods[period].map(row => row.kind),
        ['lesson', 'diagnostic', 'review', 'guided', 'delayed', 'topicDelayed', 'skillPractice', 'recoveryCheck',
          'listeningPractice', 'listeningCheck', 'listeningPracticeTotal', 'listeningCheckTotal',
          'speakingPractice', 'speakingCheck', 'cards']);
      assert.ok(report.pace.periods[period].slice(1).every(row => row.samples === 0 && row.estimate === null));
    }
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
