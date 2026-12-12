import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { recoveryScreen } from '../lib/recovery-bank.mjs';
import { gradeRecoveryPractice } from '../lib/recovery-practice.mjs';
import { gradeSpeaking, speakingKey } from '../lib/recovery-speaking.mjs';

const knowledge = new URL('../knowledge/', import.meta.url);
const prefix = 'recovery-n4-minna-18-';
const read = file => JSON.parse(readFileSync(new URL(file, knowledge), 'utf8').replace(/^\uFEFF/u, ''));
const banks = Object.fromEntries(['grammar', 'reading', 'writing', 'listening', 'speaking']
  .map(skill => [skill, read(prefix + skill + '.json')]));
const question = (skill, number) => banks[skill].questions.find(item => item.id === prefix + skill + '-' + number);
const voice = (skill, id) => banks[skill].questions.find(item => item.id === id);
const transfer = read(prefix + 'transfer.json').units[0].exercise;
const { cards } = read('minna-18-words.json');

function choice(item, expected, ...contrasts) {
  const keys = item.options.filter(option => typeof expected === 'string' ? option === expected : expected.test(option));
  assert.equal(keys.length, 1, item.id);
  assert.equal(gradeRecoveryPractice(item, keys[0]), 'correct', item.id);
  for (const contrast of contrasts) {
    const distractors = item.options.filter(option => contrast.test(option));
    assert.ok(distractors.length > 0, item.id + ' · ' + contrast);
    for (const distractor of distractors) assert.equal(gradeRecoveryPractice(item, distractor), 'incorrect', item.id);
  }
}

function writing(item, accepted, ...rejected) {
  assert.equal(gradeRecoveryPractice(item, accepted), 'correct', item.id);
  for (const answer of rejected) assert.equal(gradeRecoveryPractice(item, answer), 'review', answer);
}

test('I/2 18 различает словарную форму, увлечение и три способа задать «перед»', () => {
  choice(question('grammar', '01'), '走る', /(?:て|ます)$/u);
  choice(question('grammar', '02'), 'することができます', /てもいい/u, /ますこと/u);
  choice(question('grammar', '03'), '見ることです', /ことができます/u, /ますこと/u);
  const interval = question('grammar', '04');
  assert.match(interval.ja, /の十五分＿＿/u);
  choice(interval, '前に', /^の前に$/u, /までに/u);
  choice(banks.grammar.blocks[0].exercise, 'の前に', /の日に|の前で/u);
});

test('В записке и аудио доступность, умение и разрешение остаются разными фактами', () => {
  const park = question('reading', '01');
  assert.match(park.ja, /登ることができます/u);
  assert.match(park.ja, /登ってはいけません/u);
  choice(park, /Хару умеет.*запрещено/iu, /не умеет/iu, /разрешено/iu);
  const floor = question('reading', '02');
  assert.match(floor.ja, /一階.*ことができます。.*二階.*ことができません/u);
  choice(floor, /только на первом/iu, /только на втором/iu);

  const center = voice('listening', 'listen-minna-18-02');
  assert.match(center.audio.transcript, /かばんを預けることができます/u);
  assert.match(center.audio.transcript, /自転車を止めてもいいです/u);
  choice(center, /хранение сумок доступно.*велосипед.*разрешено/iu,
    /парковка велосипедов.*услуга.*сумки.*разрешено/iu, /доступными услугами/iu);
});

test('Перед событием и время назад задают разные точки отсчёта', () => {
  const bath = question('reading', '04');
  assert.match(bath.ja, /温泉に入る前に、水を飲みます/u);
  assert.match(bath.ja, /朝ごはんの二十分前に/u);
  choice(bath, /^Пьёт воду,.*до завтрака/iu, /после завтрака/iu, /после купания/iu);
  const call = voice('listening', 'listen-minna-18-04');
  assert.match(call.audio.transcript, /前に母に電話します/u);
  assert.match(call.audio.transcript, /二十分前に姉から電話がありました/u);
  choice(call, 'Позвонить маме', /сестр/iu);

  const boots = voice('speaking', 'speak-minna-18-boots-two-days');
  assert.equal(gradeSpeaking(boots, 'ふつかまえにながぐつをかいました。'), true);
  assert.equal(gradeSpeaking(boots, '三日前に長靴を買いました。'), false);
  assert.equal(gradeSpeaking(boots, '二日後に長靴を買います。'), false);
  const parcel = banks.speaking.blocks[0].exercise;
  assert.equal(gradeSpeaking(parcel, '荷物を送る前に重さを量ります。'), true);
  assert.equal(gradeSpeaking(parcel, '荷物を送る前に重さを測ります。'), true);
  assert.equal(gradeSpeaking(parcel, '荷物を送った後で重さを量ります。'), false);
});

test('Самостоятельное письмо и речь различают близкие формы и значения', () => {
  writing(question('writing', '01'), 'じてんしゃをしゅうりすることができます。',
    '自転車を修理してもいいです。', '自転車を修理しますことができます。');
  writing(question('writing', '02'), '船の出発時刻はこの掲示板で確認することができます。',
    'この掲示板で船の出発時刻を確認してもいいです。');
  writing(question('writing', '03'), '趣味は自然の音を録音することです。',
    '自然の音を録音することができます。');
  const parts = ['プロジェクターをつける前に、カーテンを閉めます', '授業の前に椅子を並べます',
    'じっぷんまえにまどをあけました'];
  const original = parts.join('。');
  writing(question('writing', '04'), original, original.replace('つける前に', 'つけます前に'),
    original.replace('授業の前に', '授業に前に'), original.replace(parts[2], '十分後に窓を開けます'));

  const tent = voice('speaking', 'speak-minna-18-tent');
  const laundry = voice('speaking', 'speak-minna-18-laundry');
  const hobbies = voice('speaking', 'speak-minna-18-train-tickets');
  assert.equal(gradeSpeaking(tent, '一人でテントを張ることができます'), true);
  assert.equal(gradeSpeaking(tent, '一人でテントを張ってもいいです'), false);
  assert.equal(gradeSpeaking(laundry, 'ここでは服を乾かすことができます'), true);
  assert.equal(gradeSpeaking(laundry, 'ここで服を乾かしてもいいです'), false);
  assert.equal(gradeSpeaking(hobbies, '趣味は電車の切符を集めることです'), true);
  assert.equal(gradeSpeaking(hobbies, '電車の切符を集めることができます'), false);
});

test('Перенос принимает смесь допустимых формулировок и требует все четыре смысла в порядке', () => {
  const models = [/夜空.*撮ることができます/u, /趣味はロケットの模型を作ることです/u,
    /屋上.*(?:行く|上がる)前に.*懐中電灯をかばんに入れます/u, /受付.*(?:もらう|受け取る)ことができます/u];
  for (const answer of transfer.answers) {
    const parts = answer.split('。').filter(Boolean);
    assert.equal(parts.length, models.length, answer);
    for (const [index, model] of models.entries()) assert.match(parts[index], model);
  }
  const parts = ['私は夜空の写真を撮ることができます', '私の趣味はロケットの模型を作ることです',
    '屋上に行く前に、懐中電灯をかばんに入れます', '受付で星図を受け取ることができます'];
  const [ability, hobby, before, service] = parts;
  const mixed = parts.join('。');
  writing(transfer, mixed,
    mixed.replace(ability, '夜空の写真を撮ってもいいです'),
    mixed.replace(hobby, 'ロケットの模型を作ることができます'),
    mixed.replace('屋上に行く前に', '屋上に行った後で'),
    mixed.replace(service, '受付で星図を受け取ってもいいです'),
    [ability, before, hobby, service].join('。'),
    ...parts.map((_, omitted) => parts.filter((_, index) => index !== omitted).join('。')));
  writing(transfer, ['夜空を撮ることができます', hobby,
    '屋上に上がる前に懐中電灯をかばんに入れます', '星図は受付でもらうことができます'].join('。'));
});

test('В карточках интервал до сбора и прошедшее время имеют разные опоры и чтения', () => {
  const examples = Object.fromEntries(cards.map(({ term, example }) => [term, example]));
  assert.match(examples['会員証'].text, /借りることができます。.*使ってもいいです/u);
  assert.match(examples['編む'].text, /趣味は.*編むことです/u);
  assert.match(examples['集合'].text, /集合の三十分前に/u);
  assert.ok(examples['集合'].words.some(([text, kana]) => text === '三十分' && /^さんじ(?:ゅ)?っぷん$/u.test(kana)));
  assert.match(examples['整理する'].text, /^三日前に.*整理しました/u);
  assert.ok(examples['整理する'].words.some(([text, kana]) => text === '三日' && kana === 'みっか'));
});

function exercises({ questions = [], blocks = [], units = [] }) {
  return [...questions, ...blocks.map(item => item.exercise), ...units.map(item => item.exercise)]
    .filter(item => typeof item?.prompt === 'string' && typeof item.ja === 'string');
}

const stimulus = item => speakingKey(item.audio?.transcript ?? item.ja);
const responses = item => item.kind === 'input' && !item.ja
  ? new Set(item.answers.map(speakingKey)) : new Set();

test('Новые условия и самостоятельные ключи не повторяют прежние пробы и учебные примеры', () => {
  const existing = readdirSync(knowledge).filter(file => /^recovery.*\.json$/u.test(file) && !file.startsWith(prefix))
    .flatMap(file => exercises(read(file)));
  const screens = new Set(existing.map(recoveryScreen));
  const sources = [...Object.values(banks).flatMap(bank => bank.blocks.map(block => block.example.ja)),
    ...cards.map(card => card.example.text)];
  const stimuli = new Set([...existing.map(stimulus), ...sources.map(speakingKey)].filter(Boolean));
  const keys = new Set([...existing.flatMap(item => [...responses(item)]), ...sources.map(speakingKey)]);
  for (const item of [...Object.values(banks).flatMap(exercises), transfer]) {
    const screen = recoveryScreen(item);
    assert.ok(!screens.has(screen), item.id);
    screens.add(screen);
    const script = stimulus(item);
    if (script) {
      assert.ok(!stimuli.has(script), item.id);
      stimuli.add(script);
    }
    for (const key of responses(item)) {
      assert.ok(!keys.has(key) && !speakingKey(item.prompt).includes(key), item.id + ' · ' + key);
      keys.add(key);
    }
  }
});
