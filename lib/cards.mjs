import { fsrsConfig, newSchedule, reviewSchedule } from './fsrs.mjs';

function publicCard(row, now) {
  return {
    id: row.id,
    lessonId: row.lesson_id,
    prompt: row.prompt,
    dueAt: row.due_at,
    available: row.due_at <= now,
    revision: row.revision,
    contentVersion: row.content_version,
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
      'config_id, revision, due_at, state_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?) ON CONFLICT(id) DO NOTHING',
  );
  const findCard = database.prepare('SELECT * FROM flashcards WHERE id = ?');
  const allCards = database.prepare(
    'SELECT * FROM flashcards ORDER BY (due_at > ?) ASC, (revision = 0) ASC, due_at, id',
  );
  const findReview = database.prepare('SELECT * FROM flashcard_reviews WHERE request_id = ?');
  const updateCard = database.prepare('UPDATE flashcards SET revision = ?, due_at = ?, state_json = ? WHERE id = ?');
  const insertReview = database.prepare(
    'INSERT INTO flashcard_reviews (request_id, card_id, content_version, prior_revision, config_id, rating, ' +
      'reviewed_at, log_json, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );

  function introduce(exerciseId, attemptId, now) {
    for (const card of definitions.get(exerciseId) ?? []) {
      if (findCard.get(card.id)) continue;
      const state = newSchedule(card.id, now);
      insertCard.run(card.id, card.lessonId, exerciseId, course.version, card.prompt, card.answer, attemptId,
        fsrsConfig.id, state.dueAt, JSON.stringify(state));
    }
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
    const cards = allCards.all(time).map(row => publicCard(row, time));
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
      const row = findCard.get(cardId);
      if (!row || row.due_at > time || row.revision !== revision || row.content_version !== contentVersion) {
        return null;
      }
      if (row.config_id !== fsrsConfig.id) throw new Error('Настройки расписания карточки требуют миграции.');
      const { state, log } = reviewSchedule(JSON.parse(row.state_json), rating, now);
      const result = {
        card: publicCard({ ...row, revision: revision + 1, due_at: state.dueAt }, time),
        reviewedAt: time,
      };
      insertReview.run(requestId, cardId, contentVersion, revision, row.config_id, rating, time,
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
        .map(({ state_json, ...row }) => ({ ...row, state: JSON.parse(state_json) })),
      reviews: database.prepare('SELECT * FROM flashcard_reviews ORDER BY sequence').all()
        .map(({ log_json, result_json, ...row }) =>
          ({ ...row, log: JSON.parse(log_json), result: JSON.parse(result_json) })),
    };
  }

  return { introduce, list, reveal, review, exportMemory };
}
