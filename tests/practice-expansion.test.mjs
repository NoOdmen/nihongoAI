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
  { lesson: 1, prefix: 'identity', recovery: 'identity', forms: {
    identity: /(?:です|(?:では|じゃ)ありません)$/u, question: /ですか$/u, also: /も.+です$/u,
  } },
  { lesson: 2, prefix: 'objects', recovery: 'reference', forms: {
    reference: /[こそあ][れの].+(?:ですか?|(?:では|じゃ)ありません)$/u,
    choice: /です(?:か)?$/u, possession: /の.+$/u,
  } },
  { lesson: 3, prefix: 'places', recovery: 'place', forms: {
    place: /です(?:か)?$/u, origin: /の.*です(?:か)?$/u, price: /(?:(?:円|えん)です|いくらですか)$/u,
  } },
  { lesson: 4, prefix: 'routine', recovery: 'routine', forms: {
    clock: /(?:時|じ).*に.+(?:ます|ました)$/u, hours: /から.+までです$/u, tense: /(?:ます|ません|ました|ませんでした)$/u,
  } },
  { lesson: 5, prefix: 'travel', recovery: 'journey', forms: {
    destination: /へ(?:行き|いき|帰り|かえり|来|き)(?:ます|ました)$/u,
    transport: /で(?:行き|いき|帰り|かえり|来|き)(?:ます|ました)$/u,
    companion: /と(?:行き|いき|帰り|かえり|来|き)(?:ます|ました)$/u,
  } },
  { lesson: 6, prefix: 'invitations', recovery: 'invitation', forms: {
    object: /を.+(?:ます|ました)$/u, location: /で.+(?:ます|ました)$/u, invitation: /(?:ませんか|ましょう)$/u,
  } },
  { lesson: 7, prefix: 'giving', recovery: 'means', forms: {
    tool: /で.+(?:ます|ました)$/u, give: /に.+(?:あげ|上げ)ました$/u, receive: /(?:に|から).+(?:もら|貰)いました$/u,
  } },
  { lesson: 8, prefix: 'adjectives', recovery: 'adjective', forms: {
    description: /です$/u, negative: /(?:くないです|くありません|(?:じゃ|では)(?:ありません|ないです))$/u, modifier: /[いな].+/u,
  } },
  { lesson: 9, prefix: 'preferences', recovery: 'preference', forms: {
    preference: /(?:好|す)き(?:です|(?:じゃ|では)(?:ありません|ないです))$/u,
    understanding: /(?:分か|わか)り(?:ます|ません)$/u,
    reason: /から.+(?:です|ます|ません|ました|ませんでした)$/u,
  } },
  { lesson: 10, prefix: 'presence', recovery: 'location', forms: {
    living: /い(?:ます|ません)(?:か)?$/u, object: /あり(?:ます|ません)(?:か)?$/u,
    location: /(?:です|に(?:は)?(?:い|あり)(?:ます|ません))(?:か)?$/u,
  } },
  { lesson: 11, prefix: 'quantity', recovery: 'quantity', forms: {
    count: /(?:[枚冊台人本]|つ|まい|さつ|だい|にん|[ほぼぽ]ん).*(?:です|ます|ました)$/u,
    duration: /(?:時間|じかん|分|ふん|ぷん|[かカケヵヶ箇]月|かげつ).*(?:ます|ました)$/u,
    frequency: /に.+(?:回|かい).+(?:ます|ました)$/u,
  } },
  { lesson: 12, prefix: 'comparison', recovery: 'comparison', forms: {
    past: /(?:かったです|でした|ありませんでした)(?:か)?$/u,
    comparison: /(?:より|ほうが|方が|どちらが).+です(?:か)?$/u,
    superlative: /(?:一番|いちばん).+(?:です|ます|ました)(?:か)?$/u,
  } },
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
const stimulus = item => (item.section === 'listening' ? japanese.test(surface(item)) : substantial(surface(item)))
  ? JSON.stringify(sentenceKeys(surface(item))) : '';
const situation = item => !surface(item) && key(item.prompt).length >= 30 ? key(item.prompt) : '';
const responses = item => (item.answers ?? []).filter(substantial).map(key);
const independent = item => ['final', 'delayed'].includes(item.section);

const catalogs = courses.map(info => {
  const files = parts.map(part => [part, read(`${info.prefix}-${part}.json`)]);
  return { ...info, files, items: files.flatMap(([, file]) => file.items), help: read(`${info.prefix}-help.json`) };
});

for (const { lesson, prefix, recovery, forms, files, items, help } of catalogs) {
  test(`I/2 ${lesson} покрывает три цели во всех разделах и в обеих формах каждого контроля`, () => {
    const focuses = Object.keys(forms);
    const topic = practiceTopicByPage(prefix);
    assert.equal(topic.blockPrefix, recovery ? `practice-n5-${recovery}` : `practice-n4-minna-${lesson}`);
    assert.deepEqual(topic.focuses, focuses);
    if (recovery) {
      for (const skillId of ['grammar', 'reading', 'writing']) {
        const { blocks } = read(`recovery-n5-${recovery}-${skillId}.json`);
        assert.ok(blocks.some(block => block.id === topic.blockPrefix + '-' + skillId &&
          block.topicId === topic.topicId && block.skillId === skillId), skillId);
      }
    }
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
  });

  test(`I/2 ${lesson} скрывает образцы и принимает собственные японские варианты`, () => {
    for (const item of items) {
      if (item.section === 'listening') {
        assert.equal(item.ja, '', item.id);
        assert.ok(japanese.test(transcript(item)), item.id);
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
      // Training can explicitly ask for the currency sign or a numeric amount with 円.
      const practisesWrittenAmount = !independent(item) && item.focus === 'price' &&
        spellings.some(form => /\d+円/u.test(form));
      if (!practisesWrittenAmount && spellings.some(form => kanji.test(form)) &&
          (independent(item) || spellings.some(form => form.length > 1))) {
        // Japanese can be written in kana while preserving the explicit labels A and B.
        const usesPairLabels = /\bA\b/u.test(item.prompt) && /\bB\b/u.test(item.prompt);
        assert.ok(spellings.some(form => kana.test(usesPairLabels ? form.replace('a', '').replace('b', '') : form)),
          `${item.id} · кана`);
      }
      if (!independent(item)) continue;
      assert.equal(item.ja, '', item.id);
      assert.equal(item.options, undefined, item.id);
      assert.equal(transcript(item), '', item.id);
      for (const answer of item.answers) {
        assert.match(key(answer), forms[item.focus], item.id);
        if (prefix === 'plain' && item.focus === 'conversation' && !key(answer).endsWith('か')) {
          assert.match(answer, /[?？]$/u, item.id);
        }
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
    remember(`${prefix}-help`, [...Object.values(help.explanations).map(({ example }) => example),
      ...help.lines.map(({ text }) => text)]);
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

test('Урок 11 оставляет выбор счётного слова ученику во всех четырёх письменных проверках', () => {
  const { items } = catalogs.find(row => row.prefix === 'quantity');
  const written = items.filter(item => independent(item) && item.focus === 'count' && item.kind === 'input');
  assert.equal(written.length, 4);
  for (const item of written) assert.doesNotMatch(item.prompt, /[冊枚人台]/u, item.id);
});

test('Принятые японские варианты сохраняют смысл и регистр тем 1–12 и 15–20', () => {
  const cases = [
    ['identity-final-02', ['私は監督ではありません', 'わたしはかんとくじゃありません'],
      ['私は監督です', '私は監督ですか']],
    ['identity-final-04', ['ミズキさんは司書ですか', 'ミズキさんはししょですか'],
      ['ミズキさんは司書です', 'ミズキさんは司書です？']],
    ['identity-final-05', ['フミさんも編集者です', 'フミさんもへんしゅうしゃです'],
      ['フミさんは編集者です', 'フミさんも編集者ではありません']],
    ['objects-delayed-01', ['あれは望遠鏡ですか', 'あれはぼうえんきょうですか'],
      ['これは望遠鏡ですか', 'それは望遠鏡ですか']],
    ['objects-delayed-02', ['どの傘がサキさんのですか', 'どのかさがサキさんのですか'],
      ['どれ傘がサキさんのですか', 'だれの傘がサキさんのですか']],
    ['objects-final-03', ['誰の櫛ですか', 'だれのくしですか'],
      ['これはくしですか', '誰は櫛ですか']],
    ['places-final-04', ['シャワー室はどちらですか。', 'シャワーしつはどちらですか。'],
      ['シャワー室はどれですか。', 'シャワー室はどなたですか。']],
    ['places-final-02', ['これはどこの国のイワシですか。', 'これはどのくにのイワシですか。'],
      ['これはどのイワシですか。', 'これはだれのイワシですか。']],
    ['places-final-03', ['三千八百円です。', 'さんぜんはっぴゃくえんです。'],
      ['三千八十円です。', '三千八百円ですか。']],
    ['routine-final-01', ['バスは午前七時五十四分に出発します', 'バスはごぜんしちじごじゅうよんふんにしゅっぱつします'],
      ['バスは午後七時五十四分に出発します', 'バスは午前七時四十五分に出発します']],
    ['routine-final-02', ['売店は八時四十分から十二時五十五分までです', 'ばいてんははちじよんじゅっぷんからじゅうにじごじゅうごふんまでです',
      'ばいてんはごぜんはちじよんじゅっぷんからじゅうにじごじゅうごふんまでです', '売店は午前はちじよんじゅっぷんからじゅうにじごじゅうごふんまでです'],
      ['売店は十二時五十五分から八時四十分までです', 'ばいてんはごごはちじよんじゅっぷんからじゅうにじごじゅうごふんまでです']],
    ['routine-final-03', ['先週の木曜日は練習しませんでした', 'せんしゅうのもくようびはれんしゅうしませんでした'],
      ['先週の木曜日は練習しました', '先週の木曜日は練習しません']],
    ['travel-final-04', ['水曜日に米沢へ行きます', 'すいようびによねざわへいきます'],
      ['水曜日に米沢から行きます']],
    ['travel-final-05', ['昨日、自転車で帰りました', 'きのう、じてんしゃでかえりました'],
      ['昨日、自転車へ帰りました']],
    ['travel-delayed-06', ['日曜日に中田さんと来ます', 'にちようびになかたさんときます'],
      ['日曜日に中田さんと来ました', '日曜日に中田さんへ来ます']],
    ['invitations-final-01', ['封筒を買います。', 'ふうとうをかいます。'],
      ['封筒で買います。', '封筒を買いました。']],
    ['invitations-final-02', ['二階でサンドイッチを食べました。', 'にかいでサンドイッチをたべました。'],
      ['二階にサンドイッチを食べました。', '二階でサンドイッチを食べます。']],
    ['invitations-final-03', ['一緒に海へ行きませんか。', 'いっしょにうみへいきませんか。'],
      ['一緒に海へ行きません。', '海へ行きませんか。']],
    ['giving-final-02', ['トルコ語で話しました', 'トルコごではなしました'],
      ['トルコ語を話します', 'トルコ語で話しませんでした']],
    ['giving-final-03', ['ハルオさんはシルビアさんに扇子をあげました', 'ハルオさんはシルビアさんにせんすをあげました'],
      ['シルビアさんはハルオさんに扇子をあげました', 'ハルオさんはシルビアさんに扇子をもらいました']],
    ['giving-final-05', ['カズさんは市役所から避難地図をもらいました', 'カズさんはしやくしょからひなんちずをもらいました'],
      ['カズさんは市役所に避難地図をあげました', '市役所はカズさんから避難地図をもらいました']],
    ['adjectives-final-01', ['このトンネルは長いです', 'このトンネルはながいです'],
      ['このトンネルは長くないです', 'このトンネルは長いなです']],
    ['adjectives-final-02', ['この毛糸は太くないです', 'このけいとはふとくありません'],
      ['この毛糸は太いです', 'この毛糸は太いじゃありません']],
    ['adjectives-final-06', ['これは特別なチケットです', 'これはとくべつなチケットです'],
      ['これは特別のチケットです', 'これは特別チケットですか']],
    ['preferences-final-01', ['バイオリンが好きです', 'バイオリンがすきです'],
      ['バイオリンが好きじゃありません', 'バイオリンが好きですか']],
    ['preferences-delayed-02', ['お知らせの文がよく分かります', 'おしらせのぶんがよくわかります'],
      ['お知らせの文が少し分かります', 'お知らせの文がよく分かりません']],
    ['preferences-final-06', ['明日は試験ですから、遊びません', 'あしたはしけんですから、あそびません'],
      ['明日は試験ですから、遊びます', '遊びませんから、明日は試験です']],
    ['presence-final-01', ['温室に係員がいます', 'おんしつにかかりいんがいます'],
      ['温室に係員があります', '温室に係員がいません']],
    ['presence-final-02', ['クロークに傘立てがあります', 'クロークにかさたてがあります'],
      ['クロークに傘立てがいます', 'クロークに傘立てがありません']],
    ['presence-final-03', ['定食屋は映画館の向かいにあります', 'ていしょくやはえいがかんのむかいにあります'],
      ['定食屋は映画館の隣にあります', '定食屋は映画館の向かいにいます']],
    ['quantity-final-01', ['雑誌を九冊買いました', 'ざっしをきゅうさつかいました'],
      ['雑誌を九枚買いました', '雑誌を七冊買いました']],
    ['quantity-final-02', ['昨日、四時間半働きました', 'きのうよじかんはんはたらきました'],
      ['昨日四時に働きました', '昨日、四時間働きました']],
    ['quantity-delayed-03', ['一か月に四回手紙を書きます', 'いっかげつによんかいてがみをかきます'],
      ['一か月に一回手紙を書きます', '四日に一回手紙を書きます']],
    ['comparison-final-01', ['昨日の入場は無料でした', 'きのうのにゅうじょうはむりょうでした'],
      ['昨日の入場は無料です', '昨日の入場は無料じゃありませんでした']],
    ['comparison-final-02', ['松の板は杉の板より長いです', 'まつのいたはすぎのいたよりながいです'],
      ['杉の板は松の板より長いです', '松の板は杉の板より短いです']],
    ['comparison-final-03', ['この三つの飲み物の中で、梅のソーダがいちばん甘かったです', 'このみっつののみもののなかで、うめのソーダがいちばんあまかったです'],
      ['この三つの飲み物の中で、梅のソーダがいちばん甘いです',
        'この三つの飲み物の中で、梅のソーダがいちばん甘くなかったです']],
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
  ];
  const byId = new Map(catalogs.flatMap(catalog => catalog.items).map(item => [item.id, item]));
  for (const [id, accepted, rejected] of cases) {
    const item = byId.get(id);
    assert.ok(item, id);
    for (const answer of accepted) assert.equal(grade(item, answer), true, `${id} · ${answer}`);
    for (const answer of rejected) assert.equal(grade(item, answer), false, `${id} · ${answer}`);
  }
});
