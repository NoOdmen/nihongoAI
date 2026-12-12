import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { writePcmWave } from '../lib/lesson-audio.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const digest = value => createHash('sha256').update(value).digest('hex');
const exec = promisify(execFile);

test('запись исходного фрагмента доступна по точной редакции, поддерживает диапазоны и отзыв', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-library-audio-'));
  const store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
  let server;
  try {
    const text = '駅の前で会いましょう。';
    const bytes = Buffer.from(text + '\n\n' + text);
    const sourceSha256 = digest(bytes);
    const { sourceId } = store.stage({ format: 'txt', displayName: 'Авторский материал.txt', sha256: sourceSha256, bytes });
    assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
    const { reviewToken, fragments: [first, second] } = store.inspect(sourceId);
    const { revision: reviewRevision } = store.review({ sourceId, reviewToken, evidence: 'Авторская синтетика.' });
    const anchor = { sourceId, sourceSha256, reviewRevision, fragmentSha256: second.sha256, position: second.position };
    const wave = writePcmWave(Buffer.alloc(32_000));
    const manifest = { ...anchor, expectedRevision: 0, requestId: randomUUID(), author: 'NihongoAI',
      kind: 'recording', label: 'Авторское чтение', transcript: text, rights: 'author-owned', rightsEvidence: 'Пробный материал.' };
    const audio = { ...manifest, sourceAudioSha256: digest(wave) };
    assert.equal(first.sha256, second.sha256);
    assert.equal(store.publishLibraryAudio({ ...audio, transcript: '家で会いましょう。' }, wave).status, 'invalid');
    assert.equal(store.publishLibraryAudio(audio, Buffer.from('not WAV')).status, 'invalid');

    const manifestPath = join(profile, 'manifest.json');
    const wavePath = join(profile, 'recording.wav');
    const cli = async (action, data, ...args) => {
      await writeFile(manifestPath, JSON.stringify(data));
      const { stdout } = await exec(process.execPath, ['--disable-warning=ExperimentalWarning',
        join(root, 'scripts', 'knowledge.mjs'), action, manifestPath, ...args], { env: { ...process.env, NIHONGO_DATA_DIR: profile } });
      return JSON.parse(stdout);
    };
    await writeFile(wavePath, wave);
    assert.deepEqual(await cli('audio-publish', manifest, wavePath), { status: 'ok', revision: 1, revoked: false, unchanged: false });
    assert.deepEqual(await cli('audio-publish', manifest, wavePath), { status: 'ok', revision: 1, revoked: false, unchanged: true });
    assert.equal((await cli('audio-status', anchor)).edition.sourceAudioSha256, digest(wave));
    assert.equal(store.publishLibraryAudio({ ...audio, label: 'Другая запись' }, wave).status, 'conflict');

    server = await launch(root, profile);
    const url = server.url + '/api/library';
    const catalog = async () => (await fetch(url + '?' + new URLSearchParams({ sourceId }))).json();
    const page = await catalog();
    assert.equal(page.fragments[0].audio, undefined);
    const { audio: descriptor } = page.fragments[1];
    assert.equal(descriptor.durationMs, 1000);
    assert.equal(descriptor.author, manifest.author);
    assert.equal(descriptor.kind, manifest.kind);
    assert.equal(descriptor.sha256, digest(wave));
    assert.equal(Object.hasOwn(descriptor, 'rightsEvidence'), false);
    const recordingUrl = new URL(descriptor.url, server.url);
    const head = await fetch(recordingUrl, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-type'), 'audio/wav');
    assert.equal(head.headers.get('content-length'), String(wave.length));
    assert.equal(head.headers.get('cache-control'), 'no-store');
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    const complete = await fetch(recordingUrl);
    assert.deepEqual(Buffer.from(await complete.arrayBuffer()), wave);
    const range = await fetch(recordingUrl, { headers: { Range: 'bytes=10-19' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), `bytes 10-19/${wave.length}`);
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), wave.subarray(10, 20));
    const suffix = await fetch(recordingUrl, { headers: { Range: 'bytes=-20' } });
    assert.equal(suffix.status, 206);
    assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), wave.subarray(-20));
    assert.equal((await fetch(recordingUrl, { headers: { Range: 'bytes=' + wave.length + '-' } })).status, 416);
    const alternate = new URL(recordingUrl);
    alternate.searchParams.set('position', JSON.stringify(first.position));
    assert.equal((await fetch(alternate)).status, 404);
    alternate.searchParams.set('profileId', randomUUID());
    assert.equal((await fetch(alternate)).status, 409);
    const offline = await fetch(url + '/offline?' + new URLSearchParams({ sourceId })).then(response => response.json());
    assert.equal(offline.fragments[1].audio, undefined);

    const replacement = { ...audio, expectedRevision: 1, requestId: randomUUID(), kind: 'synthetic' };
    assert.equal(store.publishLibraryAudio(replacement, wave).revision, 2);
    assert.equal((await fetch(recordingUrl)).status, 404);
    const { audio: current } = (await catalog()).fragments[1];
    assert.equal(current.kind, 'synthetic');
    const revoke = { ...anchor, expectedRevision: 2, requestId: randomUUID() };
    assert.deepEqual(await cli('audio-revoke', revoke), { status: 'ok', revision: 3, revoked: true, unchanged: false });
    assert.equal((await fetch(server.url + current.url)).status, 404);
    assert.equal((await catalog()).fragments[1].audio, undefined);
    assert.equal((await cli('audio-status', anchor)).active, false);

    assert.equal(store.publishLibraryAudio({ ...audio, expectedRevision: 3, requestId: randomUUID() }, wave).revision, 4);
    const readmitted = (await catalog()).fragments[1].audio;
    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    assert.equal((await fetch(server.url + readmitted.url)).status, 404);
  } finally {
    await server?.stop();
    store.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
