import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { transferLocalProfile } from '../lib/backup.mjs';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const digest = value => createHash('sha256').update(value).digest('hex');
const endpoint = '/api/library/personal-lessons';

test('Личный урок хранит собственный текст и точные редакции ссылок после отзыва источника', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-personal-lessons-'));
  const profile = join(directory, 'profile');
  let server, isolated, restoredServer, store;
  async function get(query = {}, instance = server) {
    const response = await fetch(instance.url + endpoint + '?' + new URLSearchParams(query));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  async function post(body, instance = server) {
    const response = await fetch(instance.url + endpoint, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  try {
    server = await launch(root, profile);
    const { profileId } = await fetch(server.url + '/api/session').then(response => response.json());
    const progressPath = join(profile, 'progress.sqlite');
    function attempts() {
      using progress = new DatabaseSync(progressPath, { readOnly: true });
      return progress.prepare('SELECT count(*) AS count FROM attempts').get().count;
    }
    const before = attempts();
    const { attemptContext, ...initial } = (await get()).data;
    assert.match(attemptContext, /^[a-f0-9]{64}$/u);
    assert.deepEqual(initial, { profileId, lessons: [], hasMore: false });
    assert.equal((await post({})).status, 400);
    store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
    const bytes = Buffer.from('猫が庭にいます。\n\n犬が部屋にいます。');
    const { sourceId } = store.stage({ format: 'txt', displayName: 'Авторский текст.txt', bytes, sha256: digest(bytes) });
    assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
    const snapshot = store.inspect(sourceId);
    const review = store.review({ sourceId, reviewToken: snapshot.reviewToken, evidence: 'Авторская синтетика.' });
    const [first, second] = snapshot.fragments;
    const original = { sourceId, fragmentSha256: first.sha256, position: first.position, kind: 'original' };
    const adaptationInput = { sourceId, sourceSha256: digest(bytes), reviewRevision: review.revision,
      fragmentSha256: second.sha256, position: second.position, expectedRevision: 0, requestId: randomUUID(),
      author: 'Автор', text: 'いぬが へやに います。', rights: 'author-owned',
      rightsEvidence: 'Авторская адаптация.', offlineAllowed: true };
    assert.equal(store.publishAdaptation(adaptationInput).status, 'ok');
    const adapted = { sourceId, fragmentSha256: second.sha256, position: second.position, kind: 'adaptation',
      adaptationRevision: 1, adaptationSha256: digest(adaptationInput.text) };
    const id = randomUUID();
    const create = { profileId, id, attemptContext, revision: 0, requestId: randomUUID(), title: 'Мой урок',
      text: 'Моя собственная заметка.', references: [original, adapted], archived: false };
    const created = await post(create);
    assert.equal(created.status, 200);
    assert.equal(created.data.lesson.id, id);
    assert.equal(created.data.lesson.revision, 1);
    assert.deepEqual(await post(create), created);
    assert.equal((await post({ ...create, text: 'Подмена запроса.' })).status, 409);
    assert.equal((await post({ ...create, requestId: randomUUID() })).status, 409);
    const one = await get({ id, revision: 1 });
    assert.equal(one.status, 200);
    assert.equal(one.data.attemptContext, attemptContext);
    assert.equal(one.data.lesson.text, create.text);
    assert.equal(one.data.lesson.references.length, 2);
    assert.ok(one.data.lesson.references.every(ref => ref.available));
    assert.ok(one.data.lesson.references.every(ref => ref.displayName === 'Авторский текст.txt'));
    assert.ok(one.data.lesson.references.every(ref => ref.sourceSha256 === digest(bytes) && ref.reviewRevision === review.revision));

    const update = { ...create, revision: 1, requestId: randomUUID(), title: 'Обновлённый урок', text: 'Другая моя заметка.' };
    const updated = await post(update);
    assert.equal(updated.status, 200);
    assert.equal(updated.data.lesson.revision, 2);
    assert.equal((await get()).data.lessons.find(lesson => lesson.id === id).revision, 2);
    assert.equal((await get({ id, revision: 1 })).data.lesson.text, create.text);
    assert.equal((await get({ id, revision: 2 })).data.lesson.text, update.text);
    assert.equal((await get({ id, revision: 3 })).status, 404);
    assert.deepEqual((await get({ id })).data.history.map(item => item.revision), [2, 1]);
    const exported = await get({ id, export: 1 });
    assert.equal(exported.status, 200);
    assert.equal(exported.data.document.kind, 'personal-lesson');
    assert.equal(exported.data.document.formatVersion, 1);
    assert.equal(exported.data.document.lesson.text, update.text);

    isolated = await launch(root, join(directory, 'isolated'));
    const otherProfile = await fetch(isolated.url + '/api/session').then(response => response.json());
    assert.notEqual(otherProfile.profileId, profileId);
    const crossProfile = await post({ ...create, profileId: otherProfile.profileId, requestId: randomUUID() });
    assert.equal(crossProfile.status, 409);
    assert.equal(crossProfile.data.code, 'profile_changed');
    assert.equal((await get({ id }, isolated)).status, 404);
    assert.equal((await get({}, isolated)).data.lessons.length, 0);
    assert.equal((await post({ ...update, revision: 2, requestId: randomUUID() }, isolated)).status, 409);

    const backup = join(directory, 'backup');
    const restored = join(directory, 'restored');
    await transferLocalProfile(profile, backup, false);
    await transferLocalProfile(backup, restored, true);
    restoredServer = await launch(root, restored);
    const restoredResult = await get({ id }, restoredServer);
    assert.equal(restoredResult.status, 200, JSON.stringify(restoredResult.data));
    const restoredDetail = restoredResult.data;
    assert.equal(restoredDetail.profileId, profileId);
    assert.deepEqual(restoredDetail.lesson, updated.data.lesson);
    assert.notEqual(restoredDetail.attemptContext, attemptContext);
    const newDraft = { ...create, id: randomUUID(), requestId: randomUUID(), text: 'Мой новый черновик.' };
    const edit = { ...update, revision: 2, requestId: randomUUID(), text: 'Мой несохранённый черновик.' };
    const archive = { ...edit, requestId: randomUUID(), archived: true };
    for (const payload of [update, edit, archive, newDraft, { ...edit, attemptContext: undefined }]) {
      const rejected = await post(payload, restoredServer);
      assert.equal(rejected.status, 409);
      assert.equal(rejected.data.code, 'stale_session');
    }
    assert.equal((await get({ id: newDraft.id }, restoredServer)).status, 404);
    assert.deepEqual(await get({ id: newDraft.id, forEdit: '1' }, restoredServer), {
      status: 200, data: { profileId, attemptContext: restoredDetail.attemptContext, lesson: null, history: [], hasMore: false },
    });
    assert.equal((await get({ id, revision: 1, forEdit: '1' }, restoredServer)).status, 400);
    assert.deepEqual((await get({ id, forEdit: '1' }, restoredServer)).data, restoredDetail);
    assert.deepEqual((await get({ id }, restoredServer)).data.lesson, restoredDetail.lesson);
    const fresh = { ...edit, attemptContext: restoredDetail.attemptContext, requestId: randomUUID() };
    const accepted = await post(fresh, restoredServer);
    assert.equal(accepted.status, 200);
    assert.equal(accepted.data.lesson.revision, 3);
    assert.equal(accepted.data.lesson.text, fresh.text);
    assert.deepEqual(accepted.data.lesson.references, restoredDetail.lesson.references);
    assert.deepEqual(await post(fresh, restoredServer), accepted);
    assert.equal((await post({ ...fresh, requestId: randomUUID() }, restoredServer)).status, 409);
    const newLesson = { ...newDraft, attemptContext: restoredDetail.attemptContext, requestId: randomUUID() };
    const added = await post(newLesson, restoredServer);
    assert.equal(added.status, 200);
    assert.equal(added.data.lesson.revision, 1);
    assert.deepEqual(await post(newLesson, restoredServer), added);
    assert.equal((await get({ id: newDraft.id, forEdit: '1' }, restoredServer)).data.lesson.revision, 1);
    const freshArchive = { ...fresh, revision: 3, requestId: randomUUID(), archived: true };
    const archived = await post(freshArchive, restoredServer);
    assert.equal(archived.status, 200);
    assert.equal(archived.data.lesson.archived, true);
    assert.deepEqual(await post(freshArchive, restoredServer), archived);

    assert.equal(store.revokeAdaptation({ ...adaptationInput, expectedRevision: 1, requestId: randomUUID() }).status, 'ok');
    const revoked = await get({ id });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.data.lesson.text, update.text);
    assert.equal(revoked.data.lesson.references[0].available, true);
    assert.equal(revoked.data.lesson.references[1].available, false);
    assert.equal(revoked.data.lesson.references[1].reviewRevision, review.revision);
    assert.equal(JSON.stringify(revoked.data.lesson.references[1]).includes(adaptationInput.text), false);
    assert.equal(Object.hasOwn(revoked.data.lesson.references[1], 'href'), false);
    const keep = { ...update, revision: 2, requestId: randomUUID(), text: 'Сохраняю ссылку для истории.' };
    assert.equal((await post(keep)).status, 200);
    assert.equal((await get({ id })).data.lesson.references[1].available, false);
    const remove = { ...keep, revision: 3, requestId: randomUUID(), references: [original] };
    assert.equal((await post(remove)).status, 200);
    assert.equal((await get({ id })).data.lesson.references.length, 1);
    assert.equal((await get({ id, revision: 1 })).data.lesson.references[1].available, false);
    assert.equal((await get({ id, revision: 1 })).data.lesson.text, create.text);
    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    const quarantined = await get({ id });
    assert.equal(quarantined.data.lesson.references[0].available, false);
    assert.equal(quarantined.data.lesson.text, keep.text);
    const newId = randomUUID();
    assert.equal((await post({ ...create, id: newId, requestId: randomUUID(), references: [original] })).status, 404);
    assert.equal(store.review({ sourceId, reviewToken: store.inspect(sourceId).reviewToken, evidence: 'Авторская синтетика.' }).status, 'reviewed');
    assert.equal((await get({ id })).data.lesson.references[0].available, false);
    assert.equal(attempts(), before);
  } finally {
    store?.close();
    await Promise.all([server?.stop(), isolated?.stop(), restoredServer?.stop()]);
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Папки и метки относятся к редакции и фильтруют уроки с учётом архива', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-lesson-folders-'));
  let server;
  async function get(query = {}) {
    const response = await fetch(server.url + endpoint + '?' + new URLSearchParams(query));
    return { status: response.status, data: await response.json() };
  }
  async function post(body) {
    const response = await fetch(server.url + endpoint, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }
  try {
    server = await launch(root, directory);
    const { profileId, attemptContext } = (await get()).data;
    const base = { profileId, attemptContext, revision: 0, requestId: randomUUID(), id: randomUUID(),
      title: 'Без папки', text: 'Свой текст', references: [], archived: false };
    const unfiled = await post(base);
    assert.equal(unfiled.status, 200);
    assert.equal(unfiled.data.lesson.folder, '');
    assert.deepEqual(unfiled.data.lesson.tags, []);
    const grouped = { ...base, id: randomUUID(), requestId: randomUUID(), title: 'В папке',
      folder: '  Япония  ', tags: ['  Грамматика ', 'грамматика', 'Чтение'] };
    const created = await post(grouped);
    assert.equal(created.status, 200);
    assert.equal(created.data.lesson.folder, 'Япония');
    assert.deepEqual(created.data.lesson.tags, ['грамматика', 'чтение']);
    assert.equal((await get({ folder: '' })).data.lessons[0].id, base.id);
    assert.deepEqual((await get({ folder: 'Япония' })).data.lessons.map(item => item.id), [grouped.id]);
    assert.deepEqual((await get({ folder: 'япония' })).data.lessons, []);
    assert.deepEqual((await get({ tag: 'ГРАММАТИКА' })).data.lessons.map(item => item.id), [grouped.id]);
    assert.deepEqual((await get({ folder: '', tag: 'чтение' })).data.lessons, []);
    const facets = (await get({ folder: '', facets: '1' })).data;
    assert.ok(facets.folders.some(folder => folder.toLocaleLowerCase() === 'япония'));
    assert.ok(facets.tags.some(tag => tag.toLocaleLowerCase() === 'чтение'));
    const edited = { ...grouped, revision: 1, requestId: randomUUID(), folder: 'Другая', tags: ['Слова'] };
    assert.equal((await post(edited)).status, 200);
    assert.equal((await get({ id: grouped.id, revision: 1 })).data.lesson.folder, 'Япония');
    assert.equal((await get({ id: grouped.id, revision: 2 })).data.lesson.folder, 'Другая');
    assert.deepEqual((await get({ id: grouped.id })).data.history.map(item => item.folder), ['Другая', 'Япония']);
    assert.deepEqual((await get({ id: grouped.id, export: '1' })).data.document.lesson.tags, ['слова']);
    assert.equal((await get({ tag: 'грамматика' })).data.lessons.length, 0);
    assert.equal((await get({ tag: 'слова' })).data.lessons[0].id, grouped.id);
    assert.equal((await post({ ...edited, revision: 2, requestId: randomUUID(), archived: true })).status, 200);
    assert.deepEqual((await get({ folder: 'Другая' })).data.lessons, []);
    const includingArchived = (await get({ includeArchived: '1', facets: '1' })).data;
    assert.ok(includingArchived.lessons.some(lesson => lesson.id === grouped.id && lesson.archived));
    assert.ok(includingArchived.folders.some(folder => folder.toLocaleLowerCase() === 'другая'));
    assert.equal((await post({ ...base, id: randomUUID(), requestId: randomUUID(), folder: 'a'.repeat(81) })).status, 400);
    assert.equal((await post({ ...base, id: randomUUID(), requestId: randomUUID(), tags: Array.from({ length: 13 }, (_, i) => `тег ${i}`) })).status, 400);
    assert.equal((await post({ ...base, id: randomUUID(), requestId: randomUUID(), tags: ['a'.repeat(41)] })).status, 400);
    assert.equal((await post({ ...base, id: randomUUID(), requestId: randomUUID(), tags: [' '] })).status, 400);
    const unicode = { ...base, id: randomUUID(), requestId: randomUUID(), folder: 'Е\u0308лка', tags: ['Е\u0308Ж'] };
    assert.equal((await post(unicode)).status, 200);
    assert.deepEqual((await get({ folder: 'Ёлка', tag: 'ёж' })).data.lessons.map(item => item.id), [unicode.id]);
  } finally {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
