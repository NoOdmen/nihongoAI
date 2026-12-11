import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { backupKnowledge, restoreKnowledge } from '../lib/backup.mjs';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const digest = value => createHash('sha256').update(value).digest('hex');

test('Адаптация привязана к сверенному оригиналу, версии и профилю; отзыв возвращает офлайн-оригинал', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-adaptation-http-'));
  const profile = join(directory, 'profile');
  let server, isolated, restoredServer, store;
  async function get(path, query, instance = server) {
    const response = await fetch(`${instance.url}/api/library${path}?${new URLSearchParams(query)}`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  try {
    server = await launch(root, profile);
    store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
    const bytes = Buffer.from('猫は庭にいます。\n\n犬は部屋にいます。');
    const sha256 = digest(bytes);
    const { sourceId } = store.stage({ format: 'txt', displayName: 'Авторский материал.txt', bytes, sha256 });
    assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
    const snapshot = store.inspect(sourceId);
    const fragment = snapshot.fragments[0];
    const review = store.review({ sourceId, reviewToken: snapshot.reviewToken, evidence: 'Авторский исходный текст.' });
    assert.equal(review.status, 'reviewed');
    const anchor = { sourceId, sourceSha256: sha256, reviewRevision: review.revision,
      position: fragment.position, fragmentSha256: fragment.sha256 };
    const privateEvidence = 'Личное подтверждение авторства, не для публикации.';
    const publish = { ...anchor, expectedRevision: 0, requestId: randomUUID(), author: 'Автор',
      text: 'ねこは にわに います。', rights: 'author-owned', rightsEvidence: privateEvidence, offlineAllowed: true };
    assert.equal(store.publishAdaptation({ ...publish, sourceSha256: '0'.repeat(64), requestId: randomUUID() }).status, 'conflict');
    const created = store.publishAdaptation(publish);
    assert.equal(created.status, 'ok');
    assert.equal(created.revision, 1);
    assert.deepEqual(store.publishAdaptation(publish), { ...created, unchanged: true });
    assert.equal(store.publishAdaptation({ ...publish, text: 'Подмена содержимого.' }).status, 'conflict');
    assert.equal(store.publishAdaptation({ ...publish, text: 'Другая запись.', requestId: randomUUID() }).status, 'conflict');
    const state = store.adaptationStatus({ sourceId, position: fragment.position, fragmentSha256: fragment.sha256 });
    assert.equal(state.status, 'ok');
    assert.equal(state.sourceSha256, sha256);
    assert.equal(state.reviewRevision, review.revision);
    assert.equal(state.revision, 1);

    const online = await get('', { sourceId });
    assert.equal(online.status, 200);
    const shown = online.data.fragments[0];
    assert.equal(shown.text, fragment.text);
    assert.equal(shown.sha256, fragment.sha256);
    assert.deepEqual(shown.position, fragment.position);
    assert.deepEqual(shown.adaptation, { revision: 1, sha256: digest(publish.text), author: publish.author, text: publish.text });
    assert.equal(JSON.stringify(online.data).includes(privateEvidence), false);
    assert.equal(JSON.stringify(online.data).includes('author-owned'), false);
    assert.equal((await get('', { sourceId, q: '猫' })).data.total, 1);
    assert.equal((await get('', { sourceId, q: 'ねこは' })).data.total, 0);

    const plain = (await get('/offline', { sourceId })).data;
    const combined = (await get('/offline', { sourceId, adaptations: '1' })).data;
    assert.match(plain.version, /^[a-f0-9]{64}$/u);
    assert.match(combined.version, /^[a-f0-9]{64}\.[a-f0-9]{64}$/u);
    assert.ok(combined.version.startsWith(plain.version + '.'));
    assert.equal(Object.hasOwn(plain.fragments[0], 'adaptation'), false);
    assert.deepEqual(combined.fragments[0].adaptation, shown.adaptation);
    assert.equal(JSON.stringify(combined).includes(privateEvidence), false);
    assert.equal((await get('/offline', { sourceId, version: combined.version })).status, 200);

    isolated = await launch(root, join(directory, 'isolated'));
    assert.equal((await get('', { sourceId }, isolated)).status, 404);
    assert.equal((await get('/offline', { sourceId, version: combined.version }, isolated)).status, 404);

    const backup = join(directory, 'backup');
    const restored = join(directory, 'restored');
    await backupKnowledge(profile, backup);
    await restoreKnowledge(backup, restored);
    restoredServer = await launch(root, restored);
    assert.deepEqual((await get('', { sourceId }, restoredServer)).data.fragments[0].adaptation, shown.adaptation);

    const edit = { ...publish, expectedRevision: 1, requestId: randomUUID(), text: '猫が庭にいます。' };
    const changed = store.publishAdaptation(edit);
    assert.equal(changed.status, 'ok');
    assert.equal(changed.revision, 2);
    assert.equal(store.publishAdaptation({ ...edit, requestId: randomUUID() }).status, 'conflict');
    const stale = await get('/offline', { sourceId, version: combined.version });
    assert.equal(stale.status, 200);
    assert.deepEqual(stale.data, { profileId: plain.profileId, sourceId, version: plain.version,
      replacedVersion: combined.version, checkedAt: new Date(stale.data.checkedAt).toISOString() });
    const next = (await get('/offline', { sourceId, adaptations: '1' })).data;
    assert.notEqual(next.version, combined.version);
    assert.equal(next.fragments[0].adaptation.text, edit.text);

    const revoke = { ...anchor, expectedRevision: 2, requestId: randomUUID() };
    const revoked = store.revokeAdaptation(revoke);
    assert.equal(revoked.status, 'ok');
    assert.equal(revoked.revision, 3);
    assert.deepEqual(store.revokeAdaptation(revoke), { ...revoked, unchanged: true });
    assert.equal(store.revokeAdaptation({ ...revoke, requestId: randomUUID() }).status, 'conflict');
    assert.equal(Object.hasOwn((await get('', { sourceId })).data.fragments[0], 'adaptation'), false);
    const fallback = await get('/offline', { sourceId, version: next.version });
    assert.equal(fallback.status, 200);
    assert.equal(fallback.data.version, plain.version);
    assert.equal(fallback.data.replacedVersion, next.version);
    assert.equal((await get('/offline', { sourceId })).data.fragments[0].text, fragment.text);

    const republish = store.publishAdaptation({ ...publish, expectedRevision: 3, requestId: randomUUID() });
    assert.equal(republish.status, 'ok');
    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    assert.equal((await get('', { sourceId })).status, 404);
    assert.equal((await get('/offline', { sourceId, adaptations: '1' })).status, 404);
    const readmitted = store.review({ sourceId, reviewToken: store.inspect(sourceId).reviewToken, evidence: 'Авторский исходный текст.' });
    assert.equal(readmitted.status, 'reviewed');
    assert.equal(Object.hasOwn((await get('', { sourceId })).data.fragments[0], 'adaptation'), false);
    const second = snapshot.fragments[1];
    const onlineOnly = store.publishAdaptation({ ...publish, reviewRevision: readmitted.revision,
      position: second.position, fragmentSha256: second.sha256, expectedRevision: 0,
      requestId: randomUUID(), text: 'いぬは へやに います。', offlineAllowed: false });
    assert.equal(onlineOnly.status, 'ok');
    assert.equal((await get('', { sourceId })).data.fragments[1].adaptation.text, 'いぬは へやに います。');
    assert.equal(Object.hasOwn((await get('/offline', { sourceId, adaptations: '1' })).data.fragments[1], 'adaptation'), false);
  } finally {
    store?.close();
    await Promise.all([server?.stop(), isolated?.stop(), restoredServer?.stop()]);
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
