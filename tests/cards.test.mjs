import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { newSchedule, reviewSchedule } from '../lib/fsrs.mjs';
import { openProgress } from '../lib/progress.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

const root = resolve(import.meta.dirname, '..');
const cardId = 'card-introductions-topic';
const exerciseId = 'introductions-topic';

async function post(server, path, body) {
  const response = await fetch(server.url + '/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

async function get(server, path) {
  const response = await fetch(server.url + '/api/' + path);
  assert.equal(response.status, 200);
  return response.json();
}

test('карточка ждёт явной оценки и сохраняет одну запись при конкурентной отправке и повторе после рестарта', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-cards-'));
  let server;
  try {
    server = await launch(root, data);
    assert.deepEqual((await get(server, 'cards')).cards, []);
    const record = async (mode, answer) => post(server, 'attempts',
      await bindAttempt(server.url, { requestId: randomUUID(), exerciseId, mode, answer }));
    const wrong = await record('lesson', 'を');
    assert.deepEqual(wrong.body.state.pending, [exerciseId]);
    assert.deepEqual((await get(server, 'cards')).cards, []);

    const fixed = await record('review', 'は');
    assert.deepEqual(fixed.body.state.pending, []);
    const initial = await get(server, 'cards');
    assert.equal(initial.summary.new, 1);
    assert.equal(initial.summary.due, 0);
    assert.equal(initial.cards[0].id, cardId);
    assert.ok(!('answer' in initial.cards[0]));
    assert.deepEqual((await get(server, 'progress/export')).memory.reviews, []);
    assert.match((await post(server, 'cards/reveal', { cardId })).body.answer, /は/u);
    assert.deepEqual((await get(server, 'progress/export')).memory.reviews, []);

    const rate = { cardId, contentVersion: initial.cards[0].contentVersion, revision: 0, rating: 'good' };
    const candidates = [rate, rate].map(item => ({ ...item, requestId: randomUUID() }));
    const results = await Promise.all(candidates.map(item => post(server, 'cards/review', item)));
    assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
    const winner = results.findIndex(result => result.status === 200);
    const accepted = results[winner].body;
    assert.equal(accepted.card.revision, 1);
    assert.ok(accepted.card.dueAt > accepted.reviewedAt);
    assert.equal((await post(server, 'cards/reveal', { cardId })).status, 409);

    let history = await get(server, 'progress/export');
    assert.equal(history.memory.reviews.length, 1);
    assert.equal(history.memory.reviews[0].request_id, candidates[winner].requestId);
    assert.equal(history.memory.cards[0].due_at, accepted.card.dueAt);
    assert.equal(history.memory.cards[0].config_id, history.memory.configs[0].id);
    await server.stop();
    server = await launch(root, data);
    assert.deepEqual(await get(server, 'progress/export'), history);
    assert.deepEqual(await post(server, 'cards/review', candidates[winner]), { status: 200, body: accepted });
    assert.equal((await post(server, 'cards/review', { ...candidates[winner], rating: 'easy' })).status, 409);
    history = await get(server, 'progress/export');
    assert.equal(history.memory.reviews.length, 1);
    assert.deepEqual((await get(server, 'cards')).summary, {
      due: 0, new: 0, future: 1, nextDueAt: accepted.card.dueAt,
    });
  } finally {
    if (server) await server.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('переход с v2 открывает карточку по прежней верной попытке и принимает повтор ровно в срок', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-cards-v2-'));
  const databaseFile = join(data, progressFilename);
  const oldAttempt = randomUUID();
  const before = '2026-01-01T00:00:00.000Z';
  let progress;
  try {
    {
      using database = new DatabaseSync(databaseFile);
      database.exec(readFileSync(new URL('./fixtures/profile-v2.sql', import.meta.url), 'utf8'));
      database.prepare('INSERT INTO attempts (request_id, exercise_id, mode, correct, created_at, content_version, scope_id) ' +
        "VALUES (?, ?, 'lesson', 1, ?, 'starter-v1', 'introductions')").run(oldAttempt, exerciseId, before);
    }

    const course = loadCourse(join(root, 'public', 'course.json'));
    progress = openProgress(databaseFile, course);
    assert.deepEqual(progress.exportHistory().memory.cards.map(card => card.introduced_by_attempt), [oldAttempt]);
    const rate = (revision, rating) => ({
      requestId: randomUUID(), cardId, contentVersion: course.version, revision, rating,
    });
    const due = progress.reviewCard(rate(0, 'again'), new Date(before)).card.dueAt;
    assert.equal(due, '2026-01-01T00:01:00.000Z');
    assert.equal(progress.reviewCard(rate(1, 'good'), new Date(Date.parse(due) - 1)), null);
    assert.equal(progress.listCards(new Date(due)).summary.due, 1);
    const nextRating = rate(1, 'good');
    using fixture = new DatabaseSync(databaseFile);
    fixture.exec(`CREATE TRIGGER fail_update BEFORE UPDATE ON flashcards
      BEGIN SELECT RAISE(ABORT, 'Проверка отката'); END;`);
    const original = progress.exportHistory();
    assert.throws(() => progress.reviewCard(nextRating, new Date(due)), /Проверка отката/u);
    assert.deepEqual(progress.exportHistory(), original);
    fixture.exec('DROP TRIGGER fail_update');
    assert.equal(progress.reviewCard(nextRating, new Date(due)).card.revision, 2);
  } finally {
    progress?.close();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('конкурентное исправление меняет срок, сохраняет исходную оценку и переживает рестарт', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-card-correction-'));
  let server;
  try {
    server = await launch(root, data);
    const attempt = await post(server, 'attempts',
      await bindAttempt(server.url, { requestId: randomUUID(), exerciseId, mode: 'lesson', answer: 'は' }));
    assert.equal(attempt.status, 200);
    const [{ dueAt, contentVersion }] = (await get(server, 'cards')).cards;
    const initialRequestId = randomUUID();
    const rated = await post(server, 'cards/review', {
      requestId: initialRequestId, cardId, rating: 'good', revision: 0, contentVersion,
    });
    assert.equal(rated.status, 200);
    const base = { cardId, reviewRequestId: initialRequestId, rating: 'again', revision: 1, contentVersion };
    assert.equal((await post(server, 'cards/correct', { ...base, requestId: initialRequestId })).status, 409);
    assert.equal((await post(server, 'cards/correct', { ...base, requestId: randomUUID(), rating: 'good' })).status, 409);
    const requests = Array.from({ length: 2 }, () => ({ ...base, requestId: randomUUID() }));
    const replies = await Promise.all(requests.map(request => post(server, 'cards/correct', request)));
    assert.deepEqual(replies.map(reply => reply.status).sort(), [200, 409]);
    const winner = replies.findIndex(reply => reply.status === 200);
    const corrected = replies[winner].body;
    const originalTime = rated.body.reviewedAt;
    const expected = reviewSchedule(newSchedule(cardId, new Date(dueAt)), 'again', new Date(originalTime)).state;
    assert.equal(corrected.reviewedAt, originalTime);
    assert.equal(corrected.card.dueAt, expected.dueAt);
    assert.equal(corrected.card.revision, 2);
    assert.deepEqual(corrected.card.lastReview, { requestId: initialRequestId, rating: 'again', reviewedAt: originalTime });
    const exported = await get(server, 'progress/export');
    assert.equal(exported.memory.reviews.length, 1);
    assert.equal(exported.memory.reviews[0].rating, 'good');
    assert.equal(exported.memory.corrections.length, 1);
    assert.equal(exported.memory.corrections[0].previous_rating, 'good');
    assert.equal(exported.memory.corrections[0].rating, 'again');
    assert.deepEqual(exported.memory.cards[0].state, expected);

    await server.stop();
    server = await launch(root, data);
    assert.deepEqual(await get(server, 'progress/export'), exported);
    assert.deepEqual(await post(server, 'cards/correct', requests[winner]), { status: 200, body: corrected });
    assert.equal((await post(server, 'cards/correct', { ...requests[winner], rating: 'easy' })).status, 409);
    assert.equal((await get(server, 'cards')).cards[0].lastReview.rating, 'again');
  } finally {
    if (server) await server.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('переход с v5 воспроизводит исходную историю и откатывает неудачную запись исправления', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-correction-v5-'));
  const path = join(data, progressFilename);
  const before = '2026-01-01T00:00:00.000Z';
  const course = loadCourse(join(root, 'public', 'course.json'));
  let progress;
  try {
    {
      using database = new DatabaseSync(path);
      database.exec(readFileSync(new URL('./fixtures/profile-v2.sql', import.meta.url), 'utf8'));
      database.prepare('INSERT INTO attempts (request_id, exercise_id, mode, correct, created_at, content_version, scope_id) ' +
        "VALUES (?, ?, 'lesson', 1, ?, 'starter-v1', 'introductions')").run(randomUUID(), exerciseId, before);
    }

    progress = openProgress(path, course);
    const fields = { cardId, contentVersion: course.version };
    const first = { ...fields, requestId: randomUUID(), rating: 'again', revision: 0 };
    const second = { ...fields, requestId: randomUUID(), rating: 'good', revision: 1 };
    const at = new Date(before);
    const firstState = reviewSchedule(newSchedule(cardId, at), 'again', at).state;
    const firstReview = progress.reviewCard(first, at);
    const secondAt = new Date(firstReview.card.dueAt);
    progress.reviewCard(second, secondAt);
    progress.close();
    progress = null;
    using legacy = new DatabaseSync(path);
    legacy.exec(readFileSync(new URL('./fixtures/profile-flashcards-v6.sql', import.meta.url), 'utf8'));
    legacy.exec('DROP TABLE flashcard_review_corrections; DROP INDEX flashcard_reviews_by_card_sequence; ' +
      'ALTER TABLE flashcard_reviews DROP COLUMN state_before_json; PRAGMA user_version = 5;');

    progress = openProgress(path, course);
    const atCorrection = new Date('2026-01-01T12:00:00.000Z');
    const request = { ...fields, requestId: randomUUID(), reviewRequestId: second.requestId, rating: 'hard', revision: 2 };
    assert.equal(progress.correctCard({ ...request, reviewRequestId: first.requestId }, atCorrection), null);
    assert.equal(progress.exportHistory().memory.reviews[1].stateBefore, null);
    legacy.exec(`CREATE TRIGGER fail_correction BEFORE UPDATE ON flashcards
      BEGIN SELECT RAISE(ABORT, 'Проверка отката исправления'); END;`);
    const beforeFailure = progress.exportHistory();
    assert.throws(() => progress.correctCard(request, atCorrection), /Проверка отката исправления/u);
    assert.deepEqual(progress.exportHistory(), beforeFailure);
    legacy.exec('DROP TRIGGER fail_correction');
    const accepted = progress.correctCard(request, atCorrection);
    const expected = reviewSchedule(firstState, 'hard', secondAt).state;
    assert.equal(accepted.card.dueAt, expected.dueAt);
    assert.equal(accepted.card.lastReview.reviewedAt, secondAt.toISOString());
    assert.deepEqual(progress.exportHistory().memory.cards[0].state, expected);
    assert.equal(progress.correctCard({ ...request, requestId: randomUUID(), revision: 3, rating: 'easy' },
      new Date(atCorrection.getTime() - 1)), null);
    const again = progress.correctCard({ ...request, requestId: randomUUID(), revision: 3, rating: 'easy' }, atCorrection);
    assert.equal(again.reviewedAt, secondAt.toISOString());
    assert.deepEqual(progress.exportHistory().memory.corrections.map(event => [event.previous_rating, event.rating]), [
      ['good', 'hard'], ['hard', 'easy'],
    ]);
  } finally {
    progress?.close();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});
