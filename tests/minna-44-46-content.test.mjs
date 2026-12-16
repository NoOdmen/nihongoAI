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
  [44, 'n4-excess-ease-and-change', 'excess'],
  [45, 'n4-contingencies-and-setbacks', 'setbacks'],
  [46, 'n4-stages-and-expectations', 'stages'],
].map(([number, topicId, page]) => ({
  number, topicId, page, catalogs: skills.map(skill => ({ skill, ...read(prefix(number) + skill),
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
        version: 'recovery-v45',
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

test('II/2 44 · Избыток, удобство и изменение свойства сохраняют предмет и направление', () => {
  assert.doesNotMatch(lesson(44).transfer.units[0].exercise.prompt, /すぎる|にくい|やすい/u);
  contextualReading(44, 'grammar', '広すぎて', 'ひろすぎて');
  contextualReading(44, 'reading', '確かめやすい', 'たしかめやすい');
  contextualReading(44, 'listening', '包み紙', 'つつみがみ');
  choice(question(44, 'grammar', '01'), '寝すぎて', '寝るすぎて', '寝すぎないで');
  choice(question(44, 'grammar', '02'), '長すぎて', '長いすぎて');
  choice(question(44, 'grammar', '03'), '派手すぎます', '派手なすぎます', '派手くすぎます');
  choice(question(44, 'grammar', '04'), '開けにくいです', '開けやすいです', '開けすぎます');
  choice(question(44, 'reading', '01'), 'Зелёные: ими удобнее пользоваться левой рукой.',
    'Чёрные: ими удобнее пользоваться левой рукой.');
  choice(question(44, 'reading', '02'), 'В горячей воде ткань легко линяет, зато при обычном использовании пачкается с трудом.',
    'В горячей воде ткань сохраняет цвет, но при обычном использовании легко пачкается.');
  choice(question(44, 'reading', '03'), 'Новый стеллаж хотят сделать белым. Старый оставляют прежнего цвета.',
    'Новый стеллаж оставят как есть. Старый покрасят белым.');
  choice(question(44, 'reading', '04'), 'Гость выбирает вторую половину дня, когда можно услышать рассказ о работах.',
    'Гость выбирает утро, хотя рассказ будет во второй половине дня.');
  choice(question(44, 'listening', '01'), 'Сделал слишком много рисовых шариков и оставит дома половину.',
    'Съел слишком много рисовых шариков и возьмёт остальные на экскурсию.');
  choice(question(44, 'listening', '03'), 'Шляпу удобно надевать, но сильным ветром её легко сдувает.',
    'Шляпу удобно надевать, и ветер почти никогда её не сдувает.');
  choice(question(44, 'listening', '04'), 'Сделать звук тише, сохранив темп речи.',
    'Оставить прежнюю громкость, но замедлить речь.');
  writing(question(44, 'writing', '01'), 'キャンプのどうぐをはこにつめすぎてふたがしまりませんでした',
    'キャンプの道具を箱に詰めなくて、ふたが閉まりませんでした');
  writing(question(44, 'writing', '02'), 'このふくろのもちてはほそすぎます', 'この袋の持ち手は細いすぎます');
  writing(question(44, 'writing', '03'), 'このざいりょうはあついところでひびがはいりやすいです',
    'この材料は暑い所でひびが入りにくいです');
  writing(question(44, 'writing', '04'), 'しゃしんのはいけいをもっとあざやかにしてください',
    '写真の背景をもっと鮮やかくしてください', '写真の背景がもっと鮮やかになりました');
  speaking(question(44, 'speaking', 'tight-lid'), 'びんのふたをつよくしめすぎてあけにくくなりました',
    'びんのふたを強く締めすぎて開けやすくなりました');
  speaking(question(44, 'speaking', 'wider-pattern'), 'かたがみをにセンチひろくしてください',
    '型紙を三センチ広くしてください', '型紙が二センチ広くなりました');
  speaking(question(44, 'speaking', 'choose-round-plate'), 'まるいさらにします', '四角い皿にします');
});

test('II/2 45 · Указание на случай сбоя и уступка различают условие и результат', () => {
  contextualReading(45, 'grammar', '領収書', 'りょうしゅうしょ');
  contextualReading(45, 'listening', '集中できませんでした', 'しゅうちゅうできませんでした');
  contextualReading(45, 'speaking', '続けてください', 'つづけてください');
  choice(question(45, 'grammar', '01'), '場合は', 'のに');
  choice(question(45, 'grammar', '02'), '大きい場合は', '大きいな場合は');
  choice(question(45, 'grammar', '03'), 'な', 'に', 'だ');
  choice(question(45, 'grammar', '04'), 'なのに', 'だから', 'のに');
  choice(question(45, 'reading', '01'), 'Взять бирку у стойки и внутри здания прикрепить её к багажу.',
    'Получить бирку, только когда выйдешь из здания.');
  choice(question(45, 'reading', '02'), 'Если коробка намокла.', 'Если сухая коробка оказалась под подставкой.');
  choice(question(45, 'reading', '03'), 'Группе подождать у главных ворот, начало в два.',
    'Группе подождать у главных ворот, начало в полдень.');
  choice(question(45, 'reading', '04'), 'Думал, что по памятке будет легко разобраться, но так и не понял, как пользоваться вещью.',
    'Слышал, что памятка трудная, но разобрался сразу.');
  choice(question(45, 'listening', '01'), 'У входа в выставочный зал назвать имя и получить новую карточку.',
    'Назвать имя после закрытия и забрать старую карточку.');
  choice(question(45, 'listening', '02'), 'Можно набрать текст на компьютере и распечатать его самостоятельно.',
    'Можно набрать текст на компьютере, а распечатает дежурный.');
  choice(question(45, 'listening', '04'), 'В день, когда дом культуры закрыт, свет горел только на втором этаже.',
    'В день, когда дом культуры закрыт, свет горел только на первом этаже.');
  writing(question(45, 'writing', '01'), 'まどをあけるばあいは、さきにかびんをうつしてください',
    '窓を開けたのに、先に花瓶を移してください');
  writing(question(45, 'writing', '02'), 'ごぜんちゅうのはいたつのばあいは、なんもんのまえでまってください',
    '午前中の配達な場合は、南門の前で待ってください', '午後の配達の場合は、南門の前で待ってください');
  writing(question(45, 'writing', '03'), 'へやはあかるいのに、こまかいじがよくみえません',
    '部屋は明るいので、細かい字がよく見えません', '部屋は明るいのに、細かい字がよく見えます');
  writing(question(45, 'writing', '04'), 'しょにちなのに、もうながいれつができていました',
    '初日だから、もう長い列ができていました');
  speaking(question(45, 'speaking', 'stuck-lid'), 'ふたがもちあがらないばあいは、かかりのひとをよんでください',
    'ふたが持ち上がる場合は、係の人を呼んでください');
  speaking(question(45, 'speaking', 'unused-tool'), 'このどうぐはべんりなのに、だれもつかいません',
    'この道具は便利なので、みんな使います');
});

test('II/2 45 · Назначение предмета и неожиданный исход различаются в одном сообщении', () => {
  const item = read('setbacks-assessment').items.find(item => item.id === 'setbacks-final-16');
  assert.ok(item);
  assert.match(item.ja, /作るのに使います。.*なのに、.*切れました/u);
  choice(item, 'Сначала назначение нити, затем неожиданно быстрый разрыв.',
    'Сначала о разрыве, затем о новом назначении нити.', 'Обе части сообщают, зачем нужна нить.');
});

test('II/2 45 · Слово в условии, размер и основание ожидания читаются однозначно', () => {
  const vocabulary = read('setbacks-start').items.find(item => item.id === 'setbacks-vocabulary-05');
  assert.ok(vocabulary);
  assert.match(vocabulary.prompt, /что значит.*乗り換える/iu);
  assert.match(vocabulary.ja, /乗り換える場合は.*番号を見てください/u);
  choice(vocabulary, 'Пересесть на другой поезд.');

  const speech = read('setbacks-application').items.find(item => item.id === 'setbacks-speaking-06');
  assert.ok(speech);
  assert.match(speech.prompt, /небольш/iu);
  assert.ok(speech.answers.includes('荷物は小さいのにロッカーに入りません'));
  assert.ok(speech.answers.every(answer => !/軽い|かるい/u.test(answer)));

  const { items } = read('setbacks-assessment');
  const dinner = items.find(item => item.id === 'setbacks-final-14');
  assert.ok(dinner);
  assert.match(dinner.prompt, /ожид|рассчитыв/iu);
  assert.match(dinner.prompt, /семейн\p{L}* ужин/iu);
  assert.ok(dinner.answers.includes('兄は料理が上手なのに今日は何も作りませんでした'));

  const instructions = items.filter(item => item.kind === 'input' && ['event', 'state'].includes(item.focus));
  assert.equal(instructions.length, 8);
  for (const { id, answers } of instructions) {
    const ordinary = answers.filter(answer => /(?:場合|ばあい)は/u.test(answer));
    assert.ok(ordinary.length > 0, id);
    for (const answer of ordinary) {
      assert.ok(answers.includes(answer.replace(/(場合|ばあい)は、?/u, '$1、')), id + ' · ' + answer);
    }
    assert.ok(answers.every(answer => !/(?:場合|ばあい)(?![は、])/u.test(answer)), id);
  }
});

test('II/2 46 · Фаза действия, недавность и обоснование ожидания читаются отдельно', () => {
  for (const skill of ['speaking', 'writing']) {
    for (const { id, prompt } of catalog(46, skill).questions) {
      assert.doesNotMatch(prompt, /ところ|ばかり|はず/u, id);
    }
  }
  contextualReading(46, 'grammar', '客席', 'きゃくせき');
  contextualReading(46, 'reading', '案内図', 'あんないず');
  contextualReading(46, 'speaking', '調べて', 'しらべて');
  choice(question(46, 'grammar', '01'), 'かけるところです', 'かけたところです', 'かけているところです');
  const currentPhase = question(46, 'grammar', '02');
  assert.match(currentPhase.ja, /半分にはもう番号.*空いている欄/u);
  choice(currentPhase, '書いているところです', '書き始めるところです', '書き終わったところです');
  choice(question(46, 'grammar', '03'), 'ばかりです', 'ところです', 'はずです');
  choice(question(46, 'grammar', '04'), 'きれいなはずです', 'きれいはずです', 'きれいのはずです');
  choice(question(46, 'reading', '01'), 'Листы только что сложили. На конверты сейчас клеят номерные наклейки.',
    'Листы сейчас складывают. Наклейки только что закончили клеить.');
  choice(question(46, 'reading', '02'), 'Для сотрудника касса всё ещё новая, и он ещё не освоил управление.',
    'Сотрудник только собирается купить кассу.');
  choice(question(46, 'reading', '03'), 'Сад должен быть уже открыт, потому что назначенное время прошло.',
    'Сад сейчас открывают, и посетитель это видит.');
  choice(question(46, 'reading', '04'), 'Каваду, так сказано в более свежем объявлении о замене.',
    'Мидзуно по первоначальному расписанию.');
  choice(question(46, 'listening', '01'), 'Ещё не начали, сейчас начнут.', 'Уже натягивают.', 'Только что закончили.');
  choice(question(46, 'listening', '02'), 'Сейчас взвешивает два макета.',
    'Только что закончил взвешивать оба макета.');
  choice(question(46, 'listening', '03'), 'Её только что отсканировали.', 'Её сейчас сканируют.');
  choice(question(46, 'listening', '04'), 'Начали заниматься там две недели назад и считают это недавней переменой.',
    'Собираются впервые заняться там через две недели.');
  choice(catalog(46, 'listening').blocks[0].exercise, 'На складе, потому что в накладной есть отметка о выполненной доставке туда.',
    'У перевозчика, потому что накладная только оформлена.');
  writing(question(46, 'writing', '01'), 'いま、げんかんにおおきなかがみをとりつけているところです',
    '今、玄関に大きな鏡を取り付けたところです');
  writing(question(46, 'writing', '02'), 'せんしゅう、てんじのかかりになったばかりです',
    '先週、展示の係になったところです');
  writing(question(46, 'writing', '03'), 'このはこのなかみはちいさいベルのはずです',
    'この箱の中身は小さいベルはずです', 'この箱の中身は小さいベルかもしれません');
  writing(question(46, 'writing', '04'), 'いま、しゅっせきひょうをおくったところです',
    '今、出席表を送っているところです');
  speaking(question(46, 'speaking', 'car-window'), 'いまからくるまのまどをふくところです',
    '今車の窓を拭いているところです', '今車の窓を拭いたところです');
  speaking(question(46, 'speaking', 'heavy-bag'), 'このふくろはおもいはずです', 'この袋は重いかもしれません');
});

test('II/2 46 · Разные записи продолжающегося действия и срока сохраняют исходный смысл', () => {
  const { items } = read('stages-assessment');
  const ongoing = items.find(item => item.id === 'stages-final-02');
  const expectation = items.find(item => item.id === 'stages-delayed-10');
  assert.ok(ongoing);
  assert.ok(expectation);
  writing({ ...ongoing, reviewUnlisted: true }, 'こどもたちはいまだんぼーるにほしをかいているところです',
    '子どもたちは今段ボールに星を描いたところです');
  writing({ ...expectation, reviewUnlisted: true }, '正午までに水道が使えるはずです',
    '正午から水道が使えるはずです', '正午までに水道が使えないはずです');
});

const clauses = value => value.split(/[。！？?!\n]+/u).map(clause => clause.trim()).filter(Boolean);
const transfers = [
  {
    number: 44,
    canonical: '針金を曲げすぎました。この台の上では白い糸が見にくいです。背景を暗くしてください。青い台紙にします',
    alternate: 'はりがねをまげすぎました。このだいのうえではしろいいとがみにくいです。はいけいをくらくしてください。あおいだいしにします',
    meanings: [
      /(?:針金|はりがね)[をは](?:曲げ|まげ)すぎました$/u,
      /^(?=.*(?:白い|しろい)(?:糸|いと))(?=.*(?:台の上|だいのうえ)).*(?:見|み)にくいです$/u,
      /^(?:背景|はいけい)[をは](?:少し)?(?:暗く|くらく)してください$/u,
      /^(?:じゃあ)?(?:青い|あおい)(?:台紙|だいし)にします$/u,
    ],
    swaps: [[0, '曲げすぎました', '曲げませんでした'], [1, '見にくいです', '見やすいです'],
      [2, '暗くしてください', '暗くなりました'], [3, '青い台紙', '赤い台紙']],
  },
  {
    number: 45,
    canonical: 'のりがなくなった場合は、隣の机から借りてください。ひもが短い場合は、長いひもに替えてください。初心者なのに、一人でたこを作れました。一時間待ったのに、風が吹きませんでした',
    alternate: 'のりがなくなったばあいは、となりのつくえからかりてください。ひもがみじかいばあいは、ながいひもにかえてください。しょしんしゃなのに、ひとりでたこをつくれました。いちじかんまったのに、かぜがふきませんでした',
    meanings: [
      /^のりがなくなった(?:場合|ばあい)は、?(?:隣の机|となりのつくえ)(?:から|の人に)(?:借り|かり)てください$/u,
      /^(?:ひも|紐)が(?:短い|みじかい)(?:場合|ばあい)は、?(?:長い|ながい)(?:ひも|紐)に(?:替え|かえ)てください$/u,
      /^(?:私は)?(?:初心者|しょしんしゃ)なのに、?(?:一人|ひとり)で(?:たこ|凧)を(?:作れ|つくれ)ました$/u,
      /^(?:一時間|いちじかん)(?:も)?(?:待った|まった)のに、?(?:風|かぜ)が(?:吹き|ふき)ませんでした$/u,
    ],
    swaps: [[0, 'なくなった場合は', 'なくならない場合は'], [1, '長いひも', '短いひも'],
      [2, '初心者なのに', '初心者なので'], [3, '風が吹きませんでした', '風が吹きました']],
  },
  {
    number: 46,
    canonical: '今、話す順番を決めているところです。二台目のマイクは今月買ったばかりです。放送の場所は第二スタジオのはずです',
    alternate: 'いま、はなすじゅんばんをきめているところです。にだいめのマイクはこんげつかったばかりです。ほうそうのばしょはだいにスタジオのはずです',
    meanings: [
      /^(?:今|いま)、?(?:話す|はなす)(?:順番|じゅんばん)を(?:決め|きめ)ているところです$/u,
      /^(?:二台目|2台目|にだいめ)のマイクは(?:今月|こんげつ)(?:買った|かった)ばかりです$/u,
      /^(?=.*(?:放送|ほうそう))(?=.*(?:第二|第2|だいに)スタジオ).*はずです$/u,
    ],
    swaps: [[0, '決めているところです', '決めたところです'], [1, '今月買ったばかりです', '今月買うところです'],
      [1, '今月買ったばかりです', '今月買いました'],
      [1, '二台目のマイク', '一台目のマイク'], [2, '第二スタジオ', '第一スタジオ'],
      [2, 'のはずです', 'かもしれません'], [2, 'のはずです', 'です']],
  },
];

for (const { number, canonical, alternate, meanings, swaps } of transfers) {
  test('II/2 ' + number + ' · Перенос различает все части и сохраняет варианты записи', () => {
    const { intro, title, exercise } = lesson(number).transfer.units[0];
    const visible = speakingKey([title, intro, exercise.prompt, exercise.ja].join('\n'));
    assert.equal(exercise.multiline, true);
    assert.equal(exercise.reviewUnlisted, true);
    validateExercise(exercise);
    for (const answer of exercise.answers) {
      writing(exercise, answer);
      const parts = clauses(answer);
      assert.equal(parts.length, meanings.length, answer);
      for (const [index, meaning] of meanings.entries()) {
        assert.match(parts[index], meaning, answer);
        assert.ok(!visible.includes(speakingKey(parts[index])), exercise.id + ' · открытая реплика ' + parts[index]);
      }
    }

    writing(exercise, alternate);
    const parts = clauses(canonical);
    const mutations = swaps.map(([index, old, replacement]) => {
      assert.ok(parts[index].includes(old), exercise.id + ' · ' + old);
      return parts.map((part, position) => position === index ? part.replace(old, replacement) : part).join('。');
    });
    const incomplete = parts.map((_, omitted) => parts.filter((__, index) => index !== omitted).join('。'));
    writing(exercise, canonical, ...mutations, ...incomplete, [parts[1], parts[0], ...parts.slice(2)].join('。'));
  });
}

const sentences = value => value.split(/[。！？\n]+/u).filter(text => japanese.test(text))
  .map(text => speakingKey(text.replace(/^\s*[ABＡＢ][：:]\s*/u, ''))).filter(text => text.length >= 12);
const exercises = ({ questions = [], blocks = [], units = [] }) =>
  [...questions, ...blocks.map(block => block.exercise), ...units.map(unit => unit.exercise)]
    .filter(item => typeof item?.ja === 'string' && typeof item.prompt === 'string');

const historicalTopics = [
  [19, 'experience', 'n4-experience-and-changes'],
  [25, 'conditions', 'n4-conditional-plans'],
  [32, 'advice', 'n4-advice-and-probability'],
  [35, 'provisos', 'n4-conditions-and-advice'],
  [42, 'purposes', 'n4-purpose-and-use'],
  [43, 'appearances', 'n4-appearances-and-returns'],
];

function earlierRecoveryCatalogs() {
  return readdirSync(knowledge).filter(name => /^recovery.*\.json$/u.test(name) &&
    !/^recovery-n4-minna-(?:4[4-9]|[5-9]\d)-/u.test(name)).map(name => read(name.slice(0, -5)));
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

test('II/2 44–46 · Экраны и японские реплики без дословных повторов', () => {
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

test('II/2 44–46 · Закрытые задания практики не повторяют учебные реплики дословно', () => {
  const historical = historicalMaterial();
  const corpus = item => [
    item.prompt, item.ja, item.transcript ?? item.audio?.transcript ?? '',
    ...item.answers.map(answer => item.ja?.includes('＿＿') ? item.ja.replace('＿＿', answer) : answer),
  ].filter(Boolean);
  const lessonsMaterial = lessons.map(({ page, catalogs, cards, transfer }) => {
    const practice = ['start', 'core', 'application'].flatMap(part => read(page + '-' + part).items);
    const assessment = read(page + '-assessment').items;
    assert.equal(assessment.filter(item => item.section === 'final').length, 18, page);
    assert.equal(assessment.filter(item => item.section === 'delayed').length, 12, page);
    assert.equal(assessment.length, 30, page);
    const training = [...practice, ...catalogs.flatMap(({ blocks }) => blocks.map(block => block.exercise))];
    const independent = [...catalogs.flatMap(({ questions }) => questions), ...exercises(transfer), ...assessment];
    const shown = [
      ...training.flatMap(corpus),
      ...read(page + '-help').lines.map(line => line.text),
      ...catalogs.flatMap(data => data.readings.lines.map(line => line.text)),
      ...cards.map(card => card.example.text),
    ];
    return { training, independent, shown };
  });
  const screens = new Set([...historical.items, ...lessonsMaterial.flatMap(({ training }) => training)].map(recoveryScreen));
  const shown = [...historical.items.flatMap(corpus), ...historical.shown, ...lessonsMaterial.flatMap(lesson => lesson.shown)];
  const phrases = new Set(shown.flatMap(sentences));
  for (const item of lessonsMaterial.flatMap(({ independent }) => independent)) {
    const screen = recoveryScreen(item);
    assert.ok(!screens.has(screen), item.id + ' · повтор экрана');
    screens.add(screen);
    for (const fragment of new Set(corpus(item).flatMap(sentences))) {
      assert.ok(!phrases.has(fragment), item.id + ' · повтор реплики ' + fragment);
      phrases.add(fragment);
    }
  }
});
