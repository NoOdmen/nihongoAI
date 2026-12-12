import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { grade, validateExercise } from '../lib/course.mjs';
import { practiceTopicByPage } from '../public/practice-topics.js';

const knowledge = new URL('../knowledge/', import.meta.url);
const read = file => JSON.parse(readFileSync(new URL(file, knowledge), 'utf8').replace(/^\uFEFF/u, ''));
const parts = ['start', 'core', 'application', 'assessment'];
const sections = { intro: 6, grammar: 18, vocabulary: 16, translation: 12, composition: 12,
  reading: 7, listening: 10, speaking: 6, final: 18, delayed: 12 };
const courses = [
  { lesson: 15, prefix: 'permission', forms: {
    permission: /[てで]もいいですか$/u, prohibition: /[てで]はいけません$/u, state: /[てで]います$/u,
  } },
  { lesson: 16, prefix: 'sequence', forms: {
    sequence: /[てで](?!から).+(?:ます|ました)$/u, after: /[てで]から.+(?:ます|ました)$/u,
    description: /(?:は.+が|くて|で).+です$/u,
  } },
  { lesson: 17, prefix: 'obligations', forms: {
    request: /ないで(?:ください|下さい)$/u, duty: /なければなりません$/u, optional: /なくてもいいです$/u,
  } },
  { lesson: 18, prefix: 'abilities', forms: {
    ability: /ことができます$/u, hobby: /ことです$/u, before: /(?:前|まえ)に.+/u,
  } },
  { lesson: 19, prefix: 'experience', forms: {
    experience: /(?:[ただ]ことがあります|ました)$/u, examples: /[ただ]り.+[ただ]り(?:します|しました)$/u,
    change: /[くに]なりました$/u,
  } },
  { lesson: 20, prefix: 'plain', forms: {
    verb: /[ただ]$/u, description: /(?:だった|じゃなかった|ではなかった|くない)$/u,
    conversation: /(?:する|ない|[ただ]|ますか)$/u,
  } },
  { lesson: 21, prefix: 'opinions', forms: {
    opinion: /と(?:思|おも)(?:います|いました)$/u, quote: /と[言い](?:いました|っていました|っています)$/u,
    confirmation: /でしょう$/u,
  } },
  { lesson: 22, prefix: 'modifiers', forms: {
    object: /(?:[たるうくぐすつぬぶむ]|ない).+(?:です|ます|ました)$/u,
    person: /(?:[たるうくぐすつぬぶむ]|ない)(?:人|ひと)(?:です|[がはにを].+)$/u,
    time: /(?:時間|じかん)[がは]?(?:あります|ありません|ないです)/u,
  } },
  { lesson: 23, prefix: 'timing', forms: {
    before: /[るうくぐすつぬぶむ](?:とき|時).+/u, after: /[ただ](?:とき|時).+/u,
    result: /(?:[るうくぐすつぬぶむ]|ない)と.+/u,
  } },
];
const key = value => value.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu, '');
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const kanji = /\p{Script=Han}/u;
const transcript = item => item.transcript ?? item.audio?.transcript ?? '';
const surface = item => transcript(item) || item.ja;
const sentenceKeys = value => value.split(/[。！？?!\n]+/u).map(key).filter(Boolean).sort();
const screen = item => JSON.stringify([key(item.prompt), sentenceKeys(surface(item)), (item.options ?? []).map(key).sort()]);
const substantial = value => japanese.test(value) && key(value).length >= 12;
const stimulus = item => {
  const text = surface(item);
  const spoken = item.section === 'listening';
  return (spoken ? japanese.test(text) : substantial(text)) ? JSON.stringify(sentenceKeys(text)) : '';
};
const situation = item => !surface(item) && key(item.prompt).length >= 30 ? key(item.prompt) : '';
const responses = item => (item.answers ?? []).filter(substantial).map(key);
const independent = item => ['final', 'delayed'].includes(item.section);

const catalogs = courses.map(info => {
  const files = parts.map(part => [part, read(`${info.prefix}-${part}.json`)]);
  return { ...info, files, items: files.flatMap(([, file]) => file.items), help: read(`${info.prefix}-help.json`) };
});

for (const { lesson, prefix, forms, files, items, help } of catalogs) {
  test(`I/2 ${lesson} покрывает три цели во всех разделах и в обеих формах каждого контроля`, () => {
    const focuses = Object.keys(forms);
    const topic = practiceTopicByPage(prefix);
    assert.equal(topic.blockPrefix, `practice-n4-minna-${lesson}`);
    assert.deepEqual(topic.focuses, focuses);
    const ids = new Set();
    for (const [part, { version, items: rows }] of files) {
      assert.equal(version, `${prefix}-${part}-v1`);
      assert.ok(rows.every(item => independent(item) === (part === 'assessment')), part);
    }
    assert.equal(items.length, Object.values(sections).reduce((sum, count) => sum + count, 0));
    for (const [section, count] of Object.entries(sections)) {
      const tasks = items.filter(item => item.section === section);
      assert.equal(tasks.length, count, section);
      for (const item of tasks) {
        assert.match(item.id, new RegExp(`^${prefix}-${section}-\\d{2}$`, 'u'));
        assert.ok(!ids.has(item.id), item.id);
        ids.add(item.id);
        assert.ok(focuses.includes(item.focus), item.id);
        assert.equal(item.kind === 'speak', section === 'speaking', item.id);
        validateExercise(item.kind === 'speak' ? { ...item, kind: 'input' } : item);
      }
      for (const focus of focuses) {
        const group = tasks.filter(item => item.focus === focus);
        const label = `${section} · ${focus}`;
        assert.ok(group.length, label);
        if (!independent(tasks[0])) continue;
        // Each of the two forms gets one constructed answer plus its own choices.
        assert.equal(group.filter(item => item.kind === 'input').length, 2, label);
        assert.equal(group.filter(item => item.kind === 'choice').length, count / 3 - 2, label);
      }
    }
    assert.equal(help.version, `${prefix}-help-v1`);
    assert.deepEqual(Object.keys(help.explanations).sort(), focuses.sort());
    const explanations = Object.values(help.explanations);
    const lines = new Set();
    for (const line of help.lines) {
      assert.ok(!lines.has(line.text), line.text);
      lines.add(line.text);
      assert.ok(explanations.some(({ text, example }) => example === line.text || text.includes(line.text)), line.text);
      assert.equal(line.words.map(([text]) => text).join(''), line.text);
      for (const [text, reading] of line.words) {
        if (japanese.test(text)) assert.match(reading, /^[ぁ-ゖー]+$/u, text);
        else assert.equal(reading, '', text);
      }
    }
    for (const { example } of explanations) assert.ok(lines.has(example), example);
    for (const phrase of help.phrases ?? []) {
      assert.ok(explanations.some(({ text }) => text.includes(phrase)), phrase);
      assert.ok(help.lines.some(({ text }) => text.split('／').includes(phrase)), phrase);
    }
  });

  test(`I/2 ${lesson} скрывает образцы и принимает собственные японские варианты`, () => {
    for (const item of items) {
      if (item.section === 'listening') {
        assert.equal(item.ja, '', item.id);
        assert.match(transcript(item), japanese, item.id);
        assert.equal(item.audio.file, item.id + '.mp3');
        assert.match(item.audio.label, /^(?:Синтезированная озвучка|Озвучка): VOICEVOX Nemo$/iu, item.id);
        assert.ok([item.prompt, ...item.options, item.audio.label]
          .every(field => !key(field).includes(key(transcript(item)))), item.id);
      }
      if (item.kind !== 'choice' || independent(item)) {
        const shown = [item.prompt, item.ja, transcript(item)].map(key);
        const formsToHide = independent(item) && item.kind === 'input' ? item.answers.map(key) : responses(item);
        for (const answer of formsToHide) assert.ok(shown.every(field => !field.includes(answer)), item.id);
      }
      if (item.kind === 'choice') {
        assert.equal(item.answers.length, 1, item.id);
        assert.deepEqual(item.options.filter(option => grade(item, option) === true), item.answers, item.id);
        continue;
      }
      const spellings = item.answers.map(key);
      if (spellings.some(form => kanji.test(form))) assert.ok(spellings.some(form => kana.test(form)), `${item.id} · кана`);
      if (!independent(item)) continue;
      assert.equal(item.ja, '', item.id);
      assert.equal(item.options, undefined, item.id);
      assert.equal(transcript(item), '', item.id);
      if (prefix === 'timing' && item.focus === 'result') {
        assert.ok(item.answers.some(answer => /(?:[るうくぐすつぬぶむ]|ない)と[、,].+/u.test(answer)), item.id);
      }
      for (const answer of item.answers) {
        assert.match(key(answer), forms[item.focus], item.id);
        if (prefix === 'plain' && item.focus === 'conversation' && !key(answer).endsWith('か')) {
          assert.match(answer, /[?？]$/u, item.id);
        }
        if (prefix === 'opinions' && item.focus === 'confirmation') assert.match(answer, /[?？]$/u, item.id);
        assert.equal(grade(item, answer), true, item.id);
      }
    }
  });
}

function existingContent() {
  const items = [];
  const examples = [];
  for (const file of readdirSync(knowledge).filter(name =>
    /^(?:recovery.*|(?:wishes|requests)-(?:start|core|application|assessment))\.json$/u.test(name))) {
    const { questions = [], blocks = [], units = [], items: raw = [] } = read(file);
    items.push(...[...questions, ...blocks.map(item => item.exercise), ...units.map(item => item.exercise), ...raw]
      .filter(item => typeof item?.prompt === 'string' && typeof item.ja === 'string'));
    for (const block of blocks) if (block.example?.ja) examples.push([block.id, block.example.ja]);
  }
  return { items, examples };
}

function addUnique(index, fingerprint, owner) {
  if (!fingerprint) return;
  const prior = index.get(fingerprint);
  assert.ok(prior === undefined || prior === owner, `${owner} · ${prior} · ${fingerprint}`);
  index.set(fingerprint, owner);
}

test('Одинаковые экраны при перестановке вариантов или японских предложений считаются дублями', () => {
  const screens = new Map();
  const scripts = new Map();
  const situations = new Map();
  for (const item of catalogs.flatMap(catalog => catalog.items)) {
    addUnique(screens, screen(item), item.id);
    addUnique(scripts, stimulus(item), item.id);
    addUnique(situations, situation(item), item.id);
  }
  const item = catalogs[0].items.find(item => item.options?.length >= 3);
  assert.equal(screen(item), screen({ ...item, options: item.options.toReversed() }));
  const reading = catalogs[0].items.find(item => item.ja.split('。').filter(Boolean).length > 1);
  assert.equal(screen(reading), screen({ ...reading, ja: reading.ja.split('。').toReversed().join('。') }));
});

test('Итоговые и отложенные формы не переиспользуют прежние экраны, стимулы или открытые ключи', () => {
  const { items: existing, examples } = existingContent();
  const items = catalogs.flatMap(catalog => catalog.items);
  const topics = [...existing, ...items.filter(item => !independent(item))];
  const screens = new Map(topics.map(item => [screen(item), item.id]));
  const scripts = new Map(topics.filter(item => stimulus(item)).map(item => [stimulus(item), item.id]));
  const situations = new Map(topics.filter(item => situation(item)).map(item => [situation(item), item.id]));
  const known = new Map();
  const remember = (owner, fields) => {
    for (const field of fields) if (substantial(field)) known.set(key(field), owner);
  };
  for (const [owner, example] of examples) remember(owner, [example]);
  for (const { lesson, prefix, help } of catalogs) {
    for (const { example } of Object.values(help.explanations)) remember(`${prefix}-help`, [example]);
    remember(`${prefix}-help`, help.phrases ?? []);
    for (const { example } of read(`minna-${lesson}-words.json`).cards) remember(`minna-${lesson}-words`, [example.text]);
  }
  const content = item => [surface(item), ...surface(item).split(/[。！？?!\n]+/u), ...(item.answers ?? []), ...(item.options ?? [])];
  for (const item of topics) remember(item.id, content(item));
  for (const item of items.filter(independent)) {
    addUnique(screens, screen(item), item.id);
    addUnique(scripts, stimulus(item), item.id);
    addUnique(situations, situation(item), item.id);
    const values = [surface(item), ...surface(item).split(/[。！？?!\n]+/u), ...(item.answers ?? [])];
    for (const value of values.filter(substantial)) {
      const prior = known.get(key(value));
      assert.equal(prior, undefined, `${item.id} · ${prior} · ${value}`);
    }
    remember(item.id, content(item));
  }
});

test('Принятые японские варианты сохраняют смысл и регистр каждой из тем 15–23', () => {
  const cases = [
    ['permission-final-01', ['紫の毛糸を少し使ってもいいですか', 'むらさきのけいとをすこしつかってもいいですか'],
      ['紫の毛糸を少し使ってはいけません']],
    ['permission-delayed-02', ['木の床の上でタオルを絞ってはいけません', 'きのゆかのうえでタオルをしぼってはいけません'],
      ['木の床の上でタオルを絞ってもいいです']],
    ['permission-final-06', ['祖母は松の林の近くに住んでいます', 'そぼはまつのはやしのちかくにすんでいます'],
      ['祖母は松の林の近くに住みます']],
    ['sequence-final-01', ['テーブルクロスを敷いて、花瓶を置きます', 'テーブルクロスをしいて、かびんをおきます'],
      ['花瓶を置いて、テーブルクロスを敷きます']],
    ['sequence-final-02', ['保証金を払ってから、ヘルメットを借ります', 'ほしょうきんをはらってから、ヘルメットをかります'],
      ['ヘルメットを借りてから、保証金を払います']],
    ['sequence-delayed-06', ['この花は葉が大きいです', 'このはなははがおおきいです'], ['この花は大きいです']],
    ['obligations-final-01', ['ガレージの前に車を止めないでください', 'ガレージのまえにくるまをとめないでください'],
      ['ガレージの前に車を止めなくてもいいです']],
    ['obligations-final-02', ['明日の午前十時までにケーキを作らなければなりません', 'あしたのごぜんじゅうじまでにケーキをつくらなければなりません'],
      ['明日の午前十時までケーキを作らなければなりません', '明日の午前十時までにケーキを作らなくてもいいです']],
    ['obligations-delayed-06', ['コーヒーは注文しなくてもいいです', 'コーヒーはちゅうもんしなくてもいいです'],
      ['コーヒーは注文してはいけません']],
    ['abilities-final-01', ['逆立ちで歩くことができます。', 'さかだちであるくことができます。'],
      ['逆立ちで歩くことができません。', '逆立ちで歩いてもいいです。']],
    ['abilities-final-03', ['うさぎにえさをあげる前に、手を洗います。', 'うさぎにえさをあげるまえに、てをあらいます。'],
      ['手を洗う前に、うさぎにえさをあげます。']],
    ['abilities-delayed-02', ['姉の趣味はいろいろな国のレシピを読むことです。', 'あねのしゅみはいろいろなくにのレシピをよむことです。'],
      ['姉はいろいろな国のレシピを読むことができます。']],
    ['experience-final-01', ['犬を洗ったことがあります', 'いぬをあらったことがあります'],
      ['犬を洗ったことがありません', '昨日、犬を洗いました']],
    ['experience-delayed-02', ['走ったり、自転車に乗ったりします', 'はしったり、じてんしゃにのったりします'],
      ['走ってから、自転車に乗ります']],
    ['experience-delayed-06', ['検索が簡単になりました', 'けんさくがかんたんになりました'],
      ['検索が簡単です', '検索が難しくなりました']],
    ['plain-final-01', ['新聞を読まなかった', 'しんぶんをよまなかった'],
      ['新聞を読んだ', '新聞を読みませんでした']],
    ['plain-final-06', ['一緒にパズルをする？', 'いっしょにパズルをする？'],
      ['一緒にパズルをする', '一緒にパズルをしますか']],
    ['plain-delayed-05', ['ここは前は駐車場じゃなかった', 'ここはまえはちゅうしゃじょうじゃなかった'],
      ['ここは前は駐車場だった', 'ここは駐車場じゃない']],
    ['opinions-final-01', ['これはエジプトのお土産だと思います', 'これはエジプトのお土産だとおもいます'],
      ['これは日本のお土産だと思います', 'これはエジプトのお土産だと言いました']],
    ['opinions-final-02', ['ナツキさんは、「ヘルメットをかぶりません。」と言いました',
      'ナツキさんは、「ヘルメットをかぶりません。」といいました'],
      ['ナツキさんは、「ヘルメットをかぶります。」と言いました', 'ナツキさんは、「ヘルメットをかぶりません。」と思います']],
    ['opinions-final-03', ['にわとりの数は変わらなかったでしょう？', 'にわとりの数はかわらなかったでしょう？'],
      ['にわとりの数は変わらなかったでしょう。', 'にわとりの数は変わったでしょう？']],
    ['modifiers-final-01', ['これは先生が描いたパネルです。', 'これは先生の描いたパネルです。', 'これはせんせいがかいたパネルです。'],
      ['これは先生が描きましたパネルです。', 'これは先生が描くパネルです。']],
    ['modifiers-delayed-02', ['山田さんは門の前で体操している人です。', 'やまださんはもんのまえでたいそうしているひとです。'],
      ['山田さんは門の前で体操していました。', '山田さんは門の後ろで体操している人です。']],
    ['modifiers-final-03',
      ['今日は地図を印刷する時間がありません。明日の朝印刷します。', 'きょうはちずをいんさつするじかんがありません。あしたのあさいんさつします。'],
      ['今日は地図を印刷する時間があります。明日の朝印刷します。', '今日は地図を印刷する時間がありません。明日の夜印刷します。']],
    ['timing-final-01', ['買い物をするときは、先にかごを取ってください', '買い物をするときは、先にかごをとってください'],
      ['買い物をしたときは、先にかごを取ってください']],
    ['timing-final-02', ['人数を数えたとき、数を書きました', '人数を数えたとき、数をかきました'],
      ['人数を数えるとき、数を書きました']],
    ['timing-final-03', ['硬貨を入れると、金額が出ます', '硬貨を入れると、金額がでます'],
      ['硬貨を入れないと、金額が出ます', '硬貨を入れるとき、金額が出ます']],
  ];
  const byId = new Map(catalogs.flatMap(catalog => catalog.items).map(item => [item.id, item]));
  for (const [id, accepted, rejected] of cases) {
    const item = byId.get(id);
    assert.ok(item, id);
    for (const answer of accepted) assert.equal(grade(item, answer), true, `${id} · ${answer}`);
    for (const answer of rejected) assert.equal(grade(item, answer), false, `${id} · ${answer}`);
  }
});
