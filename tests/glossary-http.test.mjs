import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { openProgress } from '../lib/progress.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const course = loadCourse(join(root, 'public/course.json'));
const sourceSha256 = 'f'.repeat(64);

test('словарная справка объединяет авторские формы с Anki только открытого профиля', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-glossary-http-'));
  let first, second;
  try {
    const seed = openProgress(join(directory, 'progress.sqlite'), course);
    try {
      assert.equal(seed.activateAnki({ sourceSha256, adapterVersion: 1, cards: [
        { cardId: '51', noteId: '52', deckId: '53', guid: 'synthetic-word', reason: null, prompt: '湖畔', answer: 'берег озера' },
      ] }).activatedCards, 1);
    } finally {
      seed.close();
    }
    first = await launch(root, directory);
    second = await launch(root, join(directory, 'isolated'));

    async function lookup(server, q) {
      const suffix = q === undefined ? '' : '?' + new URLSearchParams({ q });
      const response = await fetch(`${server.url}/api/glossary${suffix}`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return { status: response.status, data: await response.json() };
    }

    assert.equal((await lookup(first)).status, 400);
    assert.equal((await lookup(first, '　 ')).status, 400);
    assert.equal((await lookup(first, '語'.repeat(81))).status, 400);
    assert.deepEqual((await lookup(first, '合成未登録語')).data.entries, []);
    const { status, data: builtIn } = await lookup(second, '　大学生　');
    assert.equal(status, 200);
    assert.equal(builtIn.query, '大学生');
    assert.equal(builtIn.entries[0].reading, 'だいがくせい');
    assert.equal(builtIn.entries[0].source.kind, 'course');
    assert.equal(builtIn.entries[0].source.lessonId, 'introductions');
    assert.match(builtIn.entries[0].source.position, /^\/lessons\/0\//u);
    const audioManifest = JSON.parse(await readFile(join(root, 'knowledge', 'glossary-audio.json'), 'utf8'));
    const dictionaryAudio = audioManifest.recordings.find(recording => recording.form === '大学生').audio;
    assert.deepEqual(builtIn.entries[0].pronunciation, {
      kind: 'word', transcript: '大学生', url: '/audio/' + dictionaryAudio.file,
      label: dictionaryAudio.label, durationMs: dictionaryAudio.durationMs,
    });
    const audio = await fetch(second.url + builtIn.entries[0].pronunciation.url);
    assert.equal(audio.status, 200);
    assert.equal(audio.headers.get('content-type'), 'audio/mpeg');
    assert.equal(createHash('sha256').update(Buffer.from(await audio.arrayBuffer())).digest('hex'), dictionaryAudio.sha256);

    const particle = (await lookup(second, 'を')).data.entries[0];
    assert.equal(particle.pronunciation.kind, 'example');
    assert.equal(particle.pronunciation.transcript, course.lessons.find(lesson => lesson.id === 'cafe-order').examples[1].ja);

    const base = (await lookup(second, '会う')).data.entries[0];
    const attested = (await lookup(second, '会います')).data.entries[0];
    assert.equal(attested.term, '会う');
    assert.equal(attested.matchedForm, '会います');
    assert.equal(Object.hasOwn(attested, 'morphology'), false);
    for (const query of ['会いました', 'あいました']) {
      const { entries } = (await lookup(second, query)).data;
      const result = entries.find(entry => entry.term === '会う');
      assert.ok(result);
      assert.equal(result.matchedForm, '会いました');
      assert.equal(result.matchedReading, 'あいました');
      assert.equal(result.pronunciation.kind, 'form');
      assert.equal(result.pronunciation.transcript, '会いました');
      assert.notEqual(result.pronunciation.url, base.pronunciation.url);
      assert.match(result.analysis, /過去|прошедш|произош|завершил/iu);
      assert.deepEqual(result.source, base.source);
      assert.equal(result.morphology.label, 'Вежливая прошедшая форма');
      const reference = new URL(result.morphology.reference.url);
      assert.equal(reference.protocol, 'https:');
      assert.equal(reference.hostname, 'www.coelang.tufs.ac.jp');
      assert.ok(result.morphology.reference.title);
    }
    for (const query of ['会い', '食べました', '昨日友達に会いました']) {
      assert.deepEqual((await lookup(second, query)).data.entries, []);
    }
    for (const [query, reading, term, position] of [
      ['召し上がりませんでした', 'めしあがりませんでした', '召し上がる', '/steps/1/line/ja'],
      ['付けて', 'つけて', '付ける', '/steps/2/line/ja'],
      ['持ち帰った', 'もちかえった', '持ち帰る', '/steps/1/line/ja'],
    ]) {
      for (const input of [query, reading]) {
        const found = (await lookup(second, input)).data.entries.find(entry => entry.term === term);
        assert.ok(found, `Не найдена форма ${input}`);
        assert.equal(found.matchedForm, query);
        assert.equal(found.matchedReading, reading);
        assert.equal(found.source.position, position);
        assert.ok(found.analysis && found.morphology?.label);
        const rule = new URL(found.morphology.reference.url);
        assert.equal(rule.protocol, 'https:');
        assert.equal(rule.hostname, 'www.coelang.tufs.ac.jp');
      }
    }

    const sceneSpecs = [
      { file: 'sensei-conversation.json', lessonId: 'cafe-order', words: [
        ['店内', 'てんない', 1], ['お召し上がり', 'おめしあがり', 1, '召し上がる'],
        ['お持ち帰り', 'おもちかえり', 1, '持ち帰り'], ['お砂糖', 'おさとう', 2, '砂糖'],
      ] },
      { file: 'sensei-meeting.json', lessonId: 'meeting-plans', words: [
        ['待ち合わせ', 'まちあわせ', 0], ['東口', 'ひがしぐち', 0],
        ['午後', 'ごご', 1], ['大丈夫ですか', 'だいじょうぶですか', 2, '大丈夫'],
      ] },
    ];
    for (const { file, lessonId, words } of sceneSpecs) {
      const scene = JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'));
      for (const [query, reading, stepIndex, base] of words) {
        const { status, data } = await lookup(second, query);
        assert.equal(status, 200);
        const [entry] = data.entries;
        assert.equal(entry.term, base ?? query);
        assert.equal(entry.matchedReading ?? entry.reading, reading);
        if (base) {
          assert.equal(entry.matchedForm, query);
          assert.ok(entry.analysis);
        }
        const { ja, ru, audio } = scene.steps[stepIndex].line;
        assert.ok(ja.includes(query));
        assert.deepEqual(entry.source, {
          kind: 'course', title: scene.title, version: scene.version, conversationId: scene.id, lessonId,
          lessonTitle: course.lessons.find(lesson => lesson.id === lessonId).title,
          position: `/steps/${stepIndex}/line/ja`, example: { ja, ru, audio: {
            url: '/audio/' + audio.file, label: audio.label, durationMs: audio.durationMs,
          } },
        });
      }
    }

    const anki = (await lookup(first, 'БЕРЕГ　ОЗЕРА')).data.entries[0];
    assert.equal(anki.term, '湖畔');
    assert.equal(anki.meaning, 'берег озера');
    assert.equal(anki.source.kind, 'anki');
    assert.equal(anki.source.sourceSha256, sourceSha256);
    assert.equal(anki.source.sourceCardId, '51');
    assert.equal(Object.hasOwn(anki, 'pronunciation'), false);
    assert.deepEqual((await lookup(second, '湖畔')).data.entries, []);
    const history = await (await fetch(first.url + '/api/progress/export')).json();
    assert.deepEqual(history.attempts, []);
    assert.deepEqual(history.memory.reviews, []);
  } finally {
    await Promise.all([first?.stop(), second?.stop()]);
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
