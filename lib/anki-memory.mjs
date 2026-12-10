import { fsrsConfig } from './fsrs.mjs';
import { replayAnkiSchedule } from './anki-schedule.mjs';
import { isAnkiSourceId } from './anki-activation.mjs';

const collectionFields = ['creationSeconds', 'creationOffsetMinutesWest', 'rolloverHour', 'schedulerVersion'];
const cardFields = ['type', 'queue', 'due', 'reps', 'interval', 'originalDue'];
const reviewFields = ['ease', 'kind', 'factor', 'interval', 'lastInterval'];

export function validMemoryProjection(projection, sha) {
  if (projection?.formatVersion !== 1 || projection.adapterVersion !== 1 || projection.sourceSha256 !== sha ||
      !Array.isArray(projection.cards) || !projection.collection ||
      !collectionFields.every(key => projection.collection[key] === null || Number.isSafeInteger(projection.collection[key]))) {
    return false;
  }
  const ids = new Set();
  for (const card of projection.cards) {
    if (!isAnkiSourceId(card?.cardId) || !isAnkiSourceId(card.originalDeckId) || ids.has(card.cardId) ||
        !cardFields.every(key => Number.isSafeInteger(card[key])) || !Array.isArray(card.reviews) ||
        !card.reviews.every(review => isAnkiSourceId(review?.id) && reviewFields.every(key => Number.isSafeInteger(review[key])))) {
      return false;
    }
    ids.add(card.cardId);
  }
  return true;
}

export function restoreAnkiMemory(database, projection, options, now = new Date()) {
  const { sourceSha256, collection, cards } = projection;
  const { apply, sourceVersion, timeZone, rolloverHour } = options;
  database.exec(apply ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    if (!database.prepare('SELECT 1 FROM anki_imports WHERE source_sha256 = ?').get(sourceSha256)) {
      return { formatVersion: 1, status: 'rejected', code: 'source_not_activated' };
    }
    const links = new Map(database.prepare(`SELECT origin.source_card_id, origin.card_id, card.revision,
      card.config_id, card.anki_source_sha256,
      EXISTS (SELECT 1 FROM flashcard_reviews WHERE card_id = card.id) AS has_reviews
      FROM anki_import_cards origin LEFT JOIN flashcards card ON card.id = origin.card_id
      WHERE origin.source_sha256 = ?`).all(sourceSha256).map(row => [row.source_card_id, row]));
    if (links.size !== cards.length || cards.some(card => !links.has(card.cardId))) {
      return { formatVersion: 1, status: 'rejected', code: 'source_projection_mismatch' };
    }
    const version = database.prepare('PRAGMA user_version').get().user_version;
    const restored = version < 8 ? new Map() : new Map(database.prepare(`SELECT card_id AS cardId, source_due_at AS sourceDueAt,
      due_kind AS dueKind, replayed_reviews AS replayedReviews, omitted_events AS omittedEvents
      FROM anki_memory_restorations WHERE source_sha256 = ?`).all(sourceSha256).map(({ cardId, ...row }) => [cardId, row]));
    const update = apply ? database.prepare(`UPDATE flashcards SET state_json = ?, due_at = ?, revision = revision + 1
      WHERE id = ? AND revision = 0 AND anki_source_sha256 = ?`) : null;
    const insert = apply ? database.prepare(`INSERT INTO anki_memory_restorations
      (card_id, source_sha256, source_card_id, restored_at, source_version, time_zone, rollover_hour,
        source_due_at, due_kind, replayed_reviews, omitted_events, state_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`) : null;

    let restorableCards = 0;
    const outcomes = cards.map(card => {
      const link = links.get(card.cardId);
      const cardId = link.card_id;
      const base = { sourceCardId: card.cardId, cardId };
      if (cardId === null) return { ...base, status: 'ineligible', reason: 'card_not_activated' };
      if (link.anki_source_sha256 !== sourceSha256) {
        return { ...base, status: 'ineligible', reason: 'source_link_mismatch' };
      }
      const prior = restored.get(cardId);
      if (prior) return { ...base, status: 'already_restored', ...prior };
      if (link.revision !== 0 || link.has_reviews) return { ...base, status: 'ineligible', reason: 'local_activity' };
      if (link.config_id !== fsrsConfig.id) return { ...base, status: 'ineligible', reason: 'incompatible_config' };

      const { state, ...outcome } = replayAnkiSchedule(card, collection, cardId, options, now);
      if (outcome.status !== 'restorable') return { ...base, ...outcome };
      restorableCards++;
      if (!apply) return { ...base, ...outcome };

      const stateJson = JSON.stringify(state);
      if (update.run(stateJson, outcome.sourceDueAt, cardId, sourceSha256).changes !== 1) {
        throw new Error('Восстановление требует актуальной карточки без локальных оценок.');
      }
      insert.run(cardId, sourceSha256, card.cardId, now.toISOString(), sourceVersion,
        outcome.dueKind === 'day' ? timeZone ?? null : null,
        outcome.dueKind === 'day' ? rolloverHour ?? collection.rolloverHour : null,
        outcome.sourceDueAt, outcome.dueKind, outcome.replayedReviews, outcome.omittedEvents, stateJson);
      return { ...base, ...outcome, status: 'restored' };
    });
    database.exec('COMMIT');
    return {
      formatVersion: 1, status: apply ? 'applied' : 'preview', sourceSha256, restorableCards,
      restoredCards: apply ? restorableCards : 0, outcomes,
    };
  } finally {
    if (database.isTransaction) database.exec('ROLLBACK');
  }
}
