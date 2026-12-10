import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openCardEditor } from '../lib/card-editor.mjs';
import { openCards } from '../lib/cards.mjs';
import { migrateProgress } from '../lib/schema.mjs';

const start = new Date('2026-03-01T10:00:00.000Z');
const minutesLater = minutes => new Date(start.getTime() + minutes * 60_000);

function openTestCards(database) {
  migrateProgress(database);
  const editor = openCardEditor(database);
  const cards = openCards(database, {});
  const create = (requestId, time = start) => editor.mutate('create', {
    requestId, prompt: '質問', answer: '答え',
  }, time).card;
  return { cards, editor, create };
}

test('офлайн-пакет закрепляет доступный текст и принимает только точный повтор той же оценки', () => {
  using database = new DatabaseSync(':memory:');
  const { cards, editor, create } = openTestCards(database);
  const first = create('first');
  const paused = create('paused');
  const deferred = create('deferred', minutesLater(1));
  editor.mutate('pause', {
    requestId: 'pause', cardId: paused.id, revision: paused.revision, contentVersion: paused.contentVersion,
  }, start);

  const { batchId, profileId, preparedAt, cards: granted } = cards.prepareOffline(100, start);
  assert.equal(preparedAt, start.toISOString());
  assert.deepEqual(granted.map(row => ({ ...row })), [{
    id: first.id, prompt: first.prompt, answer: first.answer, revision: 0,
    contentVersion: first.contentVersion, dueAt: preparedAt,
  }]);

  const review = {
    requestId: 'offline', batchId, profileId, cardId: first.id, rating: 'again', revision: 0,
    contentVersion: first.contentVersion, reviewedAt: minutesLater(1).toISOString(),
  };
  assert.equal(cards.reviewOffline({ ...review, profileId: 'foreign' }, start), null);
  assert.equal(cards.reviewOffline({ ...review, batchId: 'missing' }, start), null);
  assert.equal(cards.reviewOffline({ ...review, cardId: deferred.id, contentVersion: deferred.contentVersion }, start), null);
  assert.equal(cards.reviewOffline({ ...review, reviewedAt: minutesLater(-1).toISOString() }, start), null);
  assert.equal(cards.reviewOffline({ ...review, reviewedAt: minutesLater(6).toISOString() }, start), null);
  assert.equal(cards.reviewOffline({ ...review, reviewedAt: '2026-03-01T10:01:00+00:00' }, start), null);

  const received = minutesLater(20);
  const accepted = cards.reviewOffline(review, received);
  assert.equal(accepted.card.revision, 1);
  assert.equal(accepted.reviewedAt, review.reviewedAt);
  assert.equal(accepted.receivedAt, received.toISOString());
  assert.equal(accepted.card.dueAt, minutesLater(2).toISOString());
  assert.deepEqual(cards.reviewOffline(review, minutesLater(21)), accepted);
  assert.equal(cards.reviewOffline({ ...review, reviewedAt: minutesLater(2).toISOString() }, received), null);
  assert.equal(cards.reviewOffline({ ...review, requestId: 'duplicate-event' }, received), null);
  assert.equal(cards.review(review, received), null);
  assert.equal(cards.exportMemory().reviews[0].offline_batch_id, batchId);
  assert.equal(cards.exportMemory().reviews[0].received_at, received.toISOString());
});

test('отмена исправленной оценки восстанавливает прежнее расписание и сохраняет все события', () => {
  using database = new DatabaseSync(':memory:');
  const { cards, editor, create } = openTestCards(database);
  const original = create('original');
  const cardId = original.id;
  const contentVersion = original.contentVersion;
  const originalState = cards.exportMemory().cards[0].state;
  const review = { requestId: 'review', cardId, contentVersion, revision: 0, rating: 'good' };
  assert.equal(cards.review(review, start).card.revision, 1);
  const correct = { requestId: 'correct', reviewRequestId: 'review', cardId, contentVersion, revision: 1, rating: 'easy' };
  assert.equal(cards.correct(correct, minutesLater(1)).card.revision, 2);
  assert.equal(cards.list(minutesLater(1)).cards[0].lastReview.canUndo, true);

  const undo = { requestId: 'undo', reviewRequestId: 'review', cardId, contentVersion, revision: 2 };
  assert.equal(cards.undo({ ...undo, reviewRequestId: 'correct' }, minutesLater(2)), null);
  assert.equal(cards.undo({ ...undo, revision: 1 }, minutesLater(2)), null);
  const beforeUndo = cards.list(minutesLater(2)).cards[0];
  database.exec(`CREATE TRIGGER reject_undo BEFORE UPDATE OF due_at ON flashcards
    BEGIN SELECT RAISE(ABORT, 'synthetic undo failure'); END;`);
  assert.throws(() => cards.undo(undo, minutesLater(2)), /synthetic undo failure/u);
  assert.equal(database.prepare('SELECT count(*) AS count FROM flashcard_review_undos').get().count, 0);
  assert.deepEqual(cards.list(minutesLater(2)).cards[0], beforeUndo);
  database.exec('DROP TRIGGER reject_undo');
  const undone = cards.undo(undo, minutesLater(2));
  assert.equal(undone.card.revision, 3);
  assert.equal(undone.card.dueAt, original.dueAt);
  assert.equal(undone.card.lastReview, null);
  assert.equal(cards.list(minutesLater(2)).summary.new, 1);
  assert.deepEqual(cards.undo(undo, minutesLater(3)), undone);
  assert.equal(cards.undo({ ...undo, requestId: 'undo-again', revision: 3 }, minutesLater(3)), null);
  assert.equal(cards.correct({ ...correct, requestId: 'other-correction', revision: 3 }, minutesLater(3)), null);
  assert.equal(cards.review({ ...review, requestId: 'undo', revision: 3 }, minutesLater(3)), null);
  assert.equal(editor.mutate('pause', { requestId: 'undo', cardId, contentVersion, revision: 3 }, minutesLater(3)), null);
  const history = cards.exportMemory();
  assert.equal(history.reviews.length, 1);
  assert.equal(history.corrections.length, 1);
  assert.equal(history.undos[0].result.reviewRequestId, 'review');
  assert.deepEqual(history.cards[0].state, originalState);
  assert.equal(cards.review({ ...review, requestId: 'new-review', revision: 3 }, minutesLater(3)).card.revision, 4);
});
