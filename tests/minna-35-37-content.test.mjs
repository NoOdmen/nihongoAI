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
  [35, 'n4-conditions-and-advice'],
  [36, 'n4-goals-and-efforts'],
  [37, 'n4-passive-events'],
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
        version: 'recovery-v42',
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

test('II/2 35 · Условия глагола и признака, уточняющий вопрос, совет по намерению', () => {
  contextualReading(35, 'grammar', '来る', 'くる');
  contextualReading(35, 'grammar', '来れば', 'くれば');
  contextualReading(35, 'grammar', '早ければ', 'はやければ');
  contextualReading(35, 'writing', '聞けば', 'きけば');
  choice(question(35, 'grammar', '01'), '書けば', '書いて');
  choice(question(35, 'grammar', '02'), '払わなければ', '払えば');
  choice(question(35, 'grammar', '03'), '薄ければ', '薄くて');
  choice(question(35, 'grammar', '04'), '静かなら', '静かななら', '静かければ');

  const envelope = question(35, 'reading', '01');
  assert.match(stimulus(envelope), /印をつければ、今日.*印がなければ、明日/u);
  choice(envelope, 'С красной отметкой конверт отправят сегодня, без неё — завтра.',
    'С красной отметкой конверт отправят завтра, без неё — сегодня.');
  const food = question(35, 'reading', '04');
  assert.match(stimulus(food), /焼き魚なら、川の近く.*おそばなら、駅前/u);
  choice(food, 'Для рыбы на гриле советуют столовую у реки. Для собы — заведение у станции.',
    'Для рыбы на гриле советуют заведение у станции. Для собы — столовую у реки.',
    'Для обоих блюд советуют столовую у реки.');
  choice(question(35, 'listening', '03'), 'Принимают книги в хорошем состоянии. Если коробка тяжёлая, за ней приедут на машине.',
    'Принимают книги в любом состоянии. На машине забирают только лёгкие коробки.');
  choice(question(35, 'listening', '04'), 'Включить таймер камеры. Для этого нажать маленькую кнопку справа.',
    'Снять фото сразу. Для этого нажать маленькую кнопку слева.');

  writing(question(35, 'writing', '01'), 'テーブルを横にずらせば、台車が通れます',
    'テーブルを横にずらさなければ、台車が通れます');
  writing(question(35, 'writing', '02'), '朝、ちゅうもんひょうを出さなければ、パンは届きません',
    '朝、注文票を出せば、パンは届きません', '朝、注文票を出さなければ、パンは届きます');
  writing(question(35, 'writing', '03'), '合唱の申し込みはどこに送ればいいですか？',
    '合唱の申し込みはいつ送ればいいですか', '合唱の申し込みをここに送ってもいいですか');
  writing(question(35, 'writing', '04'), '家族へのお土産なら、お茶のセットがいいです',
    '友達へのお土産なら、お茶のセットがいいです', '家族へのお土産なら、お菓子のセットがいいです');
  speaking(question(35, 'speaking', 'cool-dough'), '生地をひやせば形が崩れません',
    '生地を冷やさなければ形が崩れません', '生地を冷やせば形が崩れます');
  speaking(question(35, 'speaking', 'ferry-after-breakfast'), '朝食が早ければ八時のフェリーにまにあいます',
    '朝食が遅ければ八時のフェリーに間に合います', '朝食が早ければ九時のフェリーに間に合います');
  speaking(question(35, 'speaking', 'games-indoor-outdoor'), '室内ならおりがみがいいです。屋外ならシャボン玉がいいです',
    '室内ならシャボン玉がいいです。屋外なら折り紙がいいです');
});

test('II/2 36 · Цель, новое умение, сознательное усилие и просьба', () => {
  contextualReading(36, 'grammar', '選べる', 'えらべる');
  contextualReading(36, 'grammar', '漏れない', 'もれない');
  contextualReading(36, 'reading', '通える', 'かよえる');
  choice(question(36, 'grammar', '01'), 'ように', 'ようになって');
  choice(question(36, 'grammar', '02'), '湿らないように', '湿るように', '湿らないようになって');
  choice(question(36, 'grammar', '03'), 'ほどけるようになりました', 'ほどくようにしています');
  choice(question(36, 'grammar', '04'), '拭かないようにしています', '拭かないようにしてください');

  choice(question(36, 'reading', '01'), 'Чтобы читать дома, каждому можно взять до трёх книг.',
    'Чтобы читать только в библиотеке, можно взять до трёх книг.');
  choice(question(36, 'reading', '02'), 'Нацуми научилась узнавать птиц по голосу.',
    'Нацуми научилась узнавать птиц по внешнему виду.');
  const notebook = question(36, 'reading', '03');
  assert.match(stimulus(notebook), /見直すようにしています。疲れた日は見直しません/u);
  choice(notebook, 'Старается перечитывать записи, но пропускает это в дни, когда устал.',
    'Перечитывает записи без исключений.');
  choice(question(36, 'listening', '01'), 'Резиновый упор на полу, чтобы дверь не ударялась о стену.',
    'Резиновый упор на полу, чтобы дверь сильнее прижималась к стене.');
  choice(question(36, 'listening', '02'), 'Теперь лучше понимает сюжет старых фильмов благодаря субтитрам.',
    'Теперь понимает сюжет без субтитров, потому что стал лучше слышать.');
  choice(question(36, 'listening', '04'), 'Звонить не позднее предыдущего дня.',
    'Звонить по возможности до конца дня, на который назначена бронь.');

  writing(question(36, 'writing', '01'), 'うしろのれつからもえがみえるようにだいをたかくしました',
    '後ろの列から絵が見えるようになりました', '後ろの列から絵が見えないように、台を高くしました');
  writing(question(36, 'writing', '02'), 'もようにきずがつかないようにカップを柔らかい布でつつみます',
    '模様に傷がつくように、カップをやわらかい布で包みます');
  writing(question(36, 'writing', '03'), 'ハーブのかおりがくべつできるようになりました',
    'ハーブの香りを区別できません', 'ハーブの香りを区別するようにしています');
  writing(question(36, 'writing', '04'), 'まいばんれんしゅうにひつようなものをかばんにいれるようにしています',
    '毎晩、練習に必要な物をかばんに入れるようになりました',
    '毎晩、練習に必要な物をかばんに入れるようにしてください');
  speaking(question(36, 'speaking', 'thread-needle'), 'はりにいとがとおせるようになりました',
    '針に糸を通すようにしています', '針に糸を通せないようになりました');
  speaking(question(36, 'speaking', 'train-video'), 'あさのでんしゃでどうがをみないようにしています',
    '朝の電車では動画を見るようにしています', '朝の電車では動画が見えるようになりました');
  speaking(question(36, 'speaking', 'threshold-shoes'), '入り口では、くつをしきいのうえにおかないようにしてください',
    '入口では、靴を敷居に置かないようにしています');
});

test('II/2 37 · Получатель действия, обладатель вещи и пассив без исполнителя', () => {
  contextualReading(37, 'grammar', '呼びました', 'よびました');
  contextualReading(37, 'grammar', '呼ばれました', 'よばれました');
  contextualReading(37, 'grammar', '拾われる', 'ひろわれる');
  contextualReading(37, 'speaking', '歌われています', 'うたわれています');
  choice(question(37, 'grammar', '01'), '選ばれました', '選びました', '選ばせました');
  choice(question(37, 'grammar', '02'), '引っ張られました', '引っ張りました', '引っ張らせました');
  choice(question(37, 'grammar', '03'), '使われます', '使いました', '使われました');
  choice(question(37, 'grammar', '04'), '建てられました', '建てられます', '建てます');

  const reporter = question(37, 'reading', '01');
  assert.match(stimulus(reporter), /山下さんは町の新聞の記者に.*聞かれました/u);
  choice(reporter, 'Журналист расспрашивал Ямаситу.', 'Ямасита расспрашивал журналиста.');
  const luggage = question(37, 'reading', '02');
  assert.match(stimulus(luggage), /ナナさんは急いでいた人に旅行かばんを持っていかれました/u);
  choice(luggage, 'Тот человек унес чемодан Наны, приняв его за свой.', 'Нана случайно унесла чужой чемодан.');
  choice(question(37, 'reading', '03'), 'Узор покажут весной, а фотографию входа сделали в прошлом году.',
    'Фотографию сделают весной, а узор показали в прошлом году.');
  choice(question(37, 'reading', '04'), 'Собака укусила Мицу за руку.', 'Собака укусила хозяина за руку.',
    'Мицу укусил собаку за лапу.');
  choice(question(37, 'listening', '01'), 'Член жюри вызвал Рину к стойке регистрации.',
    'Рина позвала члена жюри к стойке регистрации.');
  choice(question(37, 'listening', '02'), 'Младший брат надел сапоги Масато, думая, что они его собственные.',
    'Масато надел сапоги младшего брата.');
  choice(question(37, 'listening', '04'), 'Обычно весной, в этот раз летом.',
    'Обычно летом, в этот раз весной.');

  writing(question(37, 'writing', '01'), '授業のあとで、ナオさんは校長先生に呼ばれました',
    '授業のあとで、校長先生はナオさんに呼ばれました');
  writing(question(37, 'writing', '02'), '美術館で私は子供に足を踏まれました',
    '私は美術館で子どもの足を踏みました', '子どもは美術館で私に足を踏まれました');
  writing(question(37, 'writing', '03'), '来月、公民館で古本市がひらかれます',
    '先月、公民館で古本市が開かれました');
  writing(question(37, 'writing', '04'), 'その灯台は百年前にたてられました', 'その灯台は百年前から使われています');
  speaking(question(37, 'speaking', 'harbor-tourist'), '波止場で私は観光客に呼び止められました',
    '私は波止場で観光客を呼び止めました', '観光客は波止場で私に呼び止められました');
  speaking(question(37, 'speaking', 'piggy-bank'), '私はいとこに貯金箱をこわされました',
    '私はいとこの貯金箱を壊しました', 'いとこは私に貯金箱を壊されました');
  speaking(question(37, 'speaking', 'delivery-uniform'), 'この制服は今でも配達の仕事で使われています',
    'この制服は昔、配達の仕事で使われていました');
});

const independentPractice = [
  [35, 'provisos', [
    ['final-05', 'condition', 'ねじをしめれば、とってがぐらぐらしません',
      'ねじを締めなければ取っ手がぐらぐらしません'],
    ['final-06', 'condition', 'みしんにいとをとおさなければ、ぬのはぬえません',
      'ミシンに糸を通せば、布は縫えません'],
    ['delayed-03', 'condition', 'すずしければ、きりばなはげつようびまでもちます',
      '暑ければ、切り花は月曜日までもちます'],
    ['delayed-04', 'condition', '明るければ時計がとおくからでも見えます',
      '暗ければ遠くからでも時計が見えます'],
    ['final-11', 'question', 'いつまでに注文をとりけせばいいですか',
      'いつから注文を取り消せばいいですか'],
    ['final-17', 'advice', 'めざましどけいのしゅうりなら、はしのそばのみせがいいですよ',
      '目覚まし時計の修理なら駅のそばの店がいいですよ'],
  ]],
  [36, 'efforts', [
    ['final-04', 'purpose', 'こどもがひかりでおきないようにライトをかべにむけます',
      '子どもが光で起きるように、ライトを壁に向けます'],
    ['delayed-01', 'purpose', 'ひにちをまちがえないように瓶につくったひをかきます',
      '日にちを間違えないようになりました'],
    ['delayed-04', 'purpose', 'けっかをたしかめられるようにトレーのふかさをにかいはかります',
      '結果を確かめられないように、トレーの深さを二回測ります'],
    ['delayed-02', 'change', 'ひとりでカヌーをまっすぐこげるようになりました',
      '一人でカヌーをまっすぐこぐようにしています'],
    ['final-02', 'change', 'りょうてでおおきなボールをとれるようになりました',
      '両手で大きなボールを取るようにしています'],
    ['delayed-03', 'effort', 'まいつきさいごのひにメーターのすうじをかくようにしています',
      '毎月最後の日にメーターの数字を書くようになりました'],
  ]],
  [37, 'passive', [
    ['final-01', 'direct', 'わたしはセンターのしょくいんにまねかれました',
      'センターの職員は私に招かれました'],
    ['delayed-03', 'affected', 'わたしはとなりのひとにわたしの手ぶくろをかくされました',
      '私は隣の人の手袋を隠しました'],
    ['final-05', 'event', 'せんげつ、このきょうざいがしゅっぱんされました',
      'この教材は来月出版されます'],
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

test('II/2 36 · На слух различаются привычка, усилие и просьба, устная практика меняет ситуацию', () => {
  const { items } = read('efforts-application');
  const bookmark = items.find(item => item.id === 'efforts-listening-03');
  assert.ok(bookmark);
  assert.equal(bookmark.focus, 'effort');
  assert.match(bookmark.transcript, /しおりを抜くようにしています/u);
  choice(bookmark, 'Он сознательно старается вынимать закладку при возврате.',
    'У него появилась привычка вынимать закладку при возврате.',
    'Он просит других вынимать закладку при возврате.');

  const caps = items.find(item => item.id === 'efforts-speaking-05');
  assert.ok(caps);
  assert.equal(caps.focus, 'effort');
  assert.equal(caps.kind, 'speak');
  assert.match(caps.prompt, /крышки/u);
  assert.match(caps.prompt, /подел/u);
  assert.equal(grade(caps, '週末には、工作用のびんのふたを集めるようにしています'), true);
  assert.equal(grade(caps, 'しゅうまつには、こうさくようのびんのふたをあつめるようにしています'), true);
  assert.equal(grade(caps, '週末には、工作用のびんのふたを集めるようになりました'), false);
  assert.doesNotMatch([caps.prompt, ...caps.answers].join('\n'), /бабушк|祖母|そぼに電話|そぼにでんわ/iu);
});

const clauses = value => value.split(/[。！？?!\n]+/u).map(clause => clause.trim()).filter(Boolean);
const transfers = [
  {
    number: 35,
    canonical: '白い絵の具を混ぜれば、色が明るくなります。袋はどこで乾かせばいいですか。細かい文字なら、細い筆がいいです',
    models: [/^(?:白い絵の具|しろいえのぐ)を(?:混ぜ|まぜ)れば、?(?:色|いろ)[がは](?:明るく|あかるく)なります$/u,
      /^(?:(?:袋|ふくろ)[はを]どこで|どこで袋を)(?:乾か|かわか)せばいいですか$/u,
      /^(?:細かい(?:文字|字)|こまかいもじ)なら、?(?:細い|ほそい)(?:筆|ふで)がいいですよ?$/u],
    accepted: [['白い絵の具を混ぜれば、色が明るくなります', 'しろいえのぐをまぜればいろがあかるくなります'],
      ['袋はどこで', 'どこで袋を']],
    changes: [[0, '混ぜれば', '混ぜなければ'], [0, '色が明るく', '色が暗く'],
      [1, 'どこで', 'いつ'], [1, '乾かせばいいですか', '乾かしてもいいですか'],
      [2, '細かい文字', '大きい文字'], [2, '細い筆', '太い筆']],
  },
  {
    number: 36,
    canonical: '日付で録音が探せるように、ファイル名の最初に日付を入れます。古いテープの音が聞き取れるようになりました。新しい録音と古い録音を同じフォルダーに入れないようにしています。いつも予備のコピーを作るようにしてください',
    models: [/^(?:日付|ひづけ)で(?:録音|ろくおん)[がを](?:探せる|さがせる)ように、?ファイル(?:名の最初|めいのさいしょ)に(?:日付|ひづけ)を(?:入れ|いれ)ます$/u,
      /^(?:古い|ふるい)テープの(?:音|おと)[がを](?:聞き取れる|ききとれる)ようになりました$/u,
      /^(?:新しい録音と古い録音を同じ|あたらしいろくおんとふるいろくおんをおなじ)フォルダ[ー]?に(?:入れ|いれ)ないようにしています$/u,
      /^(?:いつも(?:予備|よび)のコピーを|予備のコピーはいつも)(?:作る|つくる)ようにしてください$/u],
    accepted: [['録音が探せる', '録音を探せる'], ['同じフォルダー', '同じフォルダ']],
    changes: [[0, '探せるように', '探せないように'], [0, '名の最初', '名の最後'],
      [1, '聞き取れるようになりました', '聞き取れるようにしています'],
      [2, '入れないようにしています', '入れるようにしています'],
      [3, '作るようにしてください', '作るようにしています']],
  },
  {
    number: 37,
    canonical: '私は工房の先生にほめられました。私は子どもに案内図を破られました。資料館は去年建てられました。作品展は毎年秋に開かれます',
    models: [/^(?:私は|わたしは)?(?:工房の先生|こうぼうのせんせい)に(?:ほめ|褒め)られました$/u,
      /^(?:私は|わたしは)?(?:子ども|子供|こども)に(?:案内図|あんないず)を(?:破ら|やぶら)れました$/u,
      /^(?:(?:資料館|しりょうかん)は(?:去年|きょねん|昨年)(?:建て|たて)|去年、資料館が建て)られました$/u,
      /^(?:(?:作品展は毎年秋|さくひんてんはまいとしあき)に|毎年秋に作品展が)(?:開か|ひらか)れます$/u],
    accepted: [['工房の先生にほめられました', '工房の先生に褒められました'],
      ['私は子どもに案内図を破られました', '子どもに案内図を破られました']],
    changes: [[0, '工房の先生にほめられました', '工房の先生をほめました'],
      [1, '私は子どもに案内図を破られました', '子どもは私に案内図を破られました'],
      [2, '去年', '来年'], [2, '建てられました', '使われました'],
      [3, '毎年秋', '毎年春'], [3, '開かれます', '開かれました']],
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

test('II/2 35–37 · Экраны и японские реплики без дословных повторов', () => {
  const previous = readdirSync(knowledge).filter(name => /^recovery.*\.json$/u.test(name) &&
    !/^recovery-n4-minna-(?:3[5-9]|[4-9]\d)-/u.test(name)).map(name => read(name.slice(0, -5)));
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

for (const [number, page] of independentPractice) {
  test('II/2 ' + number + ' · Закрытые задания практики не повторяют учебные реплики дословно', () => {
    const { catalogs, cards, transfer } = lesson(number);
    const practice = ['start', 'core', 'application'].flatMap(part => read(page + '-' + part).items);
    const assessment = read(page + '-assessment').items;
    const training = [...practice, ...catalogs.flatMap(({ blocks }) => blocks.map(block => block.exercise))];
    const independent = [...catalogs.flatMap(({ questions }) => questions), ...exercises(transfer), ...assessment];
    const corpus = item => [
      item.prompt, item.ja, item.transcript ?? item.audio?.transcript ?? '',
      ...item.answers.map(answer => item.ja?.includes('＿＿')
        ? item.ja.replace('＿＿', answer) : answer),
    ].filter(Boolean);
    const shown = [
      ...training.flatMap(corpus),
      ...read(page + '-help').lines.map(line => line.text),
      ...catalogs.flatMap(data => data.readings.lines.map(line => line.text)),
      ...cards.map(card => card.example.text),
    ];
    const screens = new Set(training.map(recoveryScreen));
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
