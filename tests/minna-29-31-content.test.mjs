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

const knowledge = new URL('../knowledge/', import.meta.url);
const skills = ['grammar', 'reading', 'writing', 'listening', 'speaking'];
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const hiragana = /^[ぁ-ゖー]+$/u;
const particles = new Map([['は', 'わ'], ['を', 'お'], ['へ', 'え']]);
const prefix = number => 'recovery-n4-minna-' + number + '-';
const read = file => JSON.parse(readFileSync(new URL(file + '.json', knowledge), 'utf8').replace(/^\uFEFF/u, ''));
const stimulus = item => item.audio?.transcript ?? item.ja;

const lessons = [
  [29, 'n4-resulting-states-and-mishaps'],
  [30, 'n4-preparations-and-arrangements'],
  [31, 'n4-intentions-and-schedules'],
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
        version: 'recovery-v40',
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

test('II/2 29 · Результат изменения, полная завершённость и досадный исход', () => {
  contextualReading(29, 'grammar', '閉まっています', 'しまっています');
  contextualReading(29, 'grammar', '閉めています', 'しめています');
  contextualReading(29, 'writing', '折れています', 'おれています');
  choice(question(29, 'grammar', '01'), '開いています', '開けています', '開いていました');
  choice(question(29, 'grammar', '02'), '破れています ／ 破っています', '破っています ／ 破れています');
  choice(question(29, 'grammar', '03'), 'コピーしてしまいます', 'コピーしませんでした');
  choice(question(29, 'grammar', '04'), '捨ててしまいました', '捨てています');
  const lamps = question(29, 'reading', '02');
  assert.match(stimulus(lamps), /カバーを外しています。.*カバーが外れています/u);
  choice(lamps, 'У первого светильника снимают плафон, у второго он уже снят.',
    'У первого плафон уже снят, у второго его ещё снимают.');
  choice(question(29, 'reading', '04'), 'Футляр со смычком.', 'Скрипку.', 'Скрипку и футляр.');
  const finish = question(29, 'listening', '03');
  assert.match(stimulus(finish), /今日中に、残りのカードを全部配ってしまいます/u);
  choice(finish, 'Раздать все оставшиеся карточки.', 'Оставить часть карточек на завтра.');
  const mishap = question(29, 'listening', '04');
  assert.match(stimulus(mishap), /落としてしまいました。今、カメラは動きません/u);
  choice(mishap, 'Говорящий уронил её, и она сейчас не работает.', 'Друг уронил камеру говорящего, она продолжает работать.');
  writing(question(29, 'writing', '02'), '額はかたむいています', '額を傾けています', '額は傾いていません');
  writing(question(29, 'writing', '03'), 'ゆうがたまでにマグネットをぜんぶつつんでしまいます',
    '夕方までに、マグネットを全部包んでしまいました', '夕方までに、マグネットを包み始めます');
  writing(question(29, 'writing', '04'), '間違えて、だいじなろくおんをけしてしまいました', '大事な録音を消しませんでした');
  speaking(question(29, 'speaking', 'shirt-button'), 'シャツはボタンがとれています',
    'シャツのボタンを取っています', 'シャツのボタンは取れていません');
  speaking(question(29, 'speaking', 'scan-photos'), 'きょうじゅうにふるいしゃしんをぜんぶスキャンしてしまいます',
    '今日中に古い写真を全部スキャンしてしまいました');
  speaking(question(29, 'speaking', 'forgot-agreement'), '友達との約束をわすれてしまいました',
    '友達は私との約束を忘れてしまいました');
});

test('II/2 30 · Результат подготовки, заранее, после действия и оставить как есть', () => {
  contextualReading(30, 'grammar', '敷いてあります', 'しいてあります');
  contextualReading(30, 'listening', '置いてあります', 'おいてあります');
  contextualReading(30, 'listening', '置いておきます', 'おいておきます');
  choice(question(30, 'grammar', '01'), '入れてあります', '入っています', '入れています');
  choice(question(30, 'grammar', '02'), '書いてあります', '書いておきます', '書きました');
  choice(question(30, 'grammar', '03'), 'コピーしておきます', 'コピーしてあります');
  choice(question(30, 'grammar', '04'), '置いておいてください', '置いてあります');
  const arrangements = question(30, 'reading', '02');
  assert.match(stimulus(arrangements), /裏に書いてあります。.*水を入れておきます/u);
  choice(arrangements,
    'Названия насекомых уже подписаны на обороте карточек. Воду ещё нальют во флягу.',
    'Во фляге уже есть вода. Названия насекомых ещё будут подписывать.');
  choice(question(30, 'reading', '03'), 'Вымыть кисть после рисования, чтобы завтра ею могла воспользоваться другая группа.',
    'Вымыть кисть перед рисованием, потому что её дала другая группа.');
  choice(question(30, 'reading', '04'), 'Экспонат оставить у окна, а тележку вернуть ко входу.',
    'Тележку оставить у окна, а экспонат вернуть ко входу.');
  const gates = question(30, 'listening', '04');
  assert.match(stimulus(gates), /門は今閉まっています。.*そのままにしておいてください/u);
  choice(gates, 'Ворота оставить закрытыми. Входную дверь можно открыть.',
    'Ворота можно открыть. Входную дверь оставить закрытой.');
  writing(question(30, 'writing', '01'), 'げんかんのたなにお客さん用のスリッパがならべてあります',
    '玄関の棚に客用のスリッパが並んでいます', '玄関の棚に客用のスリッパを並べておきます');
  writing(question(30, 'writing', '03'), 'スマホをしゅうりにだすまえに、しゃしんをパソコンにほぞんしておきます',
    '修理に出した後で、スマートフォンの写真をパソコンに保存しておきます',
    '修理に出す前に、スマートフォンの写真をパソコンに保存してあります');
  writing(question(30, 'writing', '04'), 'ピクニックがおわったらゴミをふくろにまとめておきます',
    'ピクニックが始まったら、ごみを袋にまとめておきます');
  speaking(question(30, 'speaking', 'music-stand'), 'ステージの左にふめんだいがたててあります',
    '舞台の右側に譜面台が立ててあります', '舞台の左側に譜面台を立てておきます');
  speaking(question(30, 'speaking', 'silent-mode'), 'ろくおんちゅうは、そのままマナーモードにしておいてください',
    '録音中は、スマホをマナーモードにしないでください',
    '録音のあとで、スマホをマナーモードにしておいてください');
});

test('II/2 31 · Совместное действие, устойчивое намерение, сделанное и расписание', () => {
  contextualReading(31, 'grammar', '来る', 'くる');
  contextualReading(31, 'grammar', '来よう', 'こよう');
  contextualReading(31, 'reading', '予定', 'よてい');
  choice(question(31, 'grammar', '01'), '渡ろう', '渡る', '渡ります');
  choice(question(31, 'grammar', '02'), '習おう', '習った');
  choice(question(31, 'grammar', '03'), '乗らない', '乗りません', '乗る');
  choice(question(31, 'grammar', '04'), 'の / без частицы', 'Без частицы / の', 'の / の');
  choice(question(31, 'reading', '02'), 'Собрание в среду, материалы раздадут во вторник.',
    'Собрание во вторник, материалы раздадут в среду.');
  const books = question(31, 'reading', '03');
  assert.match(stimulus(books), /小説だけを持っていくつもりでした。今は弟の雑誌も持っていく予定です/u);
  choice(books, 'Теперь кроме романов возьмёт журналы брата. Книжки с картинками продавать не собирается.',
    'Возьмёт только романы. Журналы и книжки с картинками собирается оставить дома.');
  choice(question(31, 'reading', '04'), 'Оба пойдут пешком.', 'Каждый возьмёт велосипед.');
  const gloves = question(31, 'listening', '02');
  assert.match(stimulus(gloves), /編もうと思っています。でも、毛糸はまだ買っていません/u);
  choice(gloves, 'Давно собирается связать перчатки на зиму, пряжу ещё не купила.',
    'Связала перчатки и хочет купить ещё пряжу.', 'Перчатки вязать передумала, но пряжу уже купила.');
  choice(question(31, 'listening', '03'), 'После обеда общая репетиция, потом запись втроём.',
    'После обеда запись втроём, потом общая репетиция.');
  choice(question(31, 'listening', '04'), 'Далеко не поедет и собирается ловить рыбу в реке поблизости.',
    'Останется поблизости, но рыбачить не собирается.');
  writing(question(31, 'writing', '01'), '入口の近くにポスターを貼ろう', '入口の近くにポスターを貼ります');
  writing(question(31, 'writing', '02'), 'らいねんみじかいえいがをつくろうとおもっています',
    '来年、短い映画を作ったと思っています', '来年、長い映画を作ろうと思っています');
  writing(question(31, 'writing', '03'), 'まだもうしこみしょをおくっていません',
    '申込書はもう送りました', '申込書は送らないつもりです');
  writing(question(31, 'writing', '04'), 'こんしゅうまつはおかしをつくるつもりです。げつようびはうちあわせのよていです',
    '今週末はお菓子を作らないつもりです。月曜日は打ち合わせの予定です',
    '今週末はお菓子を作るつもりです。火曜日は打ち合わせの予定です');
  const tea = question(31, 'speaking', 'tea-after-rain');
  speaking(tea, 'にわでおちゃをのもう。じゃあ、だいどころでのもう', '庭でお茶を飲もう。じゃあ、庭で飲もう');
  assert.equal(gradeSpeaking(tea, '庭でお茶を飲みましょう。じゃあ、台所で飲みましょう'), null, tea.id);
  speaking(question(31, 'speaking', 'magazine-photo'), 'つぎのごうにはしゃしんをのせないつもりです',
    '次の号には写真を載せるつもりです', '今の号には写真を載せないつもりです');
});

const clauses = value => value.split(/[。！？?!\n]+/u).map(clause => clause.trim()).filter(Boolean);
const transfers = [
  {
    number: 29,
    canonical: '展示パネルの角が欠けています。商品の名前を間違えて書いてしまいました。今日中に、値札を全部作ってしまいます。',
    models: [/^(?:展示|てんじ)パネルの(?:角|かど)[がは](?:欠け|かけ)ています$/u,
      /^(?:商品|しょうひん)の(?:名前|なまえ)を(?:間違えて|まちがえて)(?:書いて|かいて)しまいました$/u,
      /^(?:今日中|きょうじゅう)に、?(?:値札|ねふだ)を(?:全部|ぜんぶ)(?:作って|つくって)しまいます$/u],
    accepted: [['展示パネルの角が欠けています', 'てんじパネルのかどがかけています'],
      ['値札を全部作ってしまいます', 'ねふだを全部作ってしまいます']],
    changes: [[0, '角が欠けています', '角を欠いています'], [1, '間違えて書いてしまいました', '間違えて書きませんでした'],
      [2, '全部作ってしまいます', '一部だけ作ってしまいます'], [2, '作ってしまいます', '作ってしまいました']],
  },
  {
    number: 30,
    canonical: '忘れ物を入れる箱は窓の下に置いてあります。受付が始まる前に、ノートに日付を書いておきます。案内の札はそのまま出しておいてください。受付が終わったら、忘れ物の一覧表をファイルに入れておきます',
    models: [/^(?:忘れ物(?:を入れる|用の)箱は窓の下に|わすれものをいれるはこはまどのしたに)(?:置いて|おいて)あります$/u,
      /^(?:受付が始まる前に、?ノートに日付を|うけつけがはじまるまえに、?ノートにひづけを)(?:書いて|かいて)おきます$/u,
      /^(?:案内の札[はを](?:そのまま)?出して|あんないのふだはそのままだして)おいてください$/u,
      /^(?:受付が終わったら、?忘れ物の一覧表をファイルに(?:入れて|いれて)|うけつけがおわったら、?わすれもののいちらんひょうをファイルにいれて)おきます$/u],
    accepted: [['置いてあります', 'おいてあります'], ['案内の札はそのまま', '案内の札をそのまま']],
    changes: [[0, '置いてあります', '置いておきます'], [0, '窓の下', '窓の上'],
      [1, '始まる前', '終わった後'], [1, '書いておきます', '書いてあります'],
      [2, '出しておいてください', '片づけておいてください'],
      [3, '終わったら', '始まる前に'], [3, 'ファイルに入れて', 'ファイルから出して']],
  },
  {
    number: 31,
    canonical: 'お客さんのために会場の地図を描こうと思っています。紙のサイズはまだ決めていません。家では地図を印刷しないつもりです。日曜日に地図を見せる予定です',
    models: [/^(?:お客さんのために会場の地図を|おきゃくさんのためにかいじょうのちずを)(?:描|書|か)こうと(?:思|おも)っています$/u,
      /^(?:紙のサイズはまだ決めて|まだ紙のサイズを決めて|かみのサイズはまだきめて)いません$/u,
      /^(?:家では?地図を印刷|いえではちずをいんさつ)しないつもりです$/u,
      /^(?:日曜日[には]地図を見せる予定|にちようびにちずをみせるよてい)です$/u],
    accepted: [['地図を描こう', '地図をかこう'], ['紙のサイズはまだ決めていません', 'まだ紙のサイズを決めていません']],
    changes: [[0, '描こうと思っています', '描いたと思います'], [1, 'まだ決めていません', 'もう決めました'],
      [2, '印刷しないつもり', '印刷するつもり'], [3, '日曜日', '土曜日'], [3, '見せる予定', '見る予定']],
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

test('II/2 29–31 · Независимые задания сохраняют новые условия и ответы', () => {
  const previous = readdirSync(knowledge).filter(name => /^recovery.*\.json$/u.test(name) &&
    !/^recovery-n4-minna-(?:29|[3-9]\d)-/u.test(name)).map(name => read(name.slice(0, -5)));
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
