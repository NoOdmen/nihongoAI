export const postgresTutorLedgerSchema = `
  CREATE TABLE IF NOT EXISTS nihongo_tutor_requests (
    request_id TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    created_at TEXT NOT NULL,
    lease_until TEXT,
    reserved_units INTEGER NOT NULL CHECK (reserved_units >= 0),
    charged_units INTEGER CHECK (charged_units BETWEEN 0 AND reserved_units),
    result_json JSONB,
    CHECK (
      (lease_until IS NOT NULL AND lease_until > created_at AND reserved_units > 0
        AND charged_units IS NULL AND result_json IS NULL) OR
      (lease_until IS NULL AND charged_units IS NOT NULL AND result_json IS NOT NULL)
    )
  );
  CREATE INDEX IF NOT EXISTS nihongo_tutor_requests_by_date ON nihongo_tutor_requests (created_at)`;

const find = 'SELECT * FROM nihongo_tutor_requests WHERE request_id = $1';
const insert = `INSERT INTO nihongo_tutor_requests
  (request_id, fingerprint, created_at, lease_until, reserved_units, charged_units, result_json)
  VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`;
const complete = `UPDATE nihongo_tutor_requests SET lease_until = NULL, charged_units = $2, result_json = $3::jsonb
  WHERE request_id = $1`;

export function openPostgresTutorLedger(transaction) {
  function start({
    requestId, fingerprint, createdAt, leaseUntil, units, dailyLimit, monthlyLimit,
    localResult, budgetResult, expiredResult,
  }) {
    return transaction(async client => {
      const { rows: [previous] } = await client.query(find, [requestId]);
      if (previous) {
        if (previous.fingerprint !== fingerprint) return { status: 'conflict' };
        if (previous.result_json !== null) return { status: 'cached', result: previous.result_json };
        if (previous.lease_until > createdAt) return { status: 'pending' };
        await client.query(complete, [requestId, previous.reserved_units, JSON.stringify(expiredResult)]);
        return { status: 'cached', result: expiredResult };
      }

      let local = localResult;
      if (units > 0) {
        const day = createdAt.slice(0, 10);
        const month = createdAt.slice(0, 7);
        const afterMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1))
          .toISOString().slice(0, 7);
        const { rows: [usage] } = await client.query(`
          SELECT COALESCE(SUM(COALESCE(charged_units, reserved_units))
            FILTER (WHERE left(created_at, 10) = $1), 0) AS day_used,
            COALESCE(SUM(COALESCE(charged_units, reserved_units)), 0) AS month_used
          FROM nihongo_tutor_requests WHERE created_at >= $2 AND created_at < $3`, [day, month, afterMonth]);
        if (Number(usage.day_used) + units <= dailyLimit && Number(usage.month_used) + units <= monthlyLimit) {
          await client.query(insert, [requestId, fingerprint, createdAt, leaseUntil, units, null, null]);
          return { status: 'reserved' };
        }
        local = budgetResult;
      }
      await client.query(insert, [requestId, fingerprint, createdAt, null, 0, 0, JSON.stringify(local)]);
      return { status: 'cached', result: local };
    });
  }

  function finish({ requestId, result, chargedUnits }) {
    if (!Number.isSafeInteger(chargedUnits) || chargedUnits < 0) {
      throw new Error('Некорректный расход лимита преподавателя.');
    }
    return transaction(async client => {
      const { rows: [row] } = await client.query(find, [requestId]);
      if (!row) throw new Error('Резерв преподавателя не найден.');
      if (row.result_json !== null) return row.result_json;
      await client.query(complete, [requestId, Math.min(row.reserved_units, chargedUnits), JSON.stringify(result)]);
      return result;
    });
  }

  return { start, finish };
}
