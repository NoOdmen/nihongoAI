import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { validateExercise } from '../lib/course.mjs';
import { recoveryScreen } from '../lib/recovery-bank.mjs';
import { recoveryView } from '../lib/recovery-flow.mjs';
import { gradeRecoveryPractice, publicRecoveryPractice } from '../lib/recovery-practice.mjs';
import { gradeSpeaking, speakingKey, verifySpeakingExercise } from '../lib/recovery-speaking.mjs';
import { publicRecoveryTransfer } from '../lib/recovery-transfer.mjs';

const knowledge = new URL('../knowledge/', import.meta.url);
const skills = ['grammar', 'reading', 'writing', 'listening', 'speaking'];
const topics = new Map([
  [20, 'n4-plain-conversation'], [21, 'n4-opinions-and-quotes'], [22, 'n4-noun-modifiers'],
]);
const read = file => JSON.parse(readFileSync(new URL(file + '.json', knowledge), 'utf8').replace(/^\uFEFF/u, ''));
const prefix = number => 'recovery-n4-minna-' + number + '-';
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const kana = /^[ぁ-ゖー]+$/u;
const transcript = item => item.audio?.transcript ?? item.ja;

function lesson(number, topicId) {
  const catalogs = new Map(skills.map(skill => [skill, read(prefix(number) + skill)]));
  const blocks = [...catalogs.values()].flatMap(catalog => catalog.blocks);
  const items = [...catalogs.values()].flatMap(catalog => catalog.questions);
  const byId = new Map([...items, ...blocks.map(block => block.exercise)].map(item => [item.id, item]));
  const { version: transferVersion, units } = read(prefix(number) + 'transfer');
  return {
    number, topicId, catalogs, blocks, items, byId, units, transferVersion,
    exampleReadings: new Map(skills.map(skill => [skill, read('lesson-readings-' + number + '-' + skill)])),
    cards: read('minna-' + number + '-words').cards,
  };
}

const lessons = new Map([...topics].map(([number, topicId]) => [number, lesson(number, topicId)]));
const item = (number, skill, suffix) => lessons.get(number).byId.get(prefix(number) + skill + '-' + suffix);
const voice = (number, id) => lessons.get(number).byId.get(id);

function choice(question, expected, ...contrasts) {
  assert.ok(question, String(expected));
  const keys = question.options.filter(option => typeof expected === 'string' ? option === expected : expected.test(option));
  assert.equal(keys.length, 1, question.id);
  assert.deepEqual(question.options.filter(option => gradeRecoveryPractice(question, option) === 'correct'), keys, question.id);
  for (const contrast of contrasts) {
    const distractors = question.options.filter(option => typeof contrast === 'string' ? option === contrast : contrast.test(option));
    assert.ok(distractors.length > 0, question.id + ' · ' + contrast);
    for (const distractor of distractors) assert.equal(gradeRecoveryPractice(question, distractor), 'incorrect', question.id);
  }
}

function writing(question, accepted, ...rejected) {
  assert.equal(question.reviewUnlisted, true, question.id);
  assert.equal(gradeRecoveryPractice(question, accepted), 'correct', question.id);
  for (const answer of rejected) assert.equal(gradeRecoveryPractice(question, answer), 'review', question.id + ' · ' + answer);
}

function speaking(question, accepted, ...rejected) {
  assert.equal(gradeSpeaking(question, accepted), true, question.id);
  for (const answer of rejected) assert.equal(gradeSpeaking(question, answer), false, question.id + ' · ' + answer);
}

function assertReadings({ text, words }) {
  assert.equal(words.map(([surface]) => surface).join(''), text);
  for (const [surface, sound] of words) {
    if (japanese.test(surface)) assert.match(sound, kana, surface);
    else assert.equal(sound, '', surface);
    if (surface === 'は') assert.equal(sound, 'わ', text);
    if (surface === 'を') assert.equal(sound, 'お', text);
    if (surface === 'へ') assert.equal(sound, 'え', text);
  }
}

function assertHidden(view) {
  for (const name of ['answers', 'explanation', 'missed', 'transcript']) assert.ok(!Object.hasOwn(view, name), view.id + ' · ' + name);
  if (view.audio) assert.ok(!Object.hasOwn(view.audio, 'transcript'), view.id);
}

for (const { number, topicId, catalogs, blocks, items, exampleReadings, cards, units, transferVersion } of lessons.values()) {
  test('I/2 ' + number + ' · Формы проб, ключи и открытые чтения', () => {
    assert.equal(items.length, 20);
    assert.equal(blocks.length, 5);
    assert.equal(cards.length, 15);
    assert.equal(new Set(cards.map(card => card.term)).size, 15);
    assert.equal(units.length, 1);
    const [unit] = units;
    assert.equal(unit.topicId, topicId);
    assertHidden(publicRecoveryTransfer({ ...unit, version: transferVersion }).exercises[0]);

    for (const skill of skills) {
      const { questions, blocks: teaching } = catalogs.get(skill);
      assert.equal(questions.length, 4, skill);
      assert.equal(teaching.length, 1, skill);
      const [block] = teaching;
      const readings = exampleReadings.get(skill);
      assert.equal(block.id, 'practice-n4-minna-' + number + '-' + skill);
      assert.equal(block.topicId, topicId);
      assert.equal(block.skillId, skill);
      const bank = {
        version: 'recovery-v37',
        questions: new Map(questions.map(q => [q.id, { ...q, level: 'N4' }])),
        topics: new Map([[topicId, { id: topicId, level: 'N4', title: topicId, skillIds: skills, prerequisites: [] }]]),
      };
      for (const q of questions) {
        assert.equal(q.topicId, topicId, q.id);
        assert.equal(q.skillId, skill, q.id);
        const saved = { step: 'question', skillId: skill, bankVersion: bank.version,
          exerciseId: q.id, targetTopicId: topicId, currentLevel: 'N4', startLevel: 'N4', attempts: [], targetLimit: 4 };
        assertHidden(recoveryView(bank, saved, skill, 'N4').question);
      }
      assertHidden(publicRecoveryPractice(block).exercise);
      for (const q of [...questions, block.exercise]) {
        assert.equal(q.kind, ['writing', 'speaking'].includes(skill) ? 'input' : 'choice', q.id);
        validateExercise(q);
        if (skill === 'speaking') {
          verifySpeakingExercise(q);
          for (const accepted of q.answers) speaking(q, accepted, ...q.missed);
        } else if (skill === 'writing') {
          assert.equal(q.ja, '', q.id);
          for (const accepted of q.answers) writing(q, accepted);
        } else {
          assert.equal(q.answers.length, 1, q.id);
          choice(q, q.answers[0]);
        }
        if (skill === 'listening') {
          assert.equal(q.ja, '', q.id);
          assert.match(q.audio.transcript, japanese, q.id);
        }
      }

      const byText = new Map(readings.lines.map(row => [row.text, row]));
      assert.equal(byText.size, readings.lines.length, skill);
      assert.ok(byText.has(block.example.ja), block.example.ja);
      for (const line of readings.lines) {
        assertReadings(line);
        assert.ok(line.text === block.example.ja || block.explanation.includes(line.text), line.text);
      }
      for (const phrase of readings.phrases ?? []) {
        assert.ok(block.explanation.includes(phrase), phrase);
        assert.ok([...byText.keys()].some(line => line.split('／').includes(phrase)), phrase);
      }
    }

    for (const card of cards) {
      assert.match(card.reading, kana, card.term);
      assert.ok(card.example.text.includes(card.form ?? card.term), card.term);
      assertReadings(card.example);
      for (const { character, reading } of card.kanji) {
        assert.ok(card.term.includes(character), character);
        assert.match(reading, kana, character);
      }
    }
  });
}

test('I/2 20 · Время, отрицание и регистр меняются независимо друг от друга', () => {
  choice(item(20, 'grammar', '01'), '売った・売らない', '売る・売らなかった', '売た・売らない', '売った・売りない');
  choice(item(20, 'grammar', '02'), '借りなかった・借りる', '借りらなかった・借りる', '借りなかった・借りない');
  choice(item(20, 'grammar', '03'), 'しなかった・来なかった', 'しない・来ない', 'しなかった・来た');
  choice(item(20, 'grammar', '04'), 'くなかった・だった・じゃない', 'くない・だった・じゃなかった', 'くなかった・だ・じゃない');
  const invitation = item(20, 'reading', '04');
  assert.match(invitation.ja, /いっしょに出かけない？/u);
  assert.match(invitation.ja, /明日、休みですか/u);
  choice(invitation, /зовёт.*вместе.*открыт ли завтра музей/iu, /открыт ли музей сегодня/iu, /без приглашения/iu);

  const climate = voice(20, 'listen-minna-20-02');
  assert.match(transcript(climate), /温かかった。今は温かくない/u);
  choice(climate, /летом.*была тёплой.*сейчас.*нетёплая/iu, /сейчас она тоже тёплая/iu);
  writing(item(20, 'writing', '01'), 'ゆうべはまどをあけなかった。あしたはベランダをそうじする。',
    '昨夜は窓を開けた。明日はベランダを掃除する。', '昨夜は窓を開けなかった。明日はベランダを掃除します。');
  speaking(voice(20, 'speak-minna-20-no-taxi'), '昨日はタクシーを呼ばなかった。',
    '昨日はタクシーを呼ばない。', '昨日はタクシーを呼びませんでした。');
  speaking(voice(20, 'speak-minna-20-thursday-option'), '木曜日はどうですか？',
    '木曜日はどう？', '金曜日はどうですか？');
});

test('I/2 21 · Мнение, авторство реплики и ожидание подтверждения различаются по смыслу', () => {
  choice(item(21, 'grammar', '01'), 'だ', 'です', 'な');
  choice(item(21, 'grammar', '02'), '届かない', '届きません', '届いた');
  choice(item(21, 'grammar', '03'), 'と', 'を');
  choice(item(21, 'grammar', '04'), 'でしょう？', 'だでしょう？', 'だと思います。');
  const correction = item(21, 'reading', '03');
  assert.match(correction.ja, /机の下でしょう？.*\n.*いいえ、いすの下です/u);
  choice(correction, /про место под столом.*указывает под стул/iu, /про место под столом.*соглашается/iu);
  const purchase = voice(21, 'listen-minna-21-01');
  assert.match(transcript(purchase), /昨日買いました。丈夫だと思います/u);
  choice(purchase, /сумку купили вчера.*думает.*(?:сумка|она) прочная/iu, /думает.*сумку купили вчера.*как факт/iu);
  const lunch = voice(21, 'listen-minna-21-02');
  assert.match(transcript(lunch), /父は「明日は家で昼ごはんを食べません」と言いました/u);
  choice(lunch, 'Отец говорящего', 'Говорящий', 'И отец, и говорящий');
  const confirm = voice(21, 'listen-minna-21-03');
  assert.match(transcript(confirm), /六時半でしょう？/u);
  choice(confirm, /просит подтвердить.*половине седьмого/iu, /предполагает.*половине седьмого/iu);
  choice(voice(21, 'listen-minna-21-04'), 'いいえ、西口です。', 'はい、西口です。', 'いいえ、北口です。');
  const confirmation = lessons.get(21).exampleReadings.get('listening');
  assert.ok(confirmation.phrases.includes('今度は土曜日でしょう？'));
  assert.deepEqual(confirmation.lines.find(line => line.text === '今度は土曜日でしょう？').words.at(-1), ['？', '']);
  writing(item(21, 'writing', '03'), 'ミホさんは「せんげつあたらしいとけいをかいました」といいました。',
    'ユミさんは「先月、新しい時計を買いました」と言いました。',
    'ミホさんは「先月、新しい時計を買いませんでした」と言いました。');
  writing(item(21, 'writing', '04'), 'せきはじゅうにばんでしょう？', '席は十二番でしょう。', '席は十一番でしょう？');
  speaking(voice(21, 'speak-minna-21-02'), 'リカさんはあしたうみでおよがないとおもいます。',
    'リカさんは明日海で泳ぐと思います。', 'リカさんは明日海で泳ぎません。');
});

test('I/2 22 · Определение сохраняет автора, положение и время действия', () => {
  choice(item(22, 'grammar', '01'), '兄が作った', '兄が作る', '兄が作りました');
  choice(item(22, 'grammar', '02'), '時計のそばに立っている', '時計のそばに立っています', '時計のそばに立っていた');
  choice(item(22, 'grammar', '03'), '今朝習った言葉を書きました。', '今朝書いた言葉を習いました。');
  choice(item(22, 'grammar', '04'), '洗濯する', '洗濯した', '洗濯しない');
  const boxes = item(22, 'reading', '01');
  assert.match(boxes.ja, /しんさんが作った箱は職員室/u);
  choice(boxes, /сделал син/iu, /сделал кэн/iu);
  const letters = voice(22, 'listen-minna-22-01');
  assert.match(transcript(letters), /ななさんが住所を書いた封筒.*青い箱/u);
  choice(letters, 'Нана', 'Хиро');
  const volunteer = voice(22, 'listen-minna-22-02');
  assert.match(transcript(volunteer), /ドアの右にいる人は先生.*左の壁の近くにいる人がボランティア/u);
  choice(volunteer, 'У стены слева', 'Справа от двери', 'У стены справа');
  const button = voice(22, 'listen-minna-22-04');
  assert.match(transcript(button), /付ける時間がありません。あしたの夜、付けます。.*日曜日に着ます/u);
  choice(button, /пришить пуговицу.*завтра вечером/iu, /пришить пуговицу.*в воскресенье/iu, /надеть куртку.*завтра вечером/iu);
  writing(item(22, 'writing', '03'), 'あしたはげつようびのじゅぎょうでならったひょうげんをふくしゅうします。',
    '明日は月曜日の授業で習いました表現を復習します。', '明日は火曜日の授業で習った表現を復習します。');
  speaking(voice(22, 'speak-minna-22-waiting-rain'), '森さんは屋根の下で待っている人です。',
    '屋根の下で待っていた人です。', '屋根の下で待っています人です。');
});

// A dot inside direct speech is part of the quoted sentence, not a transfer boundary.
const clauses = text => text.split(/。(?=(?:[^」]*「[^」]*」)*[^」]*$)/u).filter(Boolean);
const transfers = [
  [20, ['昨日、作品を運ばなかった', 'あした、運ぶ', '箱が大きくなかった', '準備が大変だった', '今日はまだ本番じゃない'],
    [/^(?=.*(?:きのう|昨日))(?=.*(?:作品|さくひん)).*(?:はこば|運ば)なかった$/u, /(?:あした|明日).*(?:はこぶ|運ぶ)$/u,
      /(?:はこ|箱)[がは](?:おおきく|大きく)なかった$/u, /(?:じゅんび|準備)[がは](?:たいへん|大変)だった$/u,
      /(?:きょう|今日)は(?:まだ)?(?:ほんばん|本番)(?:じゃ|では)ない$/u],
    [[0, '昨日は作品を運んだ'], [0, '昨日は荷物を運ばなかった'], [1, '明日は運びます'], [2, '箱が大きくない'], [3, '準備が大変だ'], [4, '今日は本番だった']]],
  [21, ['このマイクはかるいとおもいます', 'アヤさんは「黒いケーブルを持って行きます。」と言いました', 'はっぴょうはにちようびでしょう？'],
    [/マイクは(?:軽い|かるい)と(?:思います|おもいます)$/u,
      /アヤさんは「(?:黒い|くろい)ケーブルを(?:持って行|持ってい|もってい)きます。?」と(?:言いました|いいました)$/u,
      /(?:発表(?:の日)?|はっぴょう)は(?:日曜日|にちようび)でしょう[？?]$/u],
    [[0, 'このマイクは軽いです'], [1, 'リナさんは「黒いケーブルを持って行きます」と言いました'], [2, '発表は日曜日でしょう']]],
  [22, ['これはけいさんがつくったにんぎょうです', '案内係は裏口にいる人です', 'さっき習った単語を使います',
    'きょうはビデオをみるじかんがありません', 'あしたみます'],
    [/けいさんが(?:作った人形|つくったにんぎょう)です$/u, /^(?:(?:裏口|うらぐち)にいる(?:人|ひと)[がは](?:案内係|あんないがかり)です|案内係は裏口にいる人です)$/u,
      /さっき(?:覚えた|習った|おぼえた)(?:単語|たんご)を(?:使います|つかいます)$/u,
      /(?:今日|きょう)はビデオを(?:見る時間|みるじかん)が(?:ありません|ないです)$/u, /^あした(?:見ます|みます)$/u],
    [[0, 'これはけいさんが作りました人形です'], [1, '案内係は正面の入口にいる人です'], [2, 'きのう覚えた単語を使います'],
      [3, '今日はビデオを見る時間があります'], [4, '今日見ます']],
    ['これはけいさんがつくったにんぎょうです。案内係は裏口にいる人です。さっき習った単語を使います。きょうはビデオをみるじかんがありません。あした見ます']],
];

for (const [number, mixed, models, mutations, alternates = []] of transfers) {
  test('I/2 ' + number + ' · Перенос сохраняет все смыслы и допускает смешанное написание', () => {
    const [{ exercise }] = lessons.get(number).units;
    assert.equal(exercise.multiline, true);
    for (const answer of exercise.answers) {
      const parts = clauses(answer);
      assert.equal(parts.length, models.length, answer);
      for (const [position, rule] of models.entries()) assert.match(parts[position], rule, answer);
      writing(exercise, answer);
    }
    const altered = (position, replacement) => mixed.map((part, index) => position === index ? replacement : part).join('。');
    writing(exercise, mixed.join('。'),
      ...mutations.map(([position, replacement]) => altered(position, replacement)),
      ...mixed.map((_, omitted) => mixed.filter((__, index) => index !== omitted).join('。')),
      [mixed[1], mixed[0], ...mixed.slice(2)].join('。'));
    for (const alternate of alternates) writing(exercise, alternate);
  });
}

function exercises({ questions = [], blocks = [], units = [] }) {
  return [...questions, ...blocks.map(block => block.exercise), ...units.map(unit => unit.exercise)]
    .filter(item => typeof item?.prompt === 'string' && typeof item.ja === 'string');
}

const responses = item => item.kind === 'input' && !item.ja ? new Set(item.answers.map(speakingKey)) : new Set();
const sentences = text => text.split(/[。！？\n]+/u).filter(line => japanese.test(line))
  .map(line => speakingKey(line.replace(/^\s*[ABＡＢ][：:]\s*/u, ''))).filter(line => line.length >= 12);

test('Пробы и переносы 20–22 свежие относительно прежних условий и открытых примеров', () => {
  const previous = readdirSync(knowledge).filter(file => /^recovery.*\.json$/u.test(file) && !/^recovery-n4-minna-(20|21|22)-/u.test(file))
    .map(file => read(file.slice(0, -5)));
  const prior = previous.flatMap(exercises);
  const ids = new Set(prior.map(q => q.id));
  const screens = new Set(prior.map(recoveryScreen));
  const stimuli = new Set(prior.map(q => speakingKey(transcript(q))).filter(Boolean));
  const keys = new Set(prior.flatMap(q => [...responses(q)]));
  const targetLessons = [...lessons.values()];
  const publicLines = targetLessons.flatMap(({ cards, blocks, exampleReadings }) => [
    ...cards.map(card => card.example.text), ...blocks.map(block => block.example.ja),
    ...[...exampleReadings.values()].flatMap(data => data.lines.map(line => line.text)),
  ]).flatMap(sentences);
  const shown = sentence => publicLines.some(line => sentence.includes(line) || line.includes(sentence));
  const previousExamples = previous.flatMap(({ blocks = [] }) => blocks.map(block => block.example?.ja).filter(Boolean));
  const priorSentences = new Set([...previousExamples,
    ...prior.flatMap(q => [transcript(q), ...(q.answers ?? [])]),
  ].flatMap(sentences));
  for (const { items, blocks, units } of targetLessons) {
    for (const q of [...items, ...blocks.map(block => block.exercise), ...units.map(unit => unit.exercise)]) {
      assert.ok(!ids.has(q.id), q.id);
      ids.add(q.id);
      const screen = recoveryScreen(q);
      assert.ok(!screens.has(screen), q.id);
      screens.add(screen);
      const text = speakingKey(transcript(q));
      if (text) {
        assert.ok(!stimuli.has(text), q.id);
        stimuli.add(text);
      }
      for (const key of responses(q)) {
        assert.ok(!keys.has(key), q.id + ' · ' + key);
        assert.ok(!speakingKey(q.prompt).includes(key), q.id);
        keys.add(key);
      }
      const phrases = new Set([transcript(q), ...q.answers].flatMap(sentences));
      for (const text of phrases) {
        assert.ok(!shown(text), q.id + ' · учебная строка ' + text);
        if (units.some(unit => unit.exercise.id === q.id)) assert.ok(!priorSentences.has(text), q.id + ' · прежняя строка ' + text);
      }
      for (const text of phrases) priorSentences.add(text);
    }
  }
});
