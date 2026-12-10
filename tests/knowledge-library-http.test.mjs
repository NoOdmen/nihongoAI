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

test('Офлайн-копия привязана к профилю и к действующей сверке целого документа', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-library-offline-http-'));
  const database = join(profile, 'knowledge.sqlite');
  let server, otherServer, store;
  async function get(query = {}, instance = server) {
    const response = await fetch(`${instance.url}/api/library/offline?${new URLSearchParams(query)}`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json(), profile: response.headers.get('x-nihongo-profile-id') };
  }
  try {
    server = await launch(root, profile);
    const { profileId } = await fetch(server.url + '/api/session').then(response => response.json());
    assert.equal((await get()).status, 400);
    assert.equal((await get({ sourceId: '../private' })).status, 400);
    assert.equal((await get({ sourceId: 'source-' + 'a'.repeat(64), version: 'x' })).status, 400);
    assert.equal((await get({ sourceId: 'source-' + 'a'.repeat(64) })).status, 404);
    await assert.rejects(access(database), { code: 'ENOENT' });

    store = openKnowledgeStore(database);
    const paragraphs = Array.from({ length: 34 }, (_, index) => `仮名 — абзац ${index + 1}.`);
    const sourceId = prepare(store, 'Материал.txt', paragraphs.join('\n\n'));
    const evidence = 'Личное основание для сверки.';
    const review = () => store.review({ sourceId, reviewToken: store.inspect(sourceId).reviewToken, evidence });
    assert.equal((await get({ sourceId })).status, 404);
    assert.equal(review().status, 'reviewed');

    const { status, data: document, profile: copyProfile } = await get({ sourceId, limit: 1 });
    assert.equal(status, 200);
    assert.equal(copyProfile, profileId);
    assert.deepEqual(Object.keys(document).sort(), ['formatVersion', 'fragments', 'profileId', 'savedAt', 'source', 'version']);
    assert.equal(document.formatVersion, 1);
    assert.equal(document.profileId, profileId);
    assert.equal(new Date(document.savedAt).toISOString(), document.savedAt);
    assert.deepEqual(Object.keys(document.source).sort(), ['displayName', 'format', 'id', 'reviewedAt', 'sha256']);
    assert.equal(document.source.id, sourceId);
    assert.equal(document.source.displayName, 'Материал.txt');
    assert.match(document.version, /^[a-f0-9]{64}$/u);
    assert.deepEqual(document.fragments.map(({ text }) => text), paragraphs);
    assert.deepEqual(document.fragments.at(-1).position, { kind: 'lines', startLine: 67, endLine: 67 });
    assert.equal(JSON.stringify(document).includes(evidence), false);
    const { version } = document;
    const validation = await get({ sourceId, version });
    assert.equal(validation.status, 200);
    assert.deepEqual(validation.data, { profileId, sourceId, version, checkedAt: new Date(validation.data.checkedAt).toISOString() });

    otherServer = await launch(root, join(profile, 'second-profile'));
    const otherProfile = await get({ sourceId, version }, otherServer);
    assert.equal(otherProfile.status, 404);
    assert.ok(otherProfile.profile);
    assert.notEqual(otherProfile.profile, profileId);
    assert.equal((await get({ sourceId }, otherServer)).status, 404);

    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    const revoked = await get({ sourceId, version });
    assert.equal(revoked.status, 404);
    assert.equal(revoked.profile, profileId);
    assert.equal((await get({ sourceId })).status, 404);
    assert.equal(review().status, 'reviewed');
    const outdated = await get({ sourceId, version });
    assert.equal(outdated.status, 409);
    assert.deepEqual(Object.keys(outdated.data), ['error']);
    const replaced = await get({ sourceId });
    assert.equal(replaced.status, 200);
    assert.notEqual(replaced.data.version, version);
  } finally {
    store?.close();
    await Promise.all([server?.stop(), otherServer?.stop()]);
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Ограниченный допуск Word сохраняет исходные абзацы во всех локальных ответах', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-library-chapters-http-'));
  let server, store;
  async function get(endpoint, query) {
    const response = await fetch(`${server.url}/api/library${endpoint}?${new URLSearchParams(query)}`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  try {
    server = await launch(root, profile);
    store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
    const bytes = Buffer.from('Синтетический исходник Word.');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const { sourceId } = store.stage({ displayName: 'Четыре главы.docx', bytes, sha256, format: 'docx' });
    const fragments = [
      [2, 'Пропустить — черновой раздел.'],
      [5, 'Глава 自己紹介.'],
      [8, 'Проверенная фраза こんにちは。'],
      [12, 'Пропустить — отдельный ответ.'],
    ].map(([index, text]) => ({ text, position: { kind: 'docx-paragraph', index } }));
    assert.equal(store.finish(store.claim(), { extractorVersion: 'synthetic-v1', status: 'extracted', fragments, issues: [] }), true);
    const { reviewToken } = store.inspect(sourceId);
    const scope = [{ chapterTitle: 'Знакомство', startParagraph: 5, endParagraph: 8 }];
    const approval = store.review({ sourceId, reviewToken, evidence: 'Авторская локальная сверка главы.', scope });
    assert.equal(approval.status, 'reviewed');
    assert.deepEqual(approval.scope, scope);

    const online = await get('', { sourceId, limit: 1 });
    assert.equal(online.status, 200);
    assert.equal(online.data.total, 2);
    assert.equal(online.data.hasMore, true);
    assert.deepEqual(online.data.fragments[0].position, fragments[1].position);
    assert.deepEqual((await get('', { sourceId, offset: 1, limit: 1 })).data.fragments[0].position, fragments[2].position);
    const search = await get('', { sourceId, q: 'Пропустить' });
    assert.equal(search.status, 200);
    assert.deepEqual(search.data.fragments, []);
    assert.equal(search.data.total, 0);

    const cached = await get('/offline', { sourceId });
    assert.equal(cached.status, 200);
    assert.deepEqual(cached.data.fragments.map(({ position }) => position), [fragments[1].position, fragments[2].position]);
    assert.equal(JSON.stringify(cached.data).includes('Пропустить'), false);
    assert.equal((await get('/offline', { sourceId, version: cached.data.version })).status, 200);
    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    assert.equal((await get('/offline', { sourceId, version: cached.data.version })).status, 404);
  } finally {
    store?.close();
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
