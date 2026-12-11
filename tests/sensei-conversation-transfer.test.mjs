import assert from 'node:assert/strict';
import test from 'node:test';
import { gradeSenseiConversationTransfer, senseiTransferItems } from '../lib/sensei-conversation-transfer.mjs';
import { freeOrderVersion } from '../lib/sensei-free-order.mjs';
import { interpretSenseiMeeting, meetingVersion } from '../lib/sensei-meeting.mjs';

const drink = 'sensei-transfer-drink';
const service = 'sensei-transfer-service';
const sugar = 'sensei-transfer-sugar';
const meetingPlace = 'sensei-transfer-meeting-place';
const meetingTime = 'sensei-transfer-meeting-time';
const meetingConfirmation = 'sensei-transfer-meeting-confirmation';

test('шесть авторских ситуаций публикуют русские условия, стабильные идентификаторы и границы режимов', () => {
  assert.deepEqual(senseiTransferItems.map(({ itemId, stepId, title }) => [itemId, stepId, title]), [
    [drink, 'order-tea', 'Заказ в киоске'],
    [service, 'takeaway', 'Напиток у музея'],
    [sugar, 'no-sugar', 'Сахар на встрече'],
    [meetingPlace, 'meeting-place', 'Встреча у библиотеки'],
    [meetingTime, 'meeting-time', 'Вечерняя встреча'],
    [meetingConfirmation, 'meeting-confirmation', 'Подтверждение встречи'],
  ]);
  assert.match(senseiTransferItems[0].prompt, /две чашки горячего чёрного чая/u);
  assert.match(senseiTransferItems[1].intro, /У музея/u);
  assert.match(senseiTransferItems[2].intro, /На встрече/u);
  for (const item of senseiTransferItems) {
    assert.deepEqual(Object.keys(item).sort(), ['intro', 'itemId', 'prompt', 'stepId', 'title', 'versions']);
    assert.ok(Object.isFrozen(item.versions));
    assert.deepEqual(item.versions, item.stepId.startsWith('meeting-')
      ? [meetingVersion] : ['sensei-conversation-v1', freeOrderVersion]);
    assert.doesNotMatch(item.intro + item.prompt, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
  }
});

test('естественные варианты свободного ответа подтверждают целевой смысл в новом контексте', () => {
  for (const [itemId, expected, answers] of [
    [drink, '温かい紅茶を二杯お願いします。', [
      '温かい紅茶を二杯お願いします。', 'ホットティーを２杯ください。', 'あたたかいこうちゃをふたついただけますか？',
      'すみません、温かい紅茶を二杯、持ち帰りでお願いします。', 'アイスティーじゃなくて、ホットティーを二杯お願いします。',
    ]],
    [service, 'ここで飲みます。', [
      'ここで飲みます。', 'ここでいただきます。', '店内でお願いします。', 'お持ち帰りじゃなくて、こちらで飲みます。',
    ]],
    [sugar, '砂糖を入れてください。', [
      '砂糖を入れてください。', 'お砂糖ありでお願いします。', 'お砂糖を付けてもらえますか？', 'はい、お願いします。',
    ]],
  ]) {
    for (const answer of answers) {
      const result = gradeSenseiConversationTransfer(itemId, answer);
      assert.equal(result?.correct, true, answer);
      assert.equal(result.expected, expected, answer);
      assert.ok(result.explanation);
    }
    assert.equal(gradeSenseiConversationTransfer(itemId, expected)?.correct, true);
  }
});

test('понятное несовпадение возвращает общий смысловой комментарий без готового ответа', () => {
  for (const [itemId, answers] of [
    [drink, ['温かい紅茶を一杯お願いします。', 'アイスティーを二杯ください。', 'ホットコーヒーを二杯お願いします。', 'ホットコーヒーをください。']],
    [service, ['持ち帰りでお願いします。', 'テイクアウトで。']],
    [sugar, ['砂糖なしでお願いします。', 'いいえ、大丈夫です。', '無糖で。']],
  ]) {
    for (const answer of answers) {
      const result = gradeSenseiConversationTransfer(itemId, answer);
      assert.equal(result?.correct, false, answer);
      assert.deepEqual(Object.keys(result).sort(), ['correct', 'explanation']);
      assert.doesNotMatch(result.explanation, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
    }
  }
});

test('неизвестный ввод, противоречия и неполный правильный заказ остаются без оценки', () => {
  for (const [itemId, answers] of [
    [drink, ['', ' ', null, 'Горячий чай', '温かい紅茶をお願いします。', '何がありますか。', 'テイクアウトでお願いします。',
      'ホットティーを二杯ください。アイスティーで。', 'チャイを二杯ください。']],
    [service, ['こちらで何分待ちますか。', 'まだ決めていません。', '持ち帰りかここで。', 'はい。', 'ここで飲めますか？']],
    [sugar, ['砂糖は別にしてください。', '砂糖は選べますか。', '砂糖あり。砂糖なしで。', '大丈夫です。']],
  ]) {
    for (const answer of answers) assert.equal(gradeSenseiConversationTransfer(itemId, answer), null, answer);
  }
  assert.equal(gradeSenseiConversationTransfer('unknown', '温かい紅茶を二杯お願いします。'), null);
});

test('встреча принимает варианты нового места, времени и полного подтверждения', () => {
  for (const [itemId, expected, answers] of [
    [meetingPlace, '図書館の入り口で会いましょう。', [
      '図書館の入り口で会いましょう。', '図書館の入口で待ち合わせましょう。', 'としょかんのいりぐちでお願いします。',
      '図書館の前ではなく、図書館の入口でお願いします。',
    ]],
    [meetingTime, '午後六時に会いましょう。', [
      '午後六時に会いましょう。', '１８：００でお願いします。', '午後の六時にしましょう。',
      '十八時に待ち合わせましょう。', 'ろくじでお願いします。',
    ]],
    [meetingConfirmation, '図書館の前で午後六時で大丈夫です。', [
      '図書館の前で午後六時で大丈夫です。', '午後六時に図書館の前で大丈夫です。',
      '図書館の前で午後六時に会いましょう。それで大丈夫です。',
      '図書館前で午後6時に会いましょう それで大丈夫です',
      '駅の前ではなく、図書館の前で午後六時で大丈夫です。',
    ]],
  ]) {
    for (const answer of answers) {
      const result = gradeSenseiConversationTransfer(itemId, answer);
      assert.equal(result?.correct, true, answer);
      assert.equal(result.expected, expected, answer);
      assert.ok(result.explanation);
    }
  }
});

test('явное несовпадение или полное отрицательное подтверждение встречи дают только общий комментарий', () => {
  for (const [itemId, answers] of [
    [meetingPlace, ['駅の前で会いましょう。', '図書館の入り口じゃなくて、図書館の前で会いましょう。']],
    [meetingTime, ['午後五時に会いましょう。', '午後六時じゃなくて、午後五時にしましょう。']],
    [meetingConfirmation, [
      '図書館の前で午後五時で大丈夫です。',
      '駅の前で午後六時で大丈夫です。',
      '図書館の前で午後六時で大丈夫じゃないです。',
      '図書館の前で午後六時では無理です。',
      '図書館の前で午後六時に会いましょう。それは無理です。',
    ]],
  ]) {
    for (const answer of answers) {
      const result = gradeSenseiConversationTransfer(itemId, answer);
      assert.equal(result?.correct, false, answer);
      assert.deepEqual(Object.keys(result).sort(), ['correct', 'explanation']);
      assert.doesNotMatch(result.explanation, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
    }
  }
});

test('вопросы, неполное согласие и неподдержанные места не становятся оценкой встречи', () => {
  for (const [itemId, answers] of [
    [meetingPlace, ['図書館の入り口で会えますか？', '公園で会いましょう。', '図書館の入り口では会いません。']],
    [meetingTime, ['午前六時に会いましょう。', '１８：００でどうですか？', '午後六時は無理です。']],
    [meetingConfirmation, [
      '図書館の前で午後六時に会いましょう。', '午後六時で大丈夫です。', '図書館の前で大丈夫です。',
      'はい、大丈夫です。', 'いいえ。', '図書館の前で午後六時で大丈夫ですか。',
      '図書館の前で午後六時で大丈夫です。いいえ、無理です。',
      '駅の前で午後六時に会いましょう。', '午後五時で大丈夫です。',
    ]],
  ]) {
    for (const answer of answers) assert.equal(gradeSenseiConversationTransfer(itemId, answer), null, answer);
  }
});

test('место у библиотеки и 18:00 не становятся вариантами исходной встречи у станции', () => {
  for (const [stepId, answer] of [
    ['meeting-place', '図書館の入り口で会いましょう。'],
    ['meeting-place', '図書館の前で会いましょう。'],
    ['meeting-time', '午後六時に会いましょう。'],
    ['meeting-time', '１８：００でお願いします。'],
    ['meeting-confirmation', '図書館の前で午後六時で大丈夫です。'],
    ['meeting-confirmation', '駅の前で午後六時で大丈夫です。'],
  ]) {
    const result = interpretSenseiMeeting(stepId, answer);
    assert.equal(result?.outcome, 'review', answer);
    assert.equal('facts' in result, false, answer);
  }
});
