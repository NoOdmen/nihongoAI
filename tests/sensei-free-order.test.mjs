import assert from 'node:assert/strict';
import test from 'node:test';
import { freeOrderContext, freeOrderSteps, freeOrderVersion, interpretFreeOrder } from '../lib/sensei-free-order.mjs';

function accepted(stepId, answer, facts) {
  const result = interpretFreeOrder(stepId, answer);
  assert.equal(result.outcome, 'accepted', answer);
  assert.deepEqual(result.facts, facts, answer);
  assert.equal(result.explanation, freeOrderSteps[stepId].explanation);
}

function ungraded(stepId, answer, outcome = 'review') {
  const result = interpretFreeOrder(stepId, answer);
  assert.equal(result.outcome, outcome, answer);
  assert.equal('facts' in result, false, answer);
  assert.ok(result.explanation);
  return result;
}

test('четыре напитка, обе температуры и количество подтверждаются по явному выбору', () => {
  assert.equal(freeOrderVersion, 'sensei-conversation-free-v1');
  for (const [answer, facts] of [
    ['すみません、アイスティーをください。', { drink: 'iced-tea' }],
    ['温かい紅茶を二杯お願いします。', { drink: 'hot-tea', quantity: 2 }],
    ['　ｱｲｽｺｰﾋｰ を ２杯 お願いします！ ', { drink: 'iced-coffee', quantity: 2 }],
    ['ホットコーヒーを一杯。', { drink: 'hot-coffee', quantity: 1 }],
    ['つめたいこうちゃをひとつおねがいします。', { drink: 'iced-tea', quantity: 1 }],
    ['アイスティーをいただけますか？', { drink: 'iced-tea' }],
    ['熱いコーヒーにします。', { drink: 'hot-coffee' }],
  ]) accepted('order-tea', answer, facts);
});

test('выбор места и сахара распознаётся по смыслу, а да и нет зависят от шага', () => {
  for (const [answer, facts] of [
    ['店内でお願いします。', { service: 'here' }],
    ['ここでいただきます。', { service: 'here' }],
    ['おもちかえりで。', { service: 'takeaway' }],
    ['持って帰ります。', { service: 'takeaway' }],
  ]) accepted('takeaway', answer, facts);
  for (const [answer, facts] of [
    ['はい', { sugar: 'with' }],
    ['はい、お願いします。', { sugar: 'with' }],
    ['いいえ、大丈夫です。', { sugar: 'without' }],
    ['砂糖を付けてもらえますか？', { sugar: 'with' }],
    ['おさとうはなしでお願いします。', { sugar: 'without' }],
    ['砂糖は入れないでもらえますか？', { sugar: 'without' }],
    ['砂糖は要りません。', { sugar: 'without' }],
    ['無糖で。', { sugar: 'without' }],
  ]) accepted('no-sugar', answer, facts);
  for (const step of ['order-tea', 'takeaway']) {
    ungraded(step, 'はい、お願いします。');
    ungraded(step, 'いいえ。');
  }
  ungraded('no-sugar', '大丈夫です。');
});

test('детали можно сообщить заранее и исправить после первого заказа', () => {
  accepted('order-tea', 'アイスティーを二杯、持ち帰りで、砂糖なしでお願いします。', {
    drink: 'iced-tea', quantity: 2, service: 'takeaway', sugar: 'without',
  });
  accepted('order-tea', 'アイスティーを二杯持ち帰りで砂糖なしでお願いします。', {
    drink: 'iced-tea', quantity: 2, service: 'takeaway', sugar: 'without',
  });
  accepted('takeaway', 'やっぱりホットティーにしてください。店内で二杯お願いします。', {
    drink: 'hot-tea', service: 'here', quantity: 2,
  });
  accepted('no-sugar', '砂糖を入れて、やっぱり持ち帰りでお願いします。', {
    sugar: 'with', service: 'takeaway',
  });
  accepted('no-sugar', '砂糖を入れてやっぱり持ち帰りでお願いします', {
    sugar: 'with', service: 'takeaway',
  });
  accepted('no-sugar', 'やっぱりアイスコーヒーにしてください。砂糖なしでお願いします。', {
    drink: 'iced-coffee', sugar: 'without',
  });
  const result = ungraded('takeaway', '二杯に変えてください。', 'retry');
  assert.match(result.explanation, /здесь или с собой/u);
  ungraded('order-tea', 'テイクアウトでお願いします。', 'retry');
  ungraded('no-sugar', 'お持ち帰りでお願いします。', 'retry');
});

test('явное исправление меняет деталь, упоминания, отрицания и конфликтующих вариантов недостаточно', () => {
  accepted('order-tea', 'ホットコーヒーじゃなくて、アイスティーをください。', { drink: 'iced-tea' });
  accepted('order-tea', 'アイスティーからホットコーヒーに変えてください。', { drink: 'hot-coffee' });
  accepted('order-tea', 'アイスティーを二杯。やっぱりホットティーで。', { drink: 'hot-tea', quantity: 2 });
  accepted('takeaway', '店内ではなくて、持ち帰りで。', { service: 'takeaway' });
  accepted('no-sugar', '砂糖ありじゃなくて、砂糖なしで。', { sugar: 'without' });
  for (const [step, text] of [
    ['order-tea', 'アイスティー'],
    ['order-tea', 'アイスティーはいりません。'],
    ['order-tea', 'アイスティーにはレモンが入っています。'],
    ['order-tea', 'アイスティーをください。ホットティーをください。'],
    ['order-tea', 'アイスティーを一杯、ホットティーを一杯お願いします。'],
    ['order-tea', 'アイスティーを３杯お願いします。'],
    ['order-tea', 'アイスティーをください。よくわかりません。'],
    ['order-tea', '抹茶のアイスコーヒーをください。'],
    ['order-tea', 'ココアをください。'],
    ['order-tea', 'ホットティーで？'],
    ['order-tea', 'アイスティーじゃなくて、アイスティーをください。'],
    ['takeaway', '店内では飲みません。'],
    ['takeaway', '持ち帰りを検討しています。'],
    ['takeaway', '店内で。持ち帰りで。'],
    ['takeaway', '持ち帰りか店内でお願いします。'],
    ['no-sugar', 'お砂糖'],
    ['no-sugar', '砂糖あり。砂糖なしで。'],
    ['no-sugar', 'はい、砂糖は要りません。'],
    ['no-sugar', '砂糖は入れないでください、ミルク入りなら。'],
  ]) ungraded(step, text);
});

test('вопросы дают уместную реплику на двух языках и оставляют заказ на текущем шаге', () => {
  const menu = ungraded('order-tea', '何がありますか。');
  assert.deepEqual(menu.reply, {
    ja: 'アイスティーとホットティー、アイスコーヒーとホットコーヒーがあります。',
    ru: 'Есть холодный и горячий чёрный чай, холодный и горячий кофе.',
  });
  for (const [step, text, meaning] of [
    ['order-tea', 'アイスティーもありますか？', /напиток есть/u],
    ['order-tea', 'ホットコーヒーはいくらですか？', /цены не заданы/u],
    ['takeaway', 'ここで飲めますか？', /в кафе/u],
    ['takeaway', '持ち帰りにできますか？', /с собой/u],
    ['no-sugar', '砂糖なしにできますか？', /с сахаром или без сахара/u],
  ]) {
    const { reply } = ungraded(step, text);
    assert.ok(reply.ja);
    assert.match(reply.ru, meaning);
  }
  assert.equal(ungraded('no-sugar', '何時までですか？').reply, undefined);
});

test('сводка показывает последние подтверждённые значения и избегает вымышленных деталей', () => {
  for (const invalid of ['', '　', null, [], 'Coffee to go', 'Кофе, пожалуйста', '11？', '茶\u0000', '茶'.repeat(241)]) {
    assert.equal(interpretFreeOrder('order-tea', invalid), null);
  }
  assert.equal(interpretFreeOrder('__proto__', 'はい'), null);
  assert.deepEqual(freeOrderContext(), []);
  assert.deepEqual(freeOrderContext({ drink: 'hot-tea', quantity: 99, service: 'unknown' }),
    [{ stepId: 'order-tea', label: 'Горячий чёрный чай' }]);
  let order = {};
  for (const [step, answer] of [
    ['order-tea', 'アイスコーヒーを二杯お願いします。'],
    ['takeaway', '店内でお願いします。'],
    ['no-sugar', '砂糖を入れて、やっぱり持ち帰りでお願いします。'],
  ]) order = { ...order, ...interpretFreeOrder(step, answer).facts };
  assert.deepEqual(freeOrderContext(order), [
    { stepId: 'order-tea', label: 'Холодный кофе × 2' },
    { stepId: 'takeaway', label: 'С собой' },
    { stepId: 'no-sugar', label: 'С сахаром' },
  ]);
});
