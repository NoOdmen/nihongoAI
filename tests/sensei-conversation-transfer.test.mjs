import assert from 'node:assert/strict';
import test from 'node:test';
import { gradeSenseiConversationTransfer, senseiTransferItems } from '../lib/sensei-conversation-transfer.mjs';

const drink = 'sensei-transfer-drink';
const service = 'sensei-transfer-service';
const sugar = 'sensei-transfer-sugar';

test('три авторские ситуации публикуют только русские условия и стабильные идентификаторы', () => {
  assert.deepEqual(senseiTransferItems.map(({ itemId, stepId, title }) => [itemId, stepId, title]), [
    [drink, 'order-tea', 'Заказ в киоске'],
    [service, 'takeaway', 'Напиток у музея'],
    [sugar, 'no-sugar', 'Сахар на встрече'],
  ]);
  assert.match(senseiTransferItems[0].prompt, /две чашки горячего чёрного чая/u);
  assert.match(senseiTransferItems[1].intro, /У музея/u);
  assert.match(senseiTransferItems[2].intro, /На встрече/u);
  for (const item of senseiTransferItems) {
    assert.deepEqual(Object.keys(item).sort(), ['intro', 'itemId', 'prompt', 'stepId', 'title']);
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
