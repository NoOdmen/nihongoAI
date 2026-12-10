import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { readPcmWave } from '../lib/lesson-audio.mjs';
import { loadPhonetics } from '../lib/phonetics-content.mjs';
import { comparePhoneticTiming } from '../lib/phonetics.mjs';
import { hasReferenceEcho } from '../lib/phonetics-echo.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');

test('Размеченные живые образцы различаются по длительности гласного и смычки', () => {
  const registry = loadSourceRegistry(join(root, 'knowledge', 'sources.json'));
  const { pairs } = loadPhonetics(join(root, 'knowledge', 'phonetics.json'), registry, join(root, 'public', 'audio'));
  assert.deepEqual([...pairs.keys()], ['a-length', 'i-length', 't-length']);
  for (const pair of pairs.values()) {
    for (const word of pair.words) {
      const measurement = comparePhoneticTiming(word.samples, pair.words);
      assert.equal(measurement.status, 'matched', word.id);
      assert.equal(measurement.closest, word.id);
      assert.ok(Math.abs(measurement.durationMs - (word.segment[1] - word.segment[0])) <= 25, word.id);
      for (const other of pairs.values()) {
        if (other !== pair) assert.equal(comparePhoneticTiming(word.samples, other.words).status, 'unclear', word.id + ' / ' + other.id);
      }
    }
  }
});

test('Задержанный образец не проходит как голос ученика на каждой из трёх скоростей', () => {
  const registry = loadSourceRegistry(join(root, 'knowledge', 'sources.json'));
  const { pairs } = loadPhonetics(join(root, 'knowledge', 'phonetics.json'), registry, join(root, 'public', 'audio'));
  for (const pair of pairs.values()) {
    for (const word of pair.words) {
      for (const [rate, { samples }] of word.playback) {
        const replay = Buffer.alloc(5600 + samples.length);
        for (let offset = 0; offset < samples.length; offset += 2) {
          replay.writeInt16LE(Math.round(samples.readInt16LE(offset) * 0.25), 3200 + offset);
        }
        assert.equal(hasReferenceEcho(replay, samples), true, word.id + ' / ' + rate);
      }
    }
  }
});

test('Встроенные фонетические образцы сверены, а сравнение требует актуального профиля и декодера', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-phonetics-http-'));
  let server;
  try {
    server = await launch(root, profile);
    const request = async path => {
      const response = await fetch(server.url + '/api/' + path);
      assert.equal(response.status, 200);
      return response.json();
    };
    const initial = await request('progress/export');
    const data = await request('phonetics');
    const raw = JSON.parse(await readFile(join(root, 'knowledge', 'phonetics.json'), 'utf8'));
    assert.equal(data.version, raw.version);
    assert.equal(data.voice.analysis, false);
    assert.deepEqual(data.pairs.map(pair => pair.id), raw.pairs.map(pair => pair.id));
    async function checkSample(audio, source) {
      assert.equal(audio.url, '/audio/' + source.file);
      assert.equal(audio.durationMs, source.durationMs);
      const clip = await fetch(server.url + audio.url);
      assert.equal(clip.status, 200);
      assert.equal(clip.headers.get('content-type'), 'audio/wav');
      const bytes = Buffer.from(await clip.arrayBuffer());
      assert.ok(readPcmWave(bytes));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), source.sha256);
    }
    for (const [index, pair] of data.pairs.entries()) {
      for (const [position, word] of pair.words.entries()) {
        const source = raw.pairs[index].words[position];
        assert.deepEqual(word.segment, source.segment);
        assert.equal(word.source.license, source.source.license);
        assert.equal(Object.hasOwn(word, 'samples'), false);
        assert.deepEqual(Object.keys(word.audio).sort(), ['durationMs', 'label', 'url']);
        assert.deepEqual(Object.keys(word.playback).sort(), ['0.75', '1', '1.15']);
        assert.deepEqual(word.playback['1'], { url: word.audio.url, durationMs: word.audio.durationMs });
        await checkSample(word.audio, source.audio);
        for (const rate of ['0.75', '1.15']) {
          assert.deepEqual(Object.keys(word.playback[rate]).sort(), ['durationMs', 'url']);
          await checkSample(word.playback[rate], source.playback[rate]);
        }
      }
    }
    const [pair] = data.pairs;
    const headers = { 'Content-Type': 'audio/wav', 'X-Nihongo-Profile-Id': data.profileId,
      'X-Nihongo-Version': data.version, 'X-Nihongo-Pair-Id': pair.id, 'X-Nihongo-Word-Id': pair.words[0].id };
    const compare = extra => fetch(server.url + '/api/phonetics/compare', {
      method: 'POST', headers: { ...headers, ...extra }, body: Buffer.alloc(60),
    });
    for (const [extra, expected] of [
      [{ 'X-Nihongo-Profile-Id': randomUUID() }, 409], [{ 'X-Nihongo-Version': 'expired' }, 409],
      [{ 'X-Nihongo-Word-Id': 'missing' }, 400], [{ 'Content-Type': 'application/json' }, 415],
      [{ 'X-Nihongo-Playback': 'simultaneous' }, 400], [{ 'X-Nihongo-Speed': '1' }, 400],
      [{ 'X-Nihongo-Playback': 'simultaneous', 'X-Nihongo-Speed': '2' }, 400],
      [{ 'X-Nihongo-Playback': 'simultaneous', 'X-Nihongo-Speed': '0.75' }, 503], [{}, 503],
    ]) assert.equal((await compare(extra)).status, expected);
    assert.deepEqual(await request('progress/export'), initial);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
