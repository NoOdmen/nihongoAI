import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { lessonSpeechPlan, loadLessonSound } from '../lib/lesson-pronunciation.mjs';

const root = resolve(import.meta.dirname, '..');
const dir = join(root, 'knowledge');
const context = loadLearningContent(root);
const { help } = context;
const { course, lessonRoutes, recoveryPractice, lessonSound, sourceRegistry, glossaryAudio } = context;
const js = name => readFileSync(join(root, 'public', name + '.js'), 'utf8');
const moduleUrl = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const index = moduleUrl(js('lesson-pronunciation') + lessonSound.binding);
const { lessonClip, lessonLine, lessonWords } = await import(index);
const lessonCards = [...lessonWords.values()].flat();
const { lessonText } = await import(moduleUrl(js('lesson-sound').replace('./lesson-pronunciation.js', index)));

function controls(html) {
  const rows = [...html.matchAll(/data-lesson-audio="([^"]+)" data-lesson-text="([^"]+)" data-lesson-reading="([^"]*)"/gu)];
  for (const [, kind, text, reading] of rows) {
    const clip = lessonClip(text, reading, kind);
    assert.ok(clip?.url.startsWith('/audio/'), text + ' ' + reading);
    const file = clip.url.slice(7);
    assert.ok(lessonSound.assets.has(file) || glossaryAudio.assets.has(file), file);
  }
  return rows;
}

test('В каждом учебном примере доступны все слова и целые предложения без потери меток собеседников', () => {
  const examples = [
    ...course.lessons.flatMap(lesson => lesson.examples.map(example => example.ja)),
    ...Array.from(recoveryPractice.blocks.values(), block => block.example.ja),
    ...lessonCards.map(card => card.example), ...Object.values(help).map(item => item.example),
  ];
  for (const route of lessonRoutes.values()) {
    for (const card of [...route.words.cards, route.grammar]) examples.push(card.example.map(t => t.text).join(''));
  }
  for (const text of examples) {
    const buttons = controls(lessonText(text));
    const words = buttons.filter(row => row[1] === 'word').map(row => row.slice(2));
    assert.deepEqual(words, lessonLine(text).filter(([, reading]) => reading), text);
    const sentences = buttons.filter(row => row[1] === 'sentence').map(row => row[2]);
    assert.deepEqual(sentences, text.split(/\n|(?<=[。！？])/u).filter(Boolean), text);
  }
});

test('В смешанном объяснении остаются без собственной записи только несамостоятельные знаки каны', () => {
  const notes = [
    ...course.lessons.map(lesson => lesson.goal),
    ...Array.from(recoveryPractice.blocks.values(), block => [block.title, block.topicTitle]).flat(),
    ...course.lessons.flatMap(lesson => lesson.points.flatMap(point => [point.pattern, point.explanation])),
    ...Array.from(recoveryPractice.blocks.values(), block => block.guidedInputExplanation ?? block.explanation),
    ...Array.from(lessonRoutes.values(), route => route.grammar.explanation),
    ...Object.values(help).map(item => item.text),
  ];
  for (const note of notes) {
    const html = lessonText(note, { sentence: false });
    controls(html);
    const plain = html.replace(/<span class="lesson-sound-token".*?data-lesson-status="" aria-hidden="true"><\/span><\/span><\/span><\/span>/gsu, '')
      .replace(/<[^>]*>/gu, '').replace(/[っゅゃょャュョー]/gu, '');
    assert.doesNotMatch(plain, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u, note);
  }
});

test('В русском объяснении вопросы и цитаты сохраняют чтения и запись целой фразы', () => {
  for (const phrase of ['今日、ひま？', '今日はどう？', '今度は土曜日でしょう？', '今日は休みでしょう？',
    '「返却口」は「へんきゃくぐち」と読みます', '「返却口」は、本を返す場所という意味です',
    '朝はどう？', '次の港へ行きますか。', '今日はちょっと。', 'ミホさんは「鈴を使いません」と言いました。']) {
    const buttons = controls(lessonText('Пример «' + phrase + '»', { sentence: false }));
    assert.deepEqual(buttons.filter(row => row[1] === 'sentence').map(row => row[2]), [phrase]);
    assert.deepEqual(buttons.filter(row => row[1] === 'word').map(row => row.slice(2)),
      lessonLine(phrase).filter(([, reading]) => reading));
  }
  assert.deepEqual(controls(lessonText('Вопрос «今日、ひま»', { sentence: false }))
    .filter(row => row[1] === 'sentence'), []);
  const sign = '「返却口」は「へんきゃくぐち」と読みます';
  const mixed = controls(lessonText(sign + '. Затем ' + sign.replace('返却口', '出口') + '.', { sentence: false }));
  assert.deepEqual(mixed.filter(row => row[1] === 'sentence' && row[2].startsWith('「')).map(row => row[2]), [sign]);
  const quote = 'ミホさんは「鈴を使いません」と言いました。';
  const changed = quote.replace('使いません', '使います');
  const paired = controls(lessonText(quote + ' ' + changed + ' Затем 今日、ひま？', { sentence: false }));
  assert.deepEqual(paired.filter(row => row[1] === 'sentence').map(row => row[2]), [quote, '今日、ひま？']);
});

test('Чтение знака берётся из слова, без заимствований из другой карточки', () => {
  const terms = lessonCards.flatMap(card => [[card.term, card.reading], ...card.kanji.map(k => [k.character, k.reading])]);
  for (const route of lessonRoutes.values()) {
    for (const card of route.words.cards) terms.push([card.term, card.reading]);
    for (const card of route.kanji.cards) terms.push([card.character, card.reading]);
  }
  for (const [text, reading] of terms) {
    const buttons = controls(lessonText(text, { reading, sentence: false }));
    assert.deepEqual(buttons.map(row => row.slice(1)), [['word', text, reading]]);
  }
  assert.deepEqual(new Set(terms.filter(([text]) => text === '図').map(row => row[1])), new Set(['と', 'ず']));
  assert.notEqual(lessonClip('図', 'と', 'kanji').url, lessonClip('図', 'ず', 'kanji').url);
  assert.equal(lessonClip('いつ港へ行きますか。', '', 'sentence').synthesis, 'いつみなとへ行きますか。');
  assert.equal(lessonClip('ヨリさんは日本人です。', '', 'sentence').synthesis, 'ヨリさんはにほんじんです。');
  assert.equal(lessonClip('イヴォさんは先生です。', '', 'sentence').synthesis, 'いゔぉさんは先生です。');
  assert.equal(lessonClip('リンシーさんは中国人です。', '', 'sentence').synthesis, 'りんしーさんは中国人です。');
  assert.equal(lessonClip('働', 'はたら', 'kanji').synthesis, 'ハタラ');
  assert.equal(lessonClip('有名な山です。', '', 'sentence').synthesis, '有名なやまです。');
  assert.equal(lessonClip('年に三回映画を見ます。', '', 'sentence').synthesis, 'ねんに三回映画を見ます。');
  assert.equal(lessonClip('一日に四回水を飲みます', '', 'sentence').synthesis, '一日に四回、みずを飲みます');
  assert.equal(lessonClip('冊', 'さつ', 'kanji').synthesis, 'サツ');
  assert.equal(lessonClip('二冊', 'にさつ', 'word').synthesis, '二冊');
  assert.equal(lessonClip('大きい封筒です。', '', 'sentence').synthesis, '大きいふうとうです。');
  assert.equal(lessonClip('明日は十時十分に始まります。', '', 'sentence').synthesis, 'あしたは十時じゅっぷんに始まります。');
  assert.equal(lessonClip('この封筒は開けないでください。', '', 'sentence').synthesis, 'このふうとうは開けないでください。');
  assert.equal(lessonClip('使う', 'つかう', 'word').synthesis, '使う');
  assert.equal(lessonClip('鉢', 'はち', 'kanji').synthesis, '鉢');
  assert.equal(lessonClip('ハーブ', 'はーぶ', 'word').synthesis, 'ハーブ');
  assert.equal(lessonClip('私の趣味は魚の絵を描くことです', '', 'sentence').synthesis, '私の趣味は魚の絵をかくことです');
  assert.equal(lessonClip('これは先輩が描いた地図です', '', 'sentence').synthesis, 'これは先輩がかいた地図です');
  assert.equal(lessonClip('姉の趣味は川の近くで水鳥を観察することです。', '', 'sentence').synthesis,
    '姉の趣味は川の近くでみずどりを観察することです。');
  assert.equal(lessonLine('未公開の設問です。'), null);
  assert.doesNotMatch(lessonSound.binding, /"(?:answers?|correct|transcript|exercise|profileId|options|attemptContext)"\s*:/u);
});

test('Загрузка останавливается при смене прав или повреждении пакета озвучки', t => {
  const registry = structuredClone(sourceRegistry);
  registry.sources.find(row => row.id === 'nihongoai-wishes-words').editions[0].rights.redistribution = false;
  assert.throws(() => lessonSpeechPlan(dir, context, registry), /источник wishes-words/u);
  const temp = mkdtempSync(join(tmpdir(), 'nihongo-sound-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  writeFileSync(join(temp, 'lesson-recordings.bin'), Buffer.alloc(2500));
  assert.throws(() => loadLessonSound(dir, temp, sourceRegistry, context), /Повреждена запись/u);
});

test('Примеры в карточках и библиотеке не повторяют целые ответы, условия или реплики контроля уроков с колодами', () => {
  const normalize = text => text.normalize('NFKC').replace(/[\p{P}\s]/gu, '');
  const notes = JSON.parse(readFileSync(join(dir, 'library-grammar.json'), 'utf8')).notes;
  const visible = new Set([...notes.map(note => note.example.ja), ...lessonCards.map(card => card.example)]
    .flatMap(text => [text, ...text.split(/[。！？\n]/u)]).map(normalize).filter(Boolean));
  assert.equal(lessonWords.size, 50);
  for (const [topicId, cards] of lessonWords) {
    assert.equal(cards.length, topicId === 'n5-wishes-and-purpose' ? 12 : 15, topicId);
  }
  const checks = [
    ...[...context.recoveryBank.questions.values()].filter(item => lessonWords.has(item.topicId)),
    ...[...context.practices.values()].flatMap(({ bank }) => [...bank.values()])
      .filter(item => ['final', 'delayed'].includes(item.section)),
    ...Array.from(lessonWords.keys(), topic => context.recoveryTransfers.byTopic.get(topic).exercise),
  ];
  const reserved = checks.filter(item => item.id.startsWith('grammar-minna-'));
  assert.equal(new Set(reserved.map(item => item.id)).size, 12);
  assert.equal(checks.length - reserved.length, 2576);
  for (const item of checks) {
    for (const text of [item.ja, item.prompt, item.audio?.transcript, ...item.answers].filter(Boolean)) {
      for (const piece of [text, ...text.split(/[。！？\n]/u)]) {
        assert.ok(!visible.has(normalize(piece)), item.id + ' ' + piece);
      }
    }
  }
});
