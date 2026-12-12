import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { recoveryScreen } from '../lib/recovery-bank.mjs';
import { gradeRecoveryPractice, publicRecoveryPractice, registerRecoveryReadingSpellings } from '../lib/recovery-practice.mjs';
import { gradeSpeaking, speakingKey, verifySpeakingExercise } from '../lib/recovery-speaking.mjs';

const knowledge = new URL('../knowledge/', import.meta.url);
const prefix = 'recovery-n4-minna-19-';
const topicId = 'n4-experience-and-changes';
const skills = ['grammar', 'reading', 'writing', 'listening', 'speaking'];
const read = file => JSON.parse(readFileSync(new URL(file, knowledge), 'utf8').replace(/^\uFEFF/u, ''));
const bank = skill => read(prefix + skill + '.json');
const question = (catalog, id) => catalog.questions.find(item => item.id === id);
const hasJapanese = text => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);

function choice(item, expected, ...contrasts) {
  assert.ok(item, String(expected));
  const keys = item.options.filter(option => typeof expected === 'string' ? option === expected : expected.test(option));
  assert.equal(keys.length, 1, item.id);
  assert.deepEqual(item.options.filter(option => gradeRecoveryPractice(item, option) === 'correct'), keys, item.id);
  for (const contrast of contrasts) {
    const distractors = item.options.filter(option => contrast.test(option));
    assert.ok(distractors.length > 0, `${item.id} · ${contrast}`);
    for (const distractor of distractors) assert.equal(gradeRecoveryPractice(item, distractor), 'incorrect', item.id);
  }
}

function writing(item, accepted, ...rejected) {
  assert.equal(item.reviewUnlisted, true, item.id);
  assert.equal(gradeRecoveryPractice(item, accepted), 'correct', item.id);
  for (const answer of rejected) assert.equal(gradeRecoveryPractice(item, answer), 'review', `${item.id} · ${answer}`);
}

function exercises({ questions = [], blocks = [], units = [] }) {
  return [...questions, ...blocks.map(item => item.exercise), ...units.map(item => item.exercise)]
    .filter(item => typeof item?.prompt === 'string' && typeof item.ja === 'string');
}

const script = item => item.audio?.transcript ?? item.ja;
const stimulus = item => speakingKey(script(item));
const responses = item => item.kind === 'input' && !item.ja ? new Set(item.answers.map(speakingKey)) : new Set();
const sentences = text => text.split(/[。！？\n]+/u).filter(hasJapanese)
  .map(line => speakingKey(line.replace(/^\s*[ABＡＢ][：:]\s*/u, '')));

test('Грамматика отличает форму на た, опыт, отдельный эпизод и выборочный список', () => {
  const grammar = bank('grammar');
  const item = number => question(grammar, prefix + 'grammar-' + number);
  assert.match(item('01').ja, /水を＿＿ことがあります/u);
  choice(item('01'), '運んだ', /^運んで$/u, /ました$/u);
  choice(item('02'), /拾ったことがあります/u, /先月.*拾いました/u, /拾います/u);
  choice(item('03'), /抜いたり、?野菜の種をまいたりします/u, /抜いて、.*まきます/u, /抜いてから/u);
  assert.match(item('04').ja, /明る＿＿なりました.*便利＿＿なりました.*パン屋＿＿なりました/u);
  choice(item('04'), 'く・に・に', /^に・に・に$/u, /^く・く・に$/u, /^く・に・く$/u);
  choice(grammar.blocks[0].exercise, /測って、?ノートに書きます/u, /測ったり/u, /測ったことがあります/u);
});

test('В чтении различаются опыт и дата, примеры и порядок, новый признак и новая роль', () => {
  const reading = bank('reading');
  const item = number => question(reading, prefix + 'reading-' + number);
  assert.match(item('01').ja, /A：.*食べたことがあります/u);
  assert.match(item('01').ja, /B：八月十日.*食べました/u);
  choice(item('01'), /[АA] сообщает об опыте.*[БB] называет день/iu,
    /[АA] называет день.*[БB] сообщает об опыте/iu, /Оба называют день/iu);

  assert.match(item('02').ja, /写真を見たり、?古い地図を読んだりします/u);
  assert.match(item('02').ja, /カードをもらって、?二階の部屋へ行きます/u);
  choice(item('02'), /фотографии автобусов.*старые карты.*карточку.*на втором/iu,
    /карточку.*рассмотрят фотографии/iu, /сначала прочитают карты/iu);

  assert.match(item('03').ja, /暖かくなって、?きれいになりました/u);
  choice(item('03'), /теплее и чище/iu, /просторнее/iu, /осталась грязн/iu);
  assert.match(item('04').ja, /三階.*音楽室.*会議室になりました。音楽室は二階/u);
  choice(item('04'), /на третьем этаже стала переговорной.*на втором/iu, /на втором этаже стала переговорной/iu,
    /кабинет остался на третьем/iu);
});

test('На слух опыт отличается от события с датой, а выборочный список от цепочки действий', () => {
  const listening = bank('listening');
  const horse = question(listening, 'listen-minna-19-01');
  assert.match(horse.audio.transcript, /馬に乗ったことがあります/u);
  assert.match(horse.audio.transcript, /先月の十五日[はに].*歩きました/u);
  choice(horse, /верховая езда.*опыт.*реки.*конкретный день/iu,
    /прогулка.*опыт.*верхом.*конкретный день/iu, /оба занятия.*конкретному дню/iu);

  const visit = question(listening, 'listen-minna-19-02');
  assert.match(visit.audio.transcript, /ゲームをしたり、?ケーキを食べたりします/u);
  assert.match(visit.audio.transcript, /昨日.*お茶を入れて、?それから.*運びました/u);
  choice(visit, /примеры семейных занятий.*вчерашние действия с чаем.*по порядку/iu,
    /о чае.*примерах без указания порядка/iu, /порядок семейных занятий.*чаем.*примеры/iu);
});

test('На слух く и に перед なりました передают изменение качества или назначения', () => {
  const listening = bank('listening');
  const bag = question(listening, 'listen-minna-19-03');
  assert.match(bag.audio.transcript, /重かったです.*軽くなりました/u);
  choice(bag, /стала легче/iu, /тяжелее/iu, /лёгкой с самого утра/iu);

  const job = question(listening, 'listen-minna-19-04');
  assert.match(job.audio.transcript, /店員でした.*バスの運転手になりました/u);
  assert.match(job.audio.transcript, /元気になりました/u);
  choice(job, /водитель автобуса.*бодрее/iu, /продавец.*бодрее/iu, /водитель автобуса.*хуже/iu);
});

test('Устные рубрики различают эпизод, цепочку действий и изменение состояния', () => {
  const speaking = bank('speaking');
  for (const item of exercises(speaking)) {
    verifySpeakingExercise(item);
    for (const key of item.answers) assert.equal(gradeSpeaking(item, key), true, item.id);
    for (const key of item.missed) assert.equal(gradeSpeaking(item, key), false, item.id);
  }
  const iceCream = question(speaking, 'speak-minna-19-ice-cream');
  assert.equal(gradeSpeaking(iceCream, '自分でアイスクリームを作ったことがあります。'), true);
  assert.equal(gradeSpeaking(iceCream, '先週自分でアイスクリームを作りました。'), false);
  assert.equal(gradeSpeaking(iceCream, 'アイスクリームを食べたことがあります。'), false);

  const weekend = question(speaking, 'speak-minna-19-country-house-examples');
  assert.equal(gradeSpeaking(weekend, '猫に餌をやったり、薪を積んだりします。'), true);
  assert.equal(gradeSpeaking(weekend, 'まきをつんだり、ねこにえさをやったりします。'), true);
  assert.equal(gradeSpeaking(weekend, '薪を積んでから猫に餌をやります。'), false);

  const soil = question(speaking, 'speak-minna-19-softer-soil');
  assert.equal(gradeSpeaking(soil, 'つちがやわらかくなりました。'), true);
  assert.equal(gradeSpeaking(soil, '土を柔らかくしました。'), false);
  assert.equal(gradeSpeaking(soil, '土が柔らかいになりました。'), false);
  const leader = question(speaking, 'speak-minna-19-club-leader');
  assert.equal(gradeSpeaking(leader, '私はクラブの部長になりました。'), true);
  assert.equal(gradeSpeaking(leader, '部長です。'), false);
  const kitchen = speaking.blocks[0].exercise;
  assert.equal(gradeSpeaking(kitchen, '台所がきれいになりました。'), true);
  assert.equal(gradeSpeaking(kitchen, '台所をきれいにしました。'), false);
});

test('Письмо отправляет подмену смысла на сверку, сохраняя самостоятельные варианты', () => {
  const catalog = bank('writing');
  const item = number => question(catalog, prefix + 'writing-' + number);
  const episode = '先週の日曜日に学校のお祭りで太鼓をたたきました';
  writing(item('01'), 'たいこをたたいたことがあります。' + episode + '。',
    '太鼓をたたきました。' + episode + '。',
    '太鼓をたたいたことがあります。' + episode.replace('たたきました', 'たたいたことがあります') + '。',
    episode + '。');
  writing(item('02'), 'やすみじかんにえはがきをみたり、パズルをといたりします。',
    '休み時間に絵はがきを見て、パズルを解きます。', '休み時間に絵はがきを見てからパズルを解きます。');
  writing(item('03'), 'おとがちいさくなりました。広場はにぎやかになりました。',
    '音が小さいになりました。広場はにぎやかになりました。',
    '音が小さくなりました。広場はにぎやかくなりました。',
    '音が小さくなりました。広場はにぎやかです。');
  writing(item('04'), 'いもうとはつうやくになりました。', '妹は通訳です。', '妹は通訳になりたいです。');
});

test('Отложенный перенос принимает чтения из подсказок и требует четыре смысла в заданном порядке', () => {
  const [{ topicId: linkedTopic, exercise }] = read(prefix + 'transfer.json').units;
  assert.equal(linkedTopic, topicId);
  assert.equal(exercise.multiline, true);
  const readings = new Map(exercise.allowedReadings);
  assert.deepEqual(readings, new Map([
    ['展望台', 'てんぼうだい'], ['石段', 'いしだん'], ['雲', 'くも'], ['山道', 'やまみち'], ['安全', 'あんぜん'],
  ]));
  for (const [term, kana] of readings) {
    assert.ok(exercise.prompt.includes(`${term}（${kana}）`), term);
    assert.ok(exercise.answers.every(key => key.includes(term)), term);
  }
  registerRecoveryReadingSpellings(exercise, exercise.allowedReadings);
  const models = [/展望台まで石段を(?:上|登|のぼ)ったことがあります/u, /先週の土曜日[に、]?赤い橋を渡りました/u,
    /石を見たり、?雲(?:の絵)?を描いたりします/u, /山道[はが]安全になりました/u];
  for (const answer of exercise.answers) {
    const parts = answer.split('。').filter(Boolean);
    assert.equal(parts.length, models.length, answer);
    for (const [index, model] of models.entries()) assert.match(parts[index], model);
  }
  const experience = 'てんぼうだいまで石段を登ったことがあります';
  const episode = '先週の土曜日、赤い橋を渡りました';
  const list = '川のそばで石を見たり、くもの絵を描いたりします';
  const change = 'やまみちがあんぜんになりました';
  const parts = [experience, episode, list, change];
  const mixed = parts.join('。');
  writing(exercise, mixed,
    mixed.replace('登ったことがあります', '登りました'),
    mixed.replace('渡りました', '渡ったことがあります'),
    mixed.replace('石を見たり、くもの絵を描いたりします', '石を見て、くもの絵を描きます'),
    mixed.replace('あんぜんになりました', 'あんぜんくなりました'),
    [episode, experience, list, change].join('。'),
    ...parts.map((_, omitted) => parts.filter((__, index) => index !== omitted).join('。')));
});

function assertReadings({ text, words }) {
  assert.equal(words.map(([surface]) => surface).join(''), text);
  for (const [surface, kana] of words) {
    if (hasJapanese(surface)) assert.match(kana, /^[ぁ-ゖー]+$/u, surface);
    else assert.equal(kana, '', surface);
  }
}

test('Карточки дают чтения изменённых слов, а примеры разделяют четыре типа высказываний', () => {
  const { cards } = read('minna-19-words.json');
  const byTerm = new Map(cards.map(card => [card.term, card]));
  assert.equal(byTerm.size, cards.length);
  for (const card of cards) {
    assert.match(card.reading, /^[ぁ-ゖー]+$/u, card.term);
    assert.ok(card.example.text.includes(card.form ?? card.term), card.term);
    assertReadings(card.example);
    for (const { character, reading } of card.kanji) {
      assert.ok(card.term.includes(character), character);
      assert.match(reading, /^[ぁ-ゖー]+$/u, character);
    }
  }
  const example = term => byTerm.get(term).example;
  assert.match(example('遅れる').text, /遅れたことがあります。.*遅れました/u);
  assert.match(example('当たる').text, /当たったことがありません/u);
  assert.match(example('塗る').text, /塗ったり、?.*作ったりします。.*塗って、?棚に置きました/u);
  for (const [term, form, reading, model] of [
    ['迷う', '迷った', 'まよった', /迷ったことがあります/u],
    ['転ぶ', '転んだ', 'ころんだ', /転んだことがあります/u],
    ['薄い', '薄く', 'うすく', /薄くなりました/u],
    ['穏やか', '穏やか', 'おだやか', /穏やかになりました/u],
    ['氷', '氷', 'こおり', /氷になりました/u],
  ]) {
    assert.match(example(term).text, model);
    assert.ok(example(term).words.some(([text, kana]) => text === form && kana === reading), `${form}＝${reading}`);
  }
});

test('Открытая разметка покрывает учебные примеры и пояснения без закрытых заданий', () => {
  for (const skill of skills) {
    const catalog = bank(skill);
    const { lines, phrases = [] } = read('lesson-readings-19-' + skill + '.json');
    const annotated = new Map(lines.map(line => [line.text, line]));
    assert.equal(annotated.size, lines.length, skill);
    for (const block of catalog.blocks) {
      assert.equal(block.topicId, topicId, block.id);
      assert.equal(block.skillId, skill, block.id);
      assert.ok(annotated.has(block.example.ja), block.example.ja);
      const { exercise } = publicRecoveryPractice(block);
      for (const key of ['answers', 'explanation', 'missed']) assert.equal(Object.hasOwn(exercise, key), false, key);
      if (exercise.audio) assert.equal(Object.hasOwn(exercise.audio, 'transcript'), false, exercise.id);
    }
    for (const line of lines) {
      assertReadings(line);
      assert.ok(catalog.blocks.some(block => block.example.ja === line.text || block.explanation.includes(line.text)), line.text);
    }
    for (const phrase of phrases) {
      assert.ok([...annotated.keys()].some(line => line.split('／').includes(phrase)), phrase);
      assert.ok(catalog.blocks.some(block => block.explanation.includes(phrase)), phrase);
    }
  }
});

test('Самостоятельные экраны, стимулы и ключи не повторяют прежние пробы и открытые примеры', () => {
  const existing = readdirSync(knowledge).filter(file => /^recovery.*\.json$/u.test(file) && !file.startsWith(prefix))
    .flatMap(file => exercises(read(file)));
  const banks = skills.map(bank);
  const transfer = read(prefix + 'transfer.json');
  const { cards } = read('minna-19-words.json');
  const openTexts = [...cards.map(card => card.example.text),
    ...banks.flatMap(catalog => catalog.blocks.map(block => block.example.ja)),
    ...skills.flatMap(skill => read('lesson-readings-19-' + skill + '.json').phrases ?? [])];
  const openSentences = openTexts.flatMap(sentences).filter(text => text.length >= 8);
  const isExposed = sentence => openSentences.some(open => sentence.includes(open) ||
    (sentence.length >= 8 && open.includes(sentence)));
  const ids = new Set(existing.map(item => item.id));
  const screens = new Set(existing.map(recoveryScreen));
  const stimuli = new Set(existing.map(stimulus).filter(Boolean));
  const keys = new Set(existing.flatMap(item => [...responses(item)]));
  for (const catalog of banks) {
    for (const item of catalog.questions) assert.equal(item.topicId, topicId, item.id);
  }
  for (const item of [...banks.flatMap(exercises), ...exercises(transfer)]) {
    assert.ok(!ids.has(item.id), item.id);
    ids.add(item.id);
    const screen = recoveryScreen(item);
    assert.ok(!screens.has(screen), item.id);
    screens.add(screen);
    const text = stimulus(item);
    if (text) {
      assert.ok(!stimuli.has(text), `${item.id} · ${text}`);
      stimuli.add(text);
      for (const sentence of sentences(script(item))) {
        assert.ok(!isExposed(sentence), `${item.id} · ${sentence}`);
      }
    }
    for (const key of responses(item)) {
      assert.ok(!keys.has(key), `${item.id} · ${key}`);
      assert.ok(!speakingKey(item.prompt).includes(key), item.id);
      keys.add(key);
    }
    if (item.kind === 'input' && !item.ja) {
      for (const sentence of new Set(item.answers.flatMap(sentences))) {
        assert.ok(!isExposed(sentence), `${item.id} · ${sentence}`);
      }
    }
  }
});
