import { createHash } from 'node:crypto';
import { legacyWishesLessonKey, wishesLessonKeyMaxLength, wishesStateMaxBytes } from './schema.mjs';

const lessonKeyPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const isLessonKey = value => typeof value === 'string' && value.length <= wishesLessonKeyMaxLength && lessonKeyPattern.test(value);

function isObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function canonicalValue(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return value;
  if (Array.isArray(value)) return Array.from(value, canonicalValue);
  if (!isObject(value)) throw new TypeError('Ожидается значение JSON.');
  return Object.fromEntries(Object.keys(value).sort()
    .filter(key => value[key] !== undefined)
    .map(key => [key, canonicalValue(value[key])]));
}

function objectJson(value) {
  if (!isObject(value)) return null;
  try {
    return JSON.stringify(canonicalValue(value));
  } catch {
    return null;
  }
}

function view(row) {
  return row?.stateJson
    ? { revision: row.revision, state: JSON.parse(row.stateJson) }
    : { revision: 0, state: null };
}

export function openWishesProgress(database, answerDrafts) {
  const head = database.prepare(
    'SELECT p.id AS profileId, w.revision, w.state_json AS stateJson ' +
    'FROM profile_metadata AS p LEFT JOIN wishes_state AS w ON w.profile_id = p.id AND w.lesson_key = ? ' +
    'WHERE p.singleton = 1',
  );
  const receipt = database.prepare(
    'SELECT fingerprint FROM wishes_receipts WHERE profile_id = ? AND lesson_key = ? AND request_id = ?',
  );
  const save = database.prepare(
    'INSERT INTO wishes_state (profile_id, lesson_key, revision, state_json) VALUES (?, ?, ?, ?) ' +
    'ON CONFLICT(profile_id, lesson_key) DO UPDATE SET revision = excluded.revision, state_json = excluded.state_json',
  );
  const acknowledge = database.prepare(
    'INSERT INTO wishes_receipts (profile_id, lesson_key, request_id, fingerprint) VALUES (?, ?, ?, ?)',
  );
  const history = database.prepare(
    'SELECT EXISTS (SELECT 1 FROM wishes_state) OR EXISTS (SELECT 1 FROM wishes_receipts) AS hasHistory',
  );
  const lessonWork = database.prepare(`
    SELECT 1
    FROM profile_metadata AS p JOIN wishes_state AS w ON w.profile_id = p.id
    WHERE p.singleton = 1 AND w.lesson_key IN (SELECT value FROM json_each(?))
      AND (json_type(w.state_json, '$.preparation') = 'object'
        OR json_extract(w.state_json, '$.step') IN ('question', 'feedback', 'summary'))
    LIMIT 1
  `);

  function get(lessonKey = legacyWishesLessonKey) {
    return isLessonKey(lessonKey) ? view(head.get(lessonKey)) : null;
  }

  function hasWorkIn(lessonKeys) {
    return lessonKeys.length > 0 && Boolean(lessonWork.get(JSON.stringify(lessonKeys)));
  }

  function record(input, transition, lessonKey = legacyWishesLessonKey, draftFor) {
    if (!isLessonKey(lessonKey) || !isObject(input) || typeof transition !== 'function') return null;
    const { profileId, requestId, revision } = input;
    if (typeof profileId !== 'string' || !profileId || typeof requestId !== 'string' || !requestId ||
        !Number.isSafeInteger(revision) || revision < 0 || revision === Number.MAX_SAFE_INTEGER) return null;
    const commandJson = objectJson(input);
    if (commandJson === null) return null;
    const fingerprint = createHash('sha256').update(commandJson).digest('hex');

    database.exec('BEGIN IMMEDIATE');
    try {
      const row = head.get(lessonKey);
      if (row?.profileId !== profileId) return null;
      const previous = receipt.get(profileId, lessonKey, requestId);
      if (previous) return previous.fingerprint === fingerprint ? view(row) : null;
      const current = view(row);
      if (revision !== current.revision) return null;

      const { answer, draft } = input;
      const binding = draftFor?.(current.state);
      if (draft && !binding) return null;
      if (draft && draft.generation !== null && draft.generation !== answerDrafts.get(binding).generation) {
        return { staleDraft: true };
      }
      const stateJson = objectJson(transition(current.state, new Date()));
      if (stateJson === null || Buffer.byteLength(stateJson) > wishesStateMaxBytes) return null;
      const result = { revision: revision + 1, state: JSON.parse(stateJson) };
      if (binding) answerDrafts.consume({ ...binding, answer, draft });
      save.run(profileId, lessonKey, result.revision, stateJson);
      acknowledge.run(profileId, lessonKey, requestId, fingerprint);
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  return { get, record, hasWorkIn, hasHistory: () => Boolean(history.get().hasHistory) };
}
