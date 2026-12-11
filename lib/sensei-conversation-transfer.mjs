import { interpretFreeOrder } from './sensei-free-order.mjs';

const activities = [
  {
    itemId: 'sensei-transfer-drink',
    stepId: 'order-tea',
    title: 'Заказ в киоске',
    intro: 'Ты с другом остановился у киоска с напитками.',
    prompt: 'Попроси по-японски две чашки горячего чёрного чая.',
    required: { drink: 'hot-tea', quantity: 2 },
    expected: '温かい紅茶を二杯お願いします。',
    explanation: '温かい紅茶 означает «горячий чёрный чай», а 二杯 — «две чашки». お願いします делает просьбу вежливой.',
    mismatch: 'Получился другой заказ. Проверь напиток, температуру и количество чашек.',
  },
  {
    itemId: 'sensei-transfer-service',
    stepId: 'takeaway',
    title: 'Напиток у музея',
    intro: 'У музея продавец спрашивает, будешь пить на месте или возьмёшь напиток с собой.',
    prompt: 'Скажи по-японски, что будешь пить здесь.',
    required: { service: 'here' },
    expected: 'ここで飲みます。',
    explanation: 'ここで означает «здесь». Вместе с 飲みます получается «Выпью здесь».',
    mismatch: 'В реплике выбран другой способ получить напиток. Уточни, где будешь пить.',
  },
  {
    itemId: 'sensei-transfer-sugar',
    stepId: 'no-sugar',
    title: 'Сахар на встрече',
    intro: 'На встрече организатор предлагает добавить сахар в твой напиток.',
    prompt: 'Ответь по-японски, что хочешь напиток с сахаром.',
    required: { sugar: 'with' },
    expected: '砂糖を入れてください。',
    explanation: '砂糖 — «сахар». 入れてください — вежливая просьба добавить его в напиток.',
    mismatch: 'В реплике выбран другой вариант. Уточни, нужен ли сахар.',
  },
];

const byId = new Map(activities.map(activity => [activity.itemId, activity]));

export const senseiTransferItems = Object.freeze(activities.map(({ itemId, stepId, title, intro, prompt }) =>
  Object.freeze({ itemId, stepId, title, intro, prompt })));

export function gradeSenseiConversationTransfer(itemId, answer) {
  const item = byId.get(itemId);
  if (!item) return null;
  const interpretation = interpretFreeOrder(item.stepId, answer);
  if (interpretation?.outcome !== 'accepted') return null;
  const { facts } = interpretation;
  const required = Object.entries(item.required);
  if (required.some(([field, value]) => Object.hasOwn(facts, field) && facts[field] !== value)) {
    return { correct: false, explanation: item.mismatch };
  }
  if (required.some(([field]) => !Object.hasOwn(facts, field))) return null;
  return { correct: true, explanation: item.explanation, expected: item.expected };
}
