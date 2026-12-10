import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');

function prepare(store, displayName, text) {
  const bytes = Buffer.from(text);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const staged = store.stage({ displayName, bytes, sha256, format: 'txt' });
  const claim = store.claim();
  assert.equal(claim.sourceId, staged.sourceId);
  assert.equal(store.finish(claim, extractSource('txt', bytes)), true);
  return staged.sourceId;
}

test('HTTP-библиотека выдаёт только действующую локальную версию после сверки', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-library-http-'));
  const database = join(profile, 'knowledge.sqlite');
  let server, otherServer, store;
  async function get(query = {}, instance = server) {
    const response = await fetch(`${instance.url}/api/library?${new URLSearchParams(query)}`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  try {
    server = await launch(root, profile);
    assert.deepEqual(await get(), { status: 200, data: { sources: [], hasMore: false } });
    await assert.rejects(access(database), { code: 'ENOENT' });
    assert.equal((await get({ limit: 101 })).status, 400);
    assert.equal((await get({ sourceId: '../private' })).status, 400);

    store = openKnowledgeStore(database);
    const approved = prepare(store, 'Открытый материал.txt', 'カナ — Слово.\n\nИсходный второй абзац.');
    const privateId = prepare(store, 'Входящий материал.txt', 'Уникальный карантинный маркер.');
    const { reviewToken } = store.inspect(approved);
    assert.equal(store.review({ sourceId: approved, reviewToken, evidence: 'Авторская синтетическая проверка.' }).status, 'reviewed');

    const { data: listing } = await get();
    assert.equal(listing.hasMore, false);
    assert.deepEqual(listing.sources.map(({ id }) => id), [approved]);
    assert.equal(listing.sources[0].displayName, 'Открытый материал.txt');
    assert.equal(Object.hasOwn(listing.sources[0], 'evidence'), false);
    assert.equal((await get({ sourceId: privateId })).status, 404);
    otherServer = await launch(root, join(profile, 'independent-profile'));
    assert.deepEqual((await get({}, otherServer)).data.sources, []);
    assert.equal((await get({ sourceId: approved }, otherServer)).status, 404);

    const { status, data: search } = await get({ sourceId: approved, q: 'ｶﾅ СЛОВО', limit: 1 });
    assert.equal(status, 200);
    assert.equal(search.total, 1);
    assert.equal(search.hasMore, false);
    assert.equal(search.fragments[0].text, 'カナ — Слово.');
    assert.deepEqual(search.fragments[0].position, { kind: 'lines', startLine: 1, endLine: 1 });
    const { data: next } = await get({ sourceId: approved, offset: 1, limit: 1 });
    assert.equal(next.total, 2);
    assert.deepEqual(next.fragments[0].position, { kind: 'lines', startLine: 3, endLine: 3 });

    assert.equal(store.quarantine(approved).status, 'quarantined');
    assert.equal((await get({ sourceId: approved })).status, 404);
    assert.deepEqual((await get()).data.sources, []);
  } finally {
    store?.close();
    await Promise.all([server?.stop(), otherServer?.stop()]);
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
