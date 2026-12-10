import { createHash } from 'node:crypto';

const sourceDigest = /^[0-9a-f]{64}$/u;
const decimalId = /^(?:0|-?[1-9][0-9]{0,18})$/u;
const skipCode = /^[a-z][a-z0-9_]{0,63}$/u;
const minimumId = -(1n << 63n);
const maximumId = (1n << 63n) - 1n;

export function isAnkiSourceId(value) {
  if (typeof value !== 'string' || !decimalId.test(value)) return false;
  const numeric = BigInt(value);
  return numeric >= minimumId && numeric <= maximumId && numeric.toString() === value;
}

export function validAnkiProjection(projection, sha) {
  const report = projection?.report;
  const counts = report?.projection;
  if (typeof sha !== 'string' || sha.length !== 64 || !sourceDigest.test(sha) ||
      projection?.formatVersion !== 1 || projection.adapterVersion !== 1 ||
      projection.sourceSha256 !== sha || report?.status !== 'inspected' || report.package?.sha256 !== sha ||
      !Array.isArray(projection.cards) || projection.cards.length !== report.counts?.cards ||
      !Number.isSafeInteger(counts?.eligibleCards) || !Number.isSafeInteger(counts?.skippedCards) ||
      !counts.reasons || typeof counts.reasons !== 'object' || Array.isArray(counts.reasons)) {
    return false;
  }
  const cardIds = new Set();
  const reasons = Object.create(null);
  let eligible = 0;
  for (const card of projection.cards) {
    if (!isAnkiSourceId(card?.cardId) || !isAnkiSourceId(card.noteId) || !isAnkiSourceId(card.deckId) ||
        cardIds.has(card.cardId) || (card.guid !== null && typeof card.guid !== 'string')) return false;
    cardIds.add(card.cardId);
    if (card.reason === null) {
      if (typeof card.guid !== 'string' || typeof card.prompt !== 'string' || !card.prompt.length ||
          typeof card.answer !== 'string' || !card.answer.length) return false;
      eligible++;
    } else {
      if (typeof card.reason !== 'string' || !skipCode.test(card.reason)) return false;
      reasons[card.reason] = (reasons[card.reason] ?? 0) + 1;
    }
  }
  return counts.eligibleCards === eligible && counts.skippedCards === projection.cards.length - eligible &&
    Object.keys(counts.reasons).length === Object.keys(reasons).length &&
    Object.entries(reasons).every(([reason, count]) => counts.reasons[reason] === count);
}

function ambiguousGuids(cards) {
  const noteByGuid = new Map();
  const ambiguous = new Set();
  for (const card of cards) {
    if (!card.guid) continue;
    const note = noteByGuid.get(card.guid);
    if (note !== undefined && note !== card.noteId) ambiguous.add(card.guid);
    noteByGuid.set(card.guid, card.noteId);
  }
  return ambiguous;
}

export function activateAnki(database, introduceCard, projection, now = new Date()) {
  const { sourceSha256, adapterVersion, cards } = projection;
  const time = now.toISOString();
  database.exec('BEGIN IMMEDIATE');
  try {
    const previous = database.prepare('SELECT receipt_json FROM anki_imports WHERE source_sha256 = ?')
      .get(sourceSha256);
    if (previous) {
      database.exec('COMMIT');
      return { ...JSON.parse(previous.receipt_json), status: 'already_activated' };
    }

    const findMatchingCards = database.prepare(`SELECT DISTINCT card_id FROM anki_import_cards
      WHERE source_guid = ? AND card_id IS NOT NULL AND source_guid IS NOT NULL LIMIT 2`);
    const ambiguous = ambiguousGuids(cards);
    const reasons = Object.create(null);
    let activatedCards = 0;
    const outcomes = cards.map(card => {
      let reason = card.reason;
      let match = null;
      if (reason === null && card.guid) {
        if (ambiguous.has(card.guid)) {
          reason = 'ambiguous_source_guid';
        } else {
          const matches = findMatchingCards.all(card.guid);
          if (matches.length) reason = 'candidate_guid_match';
          if (matches.length === 1) match = matches[0].card_id;
        }
      }
      if (reason === null) activatedCards++;
      else reasons[reason] = (reasons[reason] ?? 0) + 1;
      return { card, reason, match };
    });
    const receipt = {
      formatVersion: 1, status: 'activated', sourceSha256, adapterVersion,
      activatedCards, skippedCards: cards.length - activatedCards,
      skipReasons: reasons, matchCandidates: reasons.candidate_guid_match ?? 0,
    };
    database.prepare(`INSERT INTO anki_imports (source_sha256, adapter_version, activated_at, receipt_json)
      VALUES (?, ?, ?, ?)`)
      .run(sourceSha256, adapterVersion, time, JSON.stringify(receipt));
    const insertOutcome = database.prepare(`INSERT INTO anki_import_cards
      (source_sha256, source_card_id, source_note_id, source_deck_id, source_guid, card_id, skip_reason, matched_card_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const contentVersion = `anki-v${adapterVersion}-${sourceSha256}`;
    for (const { card, reason, match } of outcomes) {
      let id = null;
      if (reason === null) {
        id = 'anki-' + createHash('sha256').update(`${sourceSha256}:${card.cardId}`).digest('hex');
        introduceCard(id, card.prompt, card.answer, contentVersion, sourceSha256, now);
      }
      insertOutcome.run(sourceSha256, card.cardId, card.noteId, card.deckId, card.guid, id, reason, match);
    }
    database.exec('COMMIT');
    return receipt;
  } finally {
    if (database.isTransaction) database.exec('ROLLBACK');
  }
}

export function exportAnkiActivations(database) {
  const imports = database.prepare(`SELECT activated_at AS activatedAt, receipt_json
    FROM anki_imports ORDER BY activated_at, source_sha256`).all();
  if (!imports.length) return undefined;
  const restorations = database.prepare(`SELECT card_id AS cardId, source_sha256 AS sourceSha256,
    source_card_id AS sourceCardId, restored_at AS restoredAt, source_version AS sourceVersion,
    time_zone AS timeZone, rollover_hour AS rolloverHour, source_due_at AS sourceDueAt, due_kind AS dueKind,
    replayed_reviews AS replayedReviews, omitted_events AS omittedEvents, state_json
    FROM anki_memory_restorations ORDER BY source_sha256, source_card_id`).all();
  return {
    imports: imports.map(({ activatedAt, receipt_json }) => ({ activatedAt, ...JSON.parse(receipt_json) })),
    cards: database.prepare(`SELECT source_sha256 AS sourceSha256, source_card_id AS sourceCardId,
      source_note_id AS sourceNoteId, source_deck_id AS sourceDeckId, card_id AS cardId,
      skip_reason AS skipReason, matched_card_id AS matchedCardId
      FROM anki_import_cards ORDER BY source_sha256, source_card_id`).all(),
    ...(restorations.length ? { restorations: restorations.map(({ state_json, ...row }) => ({
      ...row, state: JSON.parse(state_json),
    })) } : {}),
  };
}
