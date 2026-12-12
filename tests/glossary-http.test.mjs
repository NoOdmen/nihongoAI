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
        { cardId: '54', noteId: '55', deckId: '53', guid: 'synthetic-homophone', reason: null, prompt: '雨', answer: 'личная заметка' },
        { cardId: '56', noteId: '57', deckId: '53', guid: 'synthetic-compared-word', reason: null, prompt: '中止する', answer: 'личная карточка' },
      ] }).activatedCards, 3);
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
    assert.equal(particle.accent, undefined);
    assert.equal((await lookup(second, 'なんじ')).data.entries[0].accent, undefined);

    const { routes } = JSON.parse(await readFile(join(root, 'knowledge', 'lesson-routes.json'), 'utf8'));
    const meeting = routes.find(route => route.lessonId === 'meeting-plans');
    const lessonTitle = course.lessons.find(lesson => lesson.id === meeting.lessonId).title;
    for (const { id, character, meaning, reading, wordId } of meeting.kanji.cards) {
      const { term, reading: wordReading } = meeting.words.cards.find(word => word.id === wordId);
      assert.deepEqual((await lookup(second, character)).data.kanji, [{
        character, examples: [{ meaning, reading, term, wordReading, source: {
          lessonId: meeting.lessonId, lessonTitle, version: meeting.version, cardId: id,
        } }],
      }]);
    }
    const libraryWord = (await lookup(first, '　図書館　')).data;
    assert.ok(libraryWord.entries.some(entry => entry.term === '図書館' && entry.reading === 'としょかん'));
    assert.deepEqual(libraryWord.kanji.map(({ character, examples }) => [character, examples[0].reading]),
      [['図', 'と'], ['書', 'しょ'], ['館', 'かん']]);
    const specifiedHour = (await lookup(second, '四時')).data.kanji;
    assert.deepEqual(specifiedHour.map(({ character, examples }) => [character, examples[0].reading, examples[0].wordReading]),
      [['四', 'よ', 'よじ']]);
    assert.equal((await lookup(second, '四時間')).data.kanji, undefined);
    assert.equal((await lookup(second, '湖畔')).data.kanji, undefined);
    const front = (await lookup(second, '前')).data;
    assert.ok(front.entries.some(entry => entry.term === '前' && entry.reading === 'まえ'));
    assert.equal(front.kanji[0].examples[0].wordReading, 'まえ');

    for (const [q, expected] of [['あめ', [['雨', 1], ['飴', 0]]], ['はし', [['箸', 1], ['橋', 2], ['端', 0]]]]) {
      const { entries } = (await lookup(second, q)).data;
      assert.deepEqual(entries.map(entry => [entry.term, ...entry.accent.drops]), expected);
      for (const entry of entries) {
        assert.deepEqual(entry.accent.morae, [...q]);
        assert.equal(entry.source.title, 'UniDic CWJ 2025.12');
        assert.match(entry.source.position, /^lex\.csv, строка [1-9][0-9]+$/u);
        assert.equal(typeof entry.source.lexiconId, 'string');
        assert.equal(new URL(entry.source.url).hostname, 'clrd.ninjal.ac.jp');
      }
    }
    const bridge = (await lookup(second, 'мост')).data.entries[0];
    assert.equal(bridge.term, '橋');
    assert.equal(bridge.pronunciation.url, '/audio/phonetics-hashi-bridge.wav');
    assert.match(bridge.pronunciation.attributionUrl, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/u);
    const rainEntries = (await lookup(first, '雨')).data.entries;
    assert.deepEqual(rainEntries.map(entry => entry.source.kind), ['dictionary', 'anki']);
    assert.deepEqual(rainEntries[0].accent.drops, [1]);
    assert.equal(rainEntries[1].accent, undefined);
    assert.equal(rainEntries[1].pronunciation, undefined);

    const polite = (await lookup(second, '召し上がる')).data.entries[0];
    assert.deepEqual(polite.accent.drops, [0, 4]);
    const longVowel = (await lookup(second, '来週')).data.entries[0];
    assert.deepEqual(longVowel.accent.morae, ['ら', 'い', 'しゅ', 'ー']);

    const base = (await lookup(second, '会う')).data.entries[0];
    assert.deepEqual(base.accent.drops, [1]);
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
      assert.equal(result.accent, undefined);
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
        if (query === '東口') {
          assert.deepEqual(entry.accent.drops, [0]);
          assert.equal(entry.accent.source.lexiconId, '27195878980854272');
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

    const recoveryGlossary = JSON.parse(await readFile(join(root, 'knowledge', 'glossary-recovery.json'), 'utf8'));
    const recoveryCatalog = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-practice-basics.json'), 'utf8'));
    assert.equal(recoveryGlossary.entries.length, 8);
    for (const { term, reading, definitionJa, reference, form } of recoveryGlossary.entries) {
      const { blockId, version, position } = reference;
      const { example, title, topicId } = recoveryCatalog.blocks.find(block => block.id === blockId);
      for (const q of [term, reading, ...(form ? [form.text, form.reading] : [])]) {
        const { entries } = (await lookup(second, q)).data;
        const article = entries.find(entry => entry.term === term);
        assert.ok(article, q);
        assert.equal(article.definitionJa, definitionJa);
        assert.deepEqual(article.source, {
          kind: 'recovery-practice', blockId, level: topicId.slice(0, 2).toUpperCase(), title,
          version, position, example, canOpen: true,
        });
        assert.equal(article.matchedForm, form && [form.text, form.reading].includes(q) ? form.text : undefined);
        assert.match(article.verificationUrl, /^https:\/\/(?:kotobank\.jp|ind\.nihongodecarenavi\.jp)\//u);
      }
      const publicBlock = await (await fetch(second.url + '/api/recovery-practice?block=' + blockId)).json();
      assert.deepEqual(publicBlock.block.example, example);
      assert.equal(Object.hasOwn(publicBlock.block.exercise, 'answers'), false);
      assert.equal(Object.hasOwn(publicBlock.block.exercise, 'explanation'), false);
      const span = publicBlock.block.glossary.find(candidate => candidate.text === (form?.text ?? term));
      assert.equal(example.ja.slice(span.start, span.end), form?.text ?? term);
    }
    const { entries: postpone } = (await lookup(second, 'перенести событие')).data;
    assert.equal(postpone[0].term, '延期する');

    const comparisons = JSON.parse(await readFile(join(root, 'knowledge', 'glossary-relations.json'), 'utf8'));
    for (const [index, { id, title, note, members }] of comparisons.groups.entries()) {
      for (const { term, reading, source } of members) {
        const { entries } = (await lookup(second, term)).data;
        const article = entries.find(entry => entry.term === term && entry.reading === reading &&
          Object.entries(source).every(([key, value]) => entry.source[key] === value));
        assert.ok(article, term);
        const relation = article.relations.find(item => item.id === id);
        const targets = members.filter(member => member.term !== term || member.reading !== reading)
          .map(({ term, reading }) => ({ term, reading }));
        assert.deepEqual(relation, { id, title, note, targets,
          source: { title: 'Словарь NihongoAI', version: comparisons.version, position: '/groups/' + index } });
      }
    }
    for (const [query, id] of [
      ['会いましょう', 'meeting-and-arrangement'], ['お持ち帰り', 'eat-in-or-take-away'],
      ['承知しました', 'acknowledging-a-request'], ['中止します', 'reschedule-or-cancel'],
    ]) {
      const { entries } = (await lookup(second, query)).data;
      assert.equal(entries.find(entry => entry.matchedForm === query).relations[0].id, id);
    }
    const { entries: cancelled } = (await lookup(first, '中止する')).data;
    assert.deepEqual(cancelled.map(entry => entry.source.kind), ['glossary-comparison', 'anki']);
    assert.equal(cancelled[1].relations, undefined);
    assert.deepEqual(cancelled[0].source.example, comparisons.articles[0].example);
    const practice = recoveryCatalog.blocks.find(block => block.id === 'practice-n4-reschedule');
    assert.notEqual(cancelled[0].source.example.ja, practice.exercise.ja);
    assert.equal((await lookup(second, '飴')).data.entries[0].relations, undefined);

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
    const secondHistory = await (await fetch(second.url + '/api/progress/export')).json();
    assert.deepEqual(secondHistory.recoveryPractice?.attempts ?? [], []);
  } finally {
    await Promise.all([first?.stop(), second?.stop()]);
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
