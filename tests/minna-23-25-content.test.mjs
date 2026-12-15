import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { validateExercise } from '../lib/course.mjs';
import { recoveryScreen } from '../lib/recovery-bank.mjs';
import { recoveryView } from '../lib/recovery-flow.mjs';
import { gradeRecoveryPractice, publicRecoveryPractice } from '../lib/recovery-practice.mjs';
import { gradeSpeaking, speakingKey, verifySpeakingExercise } from '../lib/recovery-speaking.mjs';
import { publicRecoveryTransfer } from '../lib/recovery-transfer.mjs';

const knowledge = new URL('../knowledge/', import.meta.url);
const skills = ['grammar', 'reading', 'writing', 'listening', 'speaking'];
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const hiragana = /^[ぁ-ゖー]+$/u;
const particles = new Map([['は', 'わ'], ['を', 'お'], ['へ', 'え']]);
const read = file => JSON.parse(readFileSync(new URL(file + '.json', knowledge), 'utf8').replace(/^\uFEFF/u, ''));
const prefix = number => 'recovery-n4-minna-' + number + '-';
const stimulus = item => item.audio?.transcript ?? item.ja;

const lessons = [
  [23, 'n4-time-and-results'], [24, 'n4-favors-and-gifts'], [25, 'n4-conditional-plans'],
].map(([number, topicId]) => ({ number, topicId,
  catalogs: skills.map(skill => ({ skill, ...read(prefix(number) + skill),
    readings: read('lesson-readings-' + number + '-' + skill) })),
  transfer: read(prefix(number) + 'transfer'), cards: read('minna-' + number + '-words').cards,
}));

const lesson = number => lessons.find(lesson => lesson.number === number);
const catalog = (number, skill) => lesson(number).catalogs.find(catalog => catalog.skill === skill);
function question(number, skill, suffix) {
  const id = skill === 'listening' ? `listen-minna-${number}-${suffix}` : prefix(number) + skill + '-' + suffix;
  const result = catalog(number, skill).questions.find(item => item.id === id);
  assert.ok(result, id);
  return result;
}

function choice(item, expected, ...contrasts) {
  assert.ok(item.options.includes(expected), item.id + ' · ' + expected);
  assert.deepEqual(item.options.filter(option => gradeRecoveryPractice(item, option) === 'correct'), [expected], item.id);
  for (const contrast of contrasts) {
    assert.ok(item.options.includes(contrast), item.id + ' · ' + contrast);
    assert.equal(gradeRecoveryPractice(item, contrast), 'incorrect', item.id + ' · ' + contrast);
  }
}

function writing(item, expected, ...rejected) {
  assert.equal(gradeRecoveryPractice(item, expected), 'correct', item.id + ' · ' + expected);
  for (const value of rejected) {
    assert.equal(gradeRecoveryPractice(item, value), 'review', item.id + ' · ' + value);
  }
}

function assertReadings({ text, words }) {
  assert.equal(words.map(([surface]) => surface).join(''), text);
  for (const [surface, sound] of words) {
    assert.ok(surface, text);
    if (japanese.test(surface)) assert.match(sound, hiragana, text + ' · ' + surface);
    else assert.equal(sound, '', text);
    if (particles.has(surface)) assert.equal(sound, particles.get(surface), text);
  }
}

function assertPublic(view) {
  for (const field of ['answers', 'explanation', 'missed', 'transcript']) {
    assert.ok(!Object.hasOwn(view, field), view.id + ' · ' + field);
  }
  if (view.audio) assert.ok(!Object.hasOwn(view.audio, 'transcript'), view.id);
}

for (const { number, topicId, catalogs, transfer, cards } of lessons) {
  test(`I/2 ${number} · Открытая разметка и скрытые ключи`, () => {
    assert.equal(cards.length, 15);
    assert.equal(new Set(cards.map(card => card.term)).size, 15);
    assert.equal(transfer.units.length, 1);
    const [unit] = transfer.units;
    assert.equal(unit.topicId, topicId);
    assertPublic(publicRecoveryTransfer({ ...unit, version: transfer.version }).exercises[0]);

    for (const { skill, questions, blocks, readings } of catalogs) {
      assert.equal(questions.length, 4, skill);
      assert.equal(blocks.length, 1, skill);
      const [block] = blocks;
      assert.equal(block.topicId, topicId);
      assert.equal(block.skillId, skill);
      assertPublic(publicRecoveryPractice(block).exercise);

      const bank = { version: 'test-minna-' + number,
        questions: new Map(questions.map(item => [item.id, { ...item, level: 'N4' }])),
        topics: new Map([[topicId, { id: topicId, level: 'N4', title: topicId, skillIds: skills, prerequisites: [] }]]),
      };
      for (const item of questions) {
        assert.equal(item.topicId, topicId, item.id);
        assert.equal(item.skillId, skill, item.id);
        const saved = { step: 'question', skillId: skill, bankVersion: bank.version, exerciseId: item.id,
          targetTopicId: topicId, currentLevel: 'N4', startLevel: 'N4', attempts: [], targetLimit: 4 };
        assertPublic(recoveryView(bank, saved, skill, 'N4').question);
      }
      for (const item of [...questions, block.exercise]) {
        validateExercise(item);
        if (skill === 'speaking') {
          verifySpeakingExercise(item);
          for (const value of item.answers) assert.equal(gradeSpeaking(item, value), true, item.id);
          for (const value of item.missed) assert.equal(gradeSpeaking(item, value), false, item.id);
        } else if (skill === 'writing') {
          assert.equal(item.ja, '', item.id);
          assert.equal(item.reviewUnlisted, true, item.id);
          for (const value of item.answers) writing(item, value);
        } else {
          assert.equal(item.answers.length, 1, item.id);
          choice(item, item.answers[0]);
          if (skill === 'listening') {
            assert.equal(item.ja, '', item.id);
            assert.match(item.audio.transcript, japanese, item.id);
          }
        }
      }

      const texts = new Set(readings.lines.map(line => line.text));
      assert.equal(texts.size, readings.lines.length);
      assert.ok(texts.has(block.example.ja), block.example.ja);
      for (const line of readings.lines) {
        assertReadings(line);
        assert.ok(line.text === block.example.ja || block.explanation.includes(line.text), line.text);
      }
      for (const phrase of readings.phrases ?? []) {
        assert.ok(block.explanation.includes(phrase), phrase);
        assert.ok(readings.lines.some(line => line.text.split('／').includes(phrase)), phrase);
      }
    }
    for (const card of cards) {
      assert.match(card.reading, hiragana, card.term);
      assert.ok(card.example.text.includes(card.form ?? card.term), card.term);
      assertReadings(card.example);
      for (const { character, reading } of card.kanji) {
        assert.ok(card.term.includes(character), card.term);
        assert.match(reading, hiragana, card.term);
      }
    }
  });
}

test('I/2 23 · Временная граница и повторяющийся результат', () => {
  const { blocks: [block], readings } = catalog(23, 'reading');
  const example = readings.lines.find(line => line.text === block.example.ja);
  assert.ok(example.words.some(([text, sound]) => text === '着いた' && sound === 'ついた'));
  choice(question(23, 'grammar', '01'), '登る', '登った');
  choice(question(23, 'grammar', '02'), '着いた', '着く');
  choice(question(23, 'grammar', '03'), '回す', '回した', '回します');
  choice(question(23, 'reading', '01'), 'Снять до входа в ванную, надеть после выхода.',
    'Снять до входа в ванную, надеть перед выходом.', 'Снять после входа в ванную, надеть после выхода.');
  const pedal = question(23, 'listening', '03');
  assert.match(stimulus(pedal), /踏むと、ふたが開きます。足を上げると、ふたが閉まります/u);
  choice(pedal, 'Открывается, затем закрывается.', 'Сначала закрывается, потом открывается.');
  writing(question(23, 'writing', '01'), 'てをあらうとき、さきにゆびわをはずしてください。',
    '手を洗ったとき、先に指輪を外してください。', '手を洗うとき、指輪を外してください。');
  writing(question(23, 'writing', '03'), 'レバーをひくと、えさがでます。',
    'レバーを引いたとき、えさが出ました。', 'レバーを引くと、えさが出ません。');
});

test('I/2 24 · Даритель, помощник и получатель меняются независимо', () => {
  choice(question(24, 'grammar', '01'), 'あげました・くれました', 'くれました・あげました', 'あげました・もらいました');
  choice(question(24, 'grammar', '02'), 'もらいました', 'くれました', 'あげました');
  choice(question(24, 'grammar', '03'), 'くれました', 'もらいました', 'あげました');
  choice(question(24, 'grammar', '04'), 'あげました', 'くれました', 'もらいました');
  const helper = question(24, 'listening', '02');
  assert.match(stimulus(helper), /私はミツキさんに赤い旗を作ってもらいました/u);
  choice(helper, 'Мицуки для говорящего', 'Говорящий для Мицуки', 'Мицуки для себя');
  choice(question(24, 'reading', '04'), '私が持ちます。', '先生に持ってあげます。', '先生に持ってもらいます。');
  writing(question(24, 'writing', '03'), 'てんいんさんがははのにもつをくるままではこんでくれました',
    '店員さんが母の荷物を車まで運んでもらいました', '母が店員さんの荷物を車まで運んでくれました');
  const reverse = catalog(24, 'speaking').questions.find(item => item.id === 'speak-minna-24-sister-bottle');
  assert.match(reverse.prompt, /兄に水筒を洗ってもらいました/u);
  assert.equal(gradeSpeaking(reverse, 'いもうとのすいとうをあらってあげました'), true);
  assert.equal(gradeSpeaking(reverse, '妹に水筒を洗ってもらいました'), false);
  const [{ explanation, exercise }] = catalog(24, 'reading').blocks;
  for (const hint of ['父のラジオ', 'が直してくれました']) {
    if (exercise.ja.includes(hint)) assert.ok(!explanation.includes(hint), hint);
  }
});

test('I/2 25 · Запасное действие, уступка и разрешение', () => {
  choice(question(25, 'grammar', '01'), 'なくなると ／ なくなったら',
    'なくなっても ／ なくなったら', 'なくなると ／ なくなると');
  choice(question(25, 'grammar', '02'), '遠くても', '遠かったら');
  choice(question(25, 'grammar', '03'), 'なかったら', 'なくても', 'あったら');
  choice(question(25, 'grammar', '04'), 'でも', 'だったら');
  const permission = question(25, 'listening', '04');
  assert.match(stimulus(permission), /風が強くても、電車で海へ行きます。.*預けてもいいです/u);
  choice(permission, 'Поедут к морю на поезде. В помещении можно оставить сумку на хранение.',
    'Поездку отменят. В помещении можно оставить сумку на хранение.',
    'Поедут к морю на поезде. Оставлять сумку на хранение запрещено.');
  writing(question(25, 'writing', '02'), 'ぶんしょうがながくても、さいごまでよみます',
    '文章が長かったら、最後まで読みます', '文章が長くても、最後まで読みません');
  const [{ exercise }] = catalog(25, 'speaking').blocks;
  assert.equal(gradeSpeaking(exercise, 'こむぎこがなかったら、ごはんをたきます'), true);
  assert.notEqual(gradeSpeaking(exercise, 'こむぎこがなかったら、ごはんをたります'), true);
  assert.equal(gradeSpeaking(exercise, '小麦粉がなかったら、ごはんを炊きません'), false);
});

const clauses = value => value.split('。').filter(Boolean);
const transferCases = [
  { number: 23, clauses: [/(?:入る|はいる)とき.*(?:先に|さきに|まず).*ください$/u,
    /(?:終わった|おわった)とき.*(?:入れて|いれて)ください$/u, /(?:置く|おく)と.*(?:動き|うごき)ます$/u],
    alternate: value => value.replace('入るとき', '入るときは'),
    changes: [[0, '入るとき', '入ったとき'], [0, '先に', ''], [1, '終わったとき', '終わるとき'],
      [2, '置くと', '置いたとき'], [2, '動きます', '動きません']] },
  { number: 24, clauses: [/^ハヤセさんが(?:私の)?(?:妹|いもうと)にかごをくれました$/u,
    /^(?:私|わたし)はチカさんに(?:看板|かんばん)を(?:立て|たて)てもらいました$/u,
    /^チカさんが(?:(?:私|わたし)の)?(?:看板|かんばん)を(?:立て|たて)てくれました$/u,
    /(?:弟|おとうと)の(?:箱|はこ)を(?:閉め|しめ|閉じ)てあげました$/u],
    alternate: value => value.replace('看板を立ててもらいました', 'かんばんを立ててもらいました'),
    changes: [[0, '妹に', '兄に'], [1, 'チカさんに', 'ハヤセさんに'], [1, '立ててもらいました', '立ててあげました'],
      [2, '立ててくれました', '買ってくれました'], [2, 'てくれました', 'てもらいました'],
      [3, 'あげました', 'もらいました']] },
  { number: 25, clauses: [/(?:開かなかったら|あかなかったら).*(?:待ち|まち)ません$/u,
    /ホールで(?:本|ほん)を(?:交換します|こうかんします)$/u,
    /(?:開かなくても|あかなくても).*(?:十時|10時|じゅうじ)に(?:始め|はじめ)ます$/u],
    alternate: value => value.replace('十時', '10時'),
    changes: [[0, '開かなかったら', '開いたら'], [0, '待ちません', '待ちます'],
      [1, '本を交換します', '本を借ります'], [2, '開かなくても', '開かなかったら'], [2, '十時', '十一時']] },
];

for (const { number, clauses: models, alternate, changes } of transferCases) {
  test(`I/2 ${number} · Перенос различает все части, допускает варианты записи`, () => {
    const [{ exercise }] = lesson(number).transfer.units;
    assert.equal(exercise.multiline, true);
    assert.equal(exercise.reviewUnlisted, true);
    validateExercise(exercise);
    for (const answer of exercise.answers) {
      const parts = clauses(answer);
      assert.equal(parts.length, models.length, answer);
      for (const [index, model] of models.entries()) assert.match(parts[index], model, answer);
    }
    const canonical = exercise.answers[0];
    const parts = clauses(canonical);
    const equivalent = alternate(canonical);
    assert.notEqual(equivalent, canonical);
    const substitutions = changes.map(([index, from, to]) => {
      assert.ok(parts[index].includes(from), exercise.id + ' · ' + from);
      return parts.map((part, position) => position === index ? part.replace(from, to) : part).join('。');
    });
    const incomplete = parts.map((_, omitted) => parts.filter((__, index) => index !== omitted).join('。'));
    writing(exercise, equivalent, ...substitutions, ...incomplete, [parts[1], parts[0], ...parts.slice(2)].join('。'));
  });
}

const sentences = value => value.split(/[。！？\n]+/u).filter(text => japanese.test(text))
  .map(text => speakingKey(text.replace(/^\s*[ABＡＢ][：:]\s*/u, ''))).filter(text => text.length >= 12);
const exercises = ({ questions = [], blocks = [], units = [] }) =>
  [...questions, ...blocks.map(block => block.exercise), ...units.map(unit => unit.exercise)]
    .filter(item => typeof item?.ja === 'string' && typeof item.prompt === 'string');

test('I/2 23–25 · Диагностика и перенос используют новые ситуации', () => {
  const previous = readdirSync(knowledge).filter(name => /^recovery.*\.json$/u.test(name) &&
    !/^recovery-n4-minna-(?:2[3-9]|[3-9]\d)-/u.test(name)).map(name => read(name.slice(0, -5)));
  const earlierItems = previous.flatMap(exercises);
  const ids = new Set(earlierItems.map(item => item.id));
  const screens = new Set(earlierItems.map(recoveryScreen));
  const shown = lessons.flatMap(({ cards, catalogs }) => [
    ...cards.map(card => card.example.text), ...catalogs.flatMap(data => data.readings.lines.map(line => line.text)),
  ]).flatMap(sentences);
  const seen = new Set([
    ...earlierItems.flatMap(item => [stimulus(item), ...(item.answers ?? [])]),
    ...previous.flatMap(data => (data.blocks ?? []).map(block => block.example?.ja).filter(Boolean)),
  ].flatMap(sentences));

  const newPrompts = lessons.flatMap(({ catalogs, transfer }) => [...catalogs, transfer].flatMap(exercises));
  for (const item of newPrompts) {
    assert.ok(!ids.has(item.id), item.id);
    ids.add(item.id);
    const screen = recoveryScreen(item);
    assert.ok(!screens.has(screen), item.id);
    screens.add(screen);
    const premise = speakingKey(item.prompt + stimulus(item));
    if (item.kind === 'input') {
      for (const answer of item.answers) assert.ok(!premise.includes(speakingKey(answer)), item.id + ' · ' + answer);
    }
    const phrases = new Set([stimulus(item), ...item.answers].flatMap(sentences));
    for (const phrase of phrases) {
      assert.ok(!shown.some(line => line.includes(phrase)), item.id + ' · открытая строка ' + phrase);
      assert.ok(!seen.has(phrase), item.id + ' · прежняя строка ' + phrase);
    }
    for (const phrase of phrases) seen.add(phrase);
  }
});
