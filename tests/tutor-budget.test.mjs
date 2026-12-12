import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openTutorBudget } from '../lib/tutor-budget.mjs';

const fixedTime = '2026-12-10T00:00:00.000Z';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-tutor-budget-'));
  const path = join(dir, 'budget.sqlite');
  const openConnections = new Set();
  t.after(() => {
    for (const budget of openConnections) budget.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    path,
    open(options = {}) {
      const budget = openTutorBudget({ path, monthlyCents: 3, clock: () => fixedTime, ...options });
      openConnections.add(budget);
      return budget;
    },
    close(budget) {
      openConnections.delete(budget);
      budget.close();
    },
  };
}

function request(number, overrides = {}) {
  return {
    requestId: `d45a96df-0769-4eba-ba8f-${String(number).padStart(12, '0')}`,
    fingerprint: createHash('sha256').update(`synthetic-${number}`).digest('hex'),
    role: 'dialogue',
    model: 'deepseek-flash',
    inputTokensUpper: 100,
    maxTokens: 200,
    ...overrides,
  };
}

function usage(hit, miss, output, reasoning) {
  return {
    prompt_tokens: hit + miss,
    prompt_cache_hit_tokens: hit,
    prompt_cache_miss_tokens: miss,
    completion_tokens: output,
    ...(reasoning !== undefined && { completion_tokens_details: { reasoning_tokens: reasoning } }),
  };
}

test('резерв считает ставки пика, списание учитывает попадание в кэш и включает reasoning один раз', t => {
  const budget = fixture(t).open();
  for (const [number, model, reservedNanoUsd, chargedNanoUsd] of [
    [1, 'deepseek-flash', 270_000, 30_240],
    [2, 'deepseek-v4-pro', 924_000, 107_360],
  ]) {
    const fields = request(number, { model });
    const { requestId } = fields;
    assert.deepEqual(budget.quote(fields), { model, inputTokensUpper: 100, maxTokens: 200, reservedNanoUsd });
    assert.deepEqual(budget.reserve(fields), { status: 'reserved', requestId, month: '2026-12', reservedNanoUsd });
    assert.deepEqual(budget.settle({ requestId, outcome: 'success', usage: usage(40, 20, 20, 15) }), {
      status: 'settled', requestId, month: '2026-12', chargedNanoUsd,
    });
  }
  assert.deepEqual(budget.summary(), {
    month: '2026-12', monthlyCents: 3, limitNanoUsd: 30_000_000, spentNanoUsd: 137_600,
    reservedNanoUsd: 0, carryNanoUsd: 0, committedNanoUsd: 137_600, remainingNanoUsd: 29_862_400,
    warning: false, hardStop: false, overrun: false,
    byRole: ['dialogue', 'explain', 'feedback', 'exercise', 'deep'].map(role => ({
      role, spentNanoUsd: role === 'dialogue' ? 137_600 : 0, reservedNanoUsd: 0,
    })),
  });
});

test('дубликаты и конфликты параметров сохраняют исходную запись между соединениями и перезапусками', t => {
  const files = fixture(t);
  const first = files.open();
  const second = files.open();
  const original = request(1);
  const { requestId } = original;
  assert.equal(first.reserve(original).status, 'reserved');
  assert.equal(second.reserve({ ...original, requestId: requestId.toUpperCase(),
    fingerprint: original.fingerprint.toUpperCase() }).status, 'duplicate');
  for (const change of [
    { fingerprint: '0'.repeat(64) }, { role: 'explain' }, { model: 'deepseek-v4-pro' },
    { inputTokensUpper: 101 }, { maxTokens: 201 },
  ]) {
    assert.equal(second.reserve({ ...original, ...change }).status, 'conflict');
  }

  files.close(first);
  files.close(second);
  const reopened = files.open({ clock: () => '2026-12-31T23:59:59Z' });
  assert.equal(reopened.summary().reservedNanoUsd, 270_000);
  assert.equal(reopened.reserve(original).status, 'duplicate');
  assert.deepEqual(reopened.settle({ requestId, outcome: 'uncertain', usage: usage(40, 20, 20) }), {
    status: 'uncertain', requestId, month: '2026-12', chargedNanoUsd: 270_000,
  });
  assert.deepEqual(reopened.settle({ requestId, outcome: 'success', usage: usage(40, 20, 20) }), {
    status: 'duplicate', requestId, month: '2026-12', chargedNanoUsd: 270_000,
  });
  assert.equal(reopened.summary().reservedNanoUsd, 0);
  assert.equal(reopened.summary().spentNanoUsd, 270_000);
});

test('неизвестный, неполный, некорректный и превышающий оценку usage целиком списывает резерв', t => {
  const budget = fixture(t).open();
  const invalidUsages = [
    undefined, null, [], {}, { ...usage(40, 20, 20), prompt_cache_miss_tokens: undefined },
    { ...usage(40, 20, 20), prompt_tokens: 61 }, usage(40, 61, 20), usage(40, 20, 201),
    usage(40, 20, 20, 21), usage(-1, 21, 20), usage(40, 20, 20.5),
    usage(40, 20, Number.MAX_SAFE_INTEGER + 1), { ...usage(40, 20, 20), completion_tokens_details: null },
  ];
  for (const [index, raw] of invalidUsages.entries()) {
    const fields = request(index + 1);
    const { requestId } = fields;
    assert.equal(budget.reserve(fields).status, 'reserved');
    assert.deepEqual(budget.settle({ requestId, outcome: 'success', usage: raw }), {
      status: 'uncertain', requestId, month: '2026-12', chargedNanoUsd: 270_000,
    });
  }
  const { requestId } = request(999);
  assert.deepEqual(budget.settle({ requestId, outcome: 'success', usage: usage(40, 20, 20) }), {
    status: 'unknown_request', requestId, month: null, chargedNanoUsd: null,
  });
  assert.equal(budget.summary().spentNanoUsd, invalidUsages.length * 270_000);
  assert.equal(budget.summary().overrun, false);
});

test('ровно 80% включает предупреждение, достижение 100% останавливает дальнейший резерв', t => {
  const budget = fixture(t).open();
  const reserve = (id, maxTokens) => budget.reserve(request(id, { inputTokensUpper: 0, maxTokens }));
  const belowWarning = reserve(1, 19_999);
  assert.equal(belowWarning.status, 'reserved');
  assert.equal(budget.summary().warning, false);
  assert.equal(reserve(2, 1).status, 'reserved');
  assert.equal(budget.summary().committedNanoUsd, 24_000_000);
  assert.equal(budget.summary().warning, true);
  assert.equal(budget.summary().hardStop, false);

  assert.equal(reserve(3, 5_001).status, 'budget_exceeded');
  assert.equal(reserve(4, 5_000).status, 'reserved');
  assert.equal(budget.summary().committedNanoUsd, 30_000_000);
  assert.equal(budget.summary().hardStop, true);
  const denied = reserve(5, 1);
  assert.deepEqual(denied, { status: 'budget_exceeded', requestId: request(5).requestId,
    month: '2026-12', reservedNanoUsd: 0 });
  assert.equal(budget.settle({ requestId: denied.requestId, outcome: 'uncertain' }).status, 'unknown_request');
  budget.settle({ requestId: belowWarning.requestId, outcome: 'success', usage: usage(0, 0, 1) });
  assert.equal(budget.summary().hardStop, false);
  assert.equal(reserve(5, 1).status, 'duplicate');
  assert.equal(reserve(5, 2).status, 'conflict');
  assert.equal(reserve(6, 1).status, 'reserved');
});

test('переход UTC декабрь→январь переносит незакрытые суммы один раз и сохраняет исходный месяц', t => {
  let time = '2027-01-01T04:59:59.999+05:00';
  const budget = fixture(t).open({ clock: () => time });
  const fields = (number, role, maxTokens) => request(number, { role, inputTokensUpper: 0, maxTokens });
  const pending = fields(1, 'dialogue', 10_000);
  const uncertain = fields(2, 'deep', 10_000);
  const confirmed = fields(3, 'feedback', 5_000);
  for (const record of [pending, uncertain, confirmed]) {
    assert.equal(budget.reserve(record).month, '2026-12');
  }
  budget.settle({ requestId: uncertain.requestId, outcome: 'uncertain' });
  budget.settle({ requestId: confirmed.requestId, outcome: 'success', usage: usage(0, 0, 4_000) });
  assert.equal(budget.reserve(fields(4, 'exercise', 5_000)).status, 'budget_exceeded');
  assert.equal(budget.summary().spentNanoUsd, 16_800_000);

  time = '2026-12-31T23:00:00-01:00';
  const { byRole, ...january } = budget.summary();
  assert.deepEqual(january, {
    month: '2027-01', monthlyCents: 3, limitNanoUsd: 30_000_000, spentNanoUsd: 0,
    reservedNanoUsd: 24_000_000, carryNanoUsd: 24_000_000, committedNanoUsd: 24_000_000,
    remainingNanoUsd: 6_000_000, warning: true, hardStop: false, overrun: false,
  });
  assert.deepEqual(byRole, [
    { role: 'dialogue', spentNanoUsd: 0, reservedNanoUsd: 12_000_000 },
    { role: 'explain', spentNanoUsd: 0, reservedNanoUsd: 0 },
    { role: 'feedback', spentNanoUsd: 0, reservedNanoUsd: 0 },
    { role: 'exercise', spentNanoUsd: 0, reservedNanoUsd: 0 },
    { role: 'deep', spentNanoUsd: 0, reservedNanoUsd: 12_000_000 },
  ]);
  assert.equal(budget.reserve(fields(4, 'exercise', 5_000)).status, 'duplicate');
  assert.deepEqual(budget.reserve(pending), {
    status: 'duplicate', requestId: pending.requestId, month: '2026-12', reservedNanoUsd: 12_000_000,
  });
  assert.equal(budget.reserve(fields(5, 'exercise', 5_000)).status, 'reserved');
  assert.equal(budget.summary().hardStop, true);
  assert.equal(budget.reserve(fields(6, 'exercise', 1)).status, 'budget_exceeded');

  assert.deepEqual(budget.settle({ requestId: pending.requestId, outcome: 'success', usage: usage(0, 0, 1) }), {
    status: 'settled', requestId: pending.requestId, month: '2026-12', chargedNanoUsd: 1_200,
  });
  assert.equal(budget.settle({ requestId: uncertain.requestId, outcome: 'success', usage: usage(0, 0, 1) }).status,
    'duplicate');
  assert.equal(budget.summary().carryNanoUsd, 12_000_000);
  assert.equal(budget.summary().reservedNanoUsd, 18_000_000);
  assert.equal(budget.summary().spentNanoUsd, 0);
  assert.equal(budget.summary().hardStop, false);

  time = new Date('2027-02-01T00:00:00Z');
  assert.equal(budget.summary().carryNanoUsd, 6_000_000);
  assert.equal(budget.summary().byRole.find(row => row.role === 'deep').reservedNanoUsd, 0);
});

test('процессы разделяют один лимит, а аварийный выход оставляет резерв', { timeout: 10_000 }, async t => {
  const files = fixture(t);
  const moduleUrl = new URL('../lib/tutor-budget.mjs', import.meta.url).href;
  const childScript = `
    import { openTutorBudget } from ${JSON.stringify(moduleUrl)};
    const budget = openTutorBudget({ path: process.argv[1], monthlyCents: 3, clock: () => ${JSON.stringify(fixedTime)} });
    process.once('message', ({ abandon }) => {
      const result = budget.reserve(JSON.parse(process.argv[2]));
      if (!abandon) budget.close();
      process.send(result, () => process.exit(abandon ? 73 : 0));
    });
    process.send('ready');
  `;
  const race = async (requests, abandon = false) => {
    const processes = requests.map(fields => {
      const args = ['--input-type=module', '--eval', childScript, files.path, JSON.stringify(fields)];
      const child = spawn(process.execPath, args, { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      const exit = once(child, 'close');
      const message = () => Promise.race([
        once(child, 'message').then(([result]) => result),
        exit.then(([code]) => { throw new Error(`Дочерний процесс завершился до сообщения. Код ${code}.`); }),
      ]);
      return { child, exit, message };
    });
    try {
      const ready = await Promise.all(processes.map(({ message }) => message()));
      assert.deepEqual(ready, requests.map(() => 'ready'));
      const results = Promise.all(processes.map(({ message }) => message()));
      for (const { child } of processes) child.send({ abandon });
      const settled = await results;
      const exits = await Promise.all(processes.map(({ exit }) => exit));
      assert.deepEqual(exits, requests.map(() => [abandon ? 73 : 0, null]));
      return settled;
    } finally {
      for (const { child } of processes) if (child.exitCode === null) child.kill();
    }
  };
  const first = request(1, { inputTokensUpper: 0, maxTokens: 20_000 });
  const same = await race([first, first], true);
  assert.deepEqual(same.map(result => result.status).sort(), ['duplicate', 'reserved']);
  const budget = files.open();
  assert.equal(budget.summary().reservedNanoUsd, 24_000_000);

  const dedupKey = createHash('sha256').update('same action in two processes').digest('hex');
  const sameAction = await race([2, 3].map(id => request(id, { dedupKey, inputTokensUpper: 0, maxTokens: 1 })));
  assert.deepEqual(sameAction.map(result => result.status).sort(), ['duplicate', 'reserved']);
  assert.equal(budget.summary().reservedNanoUsd, 24_001_200);

  const competition = await race([4, 5].map(id => request(id, { inputTokensUpper: 0, maxTokens: 4_999 })));
  assert.deepEqual(competition.map(result => result.status).sort(), ['budget_exceeded', 'reserved']);
  assert.equal(budget.summary().committedNanoUsd, 30_000_000);
  assert.equal(budget.summary().hardStop, true);
});

test('пятиминутный отказ сохраняется после перезапуска, смены месяца и закрытия первого резерва', t => {
  const files = fixture(t);
  const started = Date.parse('2026-12-31T23:59:58Z');
  let now = started;
  const first = files.open({ clock: () => now });
  const dedupKey = createHash('sha256').update('same action after restart').digest('hex');
  const original = request(1, { dedupKey });
  assert.equal(first.reserve(original).status, 'reserved');
  first.settle({ requestId: original.requestId, outcome: 'success', usage: usage(40, 20, 20) });
  files.close(first);

  now = started + 299_999;
  const restarted = files.open({ clock: () => now });
  const duplicate = request(2, { dedupKey: dedupKey.toUpperCase() });
  assert.deepEqual(restarted.reserve(duplicate), {
    status: 'duplicate', requestId: duplicate.requestId, month: '2027-01', reservedNanoUsd: 0,
  });
  assert.equal(restarted.reserve({ ...duplicate, dedupKey: '0'.repeat(64) }).status, 'conflict');
  assert.equal(restarted.summary().committedNanoUsd, 0);
  assert.throws(() => restarted.reserve(request(3, { dedupKey: 'raw-action' })), /dedupKey/u);

  now = started + 300_000;
  assert.equal(restarted.reserve(duplicate).status, 'duplicate');
  assert.equal(restarted.reserve(request(3, { dedupKey })).status, 'reserved');
  assert.equal(restarted.reserve(request(4)).status, 'reserved');
  assert.equal(restarted.summary().reservedNanoUsd, 540_000);
});

test('превышение лимита токенов блокирует общий реестр после перезапуска и смены месяца', t => {
  const files = fixture(t);
  const first = files.open();
  const second = files.open();
  const networkFailure = request(1);
  const tokenOverrun = request(2);
  assert.equal(first.settle({ requestId: tokenOverrun.requestId, outcome: 'overrun' }).status, 'unknown_request');
  assert.equal(first.reserve(networkFailure).status, 'reserved');
  assert.equal(first.settle({ requestId: networkFailure.requestId, outcome: 'uncertain' }).status, 'uncertain');
  assert.equal(second.summary().overrun, false);
  assert.equal(second.reserve(tokenOverrun).status, 'reserved');

  assert.deepEqual(first.settle({ requestId: tokenOverrun.requestId, outcome: 'overrun', usage: usage(40, 20, 20) }), {
    status: 'uncertain', requestId: tokenOverrun.requestId, month: '2026-12', chargedNanoUsd: 270_000,
  });
  assert.deepEqual(second.settle({ requestId: tokenOverrun.requestId, outcome: 'success', usage: usage(40, 20, 20) }), {
    status: 'duplicate', requestId: tokenOverrun.requestId, month: '2026-12', chargedNanoUsd: 270_000,
  });
  const summary = second.summary();
  assert.equal(summary.spentNanoUsd, 540_000);
  assert.equal(summary.warning, false);
  assert.equal(summary.hardStop, true);
  assert.equal(summary.overrun, true);
  assert.equal(second.reserve(request(3)).status, 'budget_exceeded');
  files.close(first);
  files.close(second);

  const restarted = files.open({ monthlyCents: 500, clock: () => '2027-02-01T00:00:00Z' });
  assert.equal(restarted.summary().spentNanoUsd, 0);
  assert.equal(restarted.summary().reservedNanoUsd, 0);
  assert.equal(restarted.summary().overrun, true);
  assert.equal(restarted.summary().hardStop, true);
  assert.equal(restarted.reserve(request(4)).status, 'budget_exceeded');
});

test('реестр v1 мигрирует без изменения прежних квитанций и резервов', t => {
  const files = fixture(t);
  const settled = request(1);
  const pending = request(2, { role: 'exercise' });
  {
    using v1 = new DatabaseSync(files.path);
    v1.exec(`PRAGMA application_id = 1314144839;
      PRAGMA user_version = 1;
      CREATE TABLE tutor_budget_requests (
        request_id TEXT PRIMARY KEY NOT NULL, fingerprint TEXT NOT NULL, month TEXT NOT NULL,
        role TEXT NOT NULL, model TEXT NOT NULL, input_tokens_upper INTEGER NOT NULL, max_tokens INTEGER NOT NULL,
        reserved_nusd INTEGER NOT NULL, charged_nusd INTEGER, status TEXT NOT NULL
      ) STRICT;
      CREATE INDEX tutor_budget_by_month ON tutor_budget_requests (month, role);`);
    const insert = v1.prepare(`INSERT INTO tutor_budget_requests VALUES (?, ?, '2026-12', ?, ?, ?, ?, 270000, ?, ?)`);
    for (const [item, charged, status] of [[settled, 30_240, 'settled'], [pending, null, 'pending']]) {
      insert.run(item.requestId, item.fingerprint, item.role, item.model, item.inputTokensUpper, item.maxTokens, charged, status);
    }
  }

  const budget = files.open();
  assert.equal(budget.summary().spentNanoUsd, 30_240);
  assert.equal(budget.summary().reservedNanoUsd, 270_000);
  assert.equal(budget.summary().overrun, false);
  assert.equal(budget.reserve(settled).status, 'duplicate');
  assert.equal(budget.reserve(pending).status, 'duplicate');
  assert.equal(budget.settle({ requestId: pending.requestId, outcome: 'success', usage: usage(40, 20, 20) }).status, 'settled');
  assert.equal(budget.summary().spentNanoUsd, 60_480);
  assert.equal(budget.reserve(request(3, { dedupKey: '0'.repeat(64) })).status, 'reserved');
});

test('отклоняет постороннюю SQLite, сырые идентификаторы, неверные суммы и переполнение', t => {
  const files = fixture(t);
  const budget = files.open();
  assert.throws(() => files.open({ monthlyCents: Number.MAX_SAFE_INTEGER }), /monthlyCents/u);
  assert.throws(() => files.open({ monthlyCents: -1 }), /monthlyCents/u);
  assert.throws(() => files.open({ path: ':memory:' }), /path/u);
  assert.throws(() => budget.quote(request(1, { inputTokensUpper: Number.MAX_SAFE_INTEGER })), /Сумма резерва/u);
  assert.throws(() => budget.quote(request(1, { maxTokens: 0 })), /maxTokens/u);
  assert.throws(() => budget.quote(request(1, { model: 'prototype' })), /модель/u);
  assert.throws(() => budget.reserve(request(1, { role: 'prototype' })), /роль/u);
  assert.throws(() => budget.reserve(request(1, { requestId: 'raw-request' })), /requestId/u);
  assert.throws(() => budget.reserve(request(1, { fingerprint: 'raw-request' })), /fingerprint/u);
  assert.throws(() => budget.settle({ requestId: request(1).requestId, outcome: 'anything' }), /исход/u);
  assert.equal(budget.summary().committedNanoUsd, 0);
  const invalidClock = files.open({ clock: () => '2026-02-30T00:00:00Z' });
  assert.throws(() => invalidClock.reserve(request(1)), /Дата clock/u);
  assert.equal(budget.summary().committedNanoUsd, 0);

  const path = join(files.path, '..', 'profile.sqlite');
  using profile = new DatabaseSync(path);
  profile.exec('CREATE TABLE fixture (value INTEGER); INSERT INTO fixture VALUES (7);');
  assert.throws(() => files.open({ path }), /реестром бюджета/u);
  assert.equal(profile.prepare('SELECT value FROM fixture').get().value, 7);
});
