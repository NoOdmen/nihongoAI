import { createHash, randomUUID } from 'node:crypto';
import { fsrsConfig, newSchedule, reviewSchedule } from './fsrs.mjs';
import { isActiveAnswerMs } from './study-activity.mjs';
import { cardMetadata } from './card-editor.mjs';
import { matchesCardFilter } from './card-collections.mjs';

const offlineClockAllowance = 5 * 60 * 1000;
const utcTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

function offlineBatchId(profileId, requestId, previousBatchId, limit) {
  const key = createHash('sha256').update(JSON.stringify([profileId, requestId, previousBatchId, limit])).digest('hex');
  return key.slice(0, 32).replace(/^(........)(....)(....)(....)(............)$/u, '$1-$2-$3-$4-$5');
}

function offlineCard(row) {
  return { id: row.id, prompt: row.prompt, answer: row.answer, revision: row.revision,
    contentVersion: row.contentVersion, dueAt: row.dueAt, ...cardMetadata(row) };
}

function undoable(card, review) {
  return review.state_before_json !== null && review.prior_due_at !== null &&
    card.config_id === fsrsConfig.id && review.config_id === fsrsConfig.id;
}

function publicReview(card, review) {
  if (!review || card.content_version !== review.content_version) return null;
  return {
    requestId: review.request_id,
    rating: review.effective_rating,
    reviewedAt: review.reviewed_at,
    canUndo: undoable(card, review),
  };
}

function publicCard(row, now, lastReview = null) {
  return {
    id: row.id,
    lessonId: row.lesson_id ?? row.linked_lesson_id ?? null,
    ...(row.origin_kind === 'course' ? {} : { source: row.origin_kind }),
    prompt: row.prompt,
    ...(row.card_type !== 'text' ? { cardType: row.card_type } : {}),
    ...(row.direction !== 'custom' ? { direction: row.direction } : {}),
    dueAt: row.due_at,
    available: row.due_at <= now,
    revision: row.revision,
    contentVersion: row.content_version,
    lastReview,
  };
}

export function openCards(database, course) {
  const definitions = new Map();
  for (const card of course.cards ?? []) {
    const related = definitions.get(card.exerciseId) ?? [];
    related.push(card);
    definitions.set(card.exerciseId, related);
  }

  const insertCard = database.prepare(
    'INSERT INTO flashcards (id, lesson_id, exercise_id, content_version, prompt, answer, introduced_by_attempt, ' +
      'config_id, revision, due_at, state_json, anki_source_sha256, origin_kind) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING',
  );
  const findCard = database.prepare('SELECT * FROM flashcards WHERE id = ?');
  const allCards = database.prepare(
    `SELECT card.*, review.request_id AS review_id, review.reviewed_at, review.content_version AS reviewed_version,
      review.config_id AS review_config_id, review.state_before_json, review.prior_due_at,
      (json_extract(card.state_json, '$.scheduleStatus') = 'new') AS is_new,
      COALESCE(correction.rating, review.rating) AS effective_rating
    FROM flashcards card
    LEFT JOIN flashcard_reviews review ON review.sequence = (
      SELECT max(sequence) FROM flashcard_reviews candidate WHERE candidate.card_id = card.id
        AND NOT EXISTS (SELECT 1 FROM flashcard_review_undos WHERE review_sequence = candidate.sequence)
    )
    LEFT JOIN flashcard_review_corrections correction ON correction.sequence = (
      SELECT sequence FROM flashcard_review_corrections WHERE review_sequence = review.sequence
      ORDER BY prior_revision DESC LIMIT 1
    )
    WHERE card.paused_at IS NULL
    ORDER BY (card.due_at > ?) ASC, is_new ASC, card.due_at, card.id`,
  );
  const findReview = database.prepare('SELECT * FROM flashcard_reviews WHERE request_id = ?');
  const reviewQueue = database.prepare(`
    SELECT count(*) FILTER (WHERE due_at <= ? AND json_extract(state_json, '$.scheduleStatus') IS NOT 'new') AS due,
      count(*) FILTER (WHERE due_at <= ? AND json_extract(state_json, '$.scheduleStatus') = 'new') AS new,
      count(*) FILTER (WHERE due_at > ?) AS future,
      min(due_at) FILTER (WHERE due_at > ?) AS nextDueAt
    FROM flashcards WHERE paused_at IS NULL
  `);
  const firstReviews = database.prepare(`
    SELECT count(DISTINCT card_id) AS total FROM flashcard_reviews review
    WHERE reviewed_at >= ? AND reviewed_at < ?
      AND json_extract(state_before_json, '$.scheduleStatus') = 'new'
      AND NOT EXISTS (SELECT 1 FROM flashcard_review_undos WHERE review_sequence = review.sequence)
  `);
  const findMutation = database.prepare('SELECT 1 FROM card_mutation_requests WHERE request_id = ?');
  const findUndo = database.prepare(
    `SELECT undo.*, review.card_id, review.content_version, review.request_id AS original_request_id
    FROM flashcard_review_undos undo JOIN flashcard_reviews review ON review.sequence = undo.review_sequence
    WHERE undo.request_id = ?`,
  );
  const findCorrection = database.prepare(
    `SELECT correction.*, review.card_id, review.content_version, review.request_id AS original_request_id
    FROM flashcard_review_corrections correction JOIN flashcard_reviews review
      ON review.sequence = correction.review_sequence WHERE correction.request_id = ?`,
  );
  const lastReview = database.prepare(
    `SELECT review.*, COALESCE(correction.rating, review.rating) AS effective_rating, correction.corrected_at
    FROM flashcard_reviews review
    LEFT JOIN flashcard_review_corrections correction ON correction.sequence = (
      SELECT sequence FROM flashcard_review_corrections WHERE review_sequence = review.sequence
      ORDER BY prior_revision DESC LIMIT 1
    )
    WHERE review.card_id = ?
      AND NOT EXISTS (SELECT 1 FROM flashcard_review_undos WHERE review_sequence = review.sequence)
    ORDER BY review.sequence DESC LIMIT 1 OFFSET ?`,
  );
  const firstAttempt = database.prepare('SELECT created_at FROM attempts WHERE request_id = ?');
  const earlierReviews = database.prepare(
    `SELECT review.reviewed_at, review.config_id, COALESCE(correction.rating, review.rating) AS rating
    FROM flashcard_reviews review
    LEFT JOIN flashcard_review_corrections correction ON correction.sequence = (
      SELECT sequence FROM flashcard_review_corrections WHERE review_sequence = review.sequence
      ORDER BY prior_revision DESC LIMIT 1
    )
    WHERE review.card_id = ? AND review.sequence < ?
      AND NOT EXISTS (SELECT 1 FROM flashcard_review_undos WHERE review_sequence = review.sequence)
    ORDER BY review.sequence`,
  );
  const updateCard = database.prepare('UPDATE flashcards SET revision = ?, due_at = ?, state_json = ? WHERE id = ?');
  const insertReview = database.prepare(
    'INSERT INTO flashcard_reviews (request_id, card_id, content_version, prior_revision, config_id, rating, ' +
      'reviewed_at, log_json, result_json, state_before_json, early, prior_due_at, offline_batch_id, received_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertReviewTime = database.prepare('INSERT INTO flashcard_review_times (request_id, active_ms) VALUES (?, ?)');
  const insertCorrection = database.prepare(
    'INSERT INTO flashcard_review_corrections (request_id, review_sequence, prior_revision, previous_rating, ' +
      'rating, corrected_at, log_json, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertUndo = database.prepare(`INSERT INTO flashcard_review_undos
    (request_id, review_sequence, prior_revision, undone_at, result_json) VALUES (?, ?, ?, ?, ?)`);
  const allUndos = database.prepare('SELECT * FROM flashcard_review_undos ORDER BY rowid');
  const currentProfile = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1');
  const offlineCards = database.prepare(`
    SELECT id, prompt, answer, revision, content_version AS contentVersion, due_at AS dueAt,
      card_type, direction, details_json
    FROM flashcards WHERE paused_at IS NULL AND due_at <= ?
    ORDER BY (json_extract(state_json, '$.scheduleStatus') = 'new') ASC, due_at, id LIMIT ?
  `);
  const insertBatch = database.prepare('INSERT INTO flashcard_offline_batches (id, profile_id, prepared_at) VALUES (?, ?, ?)');
  const lastBatch = database.prepare('SELECT id FROM flashcard_offline_batches WHERE profile_id = ? ORDER BY rowid DESC LIMIT 1');
  const findBatch = database.prepare('SELECT prepared_at AS preparedAt FROM flashcard_offline_batches WHERE id = ? AND profile_id = ?');
  const insertItem = database.prepare(`INSERT INTO flashcard_offline_items
    (batch_id, card_id, revision, content_version) VALUES (?, ?, ?, ?)`);
  const replayItems = database.prepare(`
    SELECT card.id, card.prompt, card.answer, card.revision, card.content_version AS contentVersion,
      card.due_at AS dueAt, card.card_type, card.direction, card.details_json
    FROM flashcard_offline_items item LEFT JOIN flashcards card ON card.id = item.card_id
      AND card.revision = item.revision AND card.content_version = item.content_version
    WHERE item.batch_id = ? ORDER BY item.rowid`);
  const findGrant = database.prepare(`
    SELECT batch.prepared_at, item.revision, item.content_version
    FROM flashcard_offline_batches batch JOIN flashcard_offline_items item ON item.batch_id = batch.id
    WHERE batch.id = ? AND batch.profile_id = ? AND item.card_id = ?
  `);

  function introduce(exerciseId, attemptId, now) {
    for (const card of definitions.get(exerciseId) ?? []) {
      if (findCard.get(card.id)) continue;
      const state = newSchedule(card.id, now);
      insertCard.run(card.id, card.lessonId, exerciseId, course.version, card.prompt, card.answer, attemptId,
        fsrsConfig.id, state.dueAt, JSON.stringify(state), null, 'course');
    }
  }

  function introduceAnki(id, prompt, answer, contentVersion, sourceSha256, now) {
    const state = newSchedule(id, now);
    const { changes } = insertCard.run(id, null, null, contentVersion, prompt, answer, null,
      fsrsConfig.id, state.dueAt, JSON.stringify(state), sourceSha256, 'anki');
    if (changes !== 1) throw new Error('В профиле уже существует карточка с таким ID.');
  }

  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare('INSERT INTO fsrs_configs VALUES (?, ?) ON CONFLICT(id) DO NOTHING')
      .run(fsrsConfig.id, JSON.stringify(fsrsConfig.definition));
    const knownFirst = database.prepare(
      'SELECT request_id, created_at FROM attempts WHERE exercise_id = ? AND correct = 1 ' +
        'AND scope_id = ? AND content_version = ? AND mode IN (\'lesson\', \'review\') ORDER BY sequence LIMIT 1',
    );
    for (const [exerciseId, [card]] of definitions) {
      const row = knownFirst.get(exerciseId, card.lessonId, course.version);
      if (row) introduce(exerciseId, row.request_id, new Date(row.created_at));
    }
    database.exec('COMMIT');
  } finally {
    if (database.isTransaction) database.exec('ROLLBACK');
  }

  function newCardAllowance(now, dailyLimit) {
    const day = now.toISOString().slice(0, 10);
    const midnight = new Date(day + 'T00:00:00.000Z');
    const tomorrow = new Date(midnight.getTime() + 86_400_000);
    return Math.max(0, dailyLimit - firstReviews.get(midnight.toISOString(), tomorrow.toISOString()).total);
  }

  function studyQueue(now = new Date(), dailyLimit) {
    const time = now.toISOString();
    return { summary: reviewQueue.get(time, time, time, time), newCardAllowance: newCardAllowance(now, dailyLimit) };
  }

  function list(now = new Date(), filter, { newLimit, dueOnly = false } = {}) {
    const time = now.toISOString();
    const summary = { due: 0, new: 0, future: 0, nextDueAt: null };
    const cards = [];
    for (const row of allCards.iterate(time)) {
      if (!matchesCardFilter(row, filter)) continue;
      if (newLimit !== undefined) {
        if (cards.length >= newLimit || row.due_at > time) break;
        if (!row.is_new) continue;
      }
      if (dueOnly && (row.is_new || row.due_at > time)) continue;
      const card = publicCard(row, time, row.review_id ? publicReview(row, {
        request_id: row.review_id, effective_rating: row.effective_rating, reviewed_at: row.reviewed_at,
        content_version: row.reviewed_version, config_id: row.review_config_id,
        state_before_json: row.state_before_json, prior_due_at: row.prior_due_at,
      }) : null);
      if (!card.available) {
        summary.future++;
        if (summary.nextDueAt === null || card.dueAt < summary.nextDueAt) summary.nextDueAt = card.dueAt;
      } else if (row.is_new) {
        summary.new++;
      } else {
        summary.due++;
      }
      cards.push(card);
    }
    return { supported: true, cards, summary };
  }

  function reveal(cardId, now = new Date(), { early = false, revision, contentVersion, profileId } = {}) {
    if (profileId !== undefined && currentProfile.get().id !== profileId) return null;
    const row = findCard.get(cardId);
    if (!row) return undefined;
    if (row.paused_at !== null) return null;
    if (((early || revision !== undefined) && row.revision !== revision) ||
        ((early || contentVersion !== undefined) && row.content_version !== contentVersion) ||
        (early !== true && row.due_at > now.toISOString())) return null;
    return { answer: row.answer, ...cardMetadata(row) };
  }

  function review({ requestId, cardId, rating, revision, contentVersion, early = false, activeReviewMs,
    profileId, receiptOnly = false }, now = new Date(), newLimit) {
    if (typeof early !== 'boolean') return null;
    return saveReview({ requestId, cardId, rating, revision, contentVersion, early, profileId, receiptOnly,
      activeReviewMs: early ? undefined : activeReviewMs }, now, null, newLimit);
  }

  const offlinePreparationRevision = profileId => lastBatch.get(profileId)?.id ?? null;

  function prepareOffline(limit = 100, now = new Date(), guard) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) return null;
    const preparedAt = now.toISOString();
    database.exec('BEGIN IMMEDIATE');
    try {
      const { id: profileId } = currentProfile.get();
      if (guard && guard.profileId !== profileId) return null;
      const batchId = guard ? offlineBatchId(profileId, guard.requestId, guard.previousBatchId, limit) : randomUUID();
      const previous = guard && findBatch.get(batchId, profileId);
      if (previous) {
        const items = replayItems.all(batchId);
        if (items.some(item => item.id === null)) return null;
        return { formatVersion: 1, profileId, batchId, preparedAt: previous.preparedAt, cards: items.map(offlineCard) };
      }
      if (guard && guard.previousBatchId !== offlinePreparationRevision(profileId)) return null;
      const cards = offlineCards.all(preparedAt, limit).map(offlineCard);
      insertBatch.run(batchId, profileId, preparedAt);
      for (const card of cards) insertItem.run(batchId, card.id, card.revision, card.contentVersion);
      database.exec('COMMIT');
      return { formatVersion: 1, profileId, batchId, preparedAt, cards };
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function reviewOffline({ requestId, batchId, profileId, cardId, rating, revision, contentVersion, reviewedAt },
    receivedNow = new Date()) {
    if (typeof batchId !== 'string' || batchId.length === 0 || typeof profileId !== 'string' ||
      typeof reviewedAt !== 'string' || !utcTimestamp.test(reviewedAt)) return null;
    const reviewedTime = new Date(reviewedAt);
    if (!Number.isFinite(reviewedTime.getTime()) || reviewedTime.toISOString() !== reviewedAt) return null;
    const offline = { batchId, profileId, receivedNow };
    return saveReview({ requestId, cardId, rating, revision, contentVersion, early: false }, reviewedTime, offline);
  }

  function saveReview({ requestId, cardId, rating, revision, contentVersion, early, activeReviewMs,
    profileId, receiptOnly = false }, now, offline = null, newLimit) {
    const time = now.toISOString();
    const batchId = offline?.batchId ?? null;
    const expectedProfile = offline?.profileId ?? profileId;
    database.exec(receiptOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try {
      if (expectedProfile !== undefined && currentProfile.get().id !== expectedProfile) return null;
      const previous = findReview.get(requestId);
      if (previous) {
        const sameRequest = previous.card_id === cardId && previous.rating === rating &&
          previous.prior_revision === revision && previous.content_version === contentVersion &&
          previous.early === Number(early) && previous.offline_batch_id === batchId &&
          (!offline || previous.reviewed_at === time);
        return sameRequest ? JSON.parse(previous.result_json) : null;
      }
      if (receiptOnly) return null;
      if (findCorrection.get(requestId) || findMutation.get(requestId) || findUndo.get(requestId)) return null;
      if (activeReviewMs !== undefined && !isActiveAnswerMs(activeReviewMs)) return null;
      if (offline) {
        const grant = findGrant.get(batchId, offline.profileId, cardId);
        if (!grant || grant.revision !== revision || grant.content_version !== contentVersion ||
          time < grant.prepared_at || now.getTime() > offline.receivedNow.getTime() + offlineClockAllowance) return null;
      }
      const row = findCard.get(cardId);
      if (!row || row.paused_at !== null || (!early && row.due_at > time) ||
          row.revision !== revision || row.content_version !== contentVersion) {
        return null;
      }
      const last = lastReview.get(cardId, 0);
      if (last && (last.corrected_at ?? last.reviewed_at) > time) return null;
      if (row.config_id !== fsrsConfig.id) throw new Error('Настройки расписания карточки требуют миграции.');
      const before = JSON.parse(row.state_json);
      if (newLimit !== undefined && (before.scheduleStatus !== 'new' || !newCardAllowance(now, newLimit))) return null;
      if (before.lastReviewAt !== null && before.lastReviewAt > time) return null;
      const { state, log } = reviewSchedule(before, rating, now);
      const receivedAt = offline ? offline.receivedNow.toISOString() : null;
      const result = {
        card: publicCard({ ...row, revision: revision + 1, due_at: state.dueAt }, receivedAt ?? time,
          { requestId, rating, reviewedAt: time }),
        reviewedAt: time,
        ...(offline ? { receivedAt } : {}),
      };
      insertReview.run(requestId, cardId, contentVersion, revision, row.config_id, rating, time,
        JSON.stringify(log), JSON.stringify(result), row.state_json, Number(early), row.due_at, batchId, receivedAt);
      if (activeReviewMs !== undefined) insertReviewTime.run(requestId, activeReviewMs);
      updateCard.run(revision + 1, state.dueAt, JSON.stringify(state), cardId);
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function stateBeforeReview(card, review) {
    if (review.state_before_json !== null) return JSON.parse(review.state_before_json);
    // Older reviews predate the snapshot column and can be replayed from the opening attempt.
    const opening = firstAttempt.get(card.introduced_by_attempt);
    if (!opening) throw new Error('В истории отсутствует открытие карточки.');
    let state = newSchedule(card.id, new Date(opening.created_at));
    for (const previous of earlierReviews.iterate(card.id, review.sequence)) {
      if (previous.config_id !== fsrsConfig.id) throw new Error('Прежняя конфигурация карточки требует миграции.');
      state = reviewSchedule(state, previous.rating, new Date(previous.reviewed_at)).state;
    }
    return state;
  }

  function correct({ requestId, cardId, reviewRequestId, rating, revision, contentVersion,
    profileId, receiptOnly = false }, now = new Date()) {
    const time = now.toISOString();
    database.exec(receiptOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try {
      if (profileId !== undefined && currentProfile.get().id !== profileId) return null;
      const previous = findCorrection.get(requestId);
      if (previous) {
        const sameRequest = previous.card_id === cardId && previous.original_request_id === reviewRequestId &&
          previous.rating === rating && previous.prior_revision === revision && previous.content_version === contentVersion;
        return sameRequest ? JSON.parse(previous.result_json) : null;
      }
      if (receiptOnly) return null;
      if (findReview.get(requestId) || findMutation.get(requestId) || findUndo.get(requestId)) return null;
      const card = findCard.get(cardId);
      const review = lastReview.get(cardId, 0);
      if (!card || !review || card.paused_at !== null || card.revision !== revision ||
          card.content_version !== contentVersion || review.content_version !== contentVersion ||
          review.request_id !== reviewRequestId || review.effective_rating === rating ||
          (review.corrected_at ?? review.reviewed_at) > time) {
        return null;
      }
      if (card.config_id !== fsrsConfig.id || review.config_id !== fsrsConfig.id) {
        throw new Error('Настройки расписания карточки требуют миграции.');
      }
      const { state, log } = reviewSchedule(stateBeforeReview(card, review), rating, new Date(review.reviewed_at));
      const result = {
        card: publicCard({ ...card, due_at: state.dueAt, revision: revision + 1 }, time,
          { requestId: reviewRequestId, rating, reviewedAt: review.reviewed_at }),
        reviewedAt: review.reviewed_at,
        correctedAt: time,
      };
      insertCorrection.run(requestId, review.sequence, revision, review.effective_rating, rating, time,
        JSON.stringify(log), JSON.stringify(result));
      updateCard.run(revision + 1, state.dueAt, JSON.stringify(state), cardId);
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function undo({ requestId, cardId, reviewRequestId, revision, contentVersion,
    profileId, receiptOnly = false }, now = new Date()) {
    const time = now.toISOString();
    database.exec(receiptOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try {
      if (profileId !== undefined && currentProfile.get().id !== profileId) return null;
      const previous = findUndo.get(requestId);
      if (previous) {
        const sameRequest = previous.card_id === cardId && previous.original_request_id === reviewRequestId &&
          previous.prior_revision === revision && previous.content_version === contentVersion;
        return sameRequest ? JSON.parse(previous.result_json) : null;
      }
      if (receiptOnly) return null;
      if (findReview.get(requestId) || findCorrection.get(requestId) || findMutation.get(requestId)) return null;
      const card = findCard.get(cardId);
      const target = lastReview.get(cardId, 0);
      if (!card || !target || card.paused_at !== null || card.revision !== revision ||
          card.content_version !== contentVersion || target.content_version !== contentVersion ||
          target.request_id !== reviewRequestId || (target.corrected_at ?? target.reviewed_at) > time ||
          !undoable(card, target)) return null;

      const restored = { ...card, due_at: target.prior_due_at, revision: revision + 1 };
      const result = {
        card: publicCard(restored, time, publicReview(restored, lastReview.get(cardId, 1))),
        undoneAt: time,
        reviewRequestId,
      };
      insertUndo.run(requestId, target.sequence, revision, time, JSON.stringify(result));
      updateCard.run(restored.revision, target.prior_due_at, target.state_before_json, cardId);
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function exportMemory() {
    const undos = allUndos.all().map(({ result_json, ...row }) => ({ ...row, result: JSON.parse(result_json) }));
    return {
      formatVersion: 1,
      configs: database.prepare('SELECT * FROM fsrs_configs ORDER BY id').all()
        .map(({ definition_json, ...row }) => ({ ...row, definition: JSON.parse(definition_json) })),
      cards: database.prepare('SELECT * FROM flashcards ORDER BY id').all()
        .map(({ state_json, anki_source_sha256, origin_kind, linked_lesson_id, source_label, paused_at, ...row }) => ({
          ...row, ...(anki_source_sha256 ? { anki_source_sha256 } : {}),
          ...(origin_kind === 'manual' ? { origin_kind } : {}),
          ...(linked_lesson_id !== null ? { linked_lesson_id } : {}),
          ...(source_label !== null ? { source_label } : {}),
          ...(paused_at !== null ? { paused_at } : {}), state: JSON.parse(state_json),
        })),
      reviews: database.prepare(`SELECT review.*, timing.active_ms AS activeReviewMs FROM flashcard_reviews AS review
        LEFT JOIN flashcard_review_times AS timing USING (request_id) ORDER BY review.sequence`).all()
        .map(({ log_json, result_json, state_before_json, early, prior_due_at, offline_batch_id, received_at, activeReviewMs, ...row }) =>
          ({ ...row, ...(early ? { early: true } : {}), ...(prior_due_at !== null ? { prior_due_at } : {}),
            ...(offline_batch_id !== null ? { offline_batch_id, received_at } : {}),
            ...(activeReviewMs === null ? {} : { activeReviewMs }),
            log: JSON.parse(log_json), result: JSON.parse(result_json),
            stateBefore: state_before_json === null ? null : JSON.parse(state_before_json) })),
      corrections: database.prepare('SELECT * FROM flashcard_review_corrections ORDER BY sequence').all()
        .map(({ log_json, result_json, ...row }) =>
          ({ ...row, log: JSON.parse(log_json), result: JSON.parse(result_json) })),
      ...(undos.length ? { undos } : {}),
    };
  }

  return { introduce, introduceAnki, list, studyQueue, newCardAllowance, reveal, review, offlinePreparationRevision,
    prepareOffline, reviewOffline, correct, undo, exportMemory };
}
