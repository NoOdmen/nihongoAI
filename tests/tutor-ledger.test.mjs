import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openTutorLedger, tutorLedgerSchema } from '../lib/tutor-ledger.mjs';

const local = { source: 'local' };
const budget = { source: 'local', reason: 'budget' };
const expired = { source: 'local', reason: 'expired' };
const provider = { source: 'provider' };

function request(requestId, fields = {}) {
  const createdAt = fields.createdAt ?? '2026-01-15T12:00:00.000Z';
  return {
    requestId,
    fingerprint: `fingerprint-${requestId}`,
    createdAt,
    leaseUntil: new Date(Date.parse(createdAt) + 60_000).toISOString(),
    units: 1,
    dailyLimit: 10,
    monthlyLimit: 100,
    localResult: local,
    budgetResult: budget,
    expiredResult: expired,
    ...fields,
  };
}

function openLedger(database) {
  database.exec(tutorLedgerSchema);
  return openTutorLedger(database);
}

test('дневной лимит учитывает резерв и освобождает его несписанный остаток', () => {
  using database = new DatabaseSync(':memory:');
  const { start, finish } = openLedger(database);
  assert.deepEqual(start(request('first', { units: 3, dailyLimit: 4 })), { status: 'reserved' });
  assert.deepEqual(start(request('daily-denied', { units: 2, dailyLimit: 4 })), { status: 'cached', result: budget });
  assert.deepEqual(finish({ requestId: 'first', result: provider, chargedUnits: 1 }), provider);
  assert.deepEqual(start(request('next', { units: 3, dailyLimit: 4 })), { status: 'reserved' });
  assert.deepEqual(start(request('daily-denied', { units: 2 })), { status: 'cached', result: budget });
});

test('месячный лимит действует при свободном дневном лимите и учитывает списание', () => {
  using database = new DatabaseSync(':memory:');
  const { start, finish } = openLedger(database);
  assert.deepEqual(start(request('first', { units: 3, monthlyLimit: 4 })), { status: 'reserved' });
  assert.deepEqual(finish({ requestId: 'first', result: provider, chargedUnits: 5 }), provider);
  assert.deepEqual(start(request('monthly-denied', { units: 2, monthlyLimit: 4 })), { status: 'cached', result: budget });
  assert.deepEqual(start(request('remaining', { monthlyLimit: 4 })), { status: 'reserved' });
});

test('новый день UTC сбрасывает дневной лимит, а новый месяц UTC сбрасывает месячный', () => {
  using database = new DatabaseSync(':memory:');
  const { start } = openLedger(database);
  const limits = { dailyLimit: 2, monthlyLimit: 3 };
  assert.deepEqual(start(request('jan-30', { ...limits, units: 2, createdAt: '2026-01-30T23:59:59.999Z' })), {
    status: 'reserved',
  });
  assert.deepEqual(start(request('jan-31-denied', { ...limits, units: 2, createdAt: '2026-01-31T02:00:00+02:00' })), {
    status: 'cached', result: budget,
  });
  assert.deepEqual(start(request('jan-31', { ...limits, createdAt: '2026-01-31T00:00:00Z' })), { status: 'reserved' });
  assert.deepEqual(start(request('feb-01', { ...limits, units: 2, createdAt: '2026-01-31T23:00:00-01:00' })), {
    status: 'reserved',
  });
});

test('повтор запроса сохраняет первый результат, а другой отпечаток получает конфликт', () => {
  using database = new DatabaseSync(':memory:');
  const { start, finish } = openLedger(database);
  const original = request('same', { dailyLimit: 1, monthlyLimit: 1 });
  assert.deepEqual(start(original), { status: 'reserved' });
  assert.deepEqual(start(original), { status: 'pending' });
  assert.deepEqual(start({ ...original, fingerprint: 'different' }), { status: 'conflict' });
  assert.deepEqual(finish({ requestId: 'same', result: provider, chargedUnits: 1 }), provider);
  assert.deepEqual(start(original), { status: 'cached', result: provider });
  assert.deepEqual(start({ ...original, fingerprint: 'different' }), { status: 'conflict' });
  assert.deepEqual(finish({ requestId: 'same', result: local, chargedUnits: 0 }), provider);
  assert.deepEqual(start(request('excluded', { dailyLimit: 1, monthlyLimit: 1 })), { status: 'cached', result: budget });
  assert.deepEqual(start(request('local', { units: 0, dailyLimit: 0, monthlyLimit: 0 })), { status: 'cached', result: local });
});

test('повтор в момент истечения закрывает резерв полностью и удерживает результат при позднем завершении', () => {
  using database = new DatabaseSync(':memory:');
  const { start, finish } = openLedger(database);
  const original = request('expiring', { units: 2, dailyLimit: 2, monthlyLimit: 2 });
  assert.deepEqual(start(original), { status: 'reserved' });
  assert.deepEqual(start({ ...original, createdAt: original.leaseUntil, fingerprint: 'different' }), { status: 'conflict' });
  assert.deepEqual(start({ ...original, createdAt: original.leaseUntil }), { status: 'cached', result: expired });
  assert.deepEqual(finish({ requestId: 'expiring', result: provider, chargedUnits: 0 }), expired);
  assert.deepEqual(start({ ...original, expiredResult: local }), { status: 'cached', result: expired });
  assert.deepEqual(start(request('excluded', { dailyLimit: 2, monthlyLimit: 2 })), { status: 'cached', result: budget });
});

test('ошибочные параметры отклоняются без создания или списания резерва', () => {
  using database = new DatabaseSync(':memory:');
  const { start, finish } = openLedger(database);
  const original = request('first');
  assert.throws(() => start({ ...original, units: -1 }), /units/u);
  assert.throws(() => start({ ...original, createdAt: '2026-02-30T12:00:00Z' }), /createdAt/u);
  assert.throws(() => start({ ...original, leaseUntil: original.createdAt }), /Срок резерва/u);
  assert.throws(() => finish({ requestId: 'first', result: provider, chargedUnits: 0 }), /отсутствует/u);
  assert.deepEqual(start(original), { status: 'reserved' });
  assert.throws(() => finish({ requestId: 'first', result: provider, chargedUnits: 0.1 }), /chargedUnits/u);
  assert.throws(() => finish({ requestId: 'first', chargedUnits: 0 }), /значением JSON/u);
  assert.deepEqual(start(original), { status: 'pending' });
});
