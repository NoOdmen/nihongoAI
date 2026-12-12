import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { backupKnowledge, restoreKnowledge } from '../lib/backup.mjs';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const digest = value => createHash('sha256').update(value).digest('hex');

test('Чтения привязаны к позиции, редакции и диапазонам UTF-16', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-readings-http-'));
  let server, store;
  async function get(path, query = {}) {
    const response = await fetch(server.url + '/api/library' + path + '?' + new URLSearchParams(query));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  try {
    server = await launch(root, directory);
    store = openKnowledgeStore(join(directory, 'knowledge.sqlite'));
    const text = '😀猫が庭にいます。';
    const bytes = Buffer.from(`${text}\n\n${text}`);
    const sourceSha256 = digest(bytes);
    const { sourceId } = store.stage({ format: 'txt', displayName: 'Чтение.txt', bytes, sha256: sourceSha256 });
    assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
    const inspected = store.inspect(sourceId);
    const review = store.review({ sourceId, reviewToken: inspected.reviewToken, evidence: 'Авторский образец.' });
    const [first, second] = inspected.fragments;
    assert.equal(first.sha256, second.sha256);
    assert.notDeepEqual(first.position, second.position);
    const anchor = { sourceId, sourceSha256, reviewRevision: review.revision,
      fragmentSha256: second.sha256, position: second.position };
    const input = { ...anchor, edition: 'original', expectedRevision: 0, requestId: randomUUID(),
      evidence: 'Проверенное чтение автора.', spans: [{ start: 2, end: 3, reading: 'ねこ' }, { start: 4, end: 5, reading: 'にわ' }] };
    const published = store.publishReadings(input);
    assert.equal(published.status, 'ok');
    assert.equal(published.revision, 1);
    const statusPath = join(directory, 'reading-status.json');
    await writeFile(statusPath, JSON.stringify({ ...anchor, edition: 'original' }));
    const status = JSON.parse(execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning',
      join(root, 'scripts', 'knowledge.mjs'), 'reading-status', statusPath], {
      cwd: root, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, NIHONGO_DATA_DIR: directory },
    }));
    assert.equal(status.status, 'ok');
    assert.equal(status.revision, 1);
    assert.equal(status.active, true);
    assert.equal(store.publishReadings(input).status, 'ok');
    assert.equal(store.publishReadings({ ...input, spans: [{ start: 2, end: 3, reading: 'いぬ' }] }).status, 'conflict');
    assert.equal(store.publishReadings({ ...input, requestId: randomUUID() }).status, 'conflict');
    assert.equal(store.publishReadings({ ...input, requestId: randomUUID(), expectedRevision: 1,
      spans: [{ start: 2, end: 5, reading: 'ねこ' }, { start: 4, end: 5, reading: 'にわ' }] }).status, 'invalid');
    assert.equal(store.publishReadings({ ...input, requestId: randomUUID(), expectedRevision: 1,
      spans: [{ start: 2, end: 3, reading: 'cat' }] }).status, 'invalid');
    assert.equal(store.publishReadings({ ...input, requestId: randomUUID(), expectedRevision: 1,
      spans: [{ start: 1, end: 3, reading: 'ねこ' }] }).status, 'invalid');

    const adaptedText = '😀犬が庭にいます。';
    assert.equal(store.publishAdaptation({ ...anchor, expectedRevision: 0, requestId: randomUUID(),
      author: 'Автор', text: adaptedText, rights: 'author-owned', rightsEvidence: 'Авторская адаптация.', offlineAllowed: true }).status, 'ok');
    const adapted = { ...anchor, edition: 'adaptation', adaptationRevision: 1, adaptationSha256: digest(adaptedText),
      expectedRevision: 0, requestId: randomUUID(), evidence: 'Проверенное чтение адаптации.',
      spans: [{ start: 2, end: 3, reading: 'いぬ' }] };
    assert.equal(store.publishReadings(adapted).status, 'ok');
    const page = await get('', { sourceId });
    assert.equal(page.status, 200);
    const { profileId } = await fetch(server.url + '/api/session').then(response => response.json());
    const { profileId: readingProfileId, ...sourcePage } = page.data;
    assert.equal(readingProfileId, profileId);
    assert.equal(Object.hasOwn(page.data.fragments[0], 'readings'), false);
    assert.deepEqual(page.data.fragments[1].readings.spans, input.spans);
    assert.deepEqual(page.data.fragments[1].adaptation.readings.spans, adapted.spans);
    assert.equal(JSON.stringify(page.data).includes(input.evidence), false);
    assert.equal(page.data.fragments[1].text, text);
    assert.equal(page.data.fragments[1].adaptation.text, adaptedText);
    const backup = join(directory, 'backup');
    const restoredProfile = join(directory, 'restored');
    await backupKnowledge(directory, backup);
    await restoreKnowledge(backup, restoredProfile);
    const restored = openKnowledgeStore(join(restoredProfile, 'knowledge.sqlite'));
    try {
      assert.deepEqual(restored.libraryPage(sourceId), sourcePage);
    } finally {
      restored.close();
    }

    const ask = body => fetch(server.url + '/api/library/questions', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const question = { profileId, sourceId, anchor: { fragmentSha256: second.sha256, position: second.position,
      reviewRevision: page.data.reviewRevision }, start: 2, end: 3, question: 'Как это произносится?' };
    const reply = await ask(question);
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    const grounded = await reply.json();
    assert.equal(grounded.status, 'answer');
    assert.deepEqual(grounded.answers, [{ kind: 'reading', items: [{ text: '猫', reading: 'ねこ' }] }]);
    assert.equal(grounded.source.offset, 1);
    assert.equal((await ask({ ...question, start: 1 })).status, 400);
    assert.equal((await ask({ ...question, profileId: randomUUID() })).status, 409);
    const unrelated = await (await ask({ ...question, question: 'Почему кошка во дворе?' })).json();
    assert.equal(unrelated.status, 'clarify');
    const otherPosition = await (await ask({ ...question, anchor: { ...question.anchor, position: first.position } })).json();
    assert.deepEqual(otherPosition.answers, [{ kind: 'reading', items: [] }]);
    const preferences = () => fetch(server.url + '/api/reading/preferences').then(response => response.json());
    assert.ok(Array.isArray((await preferences()).knownWords));
    for (const mode of ['always', 'unfamiliar', 'on-demand']) {
      const { attemptContext, stateRevision } = await preferences();
      const response = await fetch(server.url + '/api/reading/preferences', { method: 'PUT',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profileId, attemptContext, stateRevision, mode }) });
      assert.equal(response.status, 200);
      assert.equal((await preferences()).mode, mode);
    }
    const invalidMode = await fetch(server.url + '/api/reading/preferences', { method: 'PUT',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profileId, mode: 'invalid' }) });
    assert.equal(invalidMode.status, 400);
    let lesson = await fetch(server.url + '/api/lesson-route?lesson=meeting-plans&part=main').then(response => response.json());
    assert.equal(lesson.mode, 'on-demand');
    async function lessonAction(action, fields = {}) {
      const { lessonId, version, part, step, revision, attemptContext } = lesson;
      const response = await fetch(server.url + '/api/lesson-route', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ profileId, lessonId, version, part, step, revision, attemptContext, requestId: randomUUID(), action, ...fields }) });
      assert.equal(response.status, 200);
      lesson = await response.json();
    }
    await lessonAction('advance');
    await lessonAction('advance');
    await lessonAction('answer', { answer: '図書館' });
    assert.ok((await preferences()).knownWords.some(word => word.text === '図書館' && word.reading === 'としょかん'));
    const cached = await get('/offline', { sourceId, adaptations: '1', readings: '1' });
    assert.equal(cached.status, 200);
    assert.deepEqual(cached.data.fragments[1].readings.spans, input.spans);
    assert.deepEqual(cached.data.fragments[1].adaptation.readings.spans, adapted.spans);
    const retained = await get('/offline', { sourceId, adaptations: '1' });

    const removed = store.revokeReadings({ ...input, expectedRevision: 1, requestId: randomUUID() });
    assert.equal(removed.status, 'ok');
    const after = await get('', { sourceId });
    assert.equal(Object.hasOwn(after.data.fragments[1], 'readings'), false);
    assert.deepEqual(after.data.fragments[1].adaptation.readings.spans, adapted.spans);
    const stale = await get('/offline', { sourceId, version: cached.data.version });
    assert.equal(stale.status, 200);
    assert.equal(stale.data.replacedVersion, cached.data.version);
    assert.equal(stale.data.version, retained.data.version);
    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    assert.equal((await get('', { sourceId })).status, 404);
    assert.equal((await ask(question)).status, 404);
    assert.equal(store.review({ sourceId, reviewToken: store.inspect(sourceId).reviewToken, evidence: 'Авторский образец.' }).status, 'reviewed');
    const readmitted = await get('', { sourceId });
    assert.equal(Object.hasOwn(readmitted.data.fragments[1], 'readings'), false);
    assert.equal(Object.hasOwn(readmitted.data.fragments[1], 'adaptation'), false);
  } finally {
    store?.close();
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
