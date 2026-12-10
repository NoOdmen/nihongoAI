import { createHash } from 'node:crypto';
import { fsrsConfig, newSchedule } from './fsrs.mjs';

const actions = new Set(['create', 'edit', 'pause', 'resume', 'restore-version']);
const cardColumns = `id, prompt, answer, origin_kind, lesson_id, linked_lesson_id,
  source_label, paused_at, due_at, revision, content_version`;
const versionColumns = `content_version AS contentVersion, prompt, answer,
  linked_lesson_id AS linkedLessonId, source_label AS sourceLabel, created_at AS createdAt`;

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
  };
}

const normalizeSearch = text => text.normalize('NFKC').toLowerCase();

function contentValues({ prompt, answer, linkedLessonId = null, sourceLabel = null }) {
  return [prompt, answer, linkedLessonId, sourceLabel];
}

function fingerprintFor(action, body) {
  const payload = [];
  if (action !== 'create') payload.push(body.cardId, body.revision, body.contentVersion);
  if (action === 'create' || action === 'edit') payload.push(...contentValues(body));
  if (action === 'restore-version') payload.push(body.restoreVersion);
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function openCardEditor(database) {
  const findCard = database.prepare(`SELECT ${cardColumns} FROM flashcards WHERE id = ?`);
  const pageCards = database.prepare(`SELECT ${cardColumns} FROM flashcards ORDER BY id LIMIT ? OFFSET ?`);
  const allCards = database.prepare(`SELECT ${cardColumns} FROM flashcards ORDER BY id`);
  const cardVersions = database.prepare(`SELECT ${versionColumns}
    FROM flashcard_content_versions WHERE card_id = ? ORDER BY created_at DESC, rowid DESC`);
  const findVersion = database.prepare(`SELECT ${versionColumns}
    FROM flashcard_content_versions WHERE card_id = ? AND content_version = ?`);
  const addVersion = database.prepare(`INSERT INTO flashcard_content_versions
    (card_id, content_version, prompt, answer, linked_lesson_id, source_label, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(card_id, content_version) DO NOTHING`);
  const requests = database.prepare('SELECT action, fingerprint, result_json FROM card_mutation_requests WHERE request_id = ?');
  const addRequest = database.prepare(`INSERT INTO card_mutation_requests
    (request_id, action, fingerprint, result_json) VALUES (?, ?, ?, ?)`);
  const hasRequests = database.prepare('SELECT 1 FROM card_mutation_requests LIMIT 1');
  const reviewRequest = database.prepare(`SELECT 1 FROM flashcard_reviews WHERE request_id = ?
    UNION ALL SELECT 1 FROM flashcard_review_corrections WHERE request_id = ?
    UNION ALL SELECT 1 FROM flashcard_review_undos WHERE request_id = ? LIMIT 1`);
  const addConfig = database.prepare('INSERT INTO fsrs_configs (id, definition_json) VALUES (?, ?) ON CONFLICT(id) DO NOTHING');
  const addCard = database.prepare(`INSERT INTO flashcards
    (id, content_version, prompt, answer, linked_lesson_id, source_label, config_id, due_at, state_json, revision, origin_kind)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'manual') ON CONFLICT(id) DO NOTHING`);
  const setContent = database.prepare(`UPDATE flashcards SET content_version = ?, prompt = ?, answer = ?,
    linked_lesson_id = ?, source_label = ?, revision = revision + 1
    WHERE id = ? AND revision = ? AND content_version = ?`);
  const setPause = database.prepare(`UPDATE flashcards SET paused_at = ?, revision = revision + 1
    WHERE id = ? AND revision = ? AND content_version = ?`);
  const exportVersions = database.prepare(`SELECT card_id AS cardId, ${versionColumns}
    FROM flashcard_content_versions ORDER BY card_id, created_at DESC, rowid DESC`);

  function list(query = {}) {
    const time = new Date().toISOString();
    const limit = Number.isSafeInteger(query.limit) && query.limit > 0 ? Math.min(query.limit, 100) : 100;
    const offset = Number.isSafeInteger(query.offset) && query.offset > 0 ? query.offset : 0;
    const terms = normalizeSearch(query.q ?? '').trim().split(/\s+/u).filter(Boolean);
    let rows;
    if (terms.length === 0) {
      rows = pageCards.all(limit + 1, offset);
    } else {
      rows = [];
      let ignoredMatches = 0;
      for (const row of allCards.iterate()) {
        const fields = [row.prompt, row.answer, row.source_label ?? '', row.origin_kind].map(normalizeSearch);
        if (!terms.every(term => fields.some(field => field.includes(term)))) continue;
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
    database.exec('BEGIN');
    try {
      const row = findCard.get(cardId);
      if (!row) return null;
      const versions = cardVersions.all(cardId).map(row => ({ ...row }));
      database.exec('COMMIT');
      return { card: editorCard(row, time), versions };
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function create(cardId, version, body, now) {
    const state = newSchedule(cardId, now);
    addConfig.run(fsrsConfig.id, JSON.stringify(fsrsConfig.definition));
    const result = addCard.run(cardId, version, ...contentValues(body), fsrsConfig.id, state.dueAt, JSON.stringify(state));
    return result.changes === 1;
  }

  function change(action, version, body, time) {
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
    const values = contentValues(content);
    const [prompt, answer, linkedLessonId, sourceLabel] = values;
    if (action === 'edit' && prompt === row.prompt && answer === row.answer &&
        linkedLessonId === row.linked_lesson_id && sourceLabel === row.source_label) return true;
    if (addVersion.run(cardId, version, ...values, time).changes !== 1) return false;
    return setContent.run(version, ...values, cardId, revision, contentVersion).changes === 1;
  }

  function mutate(action, normalizedBody, now = new Date()) {
    if (!actions.has(action)) return null;
    const requestId = normalizedBody.requestId.toLowerCase();
    const fingerprint = fingerprintFor(action, normalizedBody);
    const time = now.toISOString();
    const cardId = action === 'create' ? 'manual-' + requestId : normalizedBody.cardId;
    const version = 'edit-' + requestId;

    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = requests.get(requestId);
      if (previous) {
        return previous.action === action && previous.fingerprint === fingerprint
          ? JSON.parse(previous.result_json) : null;
      }
      if (reviewRequest.get(requestId, requestId, requestId)) return null;
      const changed = action === 'create'
        ? create(cardId, version, normalizedBody, now)
        : change(action, version, normalizedBody, time);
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
    if (hasRequests.get()) return { versions: exportVersions.all().map(row => ({ ...row })) };
  }

  return { list, detail, mutate, exportEditor };
}
