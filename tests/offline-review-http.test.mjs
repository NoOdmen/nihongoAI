import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { progressFilename } from '../lib/profile.mjs';

const root = resolve(import.meta.dirname, '..');

async function request(server, path, body) {
  const response = await fetch(`${server.url}/api/${path}`, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

async function createCard(server, prompt) {
  const { profileId, attemptContext } = (await request(server, 'cards/editor')).data;
  const result = await request(server, 'cards/editor', {
    profileId, attemptContext, action: 'create', requestId: randomUUID(), prompt, answer: '答え',
  });
  assert.equal(result.status, 200);
  return result.data.card;
}

function identity(card) {
  return { cardId: card.id, revision: card.revision, contentVersion: card.contentVersion };
}

test('отмена исправленной оценки восстанавливает прежний срок и сохраняет события после перезапуска', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-undo-http-'));
  let server;
  try {
    server = await launch(root, directory);
    const card = await createCard(server, '質問');
    const { profileId, attemptContext } = (await request(server, 'cards')).data;
    const context = { profileId, attemptContext };
    const before = (await request(server, 'progress/export')).data.memory.cards[0];
    const first = { ...context, requestId: randomUUID(), ...identity(card), rating: 'good' };
    const rated = await request(server, 'cards/review', first);
    assert.equal(rated.status, 200);
    const correctionId = randomUUID();
    const corrected = await request(server, 'cards/correct', { ...context, requestId: correctionId,
      ...identity(rated.data.card), reviewRequestId: first.requestId, rating: 'easy' });
    assert.equal(corrected.status, 200);
    const listed = (await request(server, 'cards')).data.cards[0];
    assert.equal(listed.lastReview.canUndo, true);
    const requestId = randomUUID();
    const command = { ...context, requestId, ...identity(listed), reviewRequestId: first.requestId };
    const undo = await request(server, 'cards/undo', command);
    assert.equal(undo.status, 200);
    assert.equal(undo.data.reviewRequestId, first.requestId);
    assert.equal(undo.data.card.revision, listed.revision + 1);
    assert.equal(undo.data.card.dueAt, before.due_at);
    assert.equal(undo.data.card.lastReview, null);
    const memory = (await request(server, 'progress/export')).data.memory;
    assert.deepEqual(memory.cards[0].state, before.state);
    assert.equal(memory.reviews.length, 1);
    assert.equal(memory.corrections.length, 1);
    assert.equal(memory.undos.length, 1);
    assert.equal((await request(server, 'cards/undo', { ...command, requestId: randomUUID() })).status, 409);
    assert.equal((await request(server, 'cards/review', { ...context, ...identity(undo.data.card), requestId, rating: 'good' })).status, 409);
    await server.stop();
    server = await launch(root, directory);
    for (const [path, original] of [['cards/undo', command], ['cards/review', first]]) {
      const stale = await request(server, path, original);
      assert.equal(stale.status, 409);
      assert.equal(stale.data.code, 'stale_session');
    }
    const current = (await request(server, 'cards')).data;
    assert.equal(current.profileId, profileId);
    const receipt = { attemptContext: current.attemptContext, receiptOnly: true };
    assert.deepEqual(await request(server, 'cards/undo', { ...command, ...receipt }), undo);
    assert.deepEqual(await request(server, 'cards/review', { ...first, ...receipt }), rated);
    const next = { profileId, attemptContext: current.attemptContext, ...identity(current.cards[0]),
      requestId: randomUUID(), rating: 'good' };
    assert.equal((await request(server, 'cards/review', { ...next, receiptOnly: true })).status, 409);
    assert.deepEqual((await request(server, 'progress/export')).data.memory, memory);
    assert.equal((await request(server, 'cards/review', {
      ...next,
    })).status, 200);
  } finally {
    if (server) await server.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('подготовленная офлайн-оценка сохраняет время ответа, повтор и принадлежность профилю', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-offline-http-'));
  const firstProfile = join(directory, 'first');
  const secondProfile = join(directory, 'second');
  let first, second;
  try {
    first = await launch(root, firstProfile);
    second = await launch(root, secondProfile);
    const worker = await fetch(`${first.url}/sw.js`);
    const source = Buffer.from(await worker.arrayBuffer());
    assert.equal(worker.status, 200);
    assert.equal(source.length, Number(worker.headers.get('content-length')));
    assert.match(source.toString('utf8'), /nihongoai-shell-|Офлайн-копия/u);
    assert.ok(source.toString('utf8').trimEnd().endsWith('});'));
    const card = await createCard(first, '日本語');
    await createCard(first, '後で');
    const preparation = (await request(first, 'cards/offline/prepare')).data;
    const prepared = await request(first, 'cards/offline/prepare', { ...preparation, requestId: randomUUID(), limit: 2 });
    assert.equal(prepared.status, 200);
    const pack = prepared.data;
    assert.equal(pack.formatVersion, 1);
    assert.equal(pack.profileId, (await request(first, 'session')).data.profileId);
    assert.equal(pack.cards.length, 2);
    assert.equal(pack.cards.find(row => row.id === card.id).answer, '答え');
    assert.equal((await request(first, 'cards')).data.cards[0].answer, undefined);
    const other = pack.cards.find(row => row.id !== card.id);
    const event = { ...identity(card), requestId: randomUUID(), batchId: pack.batchId, profileId: pack.profileId,
      rating: 'good', reviewedAt: pack.preparedAt };
    const stale = { ...event, ...identity(other), requestId: randomUUID() };
    assert.equal((await request(second, 'cards/offline/review', event)).status, 409);
    assert.equal((await request(first, 'cards/offline/review', {
      ...event, reviewedAt: new Date(Date.parse(pack.preparedAt) - 1).toISOString(),
    })).status, 409);
    assert.equal((await request(first, 'cards/offline/review', {
      ...event, reviewedAt: new Date(Date.now() + 3600000).toISOString(),
    })).status, 409);
    assert.equal((await request(first, 'cards/offline/review', { ...event, batchId: randomUUID() })).status, 409);
    const binding = (await request(first, 'cards/editor?cardId=' + other.id)).data;
    assert.equal((await request(first, 'cards/editor', { profileId: binding.profileId, attemptContext: binding.attemptContext,
      ...identity(other), action: 'edit', requestId: randomUUID(),
      prompt: '更新済み', answer: 'ответ' })).status, 200);
    await first.stop();
    first = await launch(root, firstProfile);
    const accepted = await request(first, 'cards/offline/review', event);
    assert.equal(accepted.status, 200);
    assert.equal(accepted.data.reviewedAt, pack.preparedAt);
    assert.ok(accepted.data.receivedAt >= accepted.data.reviewedAt);
    assert.deepEqual(await request(first, 'cards/offline/review', event), accepted);
    assert.equal((await request(first, 'cards/offline/review', {
      ...event, reviewedAt: new Date(Date.parse(pack.preparedAt) + 1).toISOString(),
    })).status, 409);
    assert.equal((await request(first, 'cards/offline/review', stale)).status, 409);
    assert.equal((await request(first, 'progress/export')).data.memory.reviews.length, 1);
    assert.equal((await request(second, 'progress/export')).data.memory.reviews.length, 0);
  } finally {
    if (first) await first.stop();
    if (second) await second.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('офлайн-набор выдаётся один раз из актуального снимка профиля на том же адресе', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-offline-prepare-scope-'));
  const original = join(directory, 'original');
  const other = join(directory, 'other');
  const backup = join(directory, 'backup');
  const restored = join(directory, 'restored');
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  server = await launch(root, original);
  const origin = server.url;
  const port = new URL(origin).port;
  const switchTo = async profile => {
    await server.stop();
    server = undefined;
    server = await launch(root, profile, port);
    assert.equal(server.url, origin);
  };
  const endpoint = 'cards/offline/prepare';
  const snapshot = async () => {
    const result = await request(server, endpoint);
    assert.equal(result.status, 200);
    assert.equal(Object.hasOwn(result.data, 'cards'), false);
    return result.data;
  };
  const prepare = body => request(server, endpoint, body);
  const count = profile => {
    using db = new DatabaseSync(join(profile, progressFilename), { readOnly: true, timeout: 5000 });
    return ['flashcard_offline_batches', 'flashcard_offline_items'].map(table =>
      db.prepare('SELECT count(*) AS total FROM ' + table).get().total);
  };
  const card = await createCard(server, '第一の質問');
  const initial = await prepare({ ...await snapshot(), requestId: randomUUID(), limit: 3 });
  assert.equal(initial.status, 200);
  const held = { ...await snapshot(), requestId: randomUUID(), limit: 3 };
  assert.equal(held.previousBatchId, initial.data.batchId);
  const event = { ...identity(card), requestId: randomUUID(), batchId: initial.data.batchId, profileId: initial.data.profileId,
    rating: 'good', reviewedAt: initial.data.preparedAt };
  await backupProfile(original, backup);
  assert.equal((await prepare(held)).status, 200);
  assert.deepEqual(count(original), [2, 2]);

  await switchTo(other);
  await createCard(server, '別の質問');
  const foreign = await snapshot();
  assert.notEqual(foreign.profileId, held.profileId);
  const rejected = await prepare(held);
  assert.equal(rejected.status, 409);
  assert.equal(rejected.data.code, 'stale_session');
  assert.equal(Object.hasOwn(rejected.data, 'cards'), false);
  assert.deepEqual(count(other), [0, 0]);
  assert.equal((await request(server, 'cards/offline/review', event)).data.code, 'profile_changed');

  await restoreProfile(backup, restored);
  await switchTo(restored);
  const current = await snapshot();
  assert.equal(current.profileId, held.profileId);
  assert.notEqual(current.attemptContext, held.attemptContext);
  assert.equal(current.previousBatchId, held.previousBatchId);
  assert.equal((await prepare(held)).data.code, 'stale_session');
  assert.equal((await prepare({ limit: 3 })).data.code, 'stale_session');
  assert.deepEqual(count(restored), [1, 1]);
  const forms = Array.from({ length: 2 }, () => ({ ...current, requestId: randomUUID(), limit: 3 }));
  const results = await Promise.all(forms.map(prepare));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const winner = results.findIndex(result => result.status === 200);
  assert.equal(results[1 - winner].data.code, 'offline_preparation_changed');
  assert.equal(Object.hasOwn(results[1 - winner].data, 'cards'), false);
  assert.deepEqual(await prepare(forms[winner]), results[winner]);
  assert.equal((await prepare({ ...forms[winner], limit: 2 })).data.code, 'offline_preparation_changed');
  assert.deepEqual(count(restored), [2, 2]);
  const applied = await request(server, 'cards/offline/review', event);
  assert.equal(applied.status, 200);
  assert.deepEqual(await request(server, 'cards/offline/review', event), applied);
  const outdated = await prepare(forms[winner]);
  assert.equal(outdated.status, 409);
  assert.equal(Object.hasOwn(outdated.data, 'cards'), false);
  assert.deepEqual(count(restored), [2, 2]);
});
