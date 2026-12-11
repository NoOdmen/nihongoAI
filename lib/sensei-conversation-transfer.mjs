import { freeOrderVersion, interpretFreeOrder } from './sensei-free-order.mjs';
import { meetingVersion, readSenseiMeetingTransfer } from './sensei-meeting.mjs';

const cafeVersions = Object.freeze(['sensei-conversation-v1', freeOrderVersion]);
const meetingVersions = Object.freeze([meetingVersion]);
const activities = [
  {
    itemId: 'sensei-transfer-drink',
    stepId: 'order-tea',
    versions: cafeVersions,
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
    versions: cafeVersions,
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
    versions: cafeVersions,
    title: 'Сахар на встрече',
    intro: 'На встрече организатор предлагает добавить сахар в твой напиток.',
    prompt: 'Ответь по-японски, что хочешь напиток с сахаром.',
    required: { sugar: 'with' },
    expected: '砂糖を入れてください。',
    explanation: '砂糖 — «сахар». 入れてください — вежливая просьба добавить его в напиток.',
    mismatch: 'В реплике выбран другой вариант. Уточни, нужен ли сахар.',
  },
  {
    itemId: 'sensei-transfer-meeting-place',
    stepId: 'meeting-place',
    versions: meetingVersions,
    title: 'Встреча у библиотеки',
    intro: 'Друг хочет зайти в библиотеку и спрашивает, где вам встретиться.',
    prompt: 'Предложи по-японски встретиться у входа в библиотеку.',
    required: { meetingPlace: 'library-entrance' },
    expected: '図書館の入り口で会いましょう。',
    explanation: '図書館 означает «библиотека», 入り口 — «вход». Частица で указывает место встречи.',
    mismatch: 'В реплике указано другое место. Уточни, у какого ориентира вы встретитесь.',
  },
  {
    itemId: 'sensei-transfer-meeting-time',
    stepId: 'meeting-time',
    versions: meetingVersions,
    title: 'Вечерняя встреча',
    intro: 'Вы уже договорились о месте и теперь выбираете время.',
    prompt: 'Предложи по-японски встретиться в шесть вечера.',
    required: { meetingTime: 6 },
    expected: '午後六時に会いましょう。',
    explanation: '午後六時 — шесть часов вечера. Частица に отмечает время встречи.',
    mismatch: 'В реплике указано другое время. Проверь, на какой час вы договариваетесь.',
  },
  {
    itemId: 'sensei-transfer-meeting-confirmation',
    stepId: 'meeting-confirmation',
    versions: meetingVersions,
    title: 'Подтверждение встречи',
    intro: 'Друг предлагает встретиться перед библиотекой в 18:00.',
    prompt: 'Назови по-японски место и время встречи и явно подтверди, что они тебе подходят.',
    required: { meetingPlace: 'library-front', meetingTime: 6, meetingConfirmed: 'confirmed' },
    expected: '図書館の前で午後六時で大丈夫です。',
    explanation: '図書館の前 — «перед библиотекой», 午後六時 — «в шесть вечера». 大丈夫です подтверждает, что эта договорённость подходит.',
    mismatch: 'Договорённость в реплике отличается от предложенной. Проверь место, время и согласие.',
  },
];

const byId = new Map(activities.map(activity => [activity.itemId, activity]));

export const senseiTransferItems = Object.freeze(activities.map(({ itemId, stepId, title, intro, prompt, versions }) =>
  Object.freeze({ itemId, stepId, title, intro, prompt, versions })));

export function gradeSenseiConversationTransfer(itemId, answer) {
  const item = byId.get(itemId);
  if (!item) return null;
  let facts;
  if (item.versions.includes(meetingVersion)) {
    facts = readSenseiMeetingTransfer(item.stepId, answer);
  } else {
    const interpretation = interpretFreeOrder(item.stepId, answer);
    if (interpretation?.outcome === 'accepted') facts = interpretation.facts;
  }
  if (!facts) return null;
  const required = Object.entries(item.required);
  const incomplete = required.some(([field]) => !Object.hasOwn(facts, field));
  if (item.stepId === 'meeting-confirmation' && incomplete) return null;
  if (required.some(([field, value]) => Object.hasOwn(facts, field) && facts[field] !== value)) {
    return { correct: false, explanation: item.mismatch };
  }
  if (incomplete) return null;
  return { correct: true, explanation: item.explanation, expected: item.expected };
}
