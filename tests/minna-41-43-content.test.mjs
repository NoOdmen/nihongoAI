import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { grade, validateExercise } from '../lib/course.mjs';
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
  [41, 'n4-polite-gifts-and-help'],
  [42, 'n4-purpose-and-use'],
  [43, 'n4-appearances-and-returns'],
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
        version: 'recovery-v44',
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

test('II/2 41 · Даритель, получатель, исполнитель помощи и адресат просьбы', () => {
  contextualReading(41, 'grammar', '筆箱', 'ふでばこ');
  contextualReading(41, 'grammar', '直して', 'なおして');
  contextualReading(41, 'listening', '職員', 'しょくいん');
  choice(question(41, 'grammar', '01'), 'いただきました', 'くださいました', 'やりました');
  choice(question(41, 'grammar', '02'), 'くださいました', 'いただきました');
  choice(question(41, 'grammar', '03'), 'やりました', 'くださいました');
  choice(question(41, 'grammar', '04'), 'くださいませんか', 'くださいました', 'いただきました');
  const box = question(41, 'reading', '01');
  assert.match(stimulus(box), /先生が.*測ってくださいました/u);
  choice(box, 'Преподаватель измерил коробку и помог говорящему.',
    'Говорящий измерил коробку для преподавателя.');
  choice(question(41, 'reading', '02'), 'Сотрудник поправил цвет старой фотографии, а разрыв остался.',
    'Сотрудник починил разрыв, но цвет фотографии не менял.');
  choice(question(41, 'reading', '03'), 'Утром почистили её клетку.', 'Птицу вымыли утром. Клетку оставили как была.');
  choice(question(41, 'reading', '04'), 'Помочь поставить коробку на стол. Заглядывать внутрь пока не нужно.',
    'Открыть коробку и разложить её содержимое по столу.');
  choice(question(41, 'listening', '01'), 'Говорящий получил от автора книги значок с автографом.',
    'Говорящий подарил автору книги значок с автографом.');
  const bouquet = question(41, 'listening', '02');
  assert.match(stimulus(bouquet), /先生が妹に.*くださいました/u);
  choice(bouquet, 'Младшая сестра получила цветы от преподавателя и поставила их на стол.',
    'Преподаватель получил цветы от младшей сестры и поставил их на стол.');
  choice(question(41, 'listening', '03'), 'Помог сотрудник стойки регистрации. Перчатки были под стулом.',
    'Говорящий помог сотруднику искать перчатки на стойке.');
  choice(question(41, 'listening', '04'), 'Говорящий вымыл собаке лапы во дворе.',
    'Кто-то помог говорящему вымыть руки в доме.');
  writing(question(41, 'writing', '01'), '茶道の先生から手づくりの茶わんをいただきました',
    '私から茶道の先生に手作りの茶わんを差し上げました');
  writing(question(41, 'writing', '02'), '案内の方が私にあついカタログをくださいました',
    '私が案内の方に厚いカタログを差し上げました');
  writing(question(41, 'writing', '03'), '衣装係の方に合うくつを選んでいただきました',
    '私が衣装係の方に合う靴を選びました');
  writing(question(41, 'writing', '04'), '予約番号を紙に書いてくださいませんか？',
    '予約番号を紙に書いてくださいました');
  speaking(question(41, 'speaking', 'gardener-sapling'), '庭師の方は傾いた苗を棒に結んでくださいました',
    '私が傾いた苗を棒に結びました');
  speaking(question(41, 'speaking', 'comb-cat'), 'うちの猫の毛をとかしてやりました',
    '猫の毛を洗ってやりました');
  speaking(question(41, 'speaking', 'hold-door'), 'ドアを少し押さえてくださいませんか',
    '少しの間ドアを閉めてくださいませんか');
});

test('II/2 42 · Намеренная цель, ожидаемый результат, назначение и затраты', () => {
  contextualReading(42, 'grammar', '報告会', 'ほうこくかい');
  contextualReading(42, 'grammar', '聞こえる', 'きこえる');
  contextualReading(42, 'writing', '組み立て', 'くみたて');
  choice(question(42, 'grammar', '01'), 'ために', 'のに');
  choice(question(42, 'grammar', '02'), 'の', 'に');
  choice(question(42, 'grammar', '03'), 'ように', 'ために', 'のに');
  choice(question(42, 'grammar', '04'), 'のに', 'のあとで');
  choice(question(42, 'reading', '01'), 'Подхватить мелкие винтики часов.', 'Подхватить крупные детали часов.');
  choice(question(42, 'reading', '02'), 'Она устойчива к воде. Из неё сделают бирки для цветов в саду.',
    'Она легко намокает. Её будут использовать для комнатных цветов.');
  choice(question(42, 'reading', '03'), 'За хранение — пятьсот иен в месяц.',
    'За прокат — пятьсот иен в месяц, хранение включено.', 'За хранение — пятьдесят иен в месяц.');
  choice(question(42, 'reading', '04'), 'Чтобы снять старые здания в утреннем свете.',
    'Чтобы снять новый вокзал в утреннем свете.');
  const tongs = question(42, 'listening', '02');
  assert.match(stimulus(tongs), /つかむのに、.*トングを使います/u);
  choice(tongs, 'Этими щипцами берут мелкие детали. Для тяжёлых нужны большие.',
    'Маленькие детали берут большими щипцами, тяжёлые — этими.');
  choice(question(42, 'listening', '03'), 'Подписать конверты заняло сорок минут, марки наклеят завтра.',
    'Наклеить марки заняло сорок минут, конверты подпишут завтра.');
  choice(question(42, 'listening', '04'), 'За настройку — двенадцать тысяч иен, перевозка оплачивается отдельно.',
    'За настройку и перевозку вместе — двенадцать тысяч иен.');
  writing(question(42, 'writing', '01'), '劇の台詞を覚えるために鏡の前で練習しています',
    '劇の台詞を覚えたので、鏡の前で練習します');
  writing(question(42, 'writing', '02'), '針金を曲げるのにこのペンチをつかいます',
    '針金を切るのに、このペンチを使います');
  writing(question(42, 'writing', '03'), '箱を送るのにきゅうひゃく円かかりました',
    '箱を送るのに、九百円もらいました', '箱を送るのに、九分かかりました');
  writing(question(42, 'writing', '04'), '古い門のとりはずしに半日かかりました',
    '古い門の取り外しに、一日かかりました');
  speaking(question(42, 'speaking', 'reading-group'), '子どもの読書会のために、テーブルを借ります',
    '子どもの読書会のために、机を買います');
  speaking(question(42, 'speaking', 'mold-washing'), '型をあらうのに、十五分かかります',
    '型を洗うのに、五十分かかります');
  speaking(question(42, 'speaking', 'model-box'), 'このはこは模型の運搬に便利です',
    'この箱は模型の運搬に便利ではありません');
});

test('II/2 43 · Прогноз по признаку, впечатление и уход с возвращением', () => {
  contextualReading(43, 'grammar', '広そうです', 'ひろそうです');
  contextualReading(43, 'grammar', '緩みそうです', 'ゆるみそうです');
  contextualReading(43, 'listening', '閉めてきます', 'しめてきます');
  choice(question(43, 'grammar', '01'), '倒れそうです', '倒れるそうです', '倒れたそうです');
  choice(question(43, 'grammar', '02'), '軽そうです', '軽いそうです');
  choice(question(43, 'grammar', '03'), '丈夫そうです', '丈夫なそうです', '丈夫だそうです');
  choice(question(43, 'grammar', '04'), '貼ってきます', '貼っていきます', '貼ってあります');
  choice(question(43, 'reading', '01'), 'Шар может задеть ветку на ветру.', 'Ветка уже проколола шар.');
  choice(question(43, 'reading', '02'), 'Ящик кажется неглубоким, крупные инструменты предлагают положить на нижнюю полку.',
    'Ящик уже открыли: он глубокий.');
  choice(question(43, 'reading', '03'), 'Ждать на стуле, пока говорящий сходит за зонтом.',
    'Пойти вместе с говорящим искать зонт.');
  choice(question(43, 'reading', '04'), 'Говорящий присмотрел крайнее место из-за обзора.',
    'О хорошем месте рассказали зрители.');
  const tray = question(43, 'listening', '03');
  assert.match(stimulus(tray), /食堂に返してきます。.*待っていてください/u);
  choice(tray, 'Уйдёт вернуть поднос в столовую, ждать нужно у окна.',
    'Останется в столовой, другой человек идёт к окну.');
  choice(question(43, 'listening', '04'), 'Лестницу справа, потому что на мокрой доске можно поскользнуться.',
    'Доску, потому что она уже высохла.');
  writing(question(43, 'writing', '01'), '球根の紙袋がやぶれそうです',
    '球根の紙袋が破れました', '球根の紙袋が破れるそうです');
  writing(question(43, 'writing', '02'), 'このスープは熱そうです', 'このスープは熱いそうです');
  writing(question(43, 'writing', '04'), 'ひかえしつからメジャーをとってきます',
    'メジャーを取って控室に行きます', '控室からメジャーを取ってきました');
  speaking(question(43, 'speaking', 'bench-board'), 'この板がいまにも折れそうです',
    'この板が折れるそうです', 'この板が折れました');
  speaking(question(43, 'speaking', 'frost-bench'), 'このべんちは冷たそうです',
    'このベンチは冷たいそうです');
  speaking(question(43, 'speaking', 'dry-laundry'), '庭の洗濯物を取り込んで来ます',
    '庭の洗濯物を取り込みました', '庭に洗濯物を干してきます');
});

const independentPractice = [
  [41, 'courtesies', [
    ['final-01', 'gift', 'わたしはせんせいからインク壺を頂きました', '私は先生にインクつぼを差し上げました'],
    ['delayed-02', 'gift', 'こうしがわたしに糸のはこを下さいました', '私が講師に糸の箱を差し上げました'],
    ['final-07', 'help', 'わたしはしどういんにランプを繋いで頂きました', '私は指導員のランプをつなぎました'],
    ['delayed-09', 'request', 'したのランプだけ点けて下さいませんか', '下のランプだけをつけてくださいました'],
  ]],
  [42, 'purposes', [
    ['final-01', 'purpose', 'おどりのうごきをえにするためにあしのむきをじゅんばんにたしかめます',
      '踊りの動きを絵にしたので、足の向きを順番に確かめます'],
    ['delayed-05', 'use', 'このちいさいかがみはたなのうしろのコードをみるのにべんりです',
      'この小さい鏡は棚の前のコードを見るのに便利です'],
    ['final-03', 'cost', 'ふるいしをふたつうつすのにさんじゅうごふんかかりました', '古い詩を二つ写すのに、三十五円かかりました'],
    ['delayed-06', 'cost', 'かだんをひとつつくるのにごせんえんかかりました', '花壇を一つ作るのに、五百円かかりました'],
  ]],
  [43, 'appearances', [
    ['final-02', 'forecast', 'このこおりはとけそうです', 'この氷は溶けるそうです'],
    ['final-03', 'impression', 'この緑のカバンは重そうです', 'この緑のカバンは軽そうです'],
    ['final-05', 'return', '隣の店で、お札を小銭に替えてきます', '隣の店で、お札を小銭に替えてきました'],
    ['delayed-06', 'return', '受け付けで名前を書いてきます', '受け付けで名前を書いていきます'],
    ['delayed-03', 'impression', 'このサンダルはつうきせいが良さそうです', 'このサンダルは通気性がいいそうです'],
    ['delayed-05', 'return', 'でぐちのそとででんわして来ます', '出口の外に電話しに行ったまま戻りません'],
  ]],
];

for (const [number, page, examples] of independentPractice) {
  test('II/2 ' + number + ' · Ключи независимых форм сохраняют цель и детали ответа', () => {
    const { items } = read(page + '-assessment');
    for (const [suffix, focus, expected, contrast] of examples) {
      const item = items.find(row => row.id === page + '-' + suffix);
      assert.ok(item, suffix);
      assert.equal(item.kind, 'input', item.id);
      assert.equal(item.focus, focus, item.id);
      assert.equal(item.section, suffix.split('-')[0], item.id);
      assert.equal(grade(item, expected), true, item.id);
      assert.equal(grade(item, contrast), false, item.id);
    }
  });
}

test('II/2 41 · Формулировка описывает полученную помощь', () => {
  const { items } = read('courtesies-core');
  const help = items.find(item => item.id === 'courtesies-translation-05');
  assert.ok(help);
  assert.match(help.prompt, /отрегулировал для тебя высоту стола/iu);
  assert.doesNotMatch(help.prompt, /попросил/iu);
  assert.equal(grade(help, '私は先輩に机の高さを調整していただきました'), true);
  assert.equal(grade(help, '私は先輩の机の高さを調整しました'), false);
});

test('II/2 41 · Ситуация в вопросе на слух совпадает с транскриптом', () => {
  const { items } = read('courtesies-application');
  const item = items.find(row => row.id === 'courtesies-listening-02');
  assert.ok(item);
  assert.match(item.transcript, /紙に絵を描きました/u);
  assert.match(item.prompt, /заняти/iu);
  assert.doesNotMatch(item.prompt, /керамик/iu);
});

test('II/2 42 · Письменный контроль сохраняет самостоятельный выбор конструкции', () => {
  const { items } = read('purposes-assessment');
  const written = items.filter(item => item.kind === 'input');
  assert.equal(written.length, 12);
  for (const { id, prompt, ja, answers } of written) {
    const visible = prompt + '\n' + ja;
    assert.doesNotMatch(visible, /ために|のに|ように|かかりました|かかります|便利です|使います/u, id);
    assert.doesNotMatch(visible, /(?:используй|частиц\p{L}*|назначение с)\s+「?に(?!\p{Script=Hiragana})/iu, id);
    for (const answer of answers) assert.ok(!speakingKey(visible).includes(speakingKey(answer)), id + ' · ' + answer);
  }
});

test('II/2 43 · Итог различает прогнозы по основанию, а не по типу реплики', () => {
  const { items } = read('appearances-assessment');
  const forecast = items.find(item => item.id === 'appearances-final-08');
  assert.ok(forecast);
  assert.match(forecast.prompt, /видим\p{L}*\s+признак/iu);
  choice(forecast, '転がりそうです', '転がるでしょう', '転がりました');
  assert.doesNotMatch(forecast.options.join('\n'), /でしょうか/u);
});

test('II/2 43 · Разбор короткой отлучки сохраняет участников и действие', () => {
  const reading = read('appearances-core').items.find(item => item.id === 'appearances-reading-07');
  assert.ok(reading);
  assert.match(reading.ja, /祖母.*片づけてくる.*私は中で/u);
  choice(reading, 'Говорящий остаётся ждать звонка, бабушка приберёт у входа и вернётся.',
    'Бабушка остаётся ждать звонка, говорящий убирает у входа.');

  const audio = read('appearances-application').items.find(item => item.id === 'appearances-listening-08');
  assert.ok(audio);
  assert.match(audio.transcript, /更衣室に掛けてきます/u);
  choice(audio, 'Повесит мокрую куртку в раздевалке и вернётся к остальным.',
    'Останется в раздевалке до закрытия.');
});

const clauses = value => value.split(/[。！？?!\n]+/u).map(clause => clause.trim()).filter(Boolean);
const transfers = [
  {
    number: 41,
    canonical: '会長から上映の予定表をいただきました。担当の方が画面を明るくしてくださいました。次の映像を途中で止めてくださいませんか',
    models: [/^(?:会長|かいちょう)(?:から|に)(?:上映|じょうえい)の(?:予定表|よていひょう)を(?:いただき|頂き)ました$/u,
      /^(?:担当の方|たんとうのかた)[がは](?:画面|がめん)を(?:明るく|あかるく)して(?:ください|下さい)ました$/u,
      /^(?:次の映像|つぎのえいぞう)[をは](?:途中|とちゅう)で(?:一度)?(?:止め|とめ)てくださいませんか$/u],
    accepted: [['会長から上映の予定表をいただきました', 'かいちょうからじょうえいのよていひょうをいただきました'],
      ['画面を明るくしてくださいました', '画面をあかるくしてくださいました'], ['ませんか', 'ませんか？']],
    changes: [[0, '会長から上映の予定表をいただきました', '会長に上映の予定表を差し上げました'],
      [1, '担当の方が画面を明るくしてくださいました', '私が担当の方の画面を明るくしました'],
      [2, '途中で止めてくださいませんか', '最初から再生してくださいませんか'],
      [2, '止めてくださいませんか', '止めてくださいました']],
  },
  {
    number: 42,
    canonical: '夜の虫を観察するために、公園に行きます。小さい虫を見るのに、虫眼鏡を使います。観察の場所まで歩くのに、二十分かかります。道具のレンタルに、千二百円かかります',
    models: [/^(?:夜|よる)の(?:虫|むし)を(?:観察|かんさつ)するために、?(?:公園|こうえん)[にへ](?:行き|いき)ます$/u,
      /^(?:小さい|小さな|ちいさい)(?:虫|むし)を(?:見る|みる)のに、?(?:虫眼鏡|むしめがね)を(?:使い|つかい)ます$/u,
      /^(?:観察の場所|かんさつのばしょ)まで(?:歩く|あるく)のに、?(?:二十分|20分|にじゅっぷん)かかります$/u,
      /^(?:道具|どうぐ)のレンタルに、?(?:千二百円|1200円|せんにひゃくえん)かかります$/u],
    accepted: [['公園に行きます', '公園へ行きます'], ['二十分', '20分'], ['千二百円', '1200円']],
    changes: [[0, '観察するために', '観察したので'], [0, '夜の虫', '夜の星'],
      [1, '虫眼鏡', '双眼鏡'], [2, '二十分', '二十円'], [3, '千二百円', '千二百分']],
  },
  {
    number: 43,
    canonical: '舞台の看板が落ちそうです。予備のフックは大きさがちょうどよさそうです。物置でひもを探してきます',
    models: [/^(?:舞台の看板|ぶたいのかんばん)[がは](?:今にも)?(?:落ち|おち)そうです$/u,
      /^(?:(?:予備のフック|よびのふっく)は(?:大きさ|おおきさ)が|予備のフックの大きさは)ちょうど(?:よ|良)さそうです$/u,
      /^(?:(?:物置|ものおき)でひもを|ひもを物置で|物置に行って、ひもを)(?:探して|さがして)きます$/u],
    accepted: [['看板が落ちそうです', '看板が今にも落ちそうです'], ['物置でひもを', 'ひもを物置で']],
    changes: [[0, '落ちそうです', '落ちるそうです'], [0, '落ちそうです', '落ちました'],
      [1, 'ちょうどよさそうです', '小さすぎるそうです'], [2, '探してきます', '探していきます'],
      [2, '探してきます', '探してきました']],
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

const historicalTopics = [
  [7, 'giving', 'n5-means-and-giving'],
  [24, 'favors', 'n4-favors-and-gifts'],
  [26, 'explanations', 'n4-explanations-and-help'],
  [32, 'advice', 'n4-advice-and-probability'],
  [36, 'efforts', 'n4-goals-and-efforts'],
];

function earlierRecoveryCatalogs() {
  return readdirSync(knowledge).filter(name => /^recovery.*\.json$/u.test(name) &&
    !/^recovery-n4-minna-(?:4[1-9]|[5-9]\d)-/u.test(name)).map(name => read(name.slice(0, -5)));
}

function historicalMaterial() {
  const topics = new Set(historicalTopics.map(([, , topicId]) => topicId));
  const recovery = earlierRecoveryCatalogs().map(({ questions = [], blocks = [], units = [] }) => ({
    questions: questions.filter(item => topics.has(item.topicId)),
    blocks: blocks.filter(block => topics.has(block.topicId)),
    units: units.filter(unit => topics.has(unit.topicId)),
  }));
  const files = readdirSync(knowledge);
  const items = recovery.flatMap(exercises);
  const shown = recovery.flatMap(data => data.blocks.map(block => block.example?.ja).filter(Boolean));
  for (const [number, page] of historicalTopics) {
    for (const part of ['start', 'core', 'application', 'assessment']) items.push(...read(page + '-' + part).items);
    shown.push(...read(page + '-help').lines.map(line => line.text));
    shown.push(...read('minna-' + number + '-words').cards.map(card => card.example.text));
    for (const file of files.filter(name => name.startsWith('lesson-readings-' + number + '-'))) {
      shown.push(...read(file.slice(0, -5)).lines.map(line => line.text));
    }
  }
  return { items, shown };
}

test('II/2 41–43 · Экраны и японские реплики без дословных повторов', () => {
  const previous = earlierRecoveryCatalogs();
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

const historical = historicalMaterial();
for (const [number, page] of independentPractice) {
  test('II/2 ' + number + ' · Закрытые задания практики не повторяют учебные реплики дословно', () => {
    const { catalogs, cards, transfer } = lesson(number);
    const practice = ['start', 'core', 'application'].flatMap(part => read(page + '-' + part).items);
    const assessment = read(page + '-assessment').items;
    assert.equal(assessment.filter(item => item.section === 'final').length, 18);
    assert.equal(assessment.filter(item => item.section === 'delayed').length, 12);
    assert.equal(assessment.length, 30);
    const training = [...practice, ...catalogs.flatMap(({ blocks }) => blocks.map(block => block.exercise))];
    const independent = [...catalogs.flatMap(({ questions }) => questions), ...exercises(transfer), ...assessment];
    const corpus = item => [
      item.prompt, item.ja, item.transcript ?? item.audio?.transcript ?? '',
      ...item.answers.map(answer => item.ja?.includes('＿＿')
        ? item.ja.replace('＿＿', answer) : answer),
    ].filter(Boolean);
    const shown = [
      ...historical.items.flatMap(corpus),
      ...historical.shown,
      ...training.flatMap(corpus),
      ...read(page + '-help').lines.map(line => line.text),
      ...catalogs.flatMap(data => data.readings.lines.map(line => line.text)),
      ...cards.map(card => card.example.text),
    ];
    const screens = new Set([...training, ...historical.items].map(recoveryScreen));
    const phrases = new Set(shown.flatMap(sentences));
    for (const item of independent) {
      const screen = recoveryScreen(item);
      assert.ok(!screens.has(screen), item.id + ' · повтор экрана');
      screens.add(screen);
      const fragments = new Set(corpus(item).flatMap(sentences));
      for (const fragment of fragments) {
        assert.ok(!phrases.has(fragment), item.id + ' · повтор реплики ' + fragment);
        phrases.add(fragment);
      }
    }
  });
}
