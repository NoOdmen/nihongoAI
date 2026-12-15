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
const prefix = number => 'recovery-n4-minna-' + number + '-';
const read = file => JSON.parse(readFileSync(new URL(file + '.json', knowledge), 'utf8').replace(/^\uFEFF/u, ''));
const stimulus = item => item.audio?.transcript ?? item.ja;

const lessons = [
  [26, 'n4-explanations-and-help'],
  [27, 'n4-potential-and-perception'],
  [28, 'n4-habits-and-reasons'],
].map(([number, topicId]) => ({
  number, topicId, catalogs: skills.map(skill => ({ skill, ...read(prefix(number) + skill),
    readings: read('lesson-readings-' + number + '-' + skill) })),
  transfer: read(prefix(number) + 'transfer'), cards: read('minna-' + number + '-words').cards,
}));
const lesson = number => lessons.find(lesson => lesson.number === number);
const catalog = (number, skill) => lesson(number).catalogs.find(catalog => catalog.skill === skill);

function question(number, skill, suffix) {
  const id = (skill === 'speaking' ? 'speak-minna-' + number + '-' :
    skill === 'listening' ? 'listen-minna-' + number + '-' : prefix(number) + skill + '-') + suffix;
  const item = catalog(number, skill).questions.find(item => item.id === id);
  assert.ok(item, id);
  return item;
}

function choice(item, expected, ...contrasts) {
  assert.deepEqual(item.options.filter(option => gradeRecoveryPractice(item, option) === 'correct'), [expected], item.id);
  for (const contrast of contrasts) {
    assert.ok(item.options.includes(contrast), item.id + ' · ' + contrast);
    assert.equal(gradeRecoveryPractice(item, contrast), 'incorrect', item.id + ' · ' + contrast);
  }
}

function writing(item, expected, ...contrasts) {
  assert.equal(gradeRecoveryPractice(item, expected), 'correct', item.id + ' · ' + expected);
  for (const contrast of contrasts) {
    assert.equal(gradeRecoveryPractice(item, contrast), 'review', item.id + ' · ' + contrast);
  }
}

function speaking(item, expected, ...contrasts) {
  assert.equal(gradeSpeaking(item, expected), true, item.id + ' · ' + expected);
  for (const contrast of contrasts) assert.equal(gradeSpeaking(item, contrast), false, item.id + ' · ' + contrast);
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

function contextualReading(number, skill, surface, sound) {
  const lines = catalog(number, skill).readings.lines;
  assert.ok(lines.some(line => line.words.some(([word, reading]) => word === surface && reading === sound)),
    surface + ' · ' + sound);
}

function assertPublic(view, item) {
  assert.ok(view, item.id);
  for (const field of ['answers', 'expected', 'explanation', 'missed', 'transcript']) {
    assert.ok(!Object.hasOwn(view, field), item.id + ' · ' + field);
  }
  if (item.audio) {
    assert.equal(view.audio?.url, '/audio/' + item.audio.file, item.id);
    for (const field of ['transcript', 'sha256', 'file']) assert.ok(!Object.hasOwn(view.audio, field), item.id + ' · ' + field);
  }
}

const withAudioUrl = item => item.audio ? { ...item, audio: { ...item.audio, url: '/audio/' + item.audio.file } } : item;

for (const { number, topicId, catalogs, transfer, cards } of lessons) {
  test('II/2 ' + number + ' · Пять отдельных навыков, чтения и закрытые ключи', () => {
    assert.equal(transfer.units.length, 1);
    const [unit] = transfer.units;
    assert.equal(unit.topicId, topicId);
    assert.equal(unit.exercise.ja, '');
    assertPublic(publicRecoveryTransfer({ ...unit, version: transfer.version }).exercises[0], unit.exercise);

    for (const { skill, questions, blocks, readings } of catalogs) {
      assert.equal(questions.length, 4, skill);
      assert.equal(blocks.length, 1, skill);
      const [block] = blocks;
      assert.equal(block.topicId, topicId);
      assert.equal(block.skillId, skill);
      assertPublic(publicRecoveryPractice({ ...block, exercise: withAudioUrl(block.exercise) }).exercise, block.exercise);

      const bank = {
        version: 'recovery-v39',
        questions: new Map(questions.map(item => [item.id, { ...withAudioUrl(item), level: 'N4' }])),
        topics: new Map([[topicId, { id: topicId, level: 'N4', title: topicId, skillIds: skills, prerequisites: [] }]]),
      };
      for (const item of questions) {
        assert.equal(item.topicId, topicId, item.id);
        assert.equal(item.skillId, skill, item.id);
        const saved = { step: 'question', skillId: skill, bankVersion: bank.version, exerciseId: item.id,
          targetTopicId: topicId, currentLevel: 'N4', startLevel: 'N4', attempts: [], targetLimit: 4 };
        assertPublic(recoveryView(bank, saved, skill, 'N4').question, item);
      }

      for (const item of [...questions, block.exercise]) {
        validateExercise(item);
        if (skill === 'speaking') {
          verifySpeakingExercise(item);
          for (const answer of item.answers) assert.equal(gradeSpeaking(item, answer), true, item.id);
          for (const counterexample of item.missed) assert.equal(gradeSpeaking(item, counterexample), false, item.id);
        } else if (skill === 'writing') {
          assert.equal(item.ja, '', item.id);
          assert.equal(item.reviewUnlisted, true, item.id);
          for (const answer of item.answers) writing(item, answer);
        } else {
          assert.equal(item.answers.length, 1, item.id);
          choice(item, item.answers[0]);
          if (skill === 'listening') {
            assert.equal(item.ja, '', item.id);
            assert.equal(item.audio.file, 'recovery-' + item.id + '.mp3');
            assert.match(item.audio.transcript, japanese, item.id);
            assert.match(item.audio.sha256, /^[a-f0-9]{64}$/u, item.id);
            assert.ok(Number.isInteger(item.audio.durationMs) && item.audio.durationMs > 0, item.id);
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

    assert.equal(cards.length, 15);
    assert.equal(new Set(cards.map(card => card.term)).size, 15);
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

test('II/2 26 · Пояснение, просьба и уточнение', () => {
  contextualReading(26, 'grammar', '試験', 'しけん');
  contextualReading(26, 'reading', '工事中', 'こうじちゅう');
  choice(question(26, 'grammar', '01'), 'なんです', 'んです', 'だんです');
  choice(question(26, 'grammar', '02'), 'んです', 'なんです');
  choice(question(26, 'grammar', '03'), '呼んでいただけませんか', '呼んでもいいですか', '呼びに行くんですか');
  choice(question(26, 'reading', '02'), 'Говорящий пришёл рано, потому что сегодня сам дежурит.',
    'Дежурный попросил прийти рано.');
  choice(question(26, 'reading', '04'), 'Ещё один лист плотной бумаги.', 'Ещё один лист тонкой бумаги.', 'Два листа плотной бумаги.');
  const pickup = question(26, 'listening', '04');
  assert.match(stimulus(pickup), /迎えに来ていただけませんか。東口ですか。いいえ、北口です/u);
  choice(pickup, 'У северного выхода.', 'У восточного выхода.');
  writing(question(26, 'writing', '01'), 'ここはしずかなんです', 'ここは静かんです');
  writing(question(26, 'writing', '03'), '窓の近くに座りたいんですが、席を変えていただけませんか',
    '窓の近くに座りたいんですが、席を変えてもいいですか', '窓の近くに立ちたいんですが、席を変えていただけませんか');
  speaking(question(26, 'speaking', 'silent-alarm'),
    '目覚まし時計が動かないんですが、7時に起こしていただけませんか。はい、朝の7時です',
    '目覚まし時計が動かないんですが、八時に起こしていただけませんか。はい、朝の八時です',
    '目覚まし時計が動かないんですが、七時に起こしていただけませんか。いいえ、夜の七時です');
});

test('II/2 27 · Умение, доступ, восприятие и появление объекта', () => {
  contextualReading(27, 'listening', '聞こえます', 'きこえます');
  contextualReading(27, 'listening', '聞けます', 'きけます');
  choice(question(27, 'grammar', '01'), '結べます', '結びます', '結べません');
  choice(question(27, 'grammar', '02'), '調べられます', '調べます', '調べられません');
  choice(question(27, 'grammar', '03'), '予約できます', '予約しません', '予約できません');
  choice(question(27, 'grammar', '04'), '運べません', '運んではいけません', '運びません');
  const exhibition = question(27, 'reading', '04');
  assert.match(stimulus(exhibition), /ベルの音を聞けます.*川の音が聞こえます/u);
  choice(exhibition, 'Звук школьного звонка можно включить. Во дворе слышен звук реки.',
    'Звук реки можно включить. Во дворе слышен школьный звонок.');
  choice(question(27, 'listening', '03'), 'Павильон уже готов, пользоваться им можно будет с пятницы.',
    'Павильон достроят в пятницу, пользоваться им можно будет с этого дня.',
    'Павильон уже готов, им можно пользоваться сейчас.');
  writing(question(27, 'writing', '01'), '父はフルートを吹けます', '父はフルートを吹きます', '父はフルートが吹けません');
  writing(question(27, 'writing', '02'), 'この窓からうみが見えません',
    'この窓から海が見えます', 'この窓から海を見られません');
  speaking(question(27, 'speaking', 'hall-laughter'), '廊下で生徒のわらいごえが聞こえます',
    '廊下では生徒の笑い声を聞けます', '廊下では先生の笑い声が聞こえます');
});

test('II/2 28 · Одновременность, привычка и две причины', () => {
  contextualReading(28, 'reading', '読み', 'よみ');
  contextualReading(28, 'listening', '毎晩', 'まいばん');
  choice(question(28, 'grammar', '01'), '聞き', '聞いて', '聞く');
  choice(question(28, 'grammar', '02'), '今月は平日、会社まで歩いています。', '今、会社まで歩いています。');
  choice(question(28, 'grammar', '03'), '広いし、明るいし', '広くないし、暗いし');
  choice(question(28, 'reading', '03'), 'Там есть инструменты и можно работать вечером.',
    'Она просторная и можно работать вечером.', 'Там есть инструменты, но вечером работать нельзя.');
  const phone = question(28, 'listening', '04');
  assert.match(stimulus(phone), /話しながら、箱を開けました.*話してから、箱を開けました/u);
  choice(phone, 'Говорящий открывал коробку во время разговора. Каори сначала поговорила, потом открыла коробку.',
    'Оба сначала поговорили, потом открыли коробку.');
  writing(question(28, 'writing', '01'), '説明書をよみながらプリンターをつなぎました',
    '説明書を読んでからプリンターをつなぎました', 'プリンターをつなぎながら説明書を読みました');
  writing(question(28, 'writing', '04'), 'まいしゅうにちようびにハーブをあつめています。いま、かわかしています。',
    '今、ハーブを集めています。毎週日曜日にハーブを乾かしています。');
  speaking(question(28, 'speaking', 'fruit-stand'), '果物が安いし、新鮮だし、Ａの店にします',
    '果物が新鮮だし、高いし、Ａの店にします', '果物が新鮮だし、安いし、Ｂの店にします');
});

test('II/2 26 · Уточняющий вопрос сохраняет обстоятельство и запрос совета', () => {
  contextualReading(26, 'grammar', '足したら', 'たしたら');
  const advice = question(26, 'writing', '04');
  const expected = '囲碁を習いたいんですが、どのアプリを使ったらいいですか';
  writing(advice, expected,
    expected.replace('使ったらいいですか', '使ってもいいですか'),
    expected.replace('使ったらいいですか', '使っていただけませんか'),
    'どのアプリを使ったらいいですか',
    expected.replace('どの', ''));
  writing(advice, 'いごをならいたいんですがどのアプリをつかったらいいですか？');
});

test('II/2 27 · Ограничение с しか и отрицанием, противопоставление с は', () => {
  const grammar = catalog(27, 'grammar');
  contextualReading(27, 'grammar', '白黒', 'しろくろ');
  assert.ok(grammar.readings.phrases.includes('このカメラでは白黒の写真しか撮れません'));
  choice(grammar.blocks[0].exercise, 'しか', 'だけ', 'も');

  const reading = catalog(27, 'reading');
  contextualReading(27, 'reading', '配達', 'はいたつ');
  assert.ok(reading.readings.phrases.includes('朝は配達できますが、夜は配達できません'));
  const pharmacy = question(27, 'reading', '03');
  assert.match(stimulus(pharmacy), /現金は使えますが、カードは使えません/u);
  assert.match(stimulus(pharmacy), /午後しかできません/u);
  choice(pharmacy, 'Наличными. Консультация доступна только после полудня.',
    'Наличными. Консультация доступна только в первой половине дня.',
    'Картой. Консультация доступна только после полудня.');

  const recording = question(27, 'writing', '03');
  const expected = '一つ目の録音ではギターの音しか聞こえませんが、二つ目の録音では歌声も聞こえます';
  writing(recording, expected,
    expected.replace('しか聞こえません', 'しか聞こえます'),
    expected.replace('歌声も聞こえます', '歌声も聞こえません'));
  writing(recording, 'ひとつめのろくおんではギターのおとしかきこえませんが、ふたつめのろくおんではうたごえもきこえます。');
  writing(catalog(27, 'writing').blocks[0].exercise, 'このリュックには小さい物しか入れられません',
    'このリュックには小さい物しか入れられます');
});

test('II/2 28 · Дополнение через それに и завершение объяснения через から', () => {
  contextualReading(28, 'grammar', 'それに', 'それに');
  contextualReading(28, 'writing', 'スケート靴', 'すけーとぐつ');
  choice(question(28, 'grammar', '04'), 'それに', 'それでも', 'それなら');
  const route = question(28, 'reading', '04');
  assert.match(stimulus(route), /し、それに途中に売店もあります/u);
  choice(route, 'По пути есть киоск.', 'Киоск есть на маршруте вдоль реки.');

  const reason = question(28, 'writing', '03');
  writing(reason, '道が混むし、九時までに駅に着きたいからです',
    '道が混むし、九時までに駅に着きたいし',
    '道が空いているし、九時までに駅に着きたいからです');
  writing(reason, 'みちがこむしくじまでにえきにつきたいからです。');
  writing(reason, '道が混むし、駅に九時までに着きたいからです');

  const window = catalog(28, 'writing').blocks[0].exercise;
  writing(window, '外がうるさいし、雨も降っているからです', '外がうるさいし、雨も降っているし');
  writing(window, 'そとがうるさいしあめもふっているからです。');
});

const clauses = value => value.split(/[。！？?!\n]+/u).map(clause => clause.trim()).filter(Boolean);
const transfers = [
  { number: 26, models: [/(?:文化祭|ぶんかさい)の(?:作品|さくひん)なんです$/u,
    /(?:場所|ばしょ)がないんですが、?(?:裏|うら)に(?:白い紙|しろいかみ)を(?:貼っ|はっ)ていただけませんか$/u,
    /^(?:裏|うら)の(?:右下|みぎした)(?:です|に(?:お願いします|おねがいします))$/u],
  accepted: [['裏の右下です', 'うらのみぎしたです'], ['いただけませんか。', 'いただけませんか？']],
  changes: [[0, '作品なんです', '作品んです'], [1, '場所がない', '場所がある'],
    [1, 'ていただけませんか', 'てもいいですか'], [1, '裏に白い紙', '表に白い紙'], [2, '右下', '左下']] },
  { number: 27, models: [/^(?:先月|せんげつ)、?.*(?:南口|みなみぐち)に.*(?:貸し?出し?所|かしだしじょ)ができました$/u,
    /^(?:来週の月曜日|らいしゅうのげつようび)から(?:自転車|じてんしゃ)[がを](?:借り|かり)られます$/u,
    /^(?:木の橋|きのはし)からは?(?:水門|すいもん)が(?:見え|みえ)ます$/u,
    /^(?:桟橋|さんばし)からは?(?:鳥の声|とりのこえ)が(?:聞こえ|きこえ)ます$/u],
  accepted: [['水門が見えます', '水門がみえます'], ['自転車が借りられます', '自転車を借りられます']],
  changes: [[0, '南口', '北口'], [0, 'できました', 'できます'], [1, '月曜日', '火曜日'],
    [2, '見えます', '見られます'], [3, '聞こえます', '聞けます']] },
  { number: 28, models: [/^(?:昨日|きのう)は(?:鏡|かがみ)を(?:見|み)ながら、?(?:日本語の発音を練習|にほんごのはつおんをれんしゅう)しました$/u,
    /^(?:毎週水曜日|まいしゅうすいようび)[に、]?(?:家|いえ)で(?:短い|みじかい)ニュースを(?:読ん|よん)でいます$/u,
    /^(?:静か|しずか)だし、(?:駅(?:から|に)近い|えきからちかい)し、Ａの(?:部屋を使い|へやをつかい)ます$|^(?:駅から|駅に)近いし、静かだし、Ａの部屋を使います$/u],
  accepted: [['鏡を見ながら', 'かがみを見ながら'],
    ['静かだし、駅から近いし', '駅から近いし、静かだし']],
  changes: [[0, '見ながら', '見てから'], [1, '水曜日', '木曜日'], [1, '読んでいます', '読みました'],
    [2, '静かだし、', ''], [2, '近いし', '遠いし'], [2, 'Ａ', 'Ｂ']] },
];

for (const { number, models, accepted, changes } of transfers) {
  test('II/2 ' + number + ' · Перенос различает все части и сохраняет варианты записи', () => {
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
    writing(exercise, canonical);
    for (const [original, replacement] of accepted) {
      assert.ok(canonical.includes(original), exercise.id + ' · ' + original);
      writing(exercise, canonical.replace(original, replacement));
    }
    const substitutions = changes.map(([index, original, replacement]) => {
      assert.ok(parts[index].includes(original), exercise.id + ' · ' + original);
      return parts.map((part, position) => position === index ? part.replace(original, replacement) : part).join('。');
    });
    const incomplete = parts.map((_, omitted) => parts.filter((__, index) => index !== omitted).join('。'));
    writing(exercise, canonical, ...substitutions, ...incomplete, [parts[1], parts[0], ...parts.slice(2)].join('。'));
  });
}

const sentences = value => value.split(/[。！？\n]+/u).filter(text => japanese.test(text))
  .map(text => speakingKey(text.replace(/^\s*[ABＡＢ][：:]\s*/u, ''))).filter(text => text.length >= 12);
const exercises = ({ questions = [], blocks = [], units = [] }) =>
  [...questions, ...blocks.map(block => block.exercise), ...units.map(unit => unit.exercise)]
    .filter(item => typeof item?.ja === 'string' && typeof item.prompt === 'string');

test('II/2 26–28 · Независимые задания сохраняют новые условия и ответы', () => {
  const previous = readdirSync(knowledge).filter(name => /^recovery.*\.json$/u.test(name) &&
    !/^recovery-n4-minna-(?:2[6-9]|[3-9]\d)-/u.test(name)).map(name => read(name.slice(0, -5)));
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

  for (const item of lessons.flatMap(({ catalogs, transfer }) => [...catalogs, transfer].flatMap(exercises))) {
    assert.ok(!ids.has(item.id), item.id);
    ids.add(item.id);
    const screen = recoveryScreen(item);
    assert.ok(!screens.has(screen), item.id);
    screens.add(screen);
    if (item.kind === 'input') {
      const premise = speakingKey(item.prompt + stimulus(item));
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
