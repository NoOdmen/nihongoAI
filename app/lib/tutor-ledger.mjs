export const tutorLedgerSchema = `CREATE TABLE tutor_requests (
  request_id TEXT PRIMARY KEY NOT NULL CHECK (length(request_id) > 0),
  fingerprint TEXT NOT NULL CHECK (length(fingerprint) > 0),
  created_at TEXT NOT NULL,
  lease_until TEXT,
  reserved_units INTEGER NOT NULL CHECK (reserved_units BETWEEN 0 AND 9007199254740991),
  charged_units INTEGER CHECK (charged_units BETWEEN 0 AND reserved_units),
  result_json TEXT CHECK (json_valid(result_json)),
  CHECK (
    (result_json IS NULL AND charged_units IS NULL AND lease_until IS NOT NULL
      AND lease_until > created_at AND reserved_units > 0)
    OR (result_json IS NOT NULL AND charged_units IS NOT NULL AND lease_until IS NULL)
  )
) STRICT;
CREATE INDEX tutor_requests_by_month ON tutor_requests (substr(created_at, 1, 7));`;

function requireIdentifier(value, name) {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw new TypeError(`${name} должен быть непустой строкой без нулевых символов.`);
  }
}

function requireUnits(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${name} должен быть неотрицательным безопасным целым числом.`);
  }
}

function utcTimestamp(value, name) {
  const iso = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:[0-5]\d)$/u;
  if (typeof value !== 'string' || !iso.test(value)) {
    throw new TypeError(`${name} должен быть датой ISO 8601 с часовым поясом.`);
  }
  const instant = new Date(value);
  const date = value.slice(0, 10);
  const calendarDay = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(instant.getTime()) || !Number.isFinite(calendarDay.getTime()) ||
    calendarDay.toISOString().slice(0, 10) !== date) {
    throw new TypeError(`${name} содержит недопустимую дату.`);
  }
  const timestamp = instant.toISOString();
  if (timestamp.length !== 24) throw new RangeError(`${name} выходит за допустимые границы UTC.`);
  return timestamp;
}

function encodeResult(result) {
  const json = JSON.stringify(result);
  if (json === undefined) throw new TypeError('Результат должен быть значением JSON.');
  return json;
}

export function openTutorLedger(database) {
  const find = database.prepare(`SELECT fingerprint, lease_until, reserved_units, result_json
    FROM tutor_requests WHERE request_id = ?`);
  const usage = database.prepare(`SELECT
    COALESCE(SUM(CASE WHEN substr(created_at, 1, 10) = ?
      THEN COALESCE(charged_units, reserved_units) ELSE 0 END), 0) AS daily,
    COALESCE(SUM(COALESCE(charged_units, reserved_units)), 0) AS monthly
    FROM tutor_requests WHERE substr(created_at, 1, 7) = ?`);
  const insert = database.prepare(`INSERT INTO tutor_requests
    (request_id, fingerprint, created_at, lease_until, reserved_units, charged_units, result_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const close = database.prepare(`UPDATE tutor_requests
    SET lease_until = NULL, charged_units = ?, result_json = ?
    WHERE request_id = ? AND result_json IS NULL RETURNING result_json`);

  function transaction(operation) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function closeRequest(requestId, result, chargedUnits) {
    const row = close.get(chargedUnits, encodeResult(result), requestId);
    if (!row) throw new Error('В журнале отсутствует открытый резерв запроса.');
    return JSON.parse(row.result_json);
  }

  function start({ requestId, fingerprint, createdAt, leaseUntil, units, dailyLimit, monthlyLimit,
    localResult, budgetResult, expiredResult, reportCreation = false }) {
    requireIdentifier(requestId, 'requestId');
    requireIdentifier(fingerprint, 'fingerprint');
    requireUnits(units, 'units');
    requireUnits(dailyLimit, 'dailyLimit');
    requireUnits(monthlyLimit, 'monthlyLimit');
    const time = utcTimestamp(createdAt, 'createdAt');

    return transaction(() => {
      const previous = find.get(requestId);
      if (previous) {
        if (previous.fingerprint !== fingerprint) return { status: 'conflict' };
        if (previous.result_json !== null) return { status: 'cached', result: JSON.parse(previous.result_json) };
        if (previous.lease_until > time) return { status: 'pending' };
        const result = closeRequest(requestId, expiredResult, previous.reserved_units);
        return { status: 'cached', result };
      }

      if (units > 0) {
        const lease = utcTimestamp(leaseUntil, 'leaseUntil');
        if (lease <= time) throw new RangeError('Срок резерва должен быть позже даты запроса.');
        const { daily, monthly } = usage.get(time.slice(0, 10), time.slice(0, 7));
        if (units <= dailyLimit - daily && units <= monthlyLimit - monthly) {
          insert.run(requestId, fingerprint, time, lease, units, null, null);
          return { status: 'reserved' };
        }
      }

      const json = encodeResult(units === 0 ? localResult : budgetResult);
      insert.run(requestId, fingerprint, time, null, 0, 0, json);
      return { status: 'cached', result: JSON.parse(json), ...(reportCreation && { created: true }) };
    });
  }

  function finish({ requestId, result, chargedUnits }) {
    requireIdentifier(requestId, 'requestId');
    requireUnits(chargedUnits, 'chargedUnits');
    return transaction(() => {
      const previous = find.get(requestId);
      if (!previous) throw new Error('Запрос отсутствует в журнале.');
      if (previous.result_json !== null) return JSON.parse(previous.result_json);
      return closeRequest(requestId, result, Math.min(chargedUnits, previous.reserved_units));
    });
  }

  return { start, finish };
}
