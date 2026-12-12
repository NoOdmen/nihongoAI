import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { transferLocalProfile } from '../lib/backup.mjs';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');

test('заметки и закладки сохраняют позицию, историю и личный текст после отзыва источника', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-annotations-http-'));
  const path = join(profile, 'knowledge.sqlite');
  let server, isolated, restoredServer, store;
  async function request(query = {}, body, instance = server) {
    const response = await fetch(`${instance.url}/api/library/annotations?${new URLSearchParams(query)}`, body === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  try {
    server = await launch(root, profile);
    const { attemptContext, ...initial } = (await request()).data;
    assert.match(attemptContext, /^[0-9a-f]{64}$/u);
    assert.deepEqual(initial, { annotations: [], hasMore: false });
    await assert.rejects(access(path), { code: 'ENOENT' });
    assert.equal((await request({ includeArchived: 'all' })).status, 400);

    store = openKnowledgeStore(path);
    const bytes = Buffer.from('Строка для чтения.\n\n二番目の文。');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const { sourceId } = store.stage({ format: 'txt', displayName: 'Авторский образец.txt', bytes, sha256 });
    assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
    const snapshot = store.inspect(sourceId);
    const second = snapshot.fragments[1];
    const anchor = { sourceId, fragmentSha256: second.sha256, position: second.position };
    const save = { action: 'save', kind: 'note', revision: 0, text: 'Первая заметка.', ...anchor, requestId: randomUUID(), attemptContext };
    assert.equal((await request({}, save)).status, 409);
    assert.equal(store.review({ sourceId, reviewToken: snapshot.reviewToken, evidence: 'Авторский образец, проверен.' }).status, 'reviewed');
    assert.equal((await request({}, { ...save, position: snapshot.fragments[0].position })).status, 409);
    const created = await request({}, save);
    assert.equal(created.status, 200);
    const noteId = created.data.id;
    assert.deepEqual(created.data, { id: noteId, revision: 1, archived: false });

    const bookmark = await request({}, { ...save, kind: 'bookmark', text: '', requestId: randomUUID() });
    assert.equal(bookmark.status, 200);
    assert.notEqual(bookmark.data.id, noteId);
    const listing = (await request({ sourceId })).data.annotations;
    assert.equal(listing.length, 2);
    const note = listing.find(item => item.id === noteId);
    assert.equal(note.offset, 1);
    assert.deepEqual(note.position, second.position);
    assert.equal(note.readable, true);
    assert.ok(!JSON.stringify(listing).includes(second.text));
    const backup = join(profile, 'backup');
    await transferLocalProfile(profile, backup, false);

    const edit = { ...save, revision: 1, requestId: randomUUID(), text: 'Правка A.' };
    const edits = await Promise.all([request({}, edit),
      request({}, { ...edit, requestId: randomUUID(), text: 'Правка B.' })]);
    assert.deepEqual(edits.map(result => result.status).sort(), [200, 409]);
    assert.deepEqual(await request({}, save), created);

    isolated = await launch(root, join(profile, 'isolated'));
    assert.deepEqual((await request({}, undefined, isolated)).data.annotations, []);
    assert.equal((await request({ id: noteId }, undefined, isolated)).status, 404);

    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    const longNote = '語'.repeat(2000);
    const privateEdit = await request({}, { ...save, revision: 2, requestId: randomUUID(), text: longNote });
    assert.equal(privateEdit.status, 200);
    const detail = (await request({ id: noteId })).data;
    assert.equal(detail.annotation.readable, false);
    assert.equal(detail.annotation.text, longNote);
    assert.equal(detail.history[0].revision, 3);
    assert.equal(detail.history[2].text, save.text);
    const historyPage = (await request({ id: noteId, limit: 1, offset: 1 })).data;
    assert.deepEqual(historyPage.history.map(item => item.revision), [2]);
    assert.equal(historyPage.hasMore, true);

    const archiveRequest = { action: 'archive', id: bookmark.data.id, revision: 1, requestId: randomUUID(), attemptContext };
    const archive = await request({}, archiveRequest);
    assert.equal(archive.status, 200);
    assert.equal(archive.data.archived, true);
    assert.deepEqual((await request()).data.annotations.map(item => item.id), [noteId]);
    const archived = (await request({ sourceId, includeArchived: '1' })).data.annotations.find(item => item.id === bookmark.data.id);
    assert.equal(archived.archived, true);
    assert.equal(archived.revision, 2);
    assert.ok((await request({ includeArchived: '1' })).data.annotations.some(item => item.id === bookmark.data.id));

    const restored = join(profile, 'restored');
    await transferLocalProfile(backup, restored, true);
    restoredServer = await launch(root, restored);
    const restoredNote = await request({ id: noteId }, undefined, restoredServer);
    assert.equal(restoredNote.data.annotation.revision, edit.revision);
    assert.notEqual(restoredNote.data.attemptContext, attemptContext);
    const staleEdit = await request({}, edit, restoredServer);
    assert.equal(staleEdit.status, 409);
    assert.equal(staleEdit.data.code, 'stale_session');
    assert.equal((await request({}, { ...edit, attemptContext: undefined }, restoredServer)).data.code, 'stale_session');
    assert.equal((await request({}, archiveRequest, restoredServer)).data.code, 'stale_session');
    assert.deepEqual(await request({ id: noteId }, undefined, restoredServer), restoredNote);
    const freshEdit = { ...edit, attemptContext: restoredNote.data.attemptContext, requestId: randomUUID() };
    const fresh = await request({}, freshEdit, restoredServer);
    assert.equal(fresh.status, 200);
    assert.equal(fresh.data.revision, 2);
    assert.deepEqual(await request({}, freshEdit, restoredServer), fresh);
  } finally {
    store?.close();
    await Promise.all([server?.stop(), isolated?.stop(), restoredServer?.stop()]);
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
