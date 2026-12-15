import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { validateExercise } from '../lib/course.mjs';
import { createLessonPreparation } from '../lib/lesson-preparation.mjs';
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
  [32, 'n4-advice-and-probability'],
  [33, 'n4-signs-and-messages'],
  [34, 'n4-instructions-and-order'],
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
        version: 'recovery-v41',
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
    // Проверяем до синтеза, что русская подсказка не выдаёт японское написание.
    createLessonPreparation(topicId, cards.map(card => ({ ...card, example: card.example.text })));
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

test('II/2 32 · Совет, прогноз, возможность и подтверждённый факт', () => {
  contextualReading(32, 'grammar', '読んだ', 'よんだ');
  contextualReading(32, 'grammar', '読まない', 'よまない');
  contextualReading(32, 'writing', '案内係', 'あんないがかり');
  choice(question(32, 'grammar', '01'), '持っていった', '持っていき');
  choice(question(32, 'grammar', '02'), '折らない', '折らなかった');
  choice(question(32, 'grammar', '03'), 'でしょう', 'だでしょう');
  choice(question(32, 'grammar', '04'), '丈夫かもしれません', '丈夫なかもしれません', '丈夫だかもしれません');

  const advice = question(32, 'reading', '01');
  assert.match(stimulus(advice), /返さなければなりません。.*運んだほうがいいです/u);
  choice(advice, 'Инструменты нужно вернуть после занятия. В дождь их советуют нести в большой сумке.',
    'Инструменты советуют вернуть после занятия. В дождь обязательно нести их в большой сумке.');
  const weather = question(32, 'reading', '02');
  assert.match(stimulus(weather), /気温は五度です。.*十度まで上がるでしょう/u);
  choice(weather, 'Утром было пять градусов. После обеда ожидается повышение до десяти.',
    'О пяти градусах известно только из прогноза. Десять градусов уже измерили.');
  choice(question(32, 'reading', '04'), 'После обеда на дороге, вероятно, будет мало людей. Возможно, по пути будут лужи.',
    'После обеда, вероятно, будет многолюдно. По сообщению уже точно известно, что на дороге лужи.');

  choice(question(32, 'listening', '02'), 'Пока не класть белый лист на страницу, иначе он испачкается.',
    'Положить белый лист на страницу сейчас, а потом его снять.');
  const wind = question(32, 'listening', '03');
  assert.match(stimulus(wind), /風が強くなるでしょう。.*風は弱いでしょう/u);
  choice(wind, 'Около гор после полудня ветер усилится, а около моря до вечера будет слабым.',
    'Около моря после полудня ветер усилится, а около гор до вечера будет слабым.');
  const notebook = question(32, 'listening', '04');
  assert.match(stimulus(notebook), /忘れ物かもしれません。名前は書いてありません/u);
  choice(notebook, 'Возможно, кто-то забыл тетрадь. Имени на ней нет.',
    'Известно, что тетрадь забыли сегодня. Имя владельца уже прочитали.');
  writing(question(32, 'writing', '02'), '新しいセーターはお湯で洗わないほうがいいです',
    '新しいセーターはお湯で洗ったほうがいいです', '新しいセーターはお湯で洗ってはいけません');
  writing(question(32, 'writing', '03'), '土曜日の最終回は満席でしょう', '土曜日の最終回は満席です');
  writing(question(32, 'writing', '04'), 'ジュンさんは今日は欠席かもしれません。ジュンさんは今日は欠席です',
    'ジュンさんは今日は欠席です。ジュンさんは今日は欠席かもしれません',
    'ジュンさんは今日は欠席かもしれません。ジュンさんは明日は欠席です');
  speaking(question(32, 'speaking', 'pencil-address'), '鉛筆で住所をかいたほうがいいです',
    '鉛筆で住所を書かないほうがいいです', 'ボールペンで住所を書いたほうがいいです');
  speaking(question(32, 'speaking', 'afternoon-tour'), '午後の見学には二時間ぐらいかかるでしょう',
    '午後の見学は二時間ぐらいかかります', '午後の見学は三時間ぐらいかかるでしょう');
  speaking(question(32, 'speaking', 'new-teacher'), '田中さんの隣の方は新しい先生かもしれません',
    '田中さんの隣の人は新しい先生です');
});

test('II/2 33 · Команда, запрет, смысл надписи и передача сообщения', () => {
  contextualReading(33, 'grammar', '来る', 'くる');
  contextualReading(33, 'grammar', '来い', 'こい');
  contextualReading(33, 'reading', '札', 'ふだ');
  contextualReading(33, 'reading', '返却口', 'へんきゃくぐち');

  choice(question(33, 'grammar', '01'), '引け', '引くな', '引こう');
  choice(question(33, 'grammar', '02'), '開けるな', '開けろ', '開けない');
  choice(question(33, 'grammar', '03'), '止まってください。', '止まれ。', '止まるな。');
  choice(question(33, 'grammar', '04'), '係の方に、書道教室は別の部屋で行うと伝えていただけませんか。',
    '係の方に、書道教室は別の部屋で行うと伝えていただきました。');
  choice(question(33, 'reading', '02'), 'だんすいちゅう', 'だんすいじゅう', 'だんすいなか');
  choice(question(33, 'reading', '03'), 'Экспонаты нельзя трогать.', 'Экспонаты можно трогать только руками.');
  choice(question(33, 'reading', '04'), 'Сонода сказал, что будет ждать у клумбы во вторник в пять.',
    'Сонода попросил других подождать у клумбы с пяти.');

  const whistle = question(33, 'listening', '01');
  assert.match(stimulus(whistle), /走るな。笛が鳴ったら、坂の上まで走れ/u);
  choice(whistle, 'До свистка не бежать, а после него бежать до вершины склона.',
    'Сразу бежать вверх по склону, а после свистка остановиться.');
  const rule = question(33, 'listening', '03');
  assert.match(stimulus(rule), /持ち出し禁止.*出してはいけないという意味です/u);
  choice(rule, 'Словарём можно пользоваться в комнате, выносить его нельзя.',
    'Словарь нельзя держать на столе, но можно взять с собой.');
  const message = question(33, 'listening', '04');
  assert.match(stimulus(message), /レナさんは、明日は.*集まると言っていました。時間は変わりません/u);
  choice(message, 'В комнате с татами в общественном центре. Время прежнее.',
    'В комнате с татами в общественном центре. Время изменилось.');
  writing(question(33, 'writing', '01'), 'はこのふたに返送用とかいてあります。返送用はへんそうようとよみます',
    '箱のふたに「返送用」と書いてあります。「返送用」は「へんそうよう」という意味です');
  writing(question(33, 'writing', '02'), '使用禁止はこのはしごをつかってはいけないといういみです',
    '「使用禁止」は、このはしごを使ってもいいという意味です');
  writing(question(33, 'writing', '03'), 'きくちさんはごごみほんをとどけるといっていました',
    '菊池さんは、午前に見本を届けると言っていました', '村上さんは、午後に見本を届けると言っていました');
  writing(question(33, 'writing', '04'), 'しかいしゃにはっぴょうじかんは3分みじかくなったとつたえていただけませんか？',
    '司会の方に、発表時間が三分長くなったと伝えていただけませんか',
    '司会の方に、発表時間が三分短くなったと伝えていただきました');
  speaking(question(33, 'speaking', 'circle'), 'えんのそとへでろ', '円から出るな', '円から出よう');
  speaking(question(33, 'speaking', 'fence'), 'さくをこえるなは、さくをこえてはだめだといういみです',
    '柵を越えるなは柵を越えてもいいという意味です');
  speaking(question(33, 'speaking', 'queue-tickets'), 'エマさんは、じゅういちじからせいりけんをくばるといっていました',
    'エマさんは、整理券は十一時まで配ると言っていました',
    'エマさんに、整理券は十一時から配ると伝えていただけませんか');
});

test('II/2 34 · Образец, порядок действий, сопутствующий шаг и замена', () => {
  contextualReading(34, 'grammar', '言った', 'いった');
  contextualReading(34, 'grammar', '終わった', 'おわった');
  contextualReading(34, 'reading', '持たないで', 'もたないで');
  const words = lesson(34).cards.flatMap(card => card.example.words);
  assert.ok(words.some(([surface, reading]) => surface === '名札' && reading === 'なふだ'));

  choice(question(34, 'grammar', '01'), '見せた ／ の', '見せる ／ の', '見せた ／ を');
  choice(question(34, 'grammar', '02'), 'の ／ 数えた', 'を ／ 数えた', 'の ／ 数える');
  choice(question(34, 'grammar', '03'), 'はめて', 'はめないで', 'はめたとおりに');
  choice(question(34, 'grammar', '04'), '使わないで', '使ったあとで', '使って');
  const patterns = question(34, 'reading', '01');
  assert.match(stimulus(patterns), /見本のとおりに.*黒板に書いたとおりに/u);
  choice(patterns, 'Для первой — образец. Для второй — запись управляющего на доске.',
    'Для первой — запись на доске. Для второй — образец.');
  choice(question(34, 'reading', '02'), 'Зарядка → полить клумбу → вернуть инструменты на склад.',
    'Зарядка → вернуть инструменты на склад → полить клумбу.');
  const gear = question(34, 'reading', '03');
  assert.match(stimulus(gear), /長靴をはいて、靴下をはかないで/u);
  choice(gear, 'Без шляпы, в сапогах и без носков.', 'Без шляпы и сапог, но в носках.');
  choice(question(34, 'reading', '04'), 'Позвонил собеседнику вместо отправки письма.',
    'Попросил другого человека не отправлять письмо.', 'Отправил письмо, а потом позвонил.');

  const cards = question(34, 'listening', '01');
  assert.match(stimulus(cards), /私が並べたとおりに、赤いカードを左に、白いカードを右に/u);
  choice(cards, 'По образцу говорящего: красную слева, белую справа.',
    'По образцу говорящего: белую слева, красную справа.', 'По образцу собеседника: красную слева, белую справа.');
  choice(question(34, 'listening', '04'), 'Сфотографировал документ вместо копирования.',
    'Сначала сделал копию документа, затем сфотографировал его.');
  writing(question(34, 'writing', '01'), '記入例のとおりに、アンケートを書きました', '記入例を見たあとでアンケートを書きました');
  writing(question(34, 'writing', '02'), 'かばんを入れたあとで、ロッカーの番号を書きました',
    'かばんを入れる前に、ロッカーの番号を書きました');
  writing(question(34, 'writing', '03'), 'ノックしないで部屋へ入りました',
    'ノックして部屋に入りました', '部屋に入らないでください');
  writing(question(34, 'writing', '04'), 'ピザを頼まないで自分でうどんを作りました',
    'ピザを頼んだあとでうどんを作りました', 'うどんを作らないでピザを頼みました');
  speaking(question(34, 'speaking', 'paper-bag'), '係の人が見せたとおりにかみぶくろを開けます',
    '係の人が見せたあとで紙袋を開けます');
  speaking(question(34, 'speaking', 'wash-tray-in-apron'), 'エプロンを着けておぼんをあらいます',
    'エプロンを着けないでお盆を洗います');
  speaking(question(34, 'speaking', 'use-pass'), 'きっぷを買わないで定期券を使います',
    '定期券を使わないで切符を買います');
});

const clauses = value => value.split(/[。！？?!\n]+/u).map(clause => clause.trim()).filter(Boolean);
const transfers = [
  {
    number: 32,
    canonical: '手袋を持ってきたほうがいいです。十一時ごろは南の門に人が並ぶでしょう。予備の机は必要かもしれません',
    models: [/^(?:手袋|てぶくろ)を(?:持って[来き]|もってき)た(?:ほう|方)がいいです$/u,
      /^(?:十一時|11時|じゅういちじ)ごろ[は、]?(?:南の門|みなみのもん)に(?:人が並ぶ|ひとがならぶ|列ができる)でしょう$/u,
      /^(?:予備|よび)の(?:机|つくえ)[はが](?:必要|ひつよう)かもしれません$/u],
    accepted: [['十一時ごろは', '11時ごろは'], ['手袋を持ってきた', 'てぶくろをもってきた']],
    changes: [[0, '持ってきたほうがいい', '持ってこないほうがいい'],
      [0, '持ってきたほうがいいです', '持ってこなければなりません'],
      [1, '並ぶでしょう', '並びます'], [1, '南の門', '北の門'], [2, '必要かもしれません', '必要です']],
  },
  {
    number: 33,
    canonical: '戸棚の扉に「模型置き場」と書いてあります。「模型置き場」は模型を置く場所という意味です。長谷川さんは、展示は木曜日に始まると言っていました。担当の方に、予備の模型が二つあると伝えていただけませんか',
    models: [/^(?:戸棚の扉|とだなのとびら)に(?:「模型置き場」|模型置き場)と(?:書いて|かいて)あります$/u,
      /^(?:「模型置き場」|模型置き場)は、?(?:模型を置く場所という意味|もけいをおくばしょといういみ)です$/u,
      /^(?:長谷川さんは、?展示[はが]木曜日に始まると言って|はせがわさんは、てんじはもくようびにはじまるといって)いました$/u,
      /^(?:担当の方|たんとうのかた)に、?(?:予備|よび)の(?:模型|もけい)が(?:二つ|ふたつ)あると(?:伝えて|つたえて)いただけませんか$/u],
    accepted: [['模型置き場」と書いてあります', '模型置き場」とかいてあります'],
      ['長谷川さんは、展示は', '長谷川さんは、展示が']],
    changes: [[0, '戸棚の扉', '部屋の入口'], [0, '書いてあります', '読みます'],
      [1, '模型を置く場所', '模型を置いてはいけない場所'], [2, '長谷川さん', '山田さん'],
      [2, '木曜日', '金曜日'], [3, '二つ', '三つ'], [3, '伝えていただけませんか', '伝えていただきました']],
  },
  {
    number: 34,
    canonical: '地図のとおりに番号札を置きます。説明が終わったあとで旗を上げます。ヘルメットをかぶって観察小屋まで歩きます。葉を集めないで手帳に葉の絵を描きます',
    models: [/^(?:地図の(?:とおり|通り)に、?番号札を置き|ちずのとおりにばんごうふだをおき)ます$/u,
      /^(?:説明が終わった(?:あと|後)で、?旗を上げ|せつめいがおわったあとではたをあげ)ます$/u,
      /^(?:ヘルメットをかぶって、?観察(?:小屋|ごや)まで歩き|へるめっとをかぶってかんさつごやまであるき)ます$/u,
      /^(?:葉(?:っぱ)?を集めないで、?手帳に葉(?:っぱ)?の絵を(?:描き|かき)|はをあつめないでてちょうにはのえをかき)ます$/u],
    accepted: [['地図のとおりに番号札を置きます', 'ちずのとおりにばんごうふだをおきます'],
      ['終わったあとで', '終わった後で']],
    changes: [[0, '地図のとおりに', '地図を見ないで'], [1, '終わったあとで', '始まる前に'],
      [2, 'かぶって', 'かぶらないで'], [3, '集めないで', '集めてから']],
  },
];

for (const { number, canonical, models, accepted, changes } of transfers) {
  test('II/2 ' + number + ' · Перенос различает все части и сохраняет варианты записи', () => {
    const [unit] = lesson(number).transfer.units;
    const { intro, title, exercise } = unit;
    const visible = speakingKey([title, intro, exercise.prompt, exercise.ja].join('\n'));
    assert.equal(exercise.multiline, true);
    assert.equal(exercise.reviewUnlisted, true);
    validateExercise(exercise);
    for (const answer of exercise.answers) {
      writing(exercise, answer);
      const parts = clauses(answer);
      assert.equal(parts.length, models.length, answer);
      for (const [index, model] of models.entries()) {
        assert.match(parts[index], model, answer);
        assert.ok(!visible.includes(speakingKey(parts[index])), exercise.id + ' · открытая реплика ' + parts[index]);
      }
    }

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

test('II/2 32–34 · Экраны и японские реплики без дословных повторов', () => {
  const previous = readdirSync(knowledge).filter(name => /^recovery.*\.json$/u.test(name) &&
    !/^recovery-n4-minna-(?:3[2-9]|[4-9]\d)-/u.test(name)).map(name => read(name.slice(0, -5)));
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
