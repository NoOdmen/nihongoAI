import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';

const root = resolve(import.meta.dirname, '..');
const cli = join(root, 'scripts', 'knowledge.mjs');
const exec = promisify(execFile);

test('CLI публикует адаптацию для чтения онлайн, показывает состояние и отклоняет отзыв устаревшей редакции', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-adaptation-cli-'));
  const profile = join(workspace, 'profile');
  const request = join(workspace, 'request.json');
  const run = async (...args) => {
    const { stdout } = await exec(process.execPath, ['--disable-warning=ExperimentalWarning', cli, ...args],
      { env: { ...process.env, NIHONGO_DATA_DIR: profile } });
    return JSON.parse(stdout);
  };
  const send = async (action, input) => {
    await writeFile(request, JSON.stringify(input));
    return run(action, request);
  };
  const isError = code => error => JSON.parse(error.stderr).error === code;
  try {
    await assert.rejects(send('adaptation-status', {}), isError('adaptation_source_unavailable'));
    await assert.rejects(send('translation-status', {}), isError('translation_source_unavailable'));
    await assert.rejects(access(profile), { code: 'ENOENT' });
    const original = join(workspace, 'author.txt');
    const originalText = '春には花が咲きます。';
    await writeFile(original, originalText);
    const { sourceId } = await run('stage', original);
    assert.equal((await run('work')).status, 'completed');
    const { sha256: sourceSha256, reviewToken, fragments: [fragment] } = await run('inspect', sourceId);
    const { revision: reviewRevision } = await run('review', sourceId, reviewToken, 'Синтетический авторский источник.');
    const anchor = { sourceId, position: fragment.position, fragmentSha256: fragment.sha256 };
    const write = { ...anchor, sourceSha256, reviewRevision };
    const publish = { ...write, expectedRevision: 0, requestId: randomUUID(), author: 'Автор',
      text: '春に花がさきます。', rights: 'author-owned', rightsEvidence: 'Авторский тестовый материал.',
      offlineAllowed: false };
    assert.deepEqual(await send('adaptation-publish', publish),
      { status: 'ok', revision: 1, revoked: false, unchanged: false });
    const active = await send('adaptation-status', anchor);
    assert.equal(active.reviewRevision, reviewRevision);
    assert.equal(active.revision, 1);
    assert.equal(active.active, true);
    assert.equal(active.history[0].offlineAllowed, false);
    const exported = await send('adaptation-export', anchor);
    assert.deepEqual(exported, {
      status: 'ok', formatVersion: 1, ...write, revision: 1,
      sha256: createHash('sha256').update(publish.text).digest('hex'),
      author: publish.author, text: publish.text, rights: publish.rights,
      rightsEvidence: publish.rightsEvidence, offlineAllowed: false,
    });
    assert.equal(JSON.stringify(exported).includes(originalText), false);
    const translation = { ...publish, requestId: randomUUID(), text: 'Весной распускаются цветы.',
      rights: 'translation-permitted', offlineAllowed: true };
    await assert.rejects(send('translation-publish', { ...translation, rights: 'adaptation-permitted' }), isError('translation_invalid'));
    await assert.rejects(send('translation-publish', { ...translation, text: originalText }), isError('translation_invalid'));
    assert.deepEqual(await send('translation-publish', translation),
      { status: 'ok', revision: 1, revoked: false, unchanged: false });
    assert.deepEqual(await send('translation-publish', translation),
      { status: 'ok', revision: 1, revoked: false, unchanged: true });
    assert.equal((await send('translation-status', anchor)).active, true);
    assert.equal((await send('translation-export', anchor)).text, translation.text);
    const store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
    try {
      assert.equal(store.libraryPage(sourceId).fragments[0].adaptation.text, publish.text);
      assert.equal(store.libraryPage(sourceId).fragments[0].translation.text, translation.text);
      const { fragments: [saved], version } = store.libraryOfflineSnapshot(sourceId,
        { includeAdaptations: true, includeTranslations: true });
      assert.equal(saved.text, originalText);
      assert.equal(saved.adaptation, undefined);
      assert.equal(saved.translation.text, translation.text);
      assert.match(version, /^[a-f0-9]{64}\.t[a-f0-9]{64}$/u);
    } finally {
      store.close();
    }
    await assert.rejects(send('translation-revoke', { ...write, expectedRevision: 0, requestId: randomUUID() }),
      isError('translation_conflict'));
    assert.deepEqual(await send('translation-revoke', { ...write, expectedRevision: 1, requestId: randomUUID() }),
      { status: 'ok', revision: 2, revoked: true, unchanged: false });
    await assert.rejects(send('translation-export', anchor), isError('translation_source_unavailable'));
    assert.equal((await send('adaptation-status', anchor)).active, true);

    await assert.rejects(send('adaptation-revoke', { ...write, expectedRevision: 0, requestId: randomUUID() }),
      isError('adaptation_conflict'));
    assert.deepEqual(await send('adaptation-revoke', { ...write, expectedRevision: 1, requestId: randomUUID() }),
      { status: 'ok', revision: 2, revoked: true, unchanged: false });
    const revoked = await send('adaptation-status', anchor);
    assert.equal(revoked.active, false);
    assert.deepEqual(revoked.history.map(({ revision, revoked }) => [revision, revoked]), [[2, true], [1, false]]);
    await assert.rejects(send('adaptation-export', anchor), isError('adaptation_source_unavailable'));
    assert.equal((await run('inspect', sourceId)).fragments[0].text, originalText);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
