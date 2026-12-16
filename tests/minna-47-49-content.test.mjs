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
import { createPracticeEngine } from '../lib/wishes.mjs';

const knowledge = new URL('../knowledge/', import.meta.url);
const skills = ['grammar', 'reading', 'writing', 'listening', 'speaking'];
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const hiragana = /^[ぁ-ゖー]+$/u;
const particles = new Map([['は', 'わ'], ['を', 'お'], ['へ', 'え']]);
const prefix = number => 'recovery-n4-minna-' + number + '-';
const read = file => JSON.parse(readFileSync(new URL(file + '.json', knowledge), 'utf8').replace(/^\uFEFF/u, ''));
const stimulus = item => item.audio?.transcript ?? item.ja;

const lessons = [
  [47, 'n4-reports-and-clues', 'reports'],
  [48, 'n4-instructions-and-permission', 'assignments'],
  [49, 'n4-respectful-actions', 'respect'],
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
  for (const contrast of contrasts) assert.notEqual(gradeSpeaking(item, contrast), true, item.id + ' · ' + contrast);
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
        version: 'recovery-v46',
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

test('II/2 47 · Источник новости, косвенный признак и впечатление различаются', () => {
  contextualReading(47, 'grammar', '閉店', 'へいてん');
  contextualReading(47, 'reading', '玄関', 'げんかん');
  contextualReading(47, 'listening', '見学', 'けんがく');
  choice(question(47, 'grammar', '01'), '行う', '行い', '行います');
  choice(question(47, 'grammar', '02'), '休みだ', '休み', '休みに');
  choice(question(47, 'grammar', '03'), '柔らか', '柔らかい', '柔らかく');
  choice(question(47, 'grammar', '04'), 'Похоже, кто-то здесь вошёл. На это указывают следы.',
    'Говорящий сам видел входившего и знает, кто это.');
  choice(question(47, 'reading', '01'), 'Занятие начнётся во вторник в два. Место прежнее.',
    'Занятие начнётся в два и пройдёт в новой аудитории.');
  choice(question(47, 'reading', '02'), 'Та же книга теперь в ящике для возврата. Похоже, кто-то её вернул.',
    'Сотрудник сообщил, что книгу унесли домой, потому что она была не на столе.');
  choice(question(47, 'reading', '03'), 'Продавец сказал, что ткань не пропускает воду. На фотографии цвет выглядит ярким.',
    'Из слов продавца покупатель узнал и про цвет, и про защиту от воды.');
  choice(question(47, 'listening', '01'), 'По словам сотрудника фермы, вход со следующего месяца будет с восточной стороны.',
    'Говорящий видел, что восточный вход уже открыли сегодня.');
  choice(question(47, 'listening', '02'), 'Ответственный за показ сказал, что проектор громкий. Сам говорящий его ещё не слышал.',
    'Увидел старый проектор и по виду решил, что звук громкий.');
  choice(question(47, 'listening', '03'), 'Горшок стоит в другом месте. Говорящий предполагает, что кто-то его передвинул.',
    'Кто-то сказал говорящему, что вчера горшок разбился.');
  writing(question(47, 'writing', '01'), 'ししょのかたのはなしではどくしょかいはなかにわでひらくそうです',
    '受付の方の話では、読書会は中庭で開くそうです', '司書の方の話では、読書会は中庭で開きそうです');
  writing(question(47, 'writing', '02'), 'うけつけのかたのはなしではけんがくにはよやくがひつようだそうです',
    '受付の方の話では、見学には予約が必要そうです', '受付の方の話では、見学には予約が必要ないそうです');
  writing(question(47, 'writing', '03'), 'だれかがはさみをもっていったかもしれません',
    '誰かがはさみを持っていったそうです', '誰かがはさみを持っていきました');
  writing(question(47, 'writing', '04'), 'みぎのせんはひだりのせんよりいろがこそうです',
    '右の線は左の線より色が濃いそうです', '左の線は右の線より色が濃そうです');
  speaking(question(47, 'speaking', 'morning-market'), 'しょうてんかいのかたのはなしではあさいちはえきまえのひろばにかわったそうです',
    '朝市は駅前の広場に変わったそうです', '駅員の話では朝市は駅前の広場に変わったそうです');
  speaking(question(47, 'speaking', 'fallen-eraser'), 'けしごむがつくえからおちたかもしれません',
    '消しゴムが窓から落ちたかもしれません');
  speaking(question(47, 'speaking', 'balloon'), 'そのふうせんはわれそうです', 'その風船は割れるそうです');
  speaking(question(47, 'speaking', 'two-study-rooms'), 'かかりのかたのはなしではおくのへやはしずかだそうです。てまえのへやはしずかそうです',
    '係の方の話では手前の部屋は静かだそうです。奥の部屋は静かそうです');
});

test('II/2 48 · Исполнитель, разрешение и окончательное распределение действий', () => {
  contextualReading(48, 'grammar', '運ばせました', 'はこばせました');
  contextualReading(48, 'reading', '開けさせます', 'あけさせます');
  contextualReading(48, 'speaking', '別室', 'べっしつ');
  choice(question(48, 'grammar', '01'), 'Управляющий магазином поручил Мори сменить воду в вазах.',
    'Мори поручил управляющему сменить воду в вазах.', 'Управляющий только согласился на просьбу Мори сменить воду.');
  choice(question(48, 'grammar', '02'), 'Разрешил Сэки отдохнуть во дворе по его просьбе.',
    'Решил, что Сэки должен отдыхать во дворе, хотя Сэки этого не просил.');
  choice(question(48, 'grammar', '03'), 'Окамото будет стоять у стартовой линии, а Исида — засекать время.',
    'Исида будет стоять у стартовой линии, а Окамото — засекать время.');
  choice(question(48, 'grammar', '04'), 'Ученику разрешили попробовать резать только учебное стекло.',
    'Ученик уже разрезал учебное стекло.');
  choice(question(48, 'reading', '01'), 'Руководитель поручил Инуи наклеить номерки сбоку коробок.',
    'Руководитель наклеит номерки сбоку, Инуи проверит номера.');
  choice(question(48, 'reading', '02'), 'Ему разрешили снять модель с синей табличкой. Из текста не следует, что кадр уже сделан.',
    'Ему поручили снять все модели с синими табличками.');
  choice(question(48, 'reading', '04'), 'Ёкота — фрукты, Мацуи — посуда.', 'Мацуи — фрукты, Ёкота — посуда.');
  choice(question(48, 'listening', '01'), 'Сибата проверит громкость.', 'Ведущий Сано сам проверит громкость.');
  choice(question(48, 'listening', '02'), 'Посетителю разрешено воспользоваться лупой у входа.',
    'Посетитель уже унёс лупу.', 'Посетитель обязан взять лупу.');
  choice(question(48, 'listening', '03'), 'Акаги проверит шлемы, Фудзии расставит конусы.',
    'Фудзии проверит шлемы, Акаги расставит конусы.');
  writing(question(48, 'writing', '01'), 'みうらさんがごごなえのたかさをはかります',
    '先生は午後、苗の高さを測ります', '三浦さんは午後、苗の高さを測らせます');
  writing(question(48, 'writing', '02'), 'けんたくんはてんぼうまどまでいってもかまいません',
    '健太くんは展望窓まで行きました', '案内の人は展望窓まで行ってもいいです');
  writing(question(48, 'writing', '03'), 'ほしのさんがてちょうにサイズをかきます。さかいさんがリボンをえらびます',
    '星野さんはリボンを選びます。酒井さんは手帳にサイズを書きます');
  writing(question(48, 'writing', '04'), 'いまいさんはれんしゅうようのもじばんだけにすうじをかいてもいいです',
    '今井さんはどの文字盤にも数字を書いてもいいです', '今井さんは練習用の文字盤に数字を書きました');
  speaking(question(48, 'speaking', '01'), 'わたしがオーブンのおんどをきろくします', '店長がオーブンの温度を記録します');
  speaking(question(48, 'speaking', '02'), 'わたしはテラスまででていいです', '私はテラスに出ました');
  speaking(question(48, 'speaking', '03'), 'わたしがせっけいずのあかいせんをしらべます。にしおさんがブラシをあらいます',
    '私はブラシを洗います。西尾さんは設計図の赤い線を調べます');
  speaking(question(48, 'speaking', '04'), 'よびのかめんだけつかってもいいです', 'どの仮面を使ってもいいです');
});

test('II/2 49 · Уважительная исходная реплика и обычный вежливый ответ сохраняют роли', () => {
  contextualReading(49, 'grammar', 'お直し', 'おなおし');
  contextualReading(49, 'reading', 'お探し', 'おさがし');
  contextualReading(49, 'listening', 'お受け取り', 'おうけとり');
  choice(question(49, 'grammar', '01'), 'Директор музея.', 'Говорящий.');
  choice(question(49, 'grammar', '02'), 'К управляющему магазином.', 'К говорящему.');
  choice(question(49, 'grammar', '03'), 'Кимура сделал флаг, Ито проверил цвет.', 'Ито сделал флаг, Кимура проверил цвет.');
  choice(question(49, 'grammar', '04'), 'Пользоваться аппаратом у стойки по одному.', 'Подойти к стойке одновременно.');
  choice(question(49, 'reading', '01'), 'Тренер прошёл по площадке перед тренировкой.',
    'Говорящий прошёл по площадке после тренировки.');
  choice(question(49, 'reading', '02'), 'Директор расскажет об экспозиции, говорящий откроет дверь выставочного зала.',
    'Директор откроет зал, говорящий расскажет об экспозиции.');
  choice(question(49, 'reading', '03'), 'Сообщить на стойке номер выбранного образца.',
    'Написать номер стойки на образце.');
  choice(question(49, 'reading', '04'), 'Говорящий расскажет о месте проведения, а Кимура раздаст обменные талоны.',
    'Кимура расскажет о месте проведения, а говорящий снова раздаст талоны.');
  choice(question(49, 'listening', '01'), 'Преподаватель Мори ушёл в мастерскую. Говорящий будет переносить материалы.',
    'Говорящий ушёл в мастерскую. Преподаватель Мори будет переносить материалы.');
  choice(question(49, 'listening', '03'), 'Представитель позвонит в комнате ожидания, говорящий раздаст бейджи снаружи.',
    'Представитель раздаст бейджи снаружи, говорящий позвонит в комнате ожидания.');
  choice(question(49, 'listening', '04'), 'Положить сумку на левую полку и взять с собой внутрь только инструменты.',
    'Положить инструменты на левую полку и взять с собой внутрь только сумку.');
  writing(question(49, 'writing', '01'), 'やまもとせんせいはさんぽからかえりました',
    '私は散歩から帰りました', '山本先生は玄関を掃きました');
  writing(question(49, 'writing', '02'), 'しらいせんせいはこのまちのふるいまつりのせつめいをしました',
    '私はこの町の古い祭りを説明しました', '白井先生は写真を選びました');
  writing(question(49, 'writing', '03'), 'さぎょうのまえにこのはこからてぶくろをとります',
    '作業の前に箱に手袋を戻します', '作業のあとにこの箱から手袋を取ります');
  writing(question(49, 'writing', '04'), 'かいじょうできたひとをむかえます',
    '私は入り口でアンケートを配ります');
  speaking(question(49, 'speaking', 'draw-line'), 'すずきせんせいがこのえにせんをひきました',
    '私はこの絵に線を引きました', '鈴木先生は色を混ぜました');
  speaking(question(49, 'speaking', 'garden'), 'なかむらさんははなにみずをやります', '中村さんは庭の道を掃きます');
  speaking(question(49, 'speaking', 'headings'), 'つぎのページのみだしをふたつよみます', '次のページの見出しを一つ読みます');
  speaking(question(49, 'speaking', 'envelope-colour'), 'ちゃいろのふうとうをもちます', '私は白い封筒を持ちます');
});

const advancedInputs = [
  [47, 'final-02', 'かかりのひとによると、あしたはバスのかわりにフェリーがごぜんじゅういちじにでるそうです',
    '運転手によると、明日はバスの代わりにフェリーが午前十一時に出るそうです',
    '明日はバスの代わりにフェリーが午前十一時に出るそうです'],
  [47, 'delayed-06', 'あおいふではまだぬれています。きょう、だいしゃをぬったかもしれません',
    '青い筆はまだぬれています。今日、台車を塗ったそうです'],
  [47, 'final-14', 'かかりのひとによると、あしたはきをうえるそうです。このきはじょうぶそうです',
    '係の人によると、明日は木を植えそうです。この木は丈夫だそうです'],
  [47, 'delayed-02', 'みせのひとによると、きんようびまでにあたらしいかんばんをだすそうです',
    '店の人によると、金曜日から新しい看板を出すそうです'],
  [48, 'final-01', 'フミさんがかべからたけのふだをはずす',
    '主任が壁から竹の札を外す', 'フミさんが壁から竹の札を外させる'],
  [48, 'delayed-05', 'シゲさんがそのいすにすわってもいい',
    '店主がその椅子に座ってもいい', 'シゲさんがその椅子に座った'],
  [48, 'delayed-10', 'ナオキさんがいすをはこぶ。シノさんがまどをあける',
    'シノさんが椅子を運ぶ。ナオキさんが窓を開ける'],
  [49, 'final-01', 'ふくかんちょうは、ふるいてがみをかえしました',
    '助手は古い手紙を返しました', '副館長は目録を運びました', '副館長は古い手紙を返されました'],
  [49, 'delayed-06', 'こうしはさらのえをかきました。かいちょうはかざりのじゅんびをしました',
    '講師は飾りの準備をしました。会長は皿の絵を描きました'],
  [49, 'final-14', 'はい、ひだりがわのまどぐちへすすみます',
    'はい、右側の窓口へ進みます', '左側の窓口へお進みください'],
];

test('II/2 47–49 · Письменный контроль различает источники, роли и регистр ответа', () => {
  const now = new Date('2026-01-02T10:00:00Z');
  for (const [number, suffix, accepted, ...contrasts] of advancedInputs) {
    const { page, topicId } = lesson(number);
    const { items } = read(page + '-assessment');
    const id = page + '-' + suffix;
    const item = items.find(row => row.id === id);
    assert.equal(item?.kind, 'input', id);
    const bank = new Map([[id, item]]);
    const engine = createPracticeEngine(topicId, {});
    const state = { ...engine.initial(), id, step: 'question', seen: [id], run: [], roundSize: 1,
      roundCorrect: 0, mode: item.section === 'final' ? 'test' : 'delayed' };
    const grade = answer => engine.advance(bank, state, { action: 'answer', questionId: id, answer }, now).run[0].status;
    const view = engine.view(bank, state, now);
    assertPublic(view.question, item);
    assert.ok(!view.actions.includes('help'), id);
    assert.ok(!Object.hasOwn(view, 'corrections'), id);
    assert.equal(grade(accepted), 'correct', id + ' · ' + accepted);
    for (const contrast of contrasts) assert.equal(grade(contrast), 'review', id + ' · ' + contrast);
  }
});

test('II/2 47 · Новизна вывески задана вместе с новым сроком', () => {
  const { items } = read('reports-assessment');
  const notice = items.find(row => row.id === 'reports-delayed-02');
  assert.ok(notice);
  assert.match(notice.prompt, /нов\p{L}* вывеск/iu);
});

test('II/2 49 · Уважительный субъект однозначен в обеих формах письменного контроля', () => {
  const { items } = read('respect-assessment');
  for (const [suffix, agentClue] of [
    ['final-01', 'ご自身で'], ['final-02', '職人自らが'], ['delayed-01', 'お一人で'], ['delayed-02', 'ご自分で'],
  ]) {
    const id = 'respect-' + suffix;
    const item = items.find(row => row.id === id);
    assert.ok(item?.prompt.includes(agentClue), id);
    assert.doesNotMatch(item.prompt, /заместител|мастер|преподавател|глава города/iu, id);
  }
});

const clauses = value => value.split(/[。！？?!\n]+/u).map(clause => clause.trim()).filter(Boolean);
const transfers = [
  {
    number: 47,
    canonical: '係の方の話では、試合は正午に始まるそうです。入り口にコーチの上着があるので、もう来たかもしれません。窓側の席は暑そうです',
    alternate: 'かかりのかたのはなしではしあいはしょうごにはじまるそうです。いりぐちにコーチのうわぎがあるのでもうきたかもしれません。まどがわのせきはあつそうです',
    meanings: [
      /^(?:係の方|かかりのかた)(?:の(?:話|はなし)では|によると)、?(?:試合|しあい)は(?:正午|しょうご|十二時)に(?:始まる|はじまる)そうです$/u,
      /^(?:入り口|入口|いりぐち)(?:のそば)?にコーチの(?:上着|うわぎ)が(?:あるので|ありますから|(?:掛|か)かっているので)、?(?:コーチは)?もう(?:来た|きた|着いた|ついた)(?:かもしれません|と(?:思います|おもいます))$/u,
      /^(?:窓側の席|まどがわのせき)[はが](?:暑|あつ)そうです$/u,
    ],
    swaps: [[0, '係の方', 'コーチ'], [0, '始まるそうです', '始まりそうです'], [0, '正午', '午後'],
      [1, '上着', 'かばん'], [1, 'もう来たかもしれません', 'もう来たそうです'],
      [2, '暑そうです', '暑いそうです']],
  },
  {
    number: 48,
    canonical: '久米さんはしおりを色ごとに分けます。西沢さんは余ったカバーを一枚だけ持ち帰ってもいいです。片山さんは金額を記録します。大塚さんはお金を数えます',
    alternate: 'くめさんはしおりをいろごとにわけます。にしざわさんはあまったカバーをいちまいだけもちかえってもいいです。かたやまさんはきんがくをきろくします。おおつかさんはおかねをかぞえます',
    meanings: [
      /^(?:久米|くめ)さん[はが](?:しおり|栞)を(?:色|いろ)ごとに(?:分け|わけ)ます$/u,
      /^(?:西沢|にしざわ)さんは(?:余った|あまった)カバーを(?:一枚|1枚|いちまい)だけ(?:持ち帰って|もちかえって)もいいです$/u,
      /^(?:片山|かたやま)さんは(?:金額|きんがく)を(?:記録|きろく)します$/u,
      /^(?:大塚|おおつか)さんは(?:お金|おかね)を(?:数え|かぞえ)ます$/u,
    ],
    swaps: [[0, '久米さん', '実行委員'], [0, '分けます', '分けさせます'], [1, '西沢さん', '久米さん'],
      [1, '一枚だけ', '二枚だけ'], [1, '持ち帰ってもいいです', '持ち帰りました'],
      [2, '金額を記録します', 'お金を数えます'], [3, 'お金を数えます', '金額を記録します']],
  },
  {
    number: 49,
    canonical: '今井さんは会場の案内を読みます。小林さんは午後に予約を確認します。傘をこのかごに入れます',
    alternate: 'いまいさんはかいじょうのあんないをよみます。こばやしさんはごごによやくをかくにんします。かさをこのかごにいれます',
    meanings: [
      /^(?:今井|いまい)さん[はが](?:会場の案内|かいじょうのあんない)を(?:読み|よみ)ます$/u,
      /^(?:小林|こばやし)さんは(?:午後|ごご)に(?:予約|よやく)(?:を(?:確認|かくにん)します|の(?:確認|かくにん)をします)$/u,
      /^(?:(?:傘|かさ)[をは]このかごに|このかごに(?:傘|かさ)を)(?:入れ|いれ)ます$/u,
    ],
    swaps: [[0, '今井さん', '係の人'], [0, '読みます', 'お読みになります'],
      [1, '小林さん', '私'], [1, '午後', '午前'], [1, '予約を確認します', '看板を片づけます'],
      [2, 'このかご', '隣のかご'], [2, '入れます', 'お入れください']],
  },
];

for (const { number, canonical, alternate, meanings, swaps } of transfers) {
  test('II/2 ' + number + ' · Перенос сохраняет участников, факты и тип каждой реплики', () => {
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

test('II/2 47 · В переносе косвенная деталь и вывод извлекаются из японского сообщения', () => {
  const { exercise } = lesson(47).transfer.units[0];
  assert.match(exercise.prompt, /上着が掛かっています。.*着いたようです/u);
  assert.doesNotMatch(exercise.prompt, /куртк\p{L}* тренера|тренер (?:уже )?приш[её]л/iu);
  const { alternate } = transfers.find(({ number }) => number === 47);
  const answerParts = clauses(alternate);
  answerParts[1] = 'いりぐちのそばにコーチのうわぎがかかっているのでもうついたかもしれません';
  writing(exercise, answerParts.join('。'));
});

const sentences = value => value.split(/[。！？\n]+/u).filter(text => japanese.test(text))
  .map(text => speakingKey(text.replace(/^\s*[ABＡＢ][：:]\s*/u, ''))).filter(text => text.length >= 12);
const exercises = ({ questions = [], blocks = [], units = [] }) =>
  [...questions, ...blocks.map(block => block.exercise), ...units.map(unit => unit.exercise)]
    .filter(item => typeof item?.ja === 'string' && typeof item.prompt === 'string');

const historicalTopics = [
  [21, 'opinions', 'n4-opinions-and-quotes'],
  [33, 'messages', 'n4-signs-and-messages'],
  [37, 'passive', 'n4-passive-events'],
  [41, 'courtesies', 'n4-polite-gifts-and-help'],
  [43, 'appearances', 'n4-appearances-and-returns'],
  [46, 'stages', 'n4-stages-and-expectations'],
];

function earlierRecoveryCatalogs() {
  return readdirSync(knowledge).filter(name => /^recovery.*\.json$/u.test(name) &&
    !/^recovery-n4-minna-(?:4[7-9]|[5-9]\d)-/u.test(name)).map(name => read(name.slice(0, -5)));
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

test('II/2 47–49 · Экраны и японские реплики без дословных повторов', () => {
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

test('II/2 47–49 · Закрытые задания практики не повторяют учебные реплики дословно', () => {
  const historical = historicalMaterial();
  const corpus = item => [
    item.prompt, item.ja, item.transcript ?? item.audio?.transcript ?? '',
    ...item.answers.map(answer => item.ja?.includes('＿＿') ? item.ja.replace('＿＿', answer) : answer),
  ].filter(Boolean);
  const lessonsMaterial = lessons.map(({ page, catalogs, cards, transfer }) => {
    const practice = ['start', 'core', 'application'].flatMap(part => read(page + '-' + part).items);
    const assessment = read(page + '-assessment').items;
    const focuses = new Set(assessment.map(item => item.focus));
    assert.equal(focuses.size, 3, page);
    for (const focus of focuses) {
      const final = assessment.filter(item => item.section === 'final' && item.focus === focus);
      const delayed = assessment.filter(item => item.section === 'delayed' && item.focus === focus);
      assert.equal(final.length, 6, page + ' · ' + focus);
      assert.equal(delayed.length, 4, page + ' · ' + focus);
      assert.equal(final.filter(item => item.kind === 'input').length, 2, page + ' · ' + focus);
      assert.equal(delayed.filter(item => item.kind === 'input').length, 2, page + ' · ' + focus);
    }
    assert.equal(assessment.length, 30, page);
    for (const { id, kind, prompt, ja, answers } of assessment) {
      if (kind !== 'input') continue;
      const visible = speakingKey(prompt + '\n' + ja);
      for (const answer of answers) assert.ok(!visible.includes(speakingKey(answer)), id + ' · ' + answer);
    }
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
