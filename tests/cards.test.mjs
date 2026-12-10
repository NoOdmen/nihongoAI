import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { openProgress } from '../lib/progress.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { migrateProgress } from '../lib/schema.mjs';
import { launch } from '../scripts/qa-server.mjs';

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
    const record = (mode, answer) => post(server, 'attempts', { requestId: randomUUID(), exerciseId, mode, answer });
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
      migrateProgress(database);
      database.exec('DROP TABLE flashcard_reviews; DROP TABLE flashcards; DROP TABLE fsrs_configs; ' +
        'DROP TABLE study_preferences; PRAGMA user_version = 2;');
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
