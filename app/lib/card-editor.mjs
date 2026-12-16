import { createHash } from 'node:crypto';
import { fsrsConfig, newSchedule } from './fsrs.mjs';
import { matchesCardFilter } from './card-collections.mjs';

const actions = new Set(['create', 'edit', 'pause', 'resume', 'restore-version']);
const cardColumns = `id, prompt, answer, origin_kind, lesson_id, linked_lesson_id,
  source_label, paused_at, due_at, revision, content_version, card_type, direction, details_json`;
const versionColumns = `content_version AS contentVersion, prompt, answer,
  linked_lesson_id AS linkedLessonId, source_label AS sourceLabel, created_at AS createdAt, card_type, direction, details_json`;

export function cardMetadata({ card_type, direction, details_json }) {
  return {
    ...(card_type && card_type !== 'text' ? { cardType: card_type } : {}),
    ...(direction && direction !== 'custom' ? { direction } : {}),
    ...(details_json == null ? {} : { details: JSON.parse(details_json) }),
  };
}

function versionItem(row) {
  const { card_type, direction, details_json, ...version } = row;
  return { ...version, ...cardMetadata(row) };
}

function editorCard(row, time) {
  const paused = row.paused_at !== null;
  return {
    id: row.id,
    prompt: row.prompt,
    answer: row.answer,
    origin: row.origin_kind,
    lessonId: row.lesson_id,
    linkedLessonId: row.linked_lesson_id,
    sourceLabel: row.source_label,
    paused,
    dueAt: row.due_at,
    available: !paused && row.due_at <= time,
    revision: row.revision,
    contentVersion: row.content_version,
    ...cardMetadata(row),
  };
}

function contentValues({ prompt, answer, linkedLessonId = null, sourceLabel = null }) {
  return [prompt, answer, linkedLessonId, sourceLabel];
}

function contentMetadata(body, base) {
  const cardType = body.cardType ?? base?.card_type ?? 'text';
  const direction = body.direction ?? base?.direction ?? 'custom';
  if (direction !== 'custom' && !['text', 'sentence-translation'].includes(cardType)) return null;
  const details = body.details;
  const keys = details ? Object.keys(details).sort() : [];
  const detailsJson = details === undefined ? base?.details_json ?? null
    : keys.length ? JSON.stringify(Object.fromEntries(keys.map(key => [key, details[key]]))) : null;
  return { card_type: cardType, direction, details_json: detailsJson };
}

function metadataValues({ card_type, direction, details_json }) {
  return [card_type, direction, details_json];
}

function fingerprintFor(action, body, metadata) {
  const payload = [];
  if (action !== 'create') payload.push(body.cardId, body.revision, body.contentVersion);
  if (action === 'create' || action === 'edit') {
    payload.push(...contentValues(body));
    const fields = cardMetadata(metadata);
    if (Object.keys(fields).length) payload.push(fields);
  }
  if (action === 'restore-version') payload.push(body.restoreVersion);
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function openCardEditor(database) {
  const currentProfile = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1');
  const findCard = database.prepare(`SELECT ${cardColumns} FROM flashcards WHERE id = ?`);
  const pageCards = database.prepare(`SELECT ${cardColumns} FROM flashcards ORDER BY id LIMIT ? OFFSET ?`);
  const allCards = database.prepare(`SELECT ${cardColumns} FROM flashcards ORDER BY id`);
  const cardVersions = database.prepare(`SELECT ${versionColumns}
    FROM flashcard_content_versions WHERE card_id = ? ORDER BY created_at DESC, rowid DESC`);
  const findVersion = database.prepare(`SELECT ${versionColumns}
    FROM flashcard_content_versions WHERE card_id = ? AND content_version = ?`);
  const addVersion = database.prepare(`INSERT INTO flashcard_content_versions
    (card_id, content_version, prompt, answer, linked_lesson_id, source_label, created_at, card_type, direction, details_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(card_id, content_version) DO NOTHING`);
  const requests = database.prepare('SELECT action, fingerprint, result_json FROM card_mutation_requests WHERE request_id = ?');
  const addRequest = database.prepare(`INSERT INTO card_mutation_requests
    (request_id, action, fingerprint, result_json) VALUES (?, ?, ?, ?)`);
  const hasRequests = database.prepare('SELECT 1 FROM card_mutation_requests LIMIT 1');
  const reviewRequest = database.prepare(`SELECT 1 FROM flashcard_reviews WHERE request_id = ?
    UNION ALL SELECT 1 FROM flashcard_review_corrections WHERE request_id = ?
    UNION ALL SELECT 1 FROM flashcard_review_undos WHERE request_id = ? LIMIT 1`);
  const addConfig = database.prepare('INSERT INTO fsrs_configs (id, definition_json) VALUES (?, ?) ON CONFLICT(id) DO NOTHING');
  const addCard = database.prepare(`INSERT INTO flashcards
    (id, content_version, prompt, answer, linked_lesson_id, source_label, config_id, due_at, state_json, revision, origin_kind,
      card_type, direction, details_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'manual', ?, ?, ?) ON CONFLICT(id) DO NOTHING`);
  const setContent = database.prepare(`UPDATE flashcards SET content_version = ?, prompt = ?, answer = ?,
    linked_lesson_id = ?, source_label = ?, card_type = ?, direction = ?, details_json = ?, revision = revision + 1
    WHERE id = ? AND revision = ? AND content_version = ?`);
  const setPause = database.prepare(`UPDATE flashcards SET paused_at = ?, revision = revision + 1
    WHERE id = ? AND revision = ? AND content_version = ?`);
  const exportVersions = database.prepare(`SELECT card_id AS cardId, ${versionColumns}
    FROM flashcard_content_versions ORDER BY card_id, created_at DESC, rowid DESC`);

  function list(query = {}) {
    const time = new Date().toISOString();
    const limit = Number.isSafeInteger(query.limit) && query.limit > 0 ? Math.min(query.limit, 100) : 100;
    const offset = Number.isSafeInteger(query.offset) && query.offset > 0 ? query.offset : 0;
    let rows;
    if (Object.keys(query).every(key => key === 'offset' || key === 'limit' || !query[key])) {
      rows = pageCards.all(limit + 1, offset);
    } else {
      rows = [];
      let ignoredMatches = 0;
      for (const row of allCards.iterate()) {
        if (!matchesCardFilter(row, query)) continue;
        if (ignoredMatches < offset) {
          ignoredMatches++;
          continue;
        }
        rows.push(row);
        if (rows.length > limit) break;
      }
    }
    const hasMore = rows.length > limit;
    if (hasMore) rows.pop();
    return { cards: rows.map(row => editorCard(row, time)), hasMore };
  }

  function detail(cardId) {
    const time = new Date().toISOString();
    const ownsTransaction = !database.isTransaction;
    if (ownsTransaction) database.exec('BEGIN');
    try {
      const row = findCard.get(cardId);
      if (!row) return null;
      const versions = cardVersions.all(cardId).map(versionItem);
      if (ownsTransaction) database.exec('COMMIT');
      return { card: editorCard(row, time), versions };
    } finally {
      if (ownsTransaction && database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function create(cardId, version, body, metadata, now) {
    const state = newSchedule(cardId, now);
    addConfig.run(fsrsConfig.id, JSON.stringify(fsrsConfig.definition));
    const result = addCard.run(cardId, version, ...contentValues(body), fsrsConfig.id, state.dueAt, JSON.stringify(state),
      ...metadataValues(metadata));
    return result.changes === 1;
  }

  function change(action, version, body, metadata, time) {
    const { cardId, revision, contentVersion } = body;
    const row = findCard.get(cardId);
    if (!row || row.revision !== revision || row.content_version !== contentVersion) return false;
    if (action === 'pause' || action === 'resume') {
      const pause = action === 'pause';
      if (pause === (row.paused_at !== null)) return false;
      return setPause.run(pause ? time : null, cardId, revision, contentVersion).changes === 1;
    }
    const content = action === 'edit' ? body : findVersion.get(cardId, body.restoreVersion);
    if (!content || (action === 'restore-version' && content.contentVersion === contentVersion)) return false;
    const settings = action === 'edit' ? metadata : content;
    if (settings.direction !== row.direction) return false;
    const values = contentValues(content);
    const [prompt, answer, linkedLessonId, sourceLabel] = values;
    const { card_type, direction, details_json } = settings;
    if (action === 'edit' && prompt === row.prompt && answer === row.answer &&
        linkedLessonId === row.linked_lesson_id && sourceLabel === row.source_label &&
        card_type === row.card_type && details_json === row.details_json) return true;
    if (addVersion.run(cardId, version, ...values, time, card_type, direction, details_json).changes !== 1) return false;
    return setContent.run(version, ...values, card_type, direction, details_json, cardId, revision, contentVersion).changes === 1;
  }

  function mutate(action, normalizedBody, now = new Date()) {
    if (!actions.has(action)) return null;
    const requestId = normalizedBody.requestId.toLowerCase();
    const time = now.toISOString();
    const cardId = action === 'create' ? 'manual-' + requestId : normalizedBody.cardId;
    const version = 'edit-' + requestId;

    const { profileId, receiptOnly } = normalizedBody;
    database.exec(receiptOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try {
      if (profileId !== undefined && currentProfile.get().id !== profileId) return null;
      let metadata;
      if (action === 'create' || action === 'edit') {
        // The source version is immutable, including after this request edits the card.
        const base = action === 'edit' ? findVersion.get(cardId, normalizedBody.contentVersion) : null;
        metadata = contentMetadata(normalizedBody, base);
        if (!metadata) return null;
      }
      const fingerprint = fingerprintFor(action, normalizedBody, metadata);
      const previous = requests.get(requestId);
      if (previous) {
        return previous.action === action && previous.fingerprint === fingerprint
          ? JSON.parse(previous.result_json) : null;
      }
      if (receiptOnly) return null;
      if (reviewRequest.get(requestId, requestId, requestId)) return null;
      const changed = action === 'create'
        ? create(cardId, version, normalizedBody, metadata, now)
        : change(action, version, normalizedBody, metadata, time);
      if (!changed) return null;
      const result = { card: editorCard(findCard.get(cardId), time) };
      addRequest.run(requestId, action, fingerprint, JSON.stringify(result));
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function exportEditor() {
    if (hasRequests.get()) return { versions: exportVersions.all().map(versionItem) };
  }

  return { list, detail, mutate, exportEditor };
}
