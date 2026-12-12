import { createHash } from 'node:crypto';
import { wishesStateMaxBytes } from './schema.mjs';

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

export function openWishesProgress(database) {
  const head = database.prepare(
    'SELECT p.id AS profileId, w.revision, w.state_json AS stateJson ' +
    'FROM profile_metadata AS p LEFT JOIN wishes_state AS w ON w.profile_id = p.id WHERE p.singleton = 1',
  );
  const receipt = database.prepare(
    'SELECT fingerprint FROM wishes_receipts WHERE profile_id = ? AND request_id = ?',
  );
  const save = database.prepare(
    'INSERT INTO wishes_state (profile_id, revision, state_json) VALUES (?, ?, ?) ' +
    'ON CONFLICT(profile_id) DO UPDATE SET revision = excluded.revision, state_json = excluded.state_json',
  );
  const acknowledge = database.prepare(
    'INSERT INTO wishes_receipts (profile_id, request_id, fingerprint) VALUES (?, ?, ?)',
  );

  function get() {
    return view(head.get());
  }

  function record(input, transition) {
    if (!isObject(input) || typeof transition !== 'function') return null;
    const { profileId, requestId, revision } = input;
    if (typeof profileId !== 'string' || !profileId || typeof requestId !== 'string' || !requestId ||
        !Number.isSafeInteger(revision) || revision < 0 || revision === Number.MAX_SAFE_INTEGER) return null;
    const commandJson = objectJson(input);
    if (commandJson === null) return null;
    const fingerprint = createHash('sha256').update(commandJson).digest('hex');

    database.exec('BEGIN IMMEDIATE');
    try {
      const row = head.get();
      if (row?.profileId !== profileId) return null;
      const previous = receipt.get(profileId, requestId);
      if (previous) return previous.fingerprint === fingerprint ? view(row) : null;
      const current = view(row);
      if (revision !== current.revision) return null;

      const stateJson = objectJson(transition(current.state, new Date()));
      if (stateJson === null || Buffer.byteLength(stateJson) > wishesStateMaxBytes) return null;
      const result = { revision: revision + 1, state: JSON.parse(stateJson) };
      save.run(profileId, result.revision, stateJson);
      acknowledge.run(profileId, requestId, fingerprint);
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  return { get, record };
}
