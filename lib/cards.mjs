import { fsrsConfig, newSchedule, reviewSchedule } from './fsrs.mjs';

function publicCard(row, now, lastReview = null) {
  return {
    id: row.id,
    lessonId: row.lesson_id,
    ...(row.anki_source_sha256 ? { source: 'anki' } : {}),
    prompt: row.prompt,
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
      'config_id, revision, due_at, state_json, anki_source_sha256) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?) ON CONFLICT(id) DO NOTHING',
  );
  const findCard = database.prepare('SELECT * FROM flashcards WHERE id = ?');
  const allCards = database.prepare(
    `SELECT card.*, review.request_id AS review_id, review.reviewed_at,
      COALESCE(correction.rating, review.rating) AS effective_rating
    FROM flashcards card
    LEFT JOIN flashcard_reviews review ON review.sequence = (
      SELECT max(sequence) FROM flashcard_reviews WHERE card_id = card.id
    )
    LEFT JOIN flashcard_review_corrections correction ON correction.sequence = (
      SELECT sequence FROM flashcard_review_corrections WHERE review_sequence = review.sequence
      ORDER BY prior_revision DESC LIMIT 1
    )
    ORDER BY (card.due_at > ?) ASC, (card.revision = 0) ASC, card.due_at, card.id`,
  );
  const findReview = database.prepare('SELECT * FROM flashcard_reviews WHERE request_id = ?');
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
    WHERE review.card_id = ? ORDER BY review.sequence DESC LIMIT 1`,
  );
  const firstAttempt = database.prepare('SELECT created_at FROM attempts WHERE request_id = ?');
  const earlierReviews = database.prepare(
    `SELECT review.reviewed_at, review.config_id, COALESCE(correction.rating, review.rating) AS rating
    FROM flashcard_reviews review
    LEFT JOIN flashcard_review_corrections correction ON correction.sequence = (
      SELECT sequence FROM flashcard_review_corrections WHERE review_sequence = review.sequence
      ORDER BY prior_revision DESC LIMIT 1
    )
    WHERE review.card_id = ? AND review.sequence < ? ORDER BY review.sequence`,
  );
  const updateCard = database.prepare('UPDATE flashcards SET revision = ?, due_at = ?, state_json = ? WHERE id = ?');
  const insertReview = database.prepare(
    'INSERT INTO flashcard_reviews (request_id, card_id, content_version, prior_revision, config_id, rating, ' +
      'reviewed_at, log_json, result_json, state_before_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertCorrection = database.prepare(
    'INSERT INTO flashcard_review_corrections (request_id, review_sequence, prior_revision, previous_rating, ' +
      'rating, corrected_at, log_json, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );

  function introduce(exerciseId, attemptId, now) {
    for (const card of definitions.get(exerciseId) ?? []) {
      if (findCard.get(card.id)) continue;
      const state = newSchedule(card.id, now);
      insertCard.run(card.id, card.lessonId, exerciseId, course.version, card.prompt, card.answer, attemptId,
        fsrsConfig.id, state.dueAt, JSON.stringify(state), null);
    }
  }

  function introduceAnki(id, prompt, answer, contentVersion, sourceSha256, now) {
    const state = newSchedule(id, now);
    const { changes } = insertCard.run(id, null, null, contentVersion, prompt, answer, null,
      fsrsConfig.id, state.dueAt, JSON.stringify(state), sourceSha256);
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

  function list(now = new Date()) {
    const time = now.toISOString();
    const cards = allCards.all(time).map(row => publicCard(row, time, row.review_id ? {
      requestId: row.review_id, rating: row.effective_rating, reviewedAt: row.reviewed_at,
    } : null));
    const summary = { due: 0, new: 0, future: 0, nextDueAt: null };
    for (const card of cards) {
      if (!card.available) {
        summary.future++;
        if (summary.nextDueAt === null || card.dueAt < summary.nextDueAt) summary.nextDueAt = card.dueAt;
      } else if (card.revision === 0) {
        summary.new++;
      } else {
        summary.due++;
      }
    }
    return { supported: true, cards, summary };
  }

  function reveal(cardId, now = new Date()) {
    const row = findCard.get(cardId);
    if (!row) return undefined;
    return row.due_at <= now.toISOString() ? { answer: row.answer } : null;
  }

  function review({ requestId, cardId, rating, revision, contentVersion }, now = new Date()) {
    const time = now.toISOString();
    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = findReview.get(requestId);
      if (previous) {
        const sameRequest = previous.card_id === cardId && previous.rating === rating &&
          previous.prior_revision === revision && previous.content_version === contentVersion;
        return sameRequest ? JSON.parse(previous.result_json) : null;
      }
      if (findCorrection.get(requestId)) return null;
      const row = findCard.get(cardId);
      if (!row || row.due_at > time || row.revision !== revision || row.content_version !== contentVersion) {
        return null;
      }
      if ((lastReview.get(cardId)?.corrected_at ?? '') > time) return null;
      if (row.config_id !== fsrsConfig.id) throw new Error('Настройки расписания карточки требуют миграции.');
      const { state, log } = reviewSchedule(JSON.parse(row.state_json), rating, now);
      const result = {
        card: publicCard({ ...row, revision: revision + 1, due_at: state.dueAt }, time,
          { requestId, rating, reviewedAt: time }),
        reviewedAt: time,
      };
      insertReview.run(requestId, cardId, contentVersion, revision, row.config_id, rating, time,
        JSON.stringify(log), JSON.stringify(result), row.state_json);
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

  function correct({ requestId, cardId, reviewRequestId, rating, revision, contentVersion }, now = new Date()) {
    const time = now.toISOString();
    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = findCorrection.get(requestId);
      if (previous) {
        const sameRequest = previous.card_id === cardId && previous.original_request_id === reviewRequestId &&
          previous.rating === rating && previous.prior_revision === revision && previous.content_version === contentVersion;
        return sameRequest ? JSON.parse(previous.result_json) : null;
      }
      if (findReview.get(requestId)) return null;
      const card = findCard.get(cardId);
      const review = lastReview.get(cardId);
      if (!card || !review || card.revision !== revision || card.content_version !== contentVersion ||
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

  function exportMemory() {
    return {
      formatVersion: 1,
      configs: database.prepare('SELECT * FROM fsrs_configs ORDER BY id').all()
        .map(({ definition_json, ...row }) => ({ ...row, definition: JSON.parse(definition_json) })),
      cards: database.prepare('SELECT * FROM flashcards ORDER BY id').all()
        .map(({ state_json, anki_source_sha256, ...row }) => ({
          ...row, ...(anki_source_sha256 ? { anki_source_sha256 } : {}), state: JSON.parse(state_json),
        })),
      reviews: database.prepare('SELECT * FROM flashcard_reviews ORDER BY sequence').all()
        .map(({ log_json, result_json, state_before_json, ...row }) =>
          ({ ...row, log: JSON.parse(log_json), result: JSON.parse(result_json),
            stateBefore: state_before_json === null ? null : JSON.parse(state_before_json) })),
      corrections: database.prepare('SELECT * FROM flashcard_review_corrections ORDER BY sequence').all()
        .map(({ log_json, result_json, ...row }) =>
          ({ ...row, log: JSON.parse(log_json), result: JSON.parse(result_json) })),
    };
  }

  return { introduce, introduceAnki, list, reveal, review, correct, exportMemory };
}
