import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { grade, validateExercise } from '../lib/course.mjs';

const knowledge = new URL('../knowledge/', import.meta.url);
const read = file => JSON.parse(readFileSync(new URL(file, knowledge), 'utf8').replace(/^\uFEFF/u, ''));
const files = ['start', 'core', 'application', 'assessment'];
const sections = { intro: 6, grammar: 18, vocabulary: 16, translation: 12, composition: 12, reading: 7,
  listening: 10, speaking: 6, final: 18, delayed: 12 };
const catalog = Object.fromEntries(files.map(name => [name, read('requests-' + name + '.json')]));
const practice = [...catalog.start.items, ...catalog.core.items, ...catalog.application.items];
const assessment = catalog.assessment.items;
const items = [...practice, ...assessment];
const focuses = ['request', 'offer', 'ongoing'];
const focusEnding = {
  request: /[てで](?:ください|下さい)$/u,
  offer: /ましょうか$/u,
  ongoing: /[てで]い(?:ます(?:か)?|ません(?:か)?)$/u,
};

const key = value => value.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu, '');
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const kanji = /\p{Script=Han}/u;
const transcript = item => typeof item.transcript === 'string' ? item.transcript : item.audio?.transcript ?? '';
const surface = item => transcript(item) || item.ja;
const sentenceKeys = value => value.split(/[。！？?!\n]+/u).map(key).filter(Boolean).sort();
const screen = item => JSON.stringify([key(item.prompt), sentenceKeys(surface(item)), (item.options ?? []).map(key).sort()]);
const writtenSituation = item => !surface(item) && key(item.prompt).length >= 30 ? key(item.prompt) : '';

// Compare complete Japanese utterances with enough content to distinguish their situations.
// Shared pieces such as ください, しましょうか and short conjugations remain teachable.
const substantive = value => japanese.test(value) && key(value).length >= 12;
const stimulus = item => substantive(surface(item)) ? JSON.stringify(sentenceKeys(surface(item))) : '';
const fullJapaneseAnswers = item => (item.answers ?? []).filter(substantive);
const answerShown = (item, answer) => [item.prompt, item.ja, transcript(item)]
  .some(field => key(field).includes(key(answer)));

function knownRequests() {
  const topics = new Set(['n4-requests-help-and-actions', 'n4-te-form-and-requests']);
  const exercises = [];
  const examples = read('minna-14-words.json').cards.map(card => card.example.text);
  for (const file of readdirSync(knowledge).filter(name => /^recovery.*\.json$/u.test(name))) {
    const { questions = [], blocks = [], units = [] } = read(file);
    exercises.push(...questions.filter(item => topics.has(item.topicId)));
    for (const item of [...blocks, ...units].filter(item => topics.has(item.topicId))) {
      if (item.exercise) exercises.push(item.exercise);
      if (item.example?.ja) examples.push(item.example.ja);
    }
  }
  return { exercises, examples };
}

test('I/2 14 даёт все десять разделов, три цели и два набора самостоятельного контроля', () => {
  assert.equal(items.length, 117);
  assert.equal(new Set(items.map(item => item.id)).size, items.length);
  for (const [file, { version, items: rows }] of Object.entries(catalog)) {
    assert.equal(version, 'requests-' + file + '-v1');
    assert.ok(rows.every(item => (file === 'assessment') === ['final', 'delayed'].includes(item.section)), file);
  }
  for (const [section, count] of Object.entries(sections)) {
    const tasks = items.filter(item => item.section === section);
    assert.equal(tasks.length, count, section);
    for (const focus of focuses) {
      const set = tasks.filter(item => item.focus === focus);
      assert.ok(set.length > 0, section + ' · ' + focus);
      if (['final', 'delayed'].includes(section)) {
        assert.equal(set.length, count / 3, section + ' · ' + focus);
        assert.equal(set.filter(item => item.kind === 'input').length, 2, section + ' · ' + focus);
      }
    }
    for (const item of tasks) {
      assert.match(item.id, new RegExp('^requests-' + section + '-\\d{2}$', 'u'));
      assert.ok(focuses.includes(item.focus), item.id);
      validateExercise(item.kind === 'speak' ? { ...item, kind: 'input' } : item);
    }
  }
});

test('Перестановка вариантов или фраз не создаёт новое задание', () => {
  const screens = new Map();
  const heard = new Map();
  for (const item of items) {
    const fingerprint = screen(item);
    assert.ok(!screens.has(fingerprint), item.id + ' · ' + screens.get(fingerprint));
    screens.set(fingerprint, item.id);
    if (!transcript(item)) continue;
    const script = JSON.stringify(sentenceKeys(transcript(item)));
    assert.ok(!heard.has(script), item.id + ' · ' + heard.get(script));
    heard.set(script, item.id);
  }
  const sample = items.find(item => item.options?.length >= 3);
  assert.equal(screen(sample), screen({ ...sample, options: sample.options.toReversed() }));
});

test('Практика оставляет смысловые детали и снимает опору перед собственной репликой', () => {
  const item = id => practice.find(row => row.id === id);
  const pen = item('requests-grammar-02');
  assert.match(pen.ja, /＿＿/u);
  assert.equal(grade(pen, '選んでください'), true);
  assert.equal(grade(pen, '選びてください'), false);

  const city = item('requests-composition-07');
  assert.equal(city.ja, '');
  assert.equal(grade(city, 'もう一度、町の名前をもっと大きな声で言ってください'), true);
  assert.equal(grade(city, 'もう一度、町の名前を言ってください'), false);
  assert.equal(grade(city, '町の名前をもっと大きな声で言ってください'), false);

  const crossing = item('requests-listening-01');
  assert.match(transcript(crossing), /二つ目の信号で左に曲がってください/u);
  for (const answer of ['На втором светофоре налево', 'На первом светофоре налево', 'На втором светофоре направо']) {
    assert.equal(grade(crossing, answer), answer === 'На втором светофоре налево', answer);
  }
});

test('Аудиозаписи названы нейтрально, а условия оставляют выбор написания ученику', () => {
  for (const item of items) {
    if (item.section === 'listening') {
      assert.equal(item.ja, '', item.id);
      assert.ok(substantive(transcript(item)), item.id);
      assert.equal(item.audio.file, item.id + '.mp3');
      assert.match(item.audio.label, /^(?:Синтезированная озвучка|Озвучка): VOICEVOX Nemo$/iu, item.id);
      const visible = [item.prompt, item.ja, ...item.options, item.audio.label];
      assert.ok(visible.every(field => !key(field).includes(key(transcript(item)))), item.id);
    }
    if (item.kind === 'choice') continue;
    for (const answer of fullJapaneseAnswers(item)) assert.equal(answerShown(item, answer), false, item.id);
    const spellings = item.answers.map(key);
    if (spellings.some(form => kanji.test(form))) assert.ok(spellings.some(form => kana.test(form)), item.id + ' · кана');
  }
});

test('Итоговые и отложенные задачи свежие относительно тренировки и прежней темы', () => {
  const { exercises, examples } = knownRequests();
  const prior = [...exercises, ...practice];
  const screens = new Map(prior.map(item => [screen(item), item.id]));
  const stimuli = new Map(prior.map(item => [stimulus(item), item.id]).filter(([fingerprint]) => fingerprint));
  const situations = new Map(prior.map(item => [writtenSituation(item), item.id]).filter(([fingerprint]) => fingerprint));
  const responses = new Map();
  for (const example of examples.filter(substantive)) stimuli.set(JSON.stringify(sentenceKeys(example)), example);
  const learnable = new Set(examples.flatMap(sentenceKeys));
  for (const item of prior) {
    for (const sentence of sentenceKeys(surface(item))) learnable.add(sentence);
    for (const answer of fullJapaneseAnswers(item)) responses.set(key(answer), item.id);
  }
  for (const item of assessment) {
    assert.ok(!screens.has(screen(item)), item.id + ' · ' + screens.get(screen(item)));
    screens.set(screen(item), item.id);
    const situation = writtenSituation(item);
    if (situation) {
      assert.ok(!situations.has(situation), item.id + ' · ' + situations.get(situation));
      situations.set(situation, item.id);
    }
    const script = stimulus(item);
    if (script) {
      assert.ok(!stimuli.has(script), item.id + ' · ' + stimuli.get(script));
      assert.ok(!learnable.has(key(surface(item))), item.id + ' · ' + surface(item));
      stimuli.set(script, item.id);
    }
    for (const answer of new Set(fullJapaneseAnswers(item).map(key))) {
      assert.ok(!responses.has(answer), item.id + ' · ' + responses.get(answer) + ' · ' + answer);
      assert.ok(!learnable.has(answer), item.id + ' · ' + answer);
      responses.set(answer, item.id);
    }
  }
});

test('Письменный контроль требует целую реплику по каждой цели без готового ключа', () => {
  for (const item of assessment) {
    for (const answer of fullJapaneseAnswers(item)) assert.equal(answerShown(item, answer), false, item.id);
    if (item.kind !== 'input') continue;
    assert.equal(item.ja, '', item.id);
    assert.equal(item.options, undefined, item.id);
    assert.equal(transcript(item), '', item.id);
    const forms = item.answers.map(key);
    for (const [index, form] of forms.entries()) {
      assert.ok(focusEnding[item.focus].test(form), item.id + ' · ' + item.answers[index]);
      assert.equal(answerShown(item, item.answers[index]), false, item.id + ' · ' + item.answers[index]);
      assert.equal(grade(item, item.answers[index]), true, item.id);
    }
  }
});

test('Письмо засчитывает кану и кандзи, сохраняя роль, место и текущий момент', () => {
  const cases = [
    ['requests-final-02', ['電池を替えましょうか', 'でんちをかえましょうか'],
      ['電池を替えてください', '電池を替えています']],
    ['requests-final-06', ['姉は今、封筒に切手を貼っています', 'あねはいまふうとうにきってをはっています'],
      ['姉は今、封筒に切手を貼っていますか', '姉は今、封筒に切手を貼りました']],
    ['requests-delayed-04', ['コートを脱いでください', 'コートをぬいでください'],
      ['コートを着てください', 'コートを脱ぎましょうか']],
    ['requests-delayed-06', ['友達はいま公園で犬と遊んでいます', 'ともだちはいまこうえんでいぬとあそんでいます'],
      ['友だちは公園で犬と遊びます', '友だちは今、家で犬と遊んでいます']],
  ];
  for (const [id, accepted, rejected] of cases) {
    const item = assessment.find(row => row.id === id);
    for (const answer of accepted) assert.equal(grade(item, answer), true, id + ' · ' + answer);
    for (const answer of rejected) assert.equal(grade(item, answer), false, id + ' · ' + answer);
  }
  const offer = assessment.find(row => row.id === 'requests-final-08');
  for (const option of ['毛布を貸しましょうか', '毛布を貸してください', '毛布を借りましょうか']) {
    assert.equal(grade(offer, option + '。'), option === '毛布を貸しましょうか', option);
  }
});

test('В новой сцене проверка отличает помощь собеседника от просьбы к нему', () => {
  const item = assessment.find(row => row.id === 'requests-delayed-11');
  assert.match(item.ja, /店の人に聞きましょうか/u);
  assert.equal(grade(item, 'Самому спросить сотрудника о времени закрытия магазина'), true);
  assert.equal(grade(item, 'Попросить А спросить сотрудника о времени закрытия магазина'), false);
});
