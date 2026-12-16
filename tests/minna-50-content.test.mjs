import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { validateExercise } from '../lib/course.mjs';
import { createLessonPreparation } from '../lib/lesson-preparation.mjs';
import { minnaCoursePositions } from '../lib/minna-sequence.mjs';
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
const prefix = 'recovery-n4-minna-50-';
const read = file => JSON.parse(readFileSync(new URL(file + '.json', knowledge), 'utf8').replace(/^\uFEFF/u, ''));

const topicId = 'n4-humble-messages';
const page = 'humility';
const catalogs = skills.map(skill => ({ skill, ...read(prefix + skill), readings: read('lesson-readings-50-' + skill) }));
const transfer = read(prefix + 'transfer');
const cards = read('minna-50-words').cards;
const catalog = skill => catalogs.find(row => row.skill === skill);

function question(skill, suffix) {
  const id = (skill === 'speaking' ? 'speak-minna-50-' :
    skill === 'listening' ? 'listen-minna-50-' : prefix + skill + '-') + suffix;
  const item = catalog(skill).questions.find(item => item.id === id);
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

function contextualReading(skill, surface, sound) {
  const lines = catalog(skill).readings.lines;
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

test('II/2 50 · Пять отдельных навыков, чтения и закрытые ключи', () => {
  const position = minnaCoursePositions().find(({ lesson }) => lesson === 50);
  assert.equal(position?.edition, 2);
  assert.equal(position.volume, 'II');
  assert.ok(position.topicIds.includes(topicId));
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
      version: 'recovery-v47',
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

test('II/2 50 · Обещание, визит и поездка сохраняют время, предмет и направление', () => {
  contextualReading('grammar', '帰り', 'かえり');
  contextualReading('reading', '伺います', 'うかがいます');
  contextualReading('listening', '参ります', 'まいります');
  choice(question('grammar', '01'), 'Служба проката свяжется с клиентом завтра до обеда.',
    'Клиента просят связаться со службой сегодня утром.');
  choice(question('grammar', '02'), 'До совещания покажет этот макет.',
    'До совещания покажет фотографии, а макет покажет после.');
  choice(question('grammar', '03'), 'Консультант придёт в комнату для консультаций адресата в час дня.',
    'Адресат придёт в комнату для консультаций консультанта в час дня.');
  choice(question('grammar', '04'), 'Он идёт в пункт сбора и доставки у станции. В магазин не вернётся.',
    'Он направляет коллег в пункт у станции, а сам остаётся в магазине.');
  choice(question('reading', '01'), 'Мики доставит заказанную полку в магазин Дана.',
    'Дан доставит заказанную полку на склад Мики.');
  choice(question('reading', '02'), 'Сегодня в пять Нао зайдёт в студию звукозаписи адресата вернуть взятые инструменты.',
    'В пять сотрудник студии зайдёт к Нао за инструментами.');
  choice(question('reading', '03'), 'Утром поедет к месту работы у реки, а к полудню вернётся в культурный центр.',
    'Утром поедет к Ю, а к полудню вернётся в культурный центр.');
  choice(question('reading', '04'), 'Отправитель пойдёт из магазина на станцию.', 'Отправитель пойдёт со станции в магазин.');
  choice(question('listening', '01'), 'Сегодня до вечера отправит фотографии чертежей. Бумажные чертежи вернёт завтра.',
    'Сегодня до вечера вернёт бумажные чертежи. Фотографии отправит завтра.');
  choice(question('listening', '02'), 'Сотрудник объяснит порядок входа у стойки, а после объяснения посетитель получит карточку.',
    'Сотрудник выдаст карточку до объяснения, а посетитель объяснит правила.');
  choice(question('listening', '03'), 'Говорящий завтра в десять утра придёт в канцелярию адресата с новой картой.',
    'Адресат завтра в десять утра придёт к говорящему и принесёт карту.');
  choice(question('listening', '04'), 'Сейчас поедет в городскую типографию, вечером вернётся в офис.',
    'Сейчас поедет в офис адресата, вечером вернётся в городскую типографию.');
  choice(catalog('listening').blocks[0].exercise, 'Утром он поедет в музей водопровода, в три часа дня посетит библиотеку адресата.',
    'Утром он навестит адресата в библиотеке, в три часа направится в музей воды.');
});

test('II/2 50 · Письмо и речь передают смысл обычными вежливыми формами', () => {
  writing(question('writing', '01'), 'しまださんはあしたのあさ、たむらさんにてんじのじゅんばんをつたえます',
    '田村さんは明日の朝、島田さんに展示の順番を伝えます', '島田さんは今日の朝、田村さんに展示の順番を伝えます');
  writing(question('writing', '02'), 'おかさんはあしたのごご、いのうえさんにみほんのぬのをもっていきます',
    '岡さんは明日の午後、井上さんから見本の布をもらいます', '岡さんは明日の午後、井上さんに見本の布をお持ちします');
  writing(question('writing', '03'), 'こやまさんはもくようびにもりたさんのしゅうかいしつへいきます',
    '森田さんは木曜日に小山さんの集会室へ行きます', '小山さんは金曜日に森田さんの集会室へ行きます',
    '小山さんは木曜日に森田さんの集会室へ来ます');
  writing(question('writing', '04'), 'こんどうさんはこれからきたのおんすいプールへいきます',
    '東さんはこれから北の温水プールへ行きます', '近藤さんは北の温水プールから帰ります');
  speaking(question('speaking', 'bike-parking'), 'すずきさんはくどうさんのためにあいているちゅうりんじょうのばしょをしらべます',
    '工藤さんは鈴木さんのために空いている駐輪場の場所を調べます');
  speaking(question('speaking', 'soundproof-room'), 'なかがわさんはやまぐちさんにぼうおんしつのつかいかたをせつめいします',
    '山口さんは中川さんに防音室の使い方を説明します', '中川さんは山口さんに防音室の場所を説明します');
  speaking(question('speaking', 'indoor-court'), 'はしもとさんはきんようびのあさよしださんのおくないコートにいきます',
    '吉田さんは金曜日の朝橋本さんの屋内コートに行きます', '橋本さんは金曜日の朝吉田さんの屋内コートに来ます');
  speaking(question('speaking', 'city-records'), 'にしださんはこれからしやくしょのぶんしょしつにいきます',
    '西田さんはこれから前田さんの家に行きます');
});

test('II/2 50 · У пересказчика и коллеги явно задана точка отсчёта вне места назначения', () => {
  const later = [
    question('writing', '02'), question('writing', '03'), question('speaking', 'indoor-court'),
    catalog('speaking').blocks[0].exercise, transfer.units[0].exercise,
  ];
  const immediate = [question('writing', '04'), question('speaking', 'city-records')];
  for (const { id, prompt } of [...later, ...immediate]) {
    assert.match(prompt, /с коллегой.*в своём офисе/iu, id);
    assert.match(prompt, /в другом районе|вдали от всех пунктов/iu, id);
  }
  for (const { id, prompt } of later) assert.match(prompt, /будете там же|весь день работаете|останетесь там/iu, id);
});

const advancedInputs = [
  ['final-01', 'てづかさんはたかださんへちょうりつのせいきゅうしょをおくります',
    '高田さんは手塚さんに調律の請求書を送ります', '手塚さんは黒田さんに調律の請求書を送ります',
    '手塚さんは高田さんに調律の請求書をお送りします'],
  ['delayed-02', 'おおもりさんはふじたさんをふゆのにわへあんないします',
    '大森さんは藤田さんを夏の庭へ案内します', '藤田さんは大森さんを冬の庭へ案内します'],
  ['final-07', 'いまいさんはごぜんくじじゅうごふんにおんしつのいりぐちにきます',
    '今井さんは午後九時十五分に温室の入口に来ます', '今井さんは午前九時十五分に温室の入口に行きます',
    '私たちは午前九時十五分に温室の入口に来ます'],
  ['final-08', 'やのさんはきんようにせいふんじょのうけつけにきます',
    '矢野さんは木曜に製粉所の受付に来ます'],
  ['delayed-05', 'わたなべさんはごごにじにでんわきょくのけんがくまどぐちへきます',
    '渡辺さんは午前二時に電話局の見学窓口へ来ます', '渡辺さんは午後二時に車庫へ来ます'],
  ['final-13', 'こうのさんはごぜんろくじはんにふうしゃのあるおかにいきます',
    '河野さんは午前六時半に風車のある丘に来ます', '河野さんは午前八時に風車のある丘に行きます'],
  ['final-14', 'やすいさんは、みなとへよびのほをとりにいきます',
    '安井さんは予備の帆を届けに港へ行きます', '安井さんは予備の帆を取りに港へ来ます'],
  ['delayed-09', 'ほしさんはごごしちじはんにてんもんだいへいきます',
    '星さんは午後七時半に事務所へ行きます', '星さんは午前七時半に天文台へ行きます'],
];

test('II/2 50 · Итоговая и отложенная формы оценивают роли, место и точку отсчёта', () => {
  const now = new Date('2026-01-02T10:00:00Z');
  const { items } = read(page + '-assessment');
  const engine = createPracticeEngine(topicId, {});
  const contrastsById = new Map(advancedInputs.map(([suffix, ...examples]) => [page + '-' + suffix, examples]));
  const listening = read(page + '-application').items.filter(item => item.section === 'listening');
  assert.equal(listening.length, 10);
  for (const item of [...items.filter(row => row.kind === 'input'), ...listening]) {
    const { id } = item;
    const mode = item.section === 'final' ? 'test' : item.section === 'delayed' ? 'delayed' : 'more';
    const bank = new Map([[id, item]]);
    const state = { ...engine.initial(), id, step: 'question', seen: [id], run: [], roundSize: 1,
      roundCorrect: 0, mode };
    const grade = answer => engine.advance(bank, state, { action: 'answer', questionId: id, answer }, now).run[0].status;
    const view = engine.view(bank, state, now);
    assertPublic(view.question, item);
    assert.ok(!Object.hasOwn(view, 'corrections'), id);
    if (item.section === 'listening') {
      assert.equal(view.question.ja, '', id);
      assert.match(item.transcript, japanese, id);
      assert.ok(!JSON.stringify(view).includes(item.transcript), id);
      assert.ok(!Object.hasOwn(view, 'feedback'), id);
      continue;
    }

    assert.ok(!view.actions.includes('help'), id);
    const kana = item.answers.find(answer => /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(speakingKey(answer)));
    assert.ok(kana, id);
    const [accepted = kana, ...contrasts] = contrastsById.get(id) ?? [];
    assert.equal(grade(kana), 'correct', id + ' · ' + kana);
    assert.equal(grade(accepted), 'correct', id + ' · ' + accepted);
    for (const contrast of contrasts) assert.equal(grade(contrast), 'review', id + ' · ' + contrast);
    contrastsById.delete(id);
  }
  assert.deepEqual([...contrastsById.keys()], []);
});

const clauses = value => value.split(/[。！？?!\n]+/u).map(clause => clause.trim()).filter(Boolean);

test('II/2 50 · Перенос различает три действия и отсекает смену ролей, времени и места', () => {
  const { intro, title, exercise } = transfer.units[0];
  const visible = speakingKey([title, intro, exercise.prompt, exercise.ja].join('\n'));
  assert.equal(exercise.multiline, true);
  assert.equal(exercise.reviewUnlisted, true);
  validateExercise(exercise);
  const meanings = [
    /^(?=.*(?:松井|まつい)さんは)(?=.*(?:竹田|たけだ)さんに)(?=.*(?:午前中|ごぜんちゅう))(?=.*(?:紙の名簿|かみのめいぼ)を).*(?:渡し|わたし)ます$/u,
    /^(?:昼過ぎ|ひるすぎ)に、?(?:(?:松井|まつい)さんは)?(?:竹田|たけだ)さんの(?:案内所|あんないじょ)[にへ](?:行き|いき)ます$/u,
    /^その(?:あと|後)、?(?:駅の西口|えきのにしぐち)[にへ](?:行き|いき)ます$/u,
  ];
  for (const answer of exercise.answers) {
    writing(exercise, answer);
    const parts = clauses(answer);
    assert.equal(parts.length, meanings.length, answer);
    for (const [index, meaning] of meanings.entries()) {
      assert.match(parts[index], meaning, answer);
      assert.ok(!visible.includes(speakingKey(parts[index])), exercise.id + ' · открытая реплика ' + parts[index]);
    }
  }

  const canonical = '松井さんは午前中に竹田さんに紙の名簿を渡します。昼過ぎに竹田さんの案内所に行きます。そのあと駅の西口に行きます';
  const alternate = 'まついさんはごぜんちゅうにたけださんにかみのめいぼをわたします。ひるすぎにたけださんのあんないじょへいきます。そのあとえきのにしぐちへいきます';
  writing(exercise, canonical);
  writing(exercise, alternate);
  const parts = clauses(canonical);
  const swaps = [
    [0, '松井さんは午前中に竹田さんに', '竹田さんは午前中に松井さんに'],
    [0, '午前中', '午後'], [0, '紙の名簿', '紙の地図'],
    [1, '昼過ぎ', '朝'], [1, '竹田さんの案内所', '松井さんの案内所'],
    [1, '案内所に行きます', '案内所に来ます'], [2, '駅の西口', '駅の東口'], [2, '西口に行きます', '西口に来ます'],
  ];
  for (const [index, old, replacement] of swaps) {
    assert.ok(parts[index].includes(old), exercise.id + ' · ' + old);
    const altered = parts.map((part, position) => position === index ? part.replace(old, replacement) : part);
    writing(exercise, canonical, altered.join('。'));
  }
  for (const omitted of parts.keys()) {
    writing(exercise, canonical, parts.filter((_, position) => position !== omitted).join('。'));
  }
  writing(exercise, canonical, [parts[0], parts[2], parts[1]].join('。'));
});

function sentences(value) {
  const quotes = [...value.matchAll(/[「『]([^」』]+)[」』]/gu)].map(match => match[1]);
  return [value, ...quotes].flatMap(text => text.split(/[。！？\n]+/u)).filter(text => japanese.test(text))
    .map(text => speakingKey(text.replace(/^\s*[ABＡＢ][：:]\s*/u, ''))).filter(text => text.length >= 12);
}
const screenKey = item => recoveryScreen({ ...item, ja: item.transcript ?? item.ja });
const exercises = ({ questions = [], blocks = [], units = [] }) =>
  [...questions, ...blocks.map(block => block.exercise), ...units.map(unit => unit.exercise)]
    .filter(item => typeof item?.ja === 'string' && typeof item.prompt === 'string');

function corpus(item) {
  return [item.prompt, item.ja, item.transcript ?? item.audio?.transcript ?? '',
    ...item.answers.map(answer => item.ja?.includes('＿＿') ? item.ja.replace('＿＿', answer) : answer)].filter(Boolean);
}

test('II/2 50 · Проверочные задания свежие и готовые ответы не показываются в условии', () => {
  const earlier = readdirSync(knowledge).filter(name => /^recovery.*\.json$/u.test(name) &&
    !/^recovery-n4-minna-[5-9]\d-/u.test(name)).flatMap(name => exercises(read(name.slice(0, -5))));
  const historicalPages = ['courtesies', 'appearances', 'stages', 'reports', 'assignments', 'respect'];
  const historicalPractice = historicalPages.flatMap(previous =>
    ['start', 'core', 'application', 'assessment'].flatMap(part => read(previous + '-' + part).items));
  const training = [...['start', 'core', 'application'].flatMap(part => read(page + '-' + part).items),
    ...catalogs.flatMap(({ blocks }) => blocks.map(block => block.exercise))];
  const assessment = read(page + '-assessment').items;
  const independent = [...catalogs.flatMap(({ questions }) => questions), ...exercises(transfer), ...assessment];
  assert.equal(assessment.length, 30);
  assert.deepEqual(new Set(assessment.map(item => item.focus)), new Set(['promise', 'visit', 'travel']));
  for (const focus of ['promise', 'visit', 'travel']) {
    for (const [section, count] of [['final', 6], ['delayed', 4]]) {
      const items = assessment.filter(item => item.focus === focus && item.section === section);
      assert.equal(items.length, count, focus + ' · ' + section);
      assert.equal(items.filter(item => item.kind === 'input').length, 2, focus + ' · ' + section);
    }
  }

  const sources = [...earlier, ...historicalPractice, ...training];
  const shown = [
    ...sources.flatMap(corpus),
    ...historicalPages.flatMap(previous => read(previous + '-help').lines.map(line => line.text)),
    ...read(page + '-help').lines.map(line => line.text),
    ...catalogs.flatMap(data => data.readings.lines.map(line => line.text)),
    ...cards.map(card => card.example.text),
  ];
  const ids = new Set(sources.map(item => item.id));
  const screens = new Set(sources.map(screenKey));
  const phrases = new Set(shown.flatMap(sentences));
  for (const item of independent) {
    const { id, kind, prompt, ja, answers } = item;
    assert.ok(!ids.has(id), id + ' · повтор ID');
    ids.add(id);
    const screen = screenKey(item);
    assert.ok(!screens.has(screen), id + ' · повтор экрана');
    screens.add(screen);
    if (kind === 'input') {
      const visible = speakingKey(prompt + '\n' + ja);
      for (const answer of answers) assert.ok(!visible.includes(speakingKey(answer)), id + ' · открытый ключ ' + answer);
    }
    for (const fragment of new Set(corpus(item).flatMap(sentences))) {
      assert.ok(!phrases.has(fragment), id + ' · повтор реплики ' + fragment);
      phrases.add(fragment);
    }
  }
});
