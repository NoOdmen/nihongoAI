import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { phraseWithOptionalPunctuation } from '../lib/answer-format.mjs';
import { recoveryScreen } from '../lib/recovery-bank.mjs';
import { gradeRecoveryPractice, publicRecoveryPractice } from '../lib/recovery-practice.mjs';
import { gradeSpeaking, speakingKey, verifySpeakingExercise } from '../lib/recovery-speaking.mjs';

const knowledge = new URL('../knowledge/', import.meta.url);
const prefix = 'recovery-n4-minna-17-';
const skills = ['grammar', 'reading', 'writing', 'listening', 'speaking'];
const read = file => JSON.parse(readFileSync(new URL(file, knowledge), 'utf8').replace(/^\uFEFF/u, ''));
const lessonFile = kind => prefix + kind + '.json';
const banks = new Map(skills.map(skill => [skill, read(lessonFile(skill))]));
const byId = skill => new Map(banks.get(skill).questions.map(question => [question.id, question]));
const transfer = read(lessonFile('transfer')).units[0].exercise;
const request = /ないでください/u;
const obligation = /なければなりません/u;
const optional = /なくてもいいです/u;
const prohibition = /[てで]はいけません/u;

function correctChoice(question, accepted, ...rejected) {
  assert.ok(question, accepted);
  assert.ok(question.options.includes(accepted), question.id);
  assert.equal(gradeRecoveryPractice(question, accepted), 'correct', question.id);
  for (const distractor of rejected) {
    assert.ok(question.options.includes(distractor), `${question.id} · ${distractor}`);
    assert.equal(gradeRecoveryPractice(question, distractor), 'incorrect', question.id);
  }
}

function meaningChoice(question, accepted, ...rejected) {
  const [key, ...distractors] = [accepted, ...rejected].map(meaning => {
    const options = question.options.filter(option => meaning.test(option));
    assert.equal(options.length, 1, `${question.id} · ${meaning}`);
    return options[0];
  });
  correctChoice(question, key, ...distractors);
}

test('Minna I/2 17 различает просьбу, обязанность, отсутствие обязанности и крайний срок', () => {
  const grammar = byId('grammar');
  correctChoice(grammar.get(prefix + 'grammar-01'), '運ばないでください',
    '運んでください', '運ばなくてもいいです', '運ばなければなりません');
  correctChoice(grammar.get(prefix + 'grammar-02'), '用意しなければなりません',
    '用意しなくてもいいです', '用意しないでください');
  correctChoice(grammar.get(prefix + 'grammar-03'), '借りなくてもいいです',
    '借りてはいけません', '借りなければなりません');
  correctChoice(grammar.get(prefix + 'grammar-04'), 'までに', 'まで', 'から');
});

test('В записке и аудио ответ сохраняет статус действия и верный крайний срок', () => {
  const reading = byId('reading');
  const rehearsal = reading.get(prefix + 'reading-02');
  assert.match(rehearsal.ja, /午後六時に始まります/u);
  assert.match(rehearsal.ja, /午後五時四十五分までに、?二階の部屋に来なければなりません/u);
  meaningChoice(rehearsal, /17:45.*втором этаже/iu, /18:00.*втором этаже/iu);
  const concert = reading.get(prefix + 'reading-03');
  assert.match(concert.ja, /楽譜[はを]用意しなくてもいいです/u);
  assert.match(concert.ja, /受付でチケット[はを]見せなければなりません/u);
  meaningChoice(concert, /ноты можно не готовить.*билет нужно показать/iu,
    /ноты запрещено.*билет нужно показать/iu, /ноты можно не готовить.*билет можно не показывать/iu);
  const library = reading.get(prefix + 'reading-04');
  assert.match(library.ja, /紙は返さなくてもいいです/u);
  assert.match(library.ja, /本は土曜日までに返してください/u);
  meaningChoice(library, /книгу.*не позднее субботы.*листок.*необязательно/iu,
    /книгу.*именно в субботу.*листок.*необязательно/iu);

  const listening = byId('listening');
  const lockers = listening.get('listen-minna-17-03');
  assert.match(lockers.audio.transcript, /赤いロッカーは使わなくてもいいです/u);
  assert.match(lockers.audio.transcript, /青いロッカーは使ってはいけません/u);
  meaningChoice(lockers, /красным можно не пользоваться.*синим пользоваться нельзя/iu,
    /красным пользоваться нельзя.*синим можно не пользоваться/iu, /обоими можно не пользоваться/iu);
  const bus = listening.get('listen-minna-17-04');
  assert.match(bus.audio.transcript, /九時までここで待ちます/u);
  assert.match(bus.audio.transcript, /八時半までに切符を買わなければなりません/u);
  meaningChoice(bus, /не позднее половины девятого/iu, /не позднее девяти/iu, /ровно в половине девятого/iu);
});

test('Письмо отправляет подмену смысла на сверку и принимает полный самостоятельный ответ', () => {
  const writing = byId('writing');
  const cases = [
    ['01', 'まだプリンターの電源を切らないでください。', [
      'まだプリンターの電源を切ってください。', 'プリンターの電源を切らなくてもいいです。',
    ]],
    ['02', '注文書は金曜日までに確認しなければなりません。', [
      '注文書は金曜日まで確認しなければなりません。', '注文書は木曜日までに確認しなければなりません。',
      '注文書は金曜日までに確認しなくてもいいです。',
    ]],
    ['03', 'この申込書はコピーしなくてもいいです。', [
      'この申込書はコピーしてはいけません。', 'この申込書はコピーしなければなりません。',
    ]],
    ['04', 'この書類を家に持って帰ってはいけません。日付を書かなくてもいいです。', [
      'この書類を家に持って帰らなくてもいいです。日付を書いてはいけません。',
      'この書類を家に持って帰ってはいけません。',
      '日付を書かなくてもいいです。この書類を家に持って帰ってはいけません。',
    ]],
  ];
  for (const [suffix, accepted, rejected] of cases) {
    const question = writing.get(prefix + 'writing-' + suffix);
    assert.equal(question.ja, '', question.id);
    assert.equal(question.reviewUnlisted, true, question.id);
    assert.equal(gradeRecoveryPractice(question, accepted), 'correct', question.id);
    for (const response of rejected) assert.equal(gradeRecoveryPractice(question, response), 'review', response);
  }
  for (const block of banks.get('writing').blocks) {
    const { exercise } = publicRecoveryPractice(block);
    assert.equal(exercise.ja, '');
    assert.equal(Object.hasOwn(exercise, 'answers'), false);
    assert.equal(Object.hasOwn(exercise, 'explanation'), false);
  }
});

test('Письменный перенос требует четыре правила в заданном порядке', () => {
  assert.equal(transfer.reviewUnlisted, true);
  assert.equal(transfer.multiline, true);
  assert.equal(transfer.ja, '');
  for (const answer of transfer.answers) {
    const sentences = answer.split('。').filter(Boolean);
    assert.equal(sentences.length, 4, answer);
    assert.match(sentences[0], /オーブン.*(?:つけ|入れ)ないでください/u);
    assert.match(sentences[1], /(?:(?:午前|朝の)(?:十|10)時|ごぜんじゅうじ)までに(?:野菜|やさい)を(?:洗|あら)わなければなりません/u);
    assert.match(sentences[2], /レシピ[はを](?:印刷|いんさつ)しなくてもいいです/u);
    assert.match(sentences[3], /(?:調理台|ちょうりだい).*[置お]いてはいけません/u);
    assert.equal(gradeRecoveryPractice(transfer, answer), 'correct', answer);
  }
  const first = 'まだオーブンをつけないでください';
  const second = '午前十時までに野菜を洗わなければなりません';
  const third = 'レシピは印刷しなくてもいいです';
  const fourth = '調理台にかばんを置いてはいけません';
  const sentences = [first, second, third, fourth];
  for (const mixed of [
    sentences,
    [first, second.replace('十時', '10時'), third, fourth],
    ['今はオーブンをつけないでください', '午前10時までに野菜を洗わなければなりません',
      'レシピはいんさつしなくてもいいです', '調理台の上にかばんを置いてはいけません'],
    ['今はオーブンをつけないでください', 'ごぜんじゅうじまでにやさいをあらわなければなりません',
      'レシピを印刷しなくてもいいです', fourth],
  ]) assert.equal(gradeRecoveryPractice(transfer, mixed.join('。')), 'correct', mixed.join('。'));
  for (const [index] of sentences.entries()) {
    const incomplete = sentences.filter((_, position) => position !== index).join('。');
    assert.equal(gradeRecoveryPractice(transfer, incomplete), 'review', incomplete);
  }
  for (const wrong of [
    ['まだオーブンをつけてください', second, third, fourth],
    [first, second.replace('までに', 'まで'), third, fourth],
    [first, second.replace('午前十時', '午前十一時'), third, fourth],
    [first, second.replace('なければなりません', 'なくてもいいです'), third, fourth],
    [first, second, 'レシピを印刷してはいけません', fourth],
    [first, second, third, '調理台にかばんを置かなくてもいいです'],
    [first, second, fourth, third],
  ]) assert.equal(gradeRecoveryPractice(transfer, wrong.join('。')), 'review', wrong.join('。'));
});

test('Устные рубрики различают другой срок, противоположное правило и новый вариант', () => {
  const speaking = banks.get('speaking');
  const items = [...speaking.questions, ...speaking.blocks.map(block => block.exercise)];
  for (const question of items) {
    verifySpeakingExercise(question);
    for (const answer of question.answers) assert.equal(gradeSpeaking(question, answer), true, question.id);
    for (const wrong of question.missed) assert.equal(gradeSpeaking(question, wrong), false, question.id);
  }
  const deadline = byId('speaking').get('speak-minna-17-theater-deadline');
  assert.equal(gradeSpeaking(deadline, '午後六時までに劇場に着かなければなりません。'), true);
  assert.equal(gradeSpeaking(deadline, '六時までに劇場に着かなければなりません。'), null);
  assert.equal(gradeSpeaking(speaking.blocks[0].exercise, '風船を二時までにふくらませなければなりません。紙皿は並べなくてもいいです'), null);
  assert.equal(gradeSpeaking(deadline, '午後六時まで劇場にいなければなりません。'), false);
  assert.equal(gradeSpeaking(deadline, '午後七時までに劇場に着かなければなりません。'), false);
  assert.equal(gradeSpeaking(deadline, '沖縄には海があります。'), null);
});

const exercisesIn = ({ questions = [], blocks = [], units = [] }) =>
  [...questions, ...blocks.map(item => item.exercise), ...units.map(item => item.exercise)]
    .filter(item => typeof item?.prompt === 'string' && typeof item.ja === 'string');
const stimulus = item => speakingKey(item.audio?.transcript ?? item.ja);

test('Экраны, японские условия и полные самостоятельные ответы урока свежие', () => {
  const existing = readdirSync(knowledge).filter(file => /^recovery.*\.json$/u.test(file) && !file.startsWith(prefix))
    .flatMap(file => exercisesIn(read(file)));
  const ids = new Set(existing.map(item => item.id));
  const screens = new Set(existing.map(recoveryScreen));
  const stimuli = new Set(existing.map(stimulus).filter(Boolean));
  const sentenceKeys = new Set(existing.filter(item => item.kind === 'input' && !item.ja)
    .flatMap(item => item.answers ?? []).map(phraseWithOptionalPunctuation));
  const lesson = [...[...banks.values()].flatMap(exercisesIn), transfer];
  const teachingPhrases = read('lesson-readings-17-reading.json').phrases.map(speakingKey);
  for (const item of lesson) {
    assert.ok(!ids.has(item.id), item.id);
    ids.add(item.id);
    const screen = recoveryScreen(item);
    assert.ok(!screens.has(screen), item.id);
    screens.add(screen);
    const japanese = stimulus(item);
    if (japanese) {
      assert.ok(!stimuli.has(japanese), `${item.id} · ${japanese}`);
      assert.ok(teachingPhrases.every(phrase => !japanese.includes(phrase)), `${item.id} · ${japanese}`);
      stimuli.add(japanese);
    }
    if (item.kind === 'input' && !item.ja) {
      for (const key of new Set(item.answers.map(phraseWithOptionalPunctuation))) {
        assert.ok(!sentenceKeys.has(key), `${item.id} · ${key}`);
        assert.ok(!phraseWithOptionalPunctuation(item.prompt).includes(key), item.id);
        sentenceKeys.add(key);
      }
    }
  }
});

test('Карточки дают чтения в контексте и явно показывают разницу между выбором и запретом', () => {
  const { cards } = read('minna-17-words.json');
  const kana = /^[ぁ-ゖー]+$/u;
  for (const { term, reading, form, example } of cards) {
    assert.match(reading, kana, term);
    assert.ok(example.text.includes(form ?? term.replace(/ます$/u, '')), term);
    assert.equal(example.words.map(([text]) => text).join(''), example.text);
    for (const [surface, sound] of example.words) {
      if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(surface)) assert.match(sound, kana, surface);
      else assert.equal(sound, '', surface);
    }
  }
  const examples = cards.map(({ example }) => example.text);
  for (const model of [request, obligation, optional, prohibition, /までに/u]) {
    assert.ok(examples.some(line => model.test(line)), String(model));
  }
  const card = term => cards.find(item => item.term === term).example;
  assert.ok(card('積みます').words.some(([text, sound]) => text === '四時' && sound === 'よじ'));
  assert.ok(card('返品します').words.some(([text, sound]) => text === '十日' && sound === 'とおか'));
  const leaves = card('取ります').words;
  const leaf = leaves.findIndex(([text]) => text === '葉');
  assert.deepEqual(leaves.slice(leaf, leaf + 2), [['葉', 'は'], ['は', 'わ']]);
  const bags = card('受け取ります');
  assert.match(bags.text, /袋は受け取らなくてもいいです(?:が、|。)買い物かごを.*持ち出してはいけません/u);
  assert.ok(bags.words.some(([text, sound]) => text === 'へ' && sound === 'え'));
});

test('Ключи озвучки полного пояснения совпадают с фразами, которые выделяет интерфейс', () => {
  const { phrases, lines } = read('lesson-readings-17-reading.json');
  const { example, explanation } = banks.get('reading').blocks.find(block => block.id === 'practice-n4-minna-17-reading');
  const sentences = [...explanation.matchAll(/「([^」]+)。」/gu)].map(match => match[1]);
  for (const model of [request, obligation, optional]) assert.ok(sentences.some(line => model.test(line)), String(model));
  assert.deepEqual(phrases, sentences);
  const annotated = new Map(lines.map(({ text, words }) => [text, words.map(([surface]) => surface).join('')]));
  for (const text of [example.ja, ...sentences]) assert.equal(annotated.get(text), text);
});
