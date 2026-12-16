import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const roles = ['dialogue', 'explain', 'feedback', 'exercise', 'deep'];
const rates = new Map([
  ['deepseek-flash', { miss: 300, hit: 6, output: 1_200 }],
  ['deepseek-v4-pro', { miss: 1_320, hit: 44, output: 3_960 }],
]);
const nanoUsdPerCent = 10_000_000;
const applicationId = 0x4e544247;
const schemaVersion = 2;
const dedupWindowMs = 5 * 60 * 1000;

const schema = `CREATE TABLE tutor_budget_requests (
  request_id TEXT PRIMARY KEY NOT NULL,
  fingerprint TEXT NOT NULL,
  month TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN (${roles.map(role => `'${role}'`).join(', ')})),
  model TEXT NOT NULL CHECK (model IN (${[...rates.keys()].map(model => `'${model}'`).join(', ')})),
  input_tokens_upper INTEGER NOT NULL CHECK (input_tokens_upper BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER}),
  max_tokens INTEGER NOT NULL CHECK (max_tokens BETWEEN 1 AND ${Number.MAX_SAFE_INTEGER}),
  reserved_nusd INTEGER NOT NULL CHECK (reserved_nusd BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER}),
  charged_nusd INTEGER CHECK (charged_nusd BETWEEN 0 AND reserved_nusd),
  status TEXT NOT NULL CHECK (
    (status = 'budget_exceeded' AND reserved_nusd = 0 AND charged_nusd IS NULL)
    OR (status = 'pending' AND reserved_nusd > 0 AND charged_nusd IS NULL)
    OR (status = 'settled' AND reserved_nusd > 0 AND charged_nusd IS NOT NULL)
    OR (status = 'uncertain' AND reserved_nusd > 0 AND charged_nusd IS reserved_nusd)
  )
) STRICT;
CREATE INDEX tutor_budget_by_month ON tutor_budget_requests (month, role);`;

const migrationV2 = `ALTER TABLE tutor_budget_requests ADD COLUMN dedup_key TEXT;
ALTER TABLE tutor_budget_requests ADD COLUMN authorized_at_ms INTEGER;
CREATE INDEX tutor_budget_by_dedup ON tutor_budget_requests (dedup_key, authorized_at_ms)
  WHERE authorized_at_ms IS NOT NULL;
CREATE TABLE tutor_budget_block (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  request_id TEXT NOT NULL REFERENCES tutor_budget_requests(request_id)
) STRICT;`;

function isNonnegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function requireInteger(value, name, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new TypeError(`${name} должен быть безопасным целым числом не меньше ${minimum}.`);
  }
}

function normalizeRequestId(value) {
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
  if (typeof value !== 'string' || value.length !== 36 || !uuid.test(value)) {
    throw new TypeError('requestId должен быть UUID.');
  }
  return value.toLowerCase();
}

function normalizeFingerprint(value, name) {
  if (typeof value !== 'string' || value.length !== 64 || !/^[0-9a-f]{64}$/iu.test(value)) {
    throw new TypeError(`${name} должен быть отпечатком SHA-256 в шестнадцатеричном виде.`);
  }
  return value.toLowerCase();
}

function utcDate(value) {
  if (!(value instanceof Date) && typeof value !== 'string' && typeof value !== 'number') {
    throw new TypeError('clock должен возвращать дату, строку ISO с часовым поясом или время в миллисекундах.');
  }
  if (typeof value === 'string') {
    const iso = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:[0-5]\d)$/u;
    if (!iso.test(value)) throw new TypeError('clock должен возвращать строку ISO с часовым поясом.');
    const day = value.slice(0, 10);
    if (new Date(`${day}T00:00:00.000Z`).toISOString().slice(0, 10) !== day) {
      throw new RangeError('Дата clock недопустима.');
    }
  }
  const date = new Date(value);
  if (date.toISOString().length !== 24) throw new RangeError('Дата clock выходит за допустимые границы UTC.');
  return date;
}

function previousMonth(month) {
  const [year, monthNumber] = month.split('-').map(Number);
  if (monthNumber > 1) return `${month.slice(0, 5)}${String(monthNumber - 1).padStart(2, '0')}`;
  if (year === 0) return null;
  return `${String(year - 1).padStart(4, '0')}-12`;
}

function quote({ model, inputTokensUpper, maxTokens }) {
  const rate = rates.get(model);
  if (!rate) throw new RangeError('Неизвестная модель бюджета.');
  requireInteger(inputTokensUpper, 'inputTokensUpper');
  requireInteger(maxTokens, 'maxTokens', 1);
  const reservedNanoUsd = inputTokensUpper * rate.miss + maxTokens * rate.output;
  if (!Number.isSafeInteger(reservedNanoUsd)) throw new RangeError('Сумма резерва выходит за допустимые границы.');
  return { model, inputTokensUpper, maxTokens, reservedNanoUsd };
}

function usageCharge(usage, request) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  const {
    prompt_tokens: input,
    prompt_cache_hit_tokens: hit,
    prompt_cache_miss_tokens: miss,
    completion_tokens: output,
    completion_tokens_details: details,
  } = usage;
  if (![input, hit, miss, output].every(isNonnegativeInteger) || input - hit !== miss ||
      input > request.input_tokens_upper || output > request.max_tokens) return null;

  if (details !== undefined) {
    if (!details || typeof details !== 'object' || Array.isArray(details)) return null;
    const reasoning = details.reasoning_tokens;
    // Reasoning tokens are already included in completion_tokens.
    if (reasoning !== undefined && (!isNonnegativeInteger(reasoning) || reasoning > output)) return null;
  }

  const rate = rates.get(request.model);
  return miss * rate.miss + hit * rate.hit + output * rate.output;
}

function transaction(database, operation, begin = 'BEGIN IMMEDIATE') {
  database.exec(begin);
  try {
    const result = operation();
    database.exec('COMMIT');
    return result;
  } finally {
    if (database.isTransaction) database.exec('ROLLBACK');
  }
}

function initialize(database) {
  database.exec('PRAGMA synchronous = FULL');
  transaction(database, () => {
    const { application_id: id } = database.prepare('PRAGMA application_id').get();
    const { user_version: version } = database.prepare('PRAGMA user_version').get();
    if (id === applicationId && version === schemaVersion) return;
    if (id === 0 && version === 0 && !database.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
      database.exec(`${schema} PRAGMA application_id = ${applicationId};`);
    } else if (id !== applicationId || version !== 1) {
      throw new Error('Файл не является совместимым реестром бюджета.');
    }
    database.exec(`${migrationV2} PRAGMA user_version = ${schemaVersion};`);
  });
}

export function openTutorBudget({ path, monthlyCents, clock = () => new Date() }) {
  if (typeof path !== 'string' || path.trim() === '' || path === ':memory:' || path.includes('\0')) {
    throw new TypeError('path должен указывать на файл реестра бюджета.');
  }
  requireInteger(monthlyCents, 'monthlyCents');
  const limitNanoUsd = monthlyCents * nanoUsdPerCent;
  if (!Number.isSafeInteger(limitNanoUsd)) throw new RangeError('monthlyCents выходит за допустимые границы.');
  if (typeof clock !== 'function') throw new TypeError('clock должен быть функцией.');

  const database = new DatabaseSync(resolve(path), { timeout: 5000, defensive: true });
  try {
    initialize(database);
    const find = database.prepare('SELECT * FROM tutor_budget_requests WHERE request_id = ?');
    const insert = database.prepare(`INSERT INTO tutor_budget_requests
      (request_id, fingerprint, month, role, model, input_tokens_upper, max_tokens, reserved_nusd, status,
        dedup_key, authorized_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const update = database.prepare(`UPDATE tutor_budget_requests SET status = ?, charged_nusd = ?
      WHERE request_id = ? AND status = 'pending'`);
    const blocked = database.prepare('SELECT 1 FROM tutor_budget_block WHERE singleton = 1');
    const block = database.prepare('INSERT OR IGNORE INTO tutor_budget_block (singleton, request_id) VALUES (1, ?)');
    const recent = database.prepare(`SELECT 1 FROM tutor_budget_requests
      WHERE dedup_key = ? AND authorized_at_ms > ? LIMIT 1`);
    const committed = database.prepare(`SELECT COALESCE(SUM(COALESCE(charged_nusd, reserved_nusd)), 0) AS amount
      FROM tutor_budget_requests WHERE month = ?`);
    const carry = database.prepare(`SELECT COALESCE(SUM(reserved_nusd), 0) AS amount
      FROM tutor_budget_requests WHERE month = ? AND status IN ('pending', 'uncertain')`);
    const byRoleTotals = database.prepare(`SELECT month, role,
      SUM(COALESCE(charged_nusd, 0)) AS spentNanoUsd,
      SUM(CASE WHEN status = 'pending' THEN reserved_nusd ELSE 0 END) AS reservedNanoUsd
      FROM tutor_budget_requests
      WHERE month = ? OR (month = ? AND status IN ('pending', 'uncertain'))
      GROUP BY month, role`);

    function reserve({ requestId, fingerprint, role, model, inputTokensUpper, maxTokens, dedupKey }) {
      requestId = normalizeRequestId(requestId);
      fingerprint = normalizeFingerprint(fingerprint, 'fingerprint');
      const dedup = dedupKey === undefined ? null : normalizeFingerprint(dedupKey, 'dedupKey');
      if (!roles.includes(role)) throw new RangeError('Неизвестная роль бюджета.');
      const { reservedNanoUsd } = quote({ model, inputTokensUpper, maxTokens });

      return transaction(database, () => {
        const previous = find.get(requestId);
        if (previous) {
          const sameRequest = previous.fingerprint === fingerprint && previous.role === role &&
            previous.model === model && previous.input_tokens_upper === inputTokensUpper &&
            previous.max_tokens === maxTokens && previous.dedup_key === dedup;
          return {
            status: sameRequest ? 'duplicate' : 'conflict', requestId,
            month: previous.month, reservedNanoUsd: previous.reserved_nusd,
          };
        }

        const now = utcDate(clock());
        const month = now.toISOString().slice(0, 7);
        const reserveFields = [requestId, fingerprint, month, role, model, inputTokensUpper, maxTokens];
        // A refused UUID stays closed even after the deduplication window.
        const refuse = status => {
          insert.run(...reserveFields, 0, 'budget_exceeded', dedup, null);
          return { status, requestId, month, reservedNanoUsd: 0 };
        };
        if (blocked.get()) return refuse('budget_exceeded');
        if (dedup && recent.get(dedup, now.getTime() - dedupWindowMs)) return refuse('duplicate');

        const remaining = Math.max(0, limitNanoUsd - committed.get(month).amount) -
          carry.get(previousMonth(month)).amount;
        if (reservedNanoUsd > remaining) return refuse('budget_exceeded');

        insert.run(...reserveFields, reservedNanoUsd, 'pending', dedup, dedup ? now.getTime() : null);
        return { status: 'reserved', requestId, month, reservedNanoUsd };
      });
    }

    function settle({ requestId, usage, outcome }) {
      requestId = normalizeRequestId(requestId);
      if (!['success', 'uncertain', 'overrun'].includes(outcome)) throw new RangeError('Неизвестный исход запроса.');

      return transaction(database, () => {
        const request = find.get(requestId);
        if (!request || request.status === 'budget_exceeded') {
          return { status: 'unknown_request', requestId, month: null, chargedNanoUsd: null };
        }
        const month = request.month;
        if (request.status !== 'pending') {
          return { status: 'duplicate', requestId, month, chargedNanoUsd: request.charged_nusd };
        }

        const chargedFromUsage = outcome === 'success' ? usageCharge(usage, request) : null;
        const status = chargedFromUsage === null ? 'uncertain' : 'settled';
        const chargedNanoUsd = chargedFromUsage ?? request.reserved_nusd;
        update.run(status, chargedNanoUsd, requestId);
        if (outcome === 'overrun') block.run(requestId);
        return { status, requestId, month, chargedNanoUsd };
      });
    }

    function summary() {
      const month = utcDate(clock()).toISOString().slice(0, 7);
      return transaction(database, () => readSummary(month), 'BEGIN');
    }

    function readSummary(month) {
      const byRole = roles.map(role => ({ role, spentNanoUsd: 0, reservedNanoUsd: 0 }));
      const totals = new Map(byRole.map(row => [row.role, row]));
      let carryNanoUsd = 0;
      for (const row of byRoleTotals.all(month, previousMonth(month))) {
        const total = totals.get(row.role);
        if (row.month === month) {
          total.spentNanoUsd += row.spentNanoUsd;
          total.reservedNanoUsd += row.reservedNanoUsd;
        } else {
          // A prior month's uncertain charges and unclosed reserves are both held once.
          const held = row.spentNanoUsd + row.reservedNanoUsd;
          total.reservedNanoUsd += held;
          carryNanoUsd += held;
        }
      }
      const spentNanoUsd = byRole.reduce((sum, role) => sum + role.spentNanoUsd, 0);
      const reservedNanoUsd = byRole.reduce((sum, role) => sum + role.reservedNanoUsd, 0);
      const committedNanoUsd = spentNanoUsd + reservedNanoUsd;
      if (!Number.isSafeInteger(committedNanoUsd)) throw new RangeError('Сумма бюджета выходит за допустимые границы.');
      const overrun = Boolean(blocked.get());
      return {
        month, monthlyCents, limitNanoUsd, spentNanoUsd, reservedNanoUsd, carryNanoUsd, committedNanoUsd,
        remainingNanoUsd: Math.max(0, limitNanoUsd - committedNanoUsd),
        warning: committedNanoUsd >= limitNanoUsd / 5 * 4,
        hardStop: overrun || committedNanoUsd >= limitNanoUsd,
        overrun, byRole,
      };
    }

    return { quote, reserve, settle, summary, close: () => database.close() };
  } catch (error) {
    database.close();
    throw error;
  }
}
