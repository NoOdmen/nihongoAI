import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { grade, validateExercise } from '../lib/course.mjs';
import { createPracticeEngine } from '../lib/wishes.mjs';
import { practiceTopicByPage } from '../public/practice-topics.js';

const knowledge = new URL('../knowledge/', import.meta.url);
const read = file => JSON.parse(readFileSync(new URL(file, knowledge), 'utf8').replace(/^\uFEFF/u, ''));
const parts = ['start', 'core', 'application', 'assessment'];
const sections = { intro: 6, grammar: 18, vocabulary: 16, translation: 12, composition: 12,
  reading: 7, listening: 10, speaking: 6, final: 18, delayed: 12 };
const trialPermission = /[てで]みても(?:いい|よい|良い)ですか$/u;
const advancedAnswers = {
  assignments: /(?:させ|らせ|かせ|がせ|ばせ|ませ|わせ|たせ|なせ)る|させます/u,
  respect: /なさい|お[\p{Script=Han}\p{Script=Hiragana}]+になり|(?:[かがさたなばまら]|ら)れました/u,
  humility: /(?:伺|うかが)いま|(?:参|まい)りま|(?:お(?:(?:送|おく)り|(?:渡|わた)し|(?:届|とど)け)|ご(?:案内|あんない))しま/u,
};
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
    destination: /[へに](?:行き|いき|帰り|かえり|来|き)(?:ます|ました)$/u,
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
  { lesson: 24, prefix: 'favors', forms: {
    gift: /[がは].+をくれました$/u, receive: /に.+[てで]もらいました$/u,
    help: /[てで](?:くれ|あげ)ました$/u,
  } },
  { lesson: 25, prefix: 'conditions', forms: {
    condition: /(?:[な無]かったら|だったら).+ます$/u, sequence: /[ただ]ら.+ます$/u,
    concession: /[てで]も.+ます$/u,
  } },
  { lesson: 26, prefix: 'explanations', forms: {
    context: /んです$/u, request: /んですが.+[てで](?:いただ|頂)けませんか$/u, advice: /[ただ]らいいですか$/u,
  } },
  { lesson: 27, prefix: 'potential', forms: {
    ability: /(?:[彫ほ]れます|られ(?:ます|ません)|しか.+できません)$/u,
    perception: /(?:[見み]え|[聞き]こえ)(?:ます|ません)$/u,
    change: /(?:でき|出来)ました(?:.*まだありません)?$/u,
  } },
  { lesson: 28, prefix: 'habits', forms: {
    simultaneous: /ながら.+ました$/u, habit: /[てで]います$/u, reasons: /し.+からです$/u,
  } },
  { lesson: 29, prefix: 'mishaps', forms: {
    state: /[てで]います$/u, completion: /[てで]しま(?:います|いました)$/u, regret: /[てで]しまいました$/u,
  } },
  { lesson: 30, prefix: 'arrangements', forms: {
    arranged: /[てで]あります$/u, prepare: /[てで]おきます$/u, followup: /[てで]お(?:きます|いて(?:ください|下さい))$/u,
  } },
  { lesson: 31, prefix: 'intentions', forms: {
    volitional: /[こごそぞとのぼもろよ]う$/u, intention: /(?:うと(?:思|おも)っています|つもりです)$/u,
    schedule: /(?:(?:予定|よてい)です|まだ.+[てで]いません)$/u,
  } },
  { lesson: 32, prefix: 'advice', forms: {
    advice: /(?:[ただ]|ない)(?:方|ほう)がいいです$/u, forecast: /でしょう$/u,
    possibility: /かもしれません(?:.+です)?$/u,
  } },
  { lesson: 33, prefix: 'messages', forms: {
    command: /(?:[せろ]|[うくぐすつぬぶむる]な)$/u,
    sign: /(?:と(?:書|か)いてあります|と(?:読|よ)みます|という(?:意味|いみ)です)$/u,
    message: /(?:と(?:言|い)っていました|と(?:伝|つた)えて(?:いただ|頂)けませんか)$/u,
  } },
  { lesson: 34, prefix: 'instructions', forms: {
    model: /(?:通り|とおり)に?.+ました$/u, after: /(?:後|あと)で.+(?:ます|ました)$/u,
    manner: /[てで].+(?:ます|ました)$/u,
  } },
  { lesson: 35, prefix: 'provisos', forms: {
    condition: /(?:ば|なら).+/u, question: /ば(?:いい|よい)ですか$/u, advice: /なら.+がいいですよ?$/u,
  } },
  { lesson: 36, prefix: 'efforts', forms: {
    purpose: /ように.+ます$/u, change: /ようになりました$/u, effort: /ように(?:しています|してください)$/u,
  } },
  { lesson: 37, prefix: 'passive', forms: {
    direct: /は.+に.+れました$/u, affected: /は.+に.+を.+れました$/u, event: /れ(?:ます|ました)$/u,
  } },
  { lesson: 38, prefix: 'nominalization', forms: {
    evaluation: /の(?:は.+|が(?:好|す)き)です$/u, object: /のを.+(?:ました|ますか)$/u, focus: /のは.+です$/u,
  } },
  { lesson: 39, prefix: 'causes', forms: {
    reaction: /[てで].+(?:でした|かったです|ました)$/u, cause: /で.+ました$/u, reason: /ので.+(?:ます|ません)$/u,
  } },
  { lesson: 40, prefix: 'inquiries', forms: {
    detail: /か(?!どうか).+/u, whether: /かどうか.+/u, trial: trialPermission,
  } },
  { lesson: 41, prefix: 'courtesies', forms: {
    gift: /を(?:いただ|頂)きました$|を(?:くだ|下)さいました$/u,
    help: /[てで](?:(?:いただ|頂)きました|(?:くだ|下)さいました)$/u,
    request: /[てで](?:くだ|下)さいませんか$/u,
  } },
  { lesson: 42, prefix: 'purposes', forms: {
    purpose: /ために.+ます$/u, use: /には?(?:(?:使|つか)(?:います|われます)|(?:便利|べんり)です)$/u, cost: /に.+(?:か|掛)かりました$/u,
  } },
  { lesson: 43, prefix: 'appearances', forms: {
    forecast: /そうです$/u, impression: /そうです$/u, return: /[てで](?:き|来)ます$/u,
  } },
  { lesson: 44, prefix: 'excess', forms: {
    excess: /(?:す|過)ぎ(?:ました|ます)$/u,
    ease: /(?:やす|易|にく|難)いです$/u, change: /(?:く|に)して(?:くだ|下)さい$|にします$/u,
  } },
  { lesson: 45, prefix: 'setbacks', forms: {
    event: /(?:場合|ばあい)は?.+(?:くだ|下)さい$/u, state: /(?:場合|ばあい)は?.+(?:くだ|下)さい$/u,
    contrast: /のに.+(?:ます|ません|でした|ました|です)$/u,
  } },
  { lesson: 46, prefix: 'stages', forms: {
    phase: /ところです$/u, recent: /たばかりです$/u, expectation: /はずです$/u,
  } },
  { lesson: 47, prefix: 'reports', forms: {
    report: /そうです$/u, evidence: /かもしれません$/u, contrast: /そうです.+そうです$/u,
  } },
  { lesson: 48, prefix: 'assignments', forms: {
    instruction: /[うくぐすつぬぶむる]$/u, permission: /[てで]も(?:いい|よい|良い)(?:です)?$/u, roles: /[うくぐすつぬぶむる]$/u,
  } },
  { lesson: 49, prefix: 'respect', forms: {
    subject: /ました$/u, actions: /ました$/u, request: /ます$/u,
  } },
  { lesson: 50, prefix: 'humility', forms: {
    promise: /(?:(?:送|おく)り|(?:渡|わた)し|(?:届|とど)け|(?:案内|あんない)し)ます$/u,
    visit: /(?:来|き)ます$/u, travel: /(?:行|い)きます$/u,
  } },
];
const key = value => value.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu, '');
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const kanji = /\p{Script=Han}/u;
const transcript = item => item.transcript ?? item.audio?.transcript ?? '';
function quotedJapanese(prompt = '') {
  return prompt.split(/\r?\n/u)
    .map(line => /^(?:«(.+)»|「(.+)」|Сообщение:\s*(.+))$/u.exec(line.trim()))
    .map(match => match?.slice(1).find(Boolean) ?? '')
    .find(text => japanese.test(text) && !/\p{Script=Cyrillic}/u.test(text)) ?? '';
}
const surface = item => transcript(item) || item.ja || quotedJapanese(item.prompt);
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
  const position = `${lesson <= 25 ? 'I' : 'II'}/2 ${lesson}`;
  test(`${position} покрывает три цели во всех разделах и в обеих формах каждого контроля`, () => {
    const focuses = Object.keys(forms);
    const topic = practiceTopicByPage(prefix);
    assert.equal(topic.blockPrefix, recovery ? `practice-n5-${recovery}` : `practice-n4-minna-${lesson}`);
    assert.deepEqual(topic.focuses, focuses);
    if (recovery || lesson >= 26) {
      const bank = recovery ? `recovery-n5-${recovery}` : `recovery-n4-minna-${lesson}`;
      const skills = recovery ? ['grammar', 'reading', 'writing'] : ['grammar', 'reading', 'writing', 'listening', 'speaking'];
      for (const skillId of skills) {
        const { blocks } = read(`${bank}-${skillId}.json`);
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
    for (const phrase of help.phrases ?? []) {
      assert.ok(explanations.some(({ text }) => text.includes(phrase)), phrase);
      assert.ok(help.lines.some(({ text }) => text.split('／').includes(phrase)), phrase);
    }
  });

  test(`${position} скрывает образцы и принимает собственные японские варианты`, () => {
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
        // A kana answer may still contain labels explicitly given in the prompt.
        const labels = new Set((item.prompt.normalize('NFKC').match(/\b[AB]\b/gu) ?? []).map(label => label.toLowerCase()));
        assert.ok(spellings.some(form => kana.test(form.replace(/[ab]/gu, label => labels.has(label) ? '' : label))),
          `${item.id} · кана`);
      }
      if (!independent(item)) continue;
      assert.equal(item.ja, '', item.id);
      assert.equal(item.options, undefined, item.id);
      assert.equal(transcript(item), '', item.id);
      // The visible instructions may supply vocabulary but leave the target construction to recall.
      if (prefix === 'excess') assert.doesNotMatch(item.prompt, /すぎ|過ぎ|やすい|易い|にくい|難い|(?:に|く)する/u, item.id);
      if (prefix === 'setbacks') assert.doesNotMatch(item.prompt, /場合|ばあい|のに/u, item.id);
      if (prefix === 'stages') assert.doesNotMatch(item.prompt, /ところ|ばかり|はず/u, item.id);
      const advancedForm = advancedAnswers[prefix];
      if (advancedForm) {
        assert.ok(quotedJapanese(item.prompt), item.id);
        for (const answer of item.answers) assert.doesNotMatch(answer, advancedForm, item.id);
      }
      if (prefix === 'purposes') {
        // The learner selects the construction from the situation. Glosses are dictionary forms.
        assert.doesNotMatch(item.prompt, /ために|のに|(?:^|[\s「『（])に(?:[\s」』）.,。、]|$)|です|ます/u, item.id);
      }
      if (prefix === 'timing' && item.focus === 'result') {
        assert.ok(item.answers.some(answer => /(?:[るうくぐすつぬぶむ]|ない)と[、,].+/u.test(answer)), item.id);
      }
      if (prefix === 'provisos' && item.focus === 'advice') {
        const advice = item.answers[0].replace(/よ$/u, '');
        assert.equal(grade(item, advice), true, item.id);
        assert.equal(grade(item, advice + 'よ'), true, item.id);
        assert.equal(grade(item, advice.replace('なら', 'だけ')), false, item.id);
      }
      if (prefix === 'travel' && item.focus === 'destination') {
        const endings = particle => new RegExp(particle + '(?:行き|いき|帰り|かえり|来|き)(?:ます|ました)$', 'u');
        for (const particle of ['へ', 'に']) {
          const answer = item.answers.find(text => endings(particle).test(key(text)));
          assert.ok(answer, item.id + ' ' + particle);
          const wrong = key(answer).replace(endings(particle), match => 'で' + match.slice(1));
          assert.equal(grade(item, wrong), false, item.id);
        }
      }
      for (const answer of item.answers) {
        assert.match(key(answer), forms[item.focus], item.id);
        // くれました allows an implicit speaker, but a different recipient must remain explicit.
        if (prefix === 'favors' && item.focus === 'gift' && !item.id.endsWith('-01')) {
          assert.match(key(answer), /[がは].+に.+をくれました$/u, item.id);
        }
        if (prefix === 'plain' && item.focus === 'conversation' && !key(answer).endsWith('か')) {
          assert.match(answer, /[?？]$/u, item.id);
        }
        if (prefix === 'opinions' && item.focus === 'confirmation') assert.match(answer, /[?？]$/u, item.id);
        assert.equal(grade(item, answer), true, item.id);
      }
    }
  });
}

for (const { lesson, prefix, items, help } of catalogs.filter(({ lesson }) => lesson >= 35)) {
  test(`II/2 ${lesson} предлагает 11 заданий с вводом из первых 24`, () => {
    const { topicId, focuses } = practiceTopicByPage(prefix);
    const bank = new Map(items.map(item => [item.id, item]));
    const engine = createPracticeEngine(topicId, help.explanations);
    const start = engine.advance(bank, null, { action: 'start' }, new Date('2026-01-02T10:00:00Z'));
    const first = [start.id, ...start.queue].map(id => bank.get(id));
    assert.equal(first.length, 24);
    assert.equal(new Set(first.map(item => item.id)).size, 24);
    assert.ok(first.every(item => !independent(item)));
    const inputs = first.filter(item => item.kind === 'input');
    assert.equal(inputs.length, 11);
    const bySection = Object.groupBy(inputs, item => item.section);
    assert.deepEqual(Object.fromEntries(Object.entries(bySection).map(([section, rows]) =>
      [section, rows.map(item => item.focus)])), {
      grammar: focuses, vocabulary: focuses, translation: focuses.slice(1), composition: focuses,
    });
  });
}

const directPassive = /は.+に.+れました$/u;
const affectedPassive = /は.+に.+を.+れました$/u;
const newAbility = /(?:[取捕と]れる|[行い]ける|(?:漕|こ)げる|[言い]える)ようになりました$/u;
const productiveChecks = [
  {
    page: 'provisos',
    final: [
      [['final-05', 'condition', /(?:締|し)めれば/u, 'ねじを締めなければ取っ手がぐらぐらしません']],
      [['final-06', 'condition', /(?:通|とお)さなければ/u, 'ミシンに糸を通せば布は縫えません']],
    ],
    delayed: [
      [['delayed-03', 'condition', /(?:涼|すず)しければ/u, '暑ければ切り花は月曜日までもちます']],
      [['delayed-04', 'condition', /(?:明|あか)るければ/u, '暗ければ遠くからでも時計が見えます']],
    ],
  },
  {
    page: 'efforts',
    final: [
      [['final-02', 'change', newAbility, '両手で大きなボールを取るようにしています']],
      [['final-05', 'change', newAbility, '展望台まで自分で行くようにしています']],
    ],
    delayed: [
      [['delayed-02', 'change', newAbility, '一人でカヌーをまっすぐこぐようにしています']],
      [['delayed-05', 'change', newAbility, '長いせりふを全部言うようにしています']],
    ],
  },
  {
    page: 'passive',
    final: [
      [
        ['final-01', 'direct', directPassive, 'センターの職員は私に招かれました'],
        ['final-03', 'affected', affectedPassive, '乗客は私にコートを汚されました'],
        ['final-05', 'event', /(?:出版|しゅっぱん)されました$/u, 'この教材は先月出版しました'],
      ],
      [
        ['final-02', 'direct', directPassive, '獣医は私に質問されました'],
        ['final-04', 'affected', affectedPassive, 'ほかの客は私に傘を取られました'],
        ['final-06', 'event', /(?:発送|はっそう)されます$/u, '注文品は毎週金曜日発送されました'],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'direct', directPassive, '郵便局の職員は私に注意されました'],
        ['delayed-03', 'affected', affectedPassive, '隣の人は私に手袋を隠されました'],
        ['delayed-05', 'event', /(?:包装|ほうそう)されます$/u, 'お茶はここで毎朝包装されました'],
      ],
      [
        ['delayed-02', 'direct', directPassive, 'クラブの代表は私に紹介されました'],
        ['delayed-04', 'affected', affectedPassive, '同僚は私にタブレットのケースを壊されました'],
        ['delayed-06', 'event', /(?:移|うつ)されました$/u, 'この道路標識は昨日移しました'],
      ],
    ],
  },
  {
    page: 'nominalization',
    final: [
      [
        ['final-05', 'evaluation', /のは(?:難|むずか)しいです$/u, '大きな額をまっすぐ掛けるのは簡単です',
          ['まっすぐ大きな額を掛けるのは難しいです', '大きな額を真っ直ぐ掛けるのは難しいです',
            '真っ直ぐおおきながくをかけるのはむずかしいです']],
        ['final-11', 'object', /のを(?:忘|わす)れました$/u, 'コピー機から原本を取り出したのを覚えています'],
        ['final-17', 'focus', /(?:直|なお)したのは.+です$/u, 'この人形を直したのは向かいの店の職人です'],
      ],
      [
        ['final-06', 'evaluation', /のが(?:好|す)きです$/u, '私は街の看板の文字を写すのが嫌いです'],
        ['final-12', 'object', /のを(?:知|し)っていますか$/u, '広場の噴水が直ったのを知っていますか',
          ['広場の噴水が無くなったのを知っていますか', 'ひろばのふんすいが無くなったのをしっていますか']],
        ['final-18', 'focus', /(?:代表|だいひょう)なのは.+です$/u, 'この劇団の代表なのは田中さんです'],
      ],
    ],
    delayed: [
      [
        ['delayed-03', 'evaluation', /のは(?:大切|たいせつ)です$/u, '荷物を送った後で住所を確かめるのは大切です'],
        ['delayed-07', 'object', /のを(?:知|し)っていますか$/u, '演奏会が一時間早く始まったのを知っていますか'],
        ['delayed-11', 'focus', /あるのは.+だけです$/u, 'この建物で公衆電話があるのは二階だけです'],
      ],
      [
        ['delayed-04', 'evaluation', /のが(?:好|す)きです$/u, '私は木の箱に色を塗るのが嫌いです'],
        ['delayed-08', 'object', /のを(?:忘|わす)れました$/u, 'マイクを受付から持ってくるのを忘れました'],
        ['delayed-12', 'focus', /(?:人気|にんき)なのは.+です$/u, 'この展示室で人気なのは木の魚です'],
      ],
    ],
  },
  {
    page: 'causes',
    final: [
      [
        ['final-01', 'reaction', /(?:会|あ)って.+かったです$/u, '十年ぶりに先生に会って、悲しかったです'],
        ['final-02', 'cause', /(?:霜|しも)で.+ました$/u, '強い日差しで、茶の葉が黒くなりました'],
        ['final-03', 'reason', /(?:練習|れんしゅう)したいので/u, '新しい曲を練習したくないので、今日は楽譜を持って帰ります'],
      ],
      [
        ['final-04', 'reaction', /(?:細|こま)かくて.+ました$/u, '彫刻の模様が大きくて、驚きました'],
        ['final-05', 'cause', /(?:注文|ちゅうもん)ミスで/u, '注文ミスで、違う皿が二枚届きました'],
        ['final-06', 'reason', /(?:倉庫|そうこ)なので/u, 'ここは倉庫なので、中で遊びます'],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'reaction', /ならなくて.+ました$/u, '豆が柔らかくなって、困りました'],
        ['delayed-02', 'cause', /(?:砂|すな)ぼこりで/u, '砂ぼこりで、壁が汚れました'],
        ['delayed-03', 'reason', /(?:眩|まぶ)しいので/u, '光がまぶしいので、カーテンを少し開けます'],
      ],
      [
        ['delayed-04', 'reaction', /(?:真|ま)っ(?:暗|くら)で/u, '地下の通路が明るくて、怖かったです'],
        ['delayed-05', 'cause', /(?:湿気|しっけ)で/u, '湿気で、ギターの弦が切れました'],
        ['delayed-06', 'reason', /(?:複雑|ふくざつ)なので/u, 'この図は簡単なので、色を付けて説明します'],
      ],
    ],
  },
  {
    page: 'inquiries',
    final: [
      [
        ['final-01', 'detail', /(?:誰|だれ)が.+か(?:教|おし)えてください$/u, '誰が書庫の鍵をなくしたか教えてください'],
        ['final-07', 'whether', /(?:見本|みほん)かどうか/u, 'このカップは見本だと確認します'],
        ['final-13', 'trial', trialPermission, 'このテーブルを畳んでもいいですか',
          ['このテーブルを畳んでみてもよいですか', 'このテーブルを畳んでみても良いですか']],
      ],
      [
        ['final-02', 'detail', /(?:何人|なんにん).+か(?:確認|かくにん)します$/u, '屋根のある広場に誰が残ったか確認します'],
        ['final-08', 'whether', /(?:便利|べんり)かどうか/u, '荷物を運ぶのにこの道具が必要かどうか確認します'],
        ['final-14', 'trial', trialPermission, '細いマーカーで枠を描いてみます',
          ['細いマーカーで枠を描いてみてもよいですか', '細いマーカーで枠を描いてみても良いですか']],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'detail', /どうやって.+か(?:教|おし)えてください$/u, 'いつ玄関マットのしみを取ったか教えてください'],
        ['delayed-05', 'whether', /(?:掃除|そうじ)の(?:日|ひ)かどうか/u, '明日はカフェの掃除の日かどうか聞きます'],
        ['delayed-09', 'trial', trialPermission, '自分でこのお知らせを声に出して読んでもいいですか',
          ['自分でこのお知らせを声に出して読んでみてもよいですか', '自分でこのお知らせを声に出して読んでみても良いですか']],
      ],
      [
        ['delayed-02', 'detail', /なぜ.+か(?:聞|き)きます$/u, 'いつショーケースを外に出したか聞きます'],
        ['delayed-06', 'whether', /(?:静|しず)かかどうか/u, '広場のそばの家が夜九時過ぎに静かだと伝えます'],
        ['delayed-10', 'trial', trialPermission, 'この古い自動演奏機のハンドルを回してみます',
          ['この古い自動演奏機のハンドルを回してみてもよいですか', 'この古い自動演奏機のハンドルを回してみても良いですか']],
      ],
    ],
  },
  {
    page: 'courtesies',
    final: [
      [
        ['final-01', 'gift', /を(?:いただ|頂)きました$/u, '私は先生にインクつぼを差し上げました'],
        ['final-07', 'help', /(?:つな|繋)いで(?:いただ|頂)きました$/u, '私は指導員にランプをつないで差し上げました'],
        ['final-13', 'request', /(?:上|あ)げて(?:くだ|下)さいませんか$/u, '幕を下げてくださいませんか'],
      ],
      [
        ['final-02', 'gift', /を(?:くだ|下)さいました$/u, '校長が私に勝者のメダルをいただきました'],
        ['final-08', 'help', /(?:結|むす)んで(?:くだ|下)さいました$/u, '作業員が包みをひもで結んでいただきました'],
        ['final-14', 'request', /(?:閉|し)めて(?:くだ|下)さいませんか$/u, '木箱のふたを開けてくださいませんか'],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'gift', /を(?:いただ|頂)きました$/u, '私は園長に木の人形を差し上げました'],
        ['delayed-05', 'help', /(?:縫|ぬ)って(?:いただ|頂)きました$/u, '私は先生にポケットを縫って差し上げました',
          ['私は先生に破れたポケットを縫っていただきました']],
        ['delayed-09', 'request', /(?:点|つ)けて(?:くだ|下)さいませんか$/u, '上のランプだけをつけてくださいませんか',
          ['下のランプだけ、つけてくださいませんか？']],
      ],
      [
        ['delayed-02', 'gift', /を(?:くだ|下)さいました$/u, '講師が私に糸の箱をいただきました',
          ['講師が私に糸を入れる箱をくださいました']],
        ['delayed-06', 'help', /(?:消|け)して(?:くだ|下)さいました$/u, '係の方が日付を書いてくださいました',
          ['係の方が日づけを消してくださいました', '係の方がボードの間違った日付を消してくださいました']],
        ['delayed-10', 'request', /(?:替|か)えて(?:くだ|下)さいませんか$/u, '本のしおりを取ってくださいませんか'],
      ],
    ],
  },
  {
    page: 'purposes',
    final: [
      [
        ['final-01', 'purpose', /(?:絵|え)にするために/u, '踊りの動きを絵にするのに、足の向きを順番に確かめます',
          ['踊りの動きを絵にするために、順番に足の向きを確かめます']],
        ['final-02', 'use', /(?:見|み)つけるのには?(?:便利|べんり)です$/u,
          'この白いマットは落とした小さな部品を見つけるのに不便です', ['この白いマットは、落とした小さな部品を見つけるのに便利です']],
        ['final-03', 'cost', /(?:写|うつ)すのには?(?:三十五分|35分|さんじゅうごふん)(?:か|掛)かりました$/u,
          '古い詩を二つ写すのに、五十三分かかりました', ['古い詩を二つ写すのに三十五分掛かりました']],
      ],
      [
        ['final-04', 'purpose', /(?:文集|ぶんしゅう)のために/u, '文化祭のために、クラスのみんなの作文を集めます'],
        ['final-05', 'use', /(?:計量|けいりょう)に(?:使|つか)(?:います|われます)$/u, 'この小さいスプーンは香辛料の保存に使います'],
        ['final-06', 'cost', /(?:修復|しゅうふく)には?(?:八千円|8000円|はっせんえん)(?:か|掛)かりました$/u, '古い地図の修復に、八百円かかりました'],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'purpose', /(?:活動|かつどう)のために/u, '動物の保護活動のために、毛布を三枚寄付します'],
        ['delayed-02', 'use', /(?:保存|ほぞん)に(?:使|つか)(?:います|われます)$/u, 'この箱は古い硬貨の保存に使います',
          ['この箱は、古い切手の保存に使います']],
        ['delayed-03', 'cost', /(?:交換|こうかん)には?(?:二時間|2時間|にじかん)(?:か|掛)かりました$/u, '窓の交換に、二日かかりました'],
      ],
      [
        ['delayed-04', 'purpose', /(?:調|しら)べるために/u, '影の長さを調べるために、夕方から棒の影を記録します'],
        ['delayed-05', 'use', /(?:見|み)るのには?(?:便利|べんり)です$/u, 'この小さい鏡は棚の前のコードを見るのに便利です',
          ['この小さい鏡は棚の後ろのコードを見るのには便利です']],
        ['delayed-06', 'cost', /(?:作|つく)るのには?(?:五千円|5000円|ごせんえん)(?:か|掛)かりました$/u, '花壇を一つ作るのに、五万円かかりました'],
      ],
    ],
  },
  {
    page: 'appearances',
    final: [
      [
        ['final-01', 'forecast', /こぼれそうです$/u, 'ヨーグルトが床にこぼれました'],
        ['final-03', 'impression', /(?:重|おも)そうです$/u, 'この緑のかばんは軽そうです', ['この緑のカバンは重そうです']],
        ['final-05', 'return', /(?:替|換|か)えて(?:き|来)ます$/u, '隣の店でお札を小銭に替えます', ['隣の店で、お札を小銭に替えてきます']],
      ],
      [
        ['final-02', 'forecast', /(?:溶|と)けそうです$/u, 'この氷が溶けました'],
        ['final-04', 'impression', /(?:快適|かいてき)そうです$/u, 'この休憩所は不便そうです'],
        ['final-06', 'return', /(?:迎|むか)えて(?:き|来)ます$/u, '改札の外で妹を迎えます'],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'forecast', /(?:飛び込み|飛びこみ|とびこみ)そうです$/u, '犬が水たまりに飛び込みました'],
        ['delayed-03', 'impression', /(?:よ|良)さそうです$/u, 'このサンダルは通気性が悪そうです'],
        ['delayed-05', 'return', /(?:電話|でんわ)して(?:き|来)ます$/u, '出口の外で電話します'],
      ],
      [
        ['delayed-02', 'forecast', /(?:閉|し)まりそうです$/u, 'エレベーターのドアが閉まりました'],
        ['delayed-04', 'impression', /(?:複雑|ふくざつ)そうです$/u, 'この模様は単純そうです'],
        ['delayed-06', 'return', /(?:書|か)いて(?:き|来)ます$/u, '受付で名前を書きます', ['受け付けで名前を書いてきます']],
      ],
    ],
  },
  {
    page: 'excess',
    final: [
      [
        ['final-01', 'excess', /(?:食|た)べ(?:す|過)ぎました$/u, 'アイスクリームを少しだけ食べました', ['アイスをたべ過ぎました']],
        ['final-07', 'ease', /(?:乗|の)り(?:やす|易)いです$/u, 'この電車は乗りにくいです'],
        ['final-13', 'change', /(?:冷|つめ)たくして(?:くだ|下)さい$/u, 'お茶を温かくしてください'],
      ],
      [
        ['final-02', 'excess', /(?:高|たか|こうか)(?:す|過)ぎます$|高価(?:す|過)ぎます$/u, 'このジャケットは安すぎます',
          ['このうわぎはたかすぎます']],
        ['final-08', 'ease', /(?:下|降|お)り(?:にく|難)いです$/u, 'この階段は下りやすいです'],
        ['final-14', 'change', /(?:安全|あんぜん)にして(?:くだ|下)さい$/u, '出口を安全にしてください'],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'excess', /(?:入|い)れ(?:す|過)ぎました$/u, '洗剤を入れませんでした'],
        ['delayed-05', 'ease', /(?:外|はず)れ(?:やす|易)いです$/u, 'このボタンは外れにくいです'],
        ['delayed-09', 'change', /(?:列|れつ)(?:目|め)?にします$/u, '二列目にします', ['いちばんまえのれつにします']],
      ],
      [
        ['delayed-02', 'excess', /(?:硬|固|かた)(?:す|過)ぎます$/u, 'この椅子は柔らかすぎます'],
        ['delayed-06', 'ease', /(?:拭|ふ)き(?:にく|難)いです$/u, 'この棚は拭きやすいです'],
        ['delayed-10', 'change', /(?:安|やす)くして(?:くだ|下)さい$/u, '値段を少し高くしてください',
          ['かかくをちょっとやすくしてください']],
      ],
    ],
  },
  {
    page: 'setbacks',
    final: [
      [
        ['final-01', 'event', /(?:つ|付|点)かない(?:場合|ばあい)は?/u, '画面がつかない場合は赤いボタンを押してください',
          ['がめんがつかないばあいは、きいろのぼたんをおしてください']],
        ['final-07', 'state', /(?:狭|せま)い(?:場合|ばあい)は?/u, '道が広い場合は自転車から降りてください'],
        ['final-13', 'contrast', /ているのに/u, [
          '猫はおなかが空いているので魚を食べます', '猫の食事を用意するのに魚を使います',
        ]],
      ],
      [
        ['final-02', 'event', /(?:こぼ|零)した(?:場合|ばあい)は?/u, 'ジュースをこぼした場合は椅子を拭いてください'],
        ['final-08', 'state', /(?:急行|きゅうこう)の(?:場合|ばあい)は?/u, '急行の場合は三番ホームで待ってください',
          ['きゅうこうのばあいは、にばんほーむでおまちください']],
        ['final-14', 'contrast', /なのに.+(?:作|つく)りませんでした$/u, '兄は料理が上手なのに今日は朝ご飯を作りました'],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'event', /(?:弾|ひ)く(?:場合|ばあい)は?/u, 'ピアノを弾く場合は住所を書いてください'],
        ['delayed-05', 'state', /(?:複雑|ふくざつ)な(?:場合|ばあい)は?/u, '説明が簡単な場合は図を見てください'],
        ['delayed-09', 'contrast', /(?:朝|あさ|午前中|ごぜんちゅう)なのに/u, 'まだ朝なのに牛乳はもう売り切れました',
          ['まだあさなのに、ぱんがもううりきれています']],
      ],
      [
        ['delayed-02', 'event', /(?:逃|に)げた(?:場合|ばあい)は?/u, '犬が逃げた場合は受付に名前を書いてください'],
        ['delayed-06', 'state', /(?:小学生|しょうがくせい)の(?:場合|ばあい)は?/u, '中学生の場合は学年を言ってください'],
        ['delayed-10', 'contrast', /(?:面白|おもしろ)いのに/u, '映画は面白いので客が多いです', ['えいががおもしろいのに、みるひとがすくないです']],
      ],
    ],
  },
  {
    page: 'stages',
    final: [
      [
        ['final-01', 'phase', /(?:鳴|な)らすところです$/u, '蓄音機を鳴らしたところです', ['ちくおんきをならすところです']],
        ['final-07', 'recent', /(?:取り替|取り換|とりか)えたばかりです$/u, '三週間前に自転車のかごを取り替えたところです'],
        ['final-13', 'expectation', /(?:暖|あたた)かいはずです$/u, 'この寝袋は暖かくないはずです'],
      ],
      [
        ['final-02', 'phase', /(?:描|か)いているところです$/u, '子どもたちは段ボールに星を描いたところです'],
        ['final-08', 'recent', /(?:習い始|ならいはじ)めたばかりです$/u, '一週間前に茶道を習い始めるところです'],
        ['final-14', 'expectation', /(?:更衣室|こういしつ)のはずです$/u, '次の部屋は更衣室だそうです', ['つぎのへやは、こういしつのはずです']],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'phase', /(?:押|お)したところです$/u, 'スタンプを押すところです'],
        ['delayed-05', 'recent', /(?:変|か)えたばかりです$/u, '三日前に郵便受けの暗証番号を変えたところです',
          ['みっかまえゆうびんうけのあんしょうばんごうをかえたばかりです']],
        ['delayed-09', 'expectation', /(?:安全|あんぜん)なはずです$/u, 'この道具は安全ではないはずです'],
      ],
      [
        ['delayed-02', 'phase', /(?:取り付|取付|とりつ)けるところです$/u, 'カーテンを取り付けたところです'],
        ['delayed-06', 'recent', /(?:植|う)えたばかりです$/u, '二か月前に庭に果物の木を植えたところです'],
        ['delayed-10', 'expectation', /(?:使|つか)える(?:ようになる)?はずです$/u, 'お昼までには水道が使えないはずです',
          ['すいどうがひるまでにつかえるようになるはずです']],
      ],
    ],
  },
  {
    page: 'reports',
    final: [
      [
        ['final-01', 'report', /そうです$/u, '店長によると、午後五時にゲームが二階に届くそうです'],
        ['final-07', 'evidence', /かもしれません$/u, 'ベンチの横の水たまりに氷があります。夜はとても暖かかったかもしれません'],
        ['final-13', 'contrast', /そうです.+そうです$/u, '郵便局の人によると、用紙はダウンロードできるそうです。この用紙は書きにくそうです'],
      ],
      [
        ['final-02', 'report', /そうです$/u, '係の人によると、明日はフェリーの代わりにバスが十一時に出るそうです'],
        ['final-08', 'evidence', /かもしれません$/u, '門の前に金づちがあります。門は明日直すかもしれません'],
        ['final-14', 'contrast', /そうです.+そうです$/u, ['係の人によると、明日は木を植えるそうです。この木は弱そうです',
          '係の人によると、明日は木を植えそうです。この木は丈夫だそうです']],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'report', /そうです$/u, '店の人によると、明日は午前三時にエスカレーターを止めるそうです'],
        ['delayed-05', 'evidence', /かもしれません$/u, '瓶はまだいっぱいです。もうジャムを使い切ったかもしれません'],
        ['delayed-09', 'contrast', /そうです.+そうです$/u, '店の人によると、今日はぶどうが届くそうです。このぶどうは酸っぱそうです'],
      ],
      [
        ['delayed-02', 'report', /そうです$/u, '店の人によると、金曜日から新しい看板を出すそうです'],
        ['delayed-06', 'evidence', /かもしれません$/u, '赤い筆はまだぬれています。今日、台車を塗ったかもしれません'],
        ['delayed-10', 'contrast', /そうです.+そうです$/u, ['係の人によると、今日は無料で入れるそうです。空きそうです',
          '係の人によると、今日は無料で入れそうです。混むそうです']],
      ],
    ],
  },
  {
    page: 'assignments',
    final: [
      [
        ['final-01', 'instruction', /(?:外|はず)す$/u, ['主任が壁から竹の札を外す', 'フミさんが壁から竹の札を外させます']],
        ['final-07', 'permission', /[てで]も(?:いい|よい|良い)(?:です)?$/u, 'イサムさんがその手紙を読んだ'],
        ['final-13', 'roles', /[うくぐすつぬぶむる]$/u, ['イオさんが三脚を運ぶ。ツキさんが電池を交換する', 'ツキさんが三脚を運ぶ']],
      ],
      [
        ['final-02', 'instruction', /(?:戻|もど)る$/u, '係の人が受付まで戻る'],
        ['final-08', 'permission', /[てで]も(?:いい|よい|良い)(?:です)?$/u, 'モナさんがその見本をもう持って帰った'],
        ['final-14', 'roles', /[うくぐすつぬぶむる]$/u, 'セキさんが布を畳む。タナさんがひもを外す'],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'instruction', /(?:直|なお)す$/u, '放送局の係が時刻の表を直す'],
        ['delayed-05', 'permission', /[てで]も(?:いい|よい|良い)(?:です)?$/u, 'シゲさんがその椅子に座った'],
        ['delayed-09', 'roles', /[うくぐすつぬぶむる]$/u, 'アサさんが糸を切る。ケイタさんが部品を並べる'],
      ],
      [
        ['delayed-02', 'instruction', /(?:届|とど)ける$/u, 'キョウさんが工具を届ける'],
        ['delayed-06', 'permission', /[てで]も(?:いい|よい|良い)(?:です)?$/u, 'ユラさんが新しいピアノを弾いた'],
        ['delayed-10', 'roles', /[うくぐすつぬぶむる]$/u, 'シノさんが椅子を運ぶ。ナオキさんが窓を開ける'],
      ],
    ],
  },
  {
    page: 'respect',
    final: [
      [
        ['final-01', 'subject', /ました$/u, '助手は古い手紙を返しました', ['ふくかんちょうがふるいてがみをかえしました']],
        ['final-07', 'actions', /ました$/u, '校長が廊下で地図を広げました'],
        ['final-13', 'request', /ます$/u, '赤い扉の前で待ちます'],
      ],
      [
        ['final-02', 'subject', /ました$/u, ['見習いは木の板を切りました', '職人が木の板を切られました']],
        ['final-08', 'actions', /ました.+ました$/u, [
          '担当の先生は当日の予定を決めました。委員長は会場を予約しました', '委員長は当日の予定を決めました',
        ]],
        ['final-14', 'request', /ます$/u, '右側の窓口へ行きます'],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'subject', /ました$/u, '生徒は庭のバケツを洗いました'],
        ['delayed-05', 'actions', /ました$/u, '審査員が結果を発表しました'],
        ['delayed-09', 'request', /ます$/u, '建物の正面の入口から入ります'],
      ],
      [
        ['delayed-02', 'subject', /ました$/u, '職員が港の写真を撮りました'],
        ['delayed-06', 'actions', /ました.+ました$/u, '会長は皿の絵を描きました。講師は飾りの準備をしました'],
        ['delayed-10', 'request', /ます$/u, '半券に学年を書きます', ['はんけんにせきばんごうをかきます']],
      ],
    ],
  },
  {
    page: 'humility',
    final: [
      [
        ['final-01', 'promise', /(?:送|おく)ります$/u, '高田さんは手塚さんに調律の請求書を送ります',
          ['てづかさんがたかださんにせいきゅうしょをおくります']],
        ['final-07', 'visit', /(?:来|き)ます$/u, [
          '今井さんは午後九時十五分に温室の入口に来ます', '今井さんは午前九時十五分に温室の入口へ行きます',
        ]],
        ['final-13', 'travel', /(?:行|い)きます$/u, [
          '河野さんは午前八時に風車のある丘に行きます', '河野さんは午前六時半に風車のある丘へ来ます',
        ]],
      ],
      [
        ['final-02', 'promise', /(?:渡|わた)します$/u, '小田さんは小ホールで林さんに楽譜を渡します'],
        ['final-08', 'visit', /(?:来|き)ます$/u, '矢野さんは木曜日に製粉所の受付に来ます',
          ['きんようびに、やのさんはせいふんじょのうけつけへきます']],
        ['final-14', 'travel', /(?:行|い)きます$/u, '安井さんは予備の帆を取りに事務所に行きます'],
      ],
    ],
    delayed: [
      [
        ['delayed-01', 'promise', /(?:届|とど)けます$/u, '永井さんは星野さんに古い電球を届けます'],
        ['delayed-05', 'visit', /(?:来|き)ます$/u, '渡辺さんは午後二時に車庫へ来ます'],
        ['delayed-09', 'travel', /(?:行|い)きます$/u, '星さんは午後七時半に事務所に行きます',
          ['ごごしちじはんに、ほしさんはてんもんだいへいきます']],
      ],
      [
        ['delayed-02', 'promise', /(?:案内|あんない)します$/u, '藤田さんは大森さんを冬の庭へ案内します'],
        ['delayed-06', 'visit', /(?:来|き)ます$/u, '米田さんは火曜日に南の通用口へ来ます'],
        ['delayed-10', 'travel', /(?:行|い)きます$/u, '白川さんは旗を立てに南の丘へ行きます',
          ['しらかわさんがスキーのコースにめじるしのはたをたてにきたのおかへいきます']],
      ],
    ],
  },
];

for (const { page, final, delayed } of productiveChecks) {
  test(`${page} требует самостоятельно написать целевую конструкцию в первой и резервной формах`, () => {
    const { items, help } = catalogs.find(catalog => catalog.prefix === page);
    const { topicId } = practiceTopicByPage(page);
    const bank = new Map(items.map(item => [item.id, item]));
    const engine = createPracticeEngine(topicId, help.explanations);
    const start = new Date('2026-01-02T10:00:00Z');
    const hour = 60 * 60 * 1000;
    const after72Hours = time => new Date(+time + 72 * hour);

    function completeRound(previous, mode, now, substitute) {
      let state = engine.advance(bank, previous, { action: mode }, now);
      assert.ok(state, `${page} · ${mode}`);
      while (state.step === 'question') {
        const item = bank.get(state.id);
        if (['reports', 'assignments', 'respect', 'humility'].includes(page) && independent(item)) {
          const view = engine.view(bank, state, now);
          assert.equal(view.question.prompt, item.prompt);
          assert.deepEqual(view.actions, ['answer', 'skip']);
          assert.ok(!view.help && !view.feedback && !view.corrections);
          for (const field of ['answers', 'explanation', 'transcript']) assert.ok(!(field in view.question), item.id);
        }
        const response = item.id === substitute?.questionId ? substitute :
          item.kind === 'speak' ? { action: 'reveal' } : { action: 'answer', questionId: item.id, answer: item.answers[0] };
        state = engine.advance(bank, state, response, now);
        assert.ok(state, item.id);
        if (state.step === 'feedback') state = engine.advance(bank, state, { action: 'next' }, now);
      }
      assert.equal(state.step, 'summary');
      return state;
    }

    function verifyForm(previous, mode, now, targets) {
      const passed = completeRound(previous, mode, now);
      const result = passed.runs.at(-1);
      assert.equal(result.passed, true);
      assert.equal(result.items.length, mode === 'test' ? 9 : 6);
      let failed;
      for (const [suffix, focus, construction, wrongAnswers, validAlternatives = []] of targets) {
        const id = page + '-' + suffix;
        const item = bank.get(id);
        const productive = result.items.filter(row => bank.get(row.id).focus === focus && bank.get(row.id).kind === 'input');
        assert.deepEqual(productive.map(row => row.id), [id]);
        for (const answer of item.answers) assert.match(key(answer), construction, id);

        for (const answer of validAlternatives) {
          const attempt = completeRound(previous, mode, now, { action: 'answer', questionId: id, answer });
          const result = attempt.runs.at(-1);
          assert.equal(result.items.find(row => row.id === id)?.status, 'correct', `${id} · ${answer}`);
          assert.equal(result.passed, true, id);
        }

        for (const [response, expectedStatus] of [
          ...[wrongAnswers].flat().map(answer => [{ action: 'answer', questionId: id, answer }, 'review']),
          [{ action: 'skip', questionId: id }, 'skipped'],
        ]) {
          const attempt = completeRound(previous, mode, now, response);
          const failure = attempt.runs.at(-1);
          assert.equal(failure.passed, false, id);
          assert.deepEqual(failure.items.map(row => row.id), result.items.map(row => row.id));
          assert.deepEqual(failure.items.filter(row => !row.correct).map(row => [row.id, row.status]), [[id, expectedStatus]]);
          failed ??= attempt;
        }
      }
      return { passed, failed };
    }

    const trained = completeRound(null, 'start', start);
    const firstFinalAt = new Date(+start + hour);
    const firstFinal = verifyForm(trained, 'test', firstFinalAt, final[0]);
    assert.equal(firstFinal.failed.finalPassed, false);
    const reserveReady = completeRound(firstFinal.failed, 'more', firstFinalAt);
    const secondFinalAt = new Date(+firstFinalAt + hour);
    const secondFinal = verifyForm(reserveReady, 'test', secondFinalAt, final[1]);
    assert.equal(secondFinal.failed.finalPassed, false);
    assert.equal(secondFinal.passed.finalPassed, true);

    const due = after72Hours(secondFinalAt);
    assert.equal(engine.advance(bank, secondFinal.passed, { action: 'delayed' }, new Date(+due - 1)), null);
    const firstDelayed = verifyForm(secondFinal.passed, 'delayed', due, delayed[0]);
    assert.equal(firstDelayed.failed.mastered, false);
    const practicedAgain = completeRound(firstDelayed.failed, 'more', new Date(+due + hour));
    const dueAgain = after72Hours(due);
    assert.equal(engine.advance(bank, practicedAgain, { action: 'delayed' }, new Date(+dueAgain - 1)), null);
    const secondDelayed = verifyForm(practicedAgain, 'delayed', dueAgain, delayed[1]);
    assert.equal(secondDelayed.failed.mastered, false);
    assert.equal(secondDelayed.passed.mastered, true);
    assert.equal(new Set(secondDelayed.passed.runs.flatMap(run => run.items.map(item => item.id))).size, 30);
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

test('Принятые японские варианты сохраняют смысл и регистр тем 1–12 и 15–37', () => {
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
      ['今日は地図を印刷する時間がありません。明日の朝印刷します。', 'きょうはちずをいんさつするじかんがありません。あしたのあさいんさつします。',
        '今日は地図を印刷する時間がありません。明日の朝に印刷します。'],
      ['今日は地図を印刷する時間があります。明日の朝印刷します。', '今日は地図を印刷する時間がありません。明日の夜印刷します。']],
    ['modifiers-delayed-03',
      ['水曜日は小包を包む時間がありません。木曜日の夜に包みます。', 'すいようびはこづつみをつつむじかんがありません。もくようびのよるにつつみます。'],
      ['水曜日は小包を包む時間がありません。木曜日の朝に包みます。', '水曜日は小包を包む時間があります。木曜日の夜に包みます。']],
    ['timing-final-01', ['買い物をするときは、先にかごを取ってください', '買い物をするときは、先にかごをとってください'],
      ['買い物をしたときは、先にかごを取ってください']],
    ['timing-final-02', ['人数を数えたとき、数を書きました', '人数を数えたとき、数をかきました'],
      ['人数を数えるとき、数を書きました']],
    ['timing-final-03', ['硬貨を入れると、金額が出ます', '硬貨を入れると、金額がでます'],
      ['硬貨を入れないと、金額が出ます', '硬貨を入れるとき、金額が出ます']],
    ['favors-final-01', ['カタリナさんが私にウールの帽子をくれました', 'カタリナさんがわたしにウールのぼうしをくれました',
      'カタリナさんがウールの帽子をくれました'],
      ['私がカタリナさんにウールの帽子をあげました']],
    ['favors-final-02', ['ナリさんが母に額縁をくれました'], ['ナリさんが額縁をくれました']],
    ['favors-final-03', ['職員に書類を整理してもらいました', 'しょくいんにしょるいをせいりしてもらいました'],
      ['職員に書類を整理してあげました']],
    ['favors-final-05', ['ナダさんが弟の積み木を拾ってくれました', 'ナダさんがおとうとのつみきをひろってくれました'],
      ['弟がナダさんの積み木を拾ってくれました']],
    ['conditions-final-01', ['予定表が見つからなかったら、メールを確認します', 'よていひょうがみつからなかったら、メールをかくにんします'],
      ['予定表が見つかったら、メールを確認します']],
    ['conditions-final-02', ['ペンキが乾いたら、棚を部屋に運びます', 'ペンキがかわいたら、たなをへやにはこびます'],
      ['ペンキが乾く前に、棚を部屋に運びます']],
    ['conditions-final-03', ['列が長くても、当日券を買います', 'れつがながくても、とうじつけんをかいます'],
      ['列が長かったら、当日券を買います']],
    ['conditions-delayed-04', ['車が無かったら、タクシーでベビーカーを運びます', '車がなかったら、タクシーでベビーカーを運びます'],
      ['車があったら、タクシーでベビーカーを運びます']],
    ['explanations-final-01', ['今日は公開授業なんです', 'きょうはこうかいじゅぎょうなんです'],
      ['今日は公開授業んです', '今日は公開授業なんですか']],
    ['explanations-final-02', ['今日の日付が必要なんですが、通行証にはんこを押していただけませんか',
      'きょうのひづけがひつようなんですが、つうこうしょうにはんこをおしていただけませんか'],
      ['今日の日付が必要なんですが、通行証にはんこを押してもいいですか']],
    ['explanations-delayed-03', ['どのテーブルから片づけたらいいですか', 'どのテーブルからかたづけたらいいですか'],
      ['どのテーブルから片づけたんですか', 'どのテーブルから片づけていただけませんか']],
    ['potential-final-02', ['西の坂からは学校の屋根が見えます。東の坂からは見えません',
      'にしのさかからはがっこうのやねがみえます。ひがしのさかからはみえません'],
      ['西の坂からは学校の屋根が見えません。東の坂からは見えます',
        '西の坂からは学校の屋根が見られます。東の坂からは見られません']],
    ['potential-final-04', ['このパソコンでは数字しか入力できません', 'このパソコンではすうじしかにゅうりょくできません'],
      ['このパソコンでは数字しか入力できます']],
    ['potential-delayed-01', ['予約は今、電話で変えられません', 'よやくはいま、でんわでかえられません'],
      ['予約は今、電話で変えてはいけません', '予約は今、電話で変えられます']],
    ['potential-delayed-03', ['二階には切符売り場ができました。一階にはまだありません',
      'にかいにはきっぷうりばができました。いっかいにはまだありません'],
      ['二階には切符売り場があります。一階にはまだありません',
        '一階には切符売り場ができました。二階にはまだありません']],
    ['habits-final-01', ['旗を振りながら、選手の名前を呼びました', 'はたをふりながら、せんしゅのなまえをよびました'],
      ['選手の名前を呼びながら、旗を振りました', '旗を振ってから、選手の名前を呼びました']],
    ['habits-final-02', ['毎晩、寝る前に肩の体操をしています', 'まいばん、ねるまえにかたのたいそうをしています'],
      ['今、寝る前に肩の体操をしています', '毎晩、寝た後に肩の体操をしています']],
    ['habits-delayed-03', ['予定がよく変わるし、鉛筆の字は消せるからです', 'よていがよくかわるし、えんぴつのじはけせるからです'],
      ['鉛筆の字は消せるからです', '予定がよく変わるし、鉛筆の字は消せないからです']],
    ['mishaps-final-01', ['古いスプーンの柄が曲がっています', 'ふるいスプーンのえがまがっています'],
      ['古いスプーンの柄を曲げています', '古いスプーンの柄が曲がっていません']],
    ['mishaps-final-02', ['夕方までに、全部の封筒に切手を貼ってしまいます', 'ゆうがたまでに、ぜんぶのふうとうにきってをはってしまいます'],
      ['夕方までに、全部の封筒に切手を貼ってしまいました', '夕方までに、一部の封筒に切手を貼ってしまいます']],
    ['mishaps-delayed-03', ['間違えて、先週の版を配ってしまいました', 'まちがえて、せんしゅうのはんをくばってしまいました'],
      ['わざと、先週の版を配ってしまいました', '間違えて、今週の版を配ってしまいました']],
    ['arrangements-final-01', ['体育館の床にスタートの線が引いてあります', 'たいいくかんのゆかにスタートのせんがひいてあります'],
      ['体育館の床にスタートの線を引いておきます']],
    ['arrangements-final-02', ['湖に行く前に、自転車のタイヤに空気を入れておきます', 'みずうみにいくまえに、じてんしゃのタイヤにくうきをいれておきます'],
      ['湖に行った後で、自転車のタイヤに空気を入れておきます', '自転車のタイヤに空気が入れてあります']],
    ['arrangements-delayed-06', ['袋の口は結んでおいてください', 'ふくろのくちはむすんでおいてください'],
      ['袋の口はほどいておいてください', '袋の口は結んでおきます']],
    ['intentions-final-01', ['この紙を裏返そう', 'このかみをうらがえそう'],
      ['この紙を裏返します', 'この紙を裏返しました']],
    ['intentions-final-04', ['夜は部屋で電話しないつもりです', 'よるはへやででんわしないつもりです'],
      ['夜は部屋で電話するつもりです', '夜は部屋で電話しないでください']],
    ['intentions-final-05', ['朝市は来週の日曜日の予定です', 'あさいちはらいしゅうのにちようびのよていです'],
      ['朝市は今週の日曜日の予定です', '朝市は来週の土曜日の予定です']],
    ['intentions-delayed-06', ['自転車のライトはまだ取り替えていません', 'じてんしゃのライトはまだとりかえていません'],
      ['自転車のライトはもう取り替えました', '自転車のライトは取り替えないつもりです']],
    ['advice-final-04', ['名前のシールははがさないほうがいいです', 'なまえのシールははがさないほうがいいです'],
      ['名前のシールははがしたほうがいいです', '名前のシールははがしてはいけません']],
    ['advice-final-02', ['次の交流会は立食形式でしょう', 'つぎのこうりゅうかいはりっしょくけいしきでしょう'],
      ['次の交流会は立食形式です', '次の交流会は立食形式でしょう？']],
    ['advice-delayed-03', ['午前の販売は中止かもしれません。午前の販売は中止です',
      'ごぜんのはんばいはちゅうしかもしれません。ごぜんのはんばいはちゅうしです'],
      ['午前の販売は中止です。午前の販売は中止かもしれません', '午前の販売は中止かもしれません']],
    ['messages-final-02', ['結び目をほどくな', 'むすびめをほどくな'],
      ['結び目をほどけ', '結び目をほどかないでください']],
    ['messages-final-08', ['「夕刊」は「ゆうかん」と読みます', 'ゆうかんはゆうかんとよみます'],
      ['「夕刊」は「あさかん」と読みます', '「夕刊」と書いてあります']],
    ['messages-final-13', ['富田さんは水曜日に古い自転車を売ると言っていました', 'とみたさんはすいようびにふるいじてんしゃをうるといっていました'],
      ['富田さんは水曜日に古い自転車を買うと言っていました', '富田さんに水曜日に古い自転車を売ると伝えていただけませんか']],
    ['messages-final-14', ['倉庫の方に木の台は外に出さないと伝えていただけませんか',
      'そうこのかたにきのだいはそとにださないとつたえていただけませんか'],
      ['倉庫の方が木の台は外に出さないと言っていました', '倉庫の方に木の台は外に出すと伝えていただけませんか']],
    ['instructions-final-01', ['係の人が説明したとおりに、双眼鏡を調整しました', 'かかりのひとがせつめいしたとおりに、そうがんきょうをちょうせいしました'],
      ['係の人が説明したあとで、双眼鏡を調整しました']],
    ['instructions-final-02', ['水族館に着いたあとで、音声ガイドを借りました', 'すいぞくかんについたあとで、おんせいガイドをかりました'],
      ['水族館に着く前に、音声ガイドを借りました']],
    ['instructions-delayed-03', ['電卓を使わないで、クイズに答えました', 'でんたくをつかわないで、クイズにこたえました'],
      ['電卓を使って、クイズに答えました', '電卓を使わないで、クイズに答えませんでした']],
    ['provisos-final-05', ['ねじを締めれば取っ手がぐらぐらしません', 'ねじをしめればとってがぐらぐらしません'],
      ['ねじを締めなければ取っ手がぐらぐらしません']],
    ['provisos-final-11', ['いつまでに注文を取り消せばいいですか', 'いつまでにちゅうもんをとりけせばいいですか'],
      ['いつ注文を取り消せばいいですか', 'いつまでに注文を出せばいいですか']],
    ['provisos-delayed-12', ['スキーの返却なら階段の下の窓口がいいですよ', 'すきーのへんきゃくならかいだんのしたのまどぐちがいいですよ'],
      ['スキーの返却なら階段の上の窓口がいいですよ']],
    ['efforts-final-04', ['子どもが光で起きないように、ライトを壁に向けます', 'こどもがひかりでおきないように、ライトをかべにむけます'],
      ['子どもが光で起きるように、ライトを壁に向けます']],
    ['efforts-final-05', ['展望台まで自分で行けるようになりました', 'てんぼうだいまでじぶんでいけるようになりました'],
      ['展望台まで自分で行くようにしています']],
    ['efforts-delayed-06', ['使った電池は新しい電池と混ぜないようにしてください', 'つかったでんちはあたらしいでんちとまぜないようにしてください'],
      ['使った電池は新しい電池と混ぜるようにしてください', '使った電池は新しい電池と混ぜないようにしています']],
    ['passive-final-01', ['私はセンターの職員に招かれました', 'わたしはセンターのしょくいんにまねかれました'],
      ['センターの職員は私に招かれました']],
    ['passive-final-03', ['私は乗客にコートを汚されました', 'わたしはじょうきゃくにコートをよごされました'],
      ['乗客は私にコートを汚されました', '私は乗客のコートを汚しました']],
    ['passive-final-06', ['注文品は毎週金曜日発送されます', 'ちゅうもんひんはまいしゅうきんようびはっそうされます'],
      ['注文品は毎週金曜日発送されました']],
    ['passive-delayed-06', ['この道路標識は昨日移されました', 'このどうろひょうしきはきのううつされました'],
      ['この道路標識は昨日移しました']],
  ];
  const byId = new Map(catalogs.flatMap(catalog => catalog.items).map(item => [item.id, item]));
  for (const [id, accepted, rejected] of cases) {
    const item = byId.get(id);
    assert.ok(item, id);
    for (const answer of accepted) assert.equal(grade(item, answer), true, `${id} · ${answer}`);
    for (const answer of rejected) assert.equal(grade(item, answer), false, `${id} · ${answer}`);
  }
});
