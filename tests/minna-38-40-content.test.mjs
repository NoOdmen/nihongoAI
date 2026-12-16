import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { grade, validateExercise } from '../lib/course.mjs';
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
  [38, 'n4-actions-as-topics'],
  [39, 'n4-causes-and-reactions'],
  [40, 'n4-indirect-questions-and-trials'],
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
        version: 'recovery-v43',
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

test('II/2 38 · Оценка, предпочтение, забытое действие, известный факт и выделенная деталь', () => {
  contextualReading(38, 'grammar', '忘れました', 'わすれました');
  contextualReading(38, 'grammar', '知って', 'しって');
  contextualReading(38, 'writing', '測る', 'はかる');
  choice(question(38, 'grammar', '01'), 'のは', 'のを');
  choice(question(38, 'grammar', '02'), 'が', 'を');
  choice(question(38, 'grammar', '03'), 'のを', 'のが');
  choice(question(38, 'grammar', '04'), 'なのは', 'だのは');
  choice(question(38, 'reading', '01'), 'Трудно выбрать размер перчаток онлайн. Нравится рассматривать разные цвета.',
    'Трудно различать цвета. Нравится выбирать размер перчаток онлайн.');
  choice(question(38, 'reading', '04'), 'Сумку сшила Юми. Ткань купили на центральном рынке.',
    'Сумку сшили на центральном рынке. Ткань продала Юми.');

  const vase = question(38, 'listening', '03');
  assert.match(stimulus(vase), /水を入れるのを忘れました/u);
  choice(vase, 'Вазу поставили на стол, но забыли налить в неё воду.',
    'Забыли саму вазу и поэтому оставили воду на столе.');
  const pool = question(38, 'listening', '04');
  assert.match(stimulus(pool), /今月から月曜日も開くのを知っていますか/u);
  choice(pool, 'Городской бассейн с этого месяца открыт и по понедельникам.',
    'Городской бассейн открывается только по понедельникам.');
  writing(question(38, 'writing', '01'), 'タオルを同じ大きさに畳むのはかんたんです',
    'タオルを同じ大きさに畳むのが好きです');
  writing(question(38, 'writing', '02'), 'バスの出発時間をメモするのを忘れました',
    'バスの出発時間を忘れました', 'バスの出発時間をメモしました');
  writing(question(38, 'writing', '03'), '今、近くの橋を修理しているのを知っていますか',
    '近くの橋を修理したのを知っていますか', '近くの橋を修理するのを忘れました');
  writing(question(38, 'writing', '04'), '静かなのは西側の閲覧室だけです',
    '静かなのは東側の閲覧室だけです');
  speaking(question(38, 'speaking', 'paper-boats'), '紙で船をつくるのが好きです',
    '紙で船を作るのが嫌いです');
  speaking(question(38, 'speaking', 'bakery-move'), 'パン屋さんが引っ越したのを知っていますか',
    'パン屋が引っ越すのを知っていますか');
  speaking(question(38, 'speaking', 'wednesday-cruise'), '遊覧船に乗ったのは水曜です',
    '遊覧船に乗るのは水曜日です');
});

test('II/2 39 · Причина реакции, причина события и мотив решения', () => {
  contextualReading(39, 'grammar', '薄くて', 'うすくて');
  contextualReading(39, 'grammar', '丁寧', 'ていねい');
  contextualReading(39, 'writing', '集合時刻', 'しゅうごうじこく');
  choice(question(39, 'grammar', '01'), 'して', 'したあとで');
  choice(question(39, 'grammar', '02'), '分からなくて', '分からないで', '分かって');
  choice(question(39, 'grammar', '03'), 'で', 'に');
  choice(question(39, 'grammar', '04'), 'なので', 'ので', 'なくて');
  const postcard = question(39, 'reading', '01');
  assert.match(stimulus(postcard), /会えなくて、寂しかった.*届いて、うれしかった/u);
  choice(postcard, 'Было одиноко из-за разлуки, а открытка обрадовала.',
    'Открытка огорчила, а переезд друга обрадовал.');
  const water = question(39, 'reading', '02');
  assert.match(stimulus(water), /水道工事で、.*集会所で受け取れます/u);
  choice(water, 'Воду отключили из-за работ с водопроводом, получить её можно в зале собраний.',
    'Воду отключили из-за ремонта в самом зале собраний.');
  choice(question(39, 'reading', '04'), 'Дальнюю, потому что она просторная.',
    'Дальнюю, потому что в ней много столов.');
  const move = question(39, 'listening', '04');
  assert.match(stimulus(move), /移転したので、明日から電話で注文します/u);
  choice(move, 'Магазин переехал, с завтрашнего дня заказывать будут по телефону.',
    'Магазин переехал, с завтрашнего дня заказывать будут только лично.');
  writing(question(39, 'writing', '02'), '曲の名前がおもいだせなくて困りました',
    '曲の名前を思い出して、困りました');
  writing(question(39, 'writing', '03'), '落石で山道は通れなくなりました',
    '落石で山道は通れるようになりました');
  writing(question(39, 'writing', '04'), 'このペンはいろがこいのでこれでりんかくをかきます',
    '色が薄いので、このペンで輪郭を描きます', '色が濃いので、このペンで中を塗ります');
  speaking(question(39, 'speaking', 'choir'), '合唱の練習に誘われて、嬉しかったです',
    '合唱の練習に誘われて、悲しかったです');
  speaking(question(39, 'speaking', 'complicated'), '説明が複雑で、よくわかりませんでした',
    '説明が複雑で、よく分かりました');
  speaking(question(39, 'speaking', 'shelf-part'), '部品が一つ足りないので、棚を明日組み立てます',
    '部品が一つ足りないので、棚は今日組み立てます');
});

test('II/2 40 · Запрос детали, неизвестное да или нет, просьба попробовать', () => {
  contextualReading(40, 'reading', '何年', 'なんねん');
  contextualReading(40, 'reading', '建てられた', 'たてられた');
  contextualReading(40, 'writing', '何時', 'なんじ');
  choice(question(40, 'grammar', '01'), 'だれが描いたか', 'だれが描いたと', '描いたかどうか');
  choice(question(40, 'grammar', '02'), '安全かどうか', '安全だかどうか');
  choice(question(40, 'grammar', '03'), '予約制かどうか', '予約制なので');
  choice(question(40, 'grammar', '04'), 'かぶってみてもいいですか', 'かぶってみましたか', 'かぶってみませんか');
  choice(question(40, 'reading', '01'), 'На какой станции выйти.', 'Состоится ли выставка в субботу.');
  choice(question(40, 'reading', '02'), 'Свободна ли вторая репетиционная комната вечером.',
    'Какую комнату выбрали для репетиции.');
  choice(question(40, 'reading', '03'), 'Попробовать прокатить тележку до жёлтой линии.',
    'Подтолкнуть тележку до любой линии.');
  choice(question(40, 'listening', '01'), 'Куда убрали семена овощей.', 'Кто купил семена овощей.');
  const chair = question(40, 'listening', '04');
  assert.match(stimulus(chair), /座ってみてもいいですか。はい、どうぞ。ただ、椅子を動かさないでください/u);
  choice(chair, 'Разрешают попробовать сесть, если не двигать стул.',
    'Разрешают передвинуть стул, но садиться нельзя.');

  writing(question(40, 'writing', '01'), '手袋がどこでみつかったか係の人に聞きます',
    '手袋が見つかったかどうか、係の人に聞きます');
  writing(question(40, 'writing', '03'), '配達が無料かどうかまだわかりません',
    '配達は無料ではありません', '配達が無料だかどうかまだ分かりません');
  writing(question(40, 'writing', '04'), '新しい乾燥機できのこをかわかしてみます',
    '新しい乾燥機できのこを乾かしてみました');
  speaking(question(40, 'speaking', 'theater-entrance'), 'どのドアから劇場に入るか教えてください',
    '劇場に入るかどうか教えてください', '劇場にいつ入るか教えてください');
  speaking(question(40, 'speaking', 'new-pillow'), '新しい枕でひるねしてみます',
    '新しい枕で昼寝してみました');
  speaking(question(40, 'speaking', 'binoculars'), '鳥をこの双眼鏡で見てみてもいいですか',
    'この双眼鏡で鳥を見てみましたか', 'この双眼鏡で鳥を見てみませんか');
});

const independentPractice = [
  [38, 'nominalization', [
    ['final-11', 'object', 'こぴーきからげんぽんをとりだすのをわすれました', 'コピー機から原本を取り出したのを知っていますか'],
    ['delayed-07', 'object', 'えんそうかいがいちじかんおくれてはじまったのをしっていますか', '演奏会が一時間遅れて始まるのを知っていますか'],
    ['delayed-11', 'focus', 'このたてものでこうしゅうでんわがあるのは3階だけです', 'この建物で公衆電話があるのは一階だけです'],
  ]],
  [39, 'causes', [
    ['delayed-01', 'reaction', 'まめがやわらかくならなくてこまりました', '豆が柔らかくなって、困りました'],
    ['delayed-02', 'cause', 'すなぼこりでまどがよごれました', '雨で、窓が汚れました'],
    ['final-06', 'reason', 'ここはそうこなのでなかではあそびません', 'ここは倉庫で、中で遊びました'],
  ]],
  [40, 'inquiries', [
    ['final-01', 'detail', 'だれがしょこのかぎをかえしたか、おしえてください', '書庫の鍵を返したかどうか教えてください'],
    ['delayed-06', 'whether', 'ひろばのそばのいえがよるくじすぎにしずかかどうか、しらべます', '広場のそばの家が夜九時過ぎに静かなことを確認しました'],
    ['final-13', 'trial', 'このテーブルをたたんでみてもいいですか', 'このテーブルを畳んでみませんか'],
  ]],
];

for (const [number, page, examples] of independentPractice) {
  test('II/2 ' + number + ' · Ключи независимых форм сохраняют цель и детали ответа', () => {
    const { items } = read(page + '-assessment');
    for (const [suffix, focus, expected, contrast] of examples) {
      const item = items.find(row => row.id === page + '-' + suffix);
      assert.ok(item, suffix);
      assert.equal(item.kind, 'input', item.id);
      assert.equal(item.focus, focus, item.id);
      assert.equal(item.section, suffix.split('-')[0], item.id);
      assert.equal(grade(item, expected), true, item.id);
      assert.equal(grade(item, contrast), false, item.id);
    }
  });
}

test('II/2 39 · Закрытая проба различает последовательность и причину реакции', () => {
  const { items } = read('causes-assessment');
  const reaction = items.find(item => item.id === 'causes-final-13');
  assert.ok(reaction);
  assert.match(reaction.ja, /開けて、.*見ました。.*違って、残念でした/u);
  choice(reaction, 'Увидел, что цвет отличается от желаемого, и расстроился.',
    'Открыл коробку, потому что сначала расстроился.',
    'Открыл коробку и заглянул внутрь, поэтому у коробки изменился цвет.');
});

test('II/2 40 · Закрытая проба различает разрешение и разрешение попробовать', () => {
  const { items } = read('inquiries-assessment');
  const trial = items.find(item => item.id === 'inquiries-final-16');
  assert.ok(trial);
  choice(trial, 'ソースにミントを入れてみてもいいですか。', 'ソースにミントを入れてもいいですか。');
});

test('II/2 39 · Мотив обращения сохраняет роли собеседников', () => {
  const { items } = read('causes-start');
  const motive = items.find(item => item.id === 'causes-intro-06');
  assert.ok(motive);
  const [reason, action] = motive.ja.split('ので');
  assert.match(reason, /相手は.*建築家な$/u);
  assert.match(action, /私[はが].*(?:その人|相手)に.*聞きます/u);
  choice(motive, 'Собеседник — местный архитектор.', 'Архитектор хочет купить старый дом.');
});

test('II/2 40 · Просьба выяснить деталь и границы правила かどうか', () => {
  const { items } = read('inquiries-start');
  const exit = items.find(item => item.id === 'inquiries-grammar-04');
  assert.ok(exit);
  assert.match(exit.prompt, /попроси\s+собеседника\s+спросить/iu);
  assert.match(exit.ja, /聞いてください/u);
  choice(exit, 'どの出口に行くか', '出口に行くかどうか', 'どの出口に行きますか');

  const { explanations } = read('inquiries-help');
  assert.match(explanations.whether.text, /утвердительн[^.]*непрошедш[^.]*без だ и な/iu);
});

const clauses = value => value.split(/[。！？?!\n]+/u).map(clause => clause.trim()).filter(Boolean);
const transfers = [
  {
    number: 38,
    canonical: '一人で仕切りを立てるのは大変です。ネットを確認するのを忘れました。クラブの大会があるのは日曜日です',
    models: [/^(?:(?:一人|ひとり)で(?:仕切り|しきり)を|仕切りを一人で)(?:立てる|たてる)のは(?:大変|たいへん)です$/u,
      /^ネット(?:を(?:確認|かくにん)|の確認を)するのを(?:忘れ|わすれ)ました$/u,
      /^クラブの(?:大会|たいかい)が(?:ある|開かれる)のは、?(?:日曜(?:日)?|にちようび)です$/u],
    accepted: [['一人で仕切りを立てる', '仕切りを一人で立てる'], ['日曜日です', 'にちようびです']],
    changes: [[0, '大変です', '簡単です'], [1, 'ネットを確認するのを忘れました', 'ネットで確認したのを知っていますか'],
      [1, 'ネットを確認するのを忘れました', 'ネットのことを忘れました'],
      [2, '日曜日です', '土曜日です'], [2, '大会があるのは', '大会があったのは']],
  },
  {
    number: 39,
    canonical: '古い記事を見て、びっくりしました。雨漏りで、壁にしみができました。最後の集まりなので、写真を全部持って行きます。写真の説明に間違いが多いので、書き直します',
    models: [/^(?:古い記事|ふるいきじ)を(?:見て|みて|読んで)、?びっくりしました$/u,
      /^(?:雨漏り|あまもり)で、?(?:壁|かべ)に(?:しみ|染み)ができました$/u,
      /^(?:最後の集まり|さいごのあつまり)なので、?(?:(?:写真|しゃしん)を(?:全部|ぜんぶ)|全部の写真を)(?:持って[行い]|もってい)きます$/u,
      /^(?:写真の説明|しゃしんのせつめい)に(?:間違い|まちがい)が(?:多い|おおい)ので、?(?:書き直し|書きなおし|かきなおし)ます$/u],
    accepted: [['古い記事を見て', '古い記事を読んで'], ['壁にしみ', '壁に染み']],
    changes: [[0, '見て、びっくり', '見たあとで笑い'], [1, '雨漏りで', '結露で'],
      [1, '壁にしみ', '床にしみ'], [2, '最後の集まりなので', '最初の集まりなので'],
      [2, '写真を全部', '写真を一枚だけ'], [3, '多いので、書き直します', '少ないので、そのまま使います']],
  },
  {
    number: 40,
    canonical: 'ちょうちんに使う紙をどこで売っているか教えてください。コードの長さが足りるかどうか確認します。このちょうちんの明かりをつけてみてもいいですか',
    models: [/^(?:ちょうちん|提灯)に(?:使う|つかう)(?:紙|かみ)[をは]どこで(?:売って|うって)いるか(?:教え|おしえ)てください$/u,
      /^(?:コード|こーど)の(?:長さ|ながさ)[がは](?:足りる|たりる)かどうか(?:確認し|かくにんし|確かめ)ます$/u,
      /^この(?:ちょうちん|提灯)の(?:明かり|あかり)をつけてみても(?:いい|よろしい)ですか$/u],
    accepted: [['紙をどこで', '紙はどこで'], ['つけてみてもいいですか', 'つけてみてもよろしいですか']],
    changes: [[0, 'どこで売っているか', '売っているかどうか'], [0, 'どこで', 'いつ'],
      [1, '足りるかどうか確認します', '足りないことを確認しました'],
      [2, 'つけてみてもいいですか', 'つけてみませんか'], [2, 'つけてみてもいいですか', 'つけてもいいですか']],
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

function earlierRecoveryCatalogs() {
  return readdirSync(knowledge).filter(name => /^recovery.*\.json$/u.test(name) &&
    !/^recovery-n4-minna-(?:3[89]|[4-9]\d)-/u.test(name)).map(name => read(name.slice(0, -5)));
}

function historicalCauses() {
  const topic = 'n4-reasons-and-short-story';
  return earlierRecoveryCatalogs().map(({ questions = [], blocks = [], units = [] }) => ({
    questions: questions.filter(item => item.topicId === topic),
    blocks: blocks.filter(block => block.topicId === topic),
    units: units.filter(unit => unit.topicId === topic),
  }));
}

test('II/2 39 · Старые задания по ので остаются отдельными от нового ввода', () => {
  const legacy = historicalCauses();
  const ids = new Set(legacy.flatMap(exercises).map(item => item.id));
  assert.ok(ids.has('practice-n4-story-cause-exercise'));
  assert.ok(ids.has('recovery-transfer-n4-forgotten-umbrella'));
  const { catalogs, transfer } = lesson(39);
  for (const item of [...catalogs, transfer].flatMap(exercises)) {
    assert.ok(!ids.has(item.id), item.id);
  }
});

test('II/2 38–40 · Экраны и японские реплики без дословных повторов', () => {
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

for (const [number, page] of independentPractice) {
  test('II/2 ' + number + ' · Закрытые задания практики не повторяют учебные реплики дословно', () => {
    const { catalogs, cards, transfer } = lesson(number);
    const practice = ['start', 'core', 'application'].flatMap(part => read(page + '-' + part).items);
    const assessment = read(page + '-assessment').items;
    const training = [...practice, ...catalogs.flatMap(({ blocks }) => blocks.map(block => block.exercise))];
    const independent = [...catalogs.flatMap(({ questions }) => questions), ...exercises(transfer), ...assessment];
    const corpus = item => [
      item.prompt, item.ja, item.transcript ?? item.audio?.transcript ?? '',
      ...item.answers.map(answer => item.ja?.includes('＿＿')
        ? item.ja.replace('＿＿', answer) : answer),
    ].filter(Boolean);
    const previous = number === 39 ? historicalCauses() : [];
    const earlier = previous.flatMap(exercises);
    const shown = [
      ...earlier.flatMap(corpus),
      ...previous.flatMap(data => data.blocks.map(block => block.example?.ja).filter(Boolean)),
      ...training.flatMap(corpus),
      ...read(page + '-help').lines.map(line => line.text),
      ...catalogs.flatMap(data => data.readings.lines.map(line => line.text)),
      ...cards.map(card => card.example.text),
    ];
    const screens = new Set([...training, ...earlier].map(recoveryScreen));
    const phrases = new Set(shown.flatMap(sentences));
    for (const item of independent) {
      const screen = recoveryScreen(item);
      assert.ok(!screens.has(screen), item.id + ' · повтор экрана');
      screens.add(screen);
      const fragments = new Set(corpus(item).flatMap(sentences));
      for (const fragment of fragments) {
        assert.ok(!phrases.has(fragment), item.id + ' · повтор реплики ' + fragment);
        phrases.add(fragment);
      }
    }
  });
}
