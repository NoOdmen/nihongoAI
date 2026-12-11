const activities = [
  {
    stepId: 'order-tea',
    title: 'Напиток и количество',
    id: 'cafe-review-drink',
    prompt: 'Попроси две чашки горячего кофе.',
    options: [
      { id: 'option-1', text: 'ホットコーヒーを一杯お願いします。' },
      { id: 'option-2', text: 'ホットコーヒーを二杯お願いします。' },
      { id: 'option-3', text: 'アイスコーヒーを二杯お願いします。' },
    ],
    correctId: 'option-2',
    explanation: 'ホットコーヒー означает «горячий кофе», а 二杯 — «две чашки». «ホットコーヒーを二杯お願いします» — вежливая просьба принести две чашки горячего кофе.',
  },
  {
    stepId: 'takeaway',
    title: 'Здесь или с собой',
    id: 'cafe-review-service',
    prompt: 'Скажи сотруднику кафе, что возьмёшь заказ с собой.',
    options: [
      { id: 'option-1', text: '持ち帰りでお願いします。' },
      { id: 'option-2', text: 'ここで飲みます。' },
      { id: 'option-3', text: 'まだ決めていません。' },
    ],
    correctId: 'option-1',
    explanation: '持ち帰り означает «с собой». Фразой «持ち帰りでお願いします» вежливо просят упаковать заказ с собой. ここで飲みます означает «выпью здесь», а まだ決めていません — «ещё не решил».',
  },
  {
    stepId: 'no-sugar',
    title: 'Сахар',
    id: 'cafe-review-sugar',
    prompt: 'Тебе предлагают добавить сахар. Попроси напиток без сахара.',
    options: [
      { id: 'option-1', text: '砂糖を入れてください。' },
      { id: 'option-2', text: '砂糖は別にしてください。' },
      { id: 'option-3', text: '砂糖なしでお願いします。' },
    ],
    correctId: 'option-3',
    explanation: '砂糖なし означает «без сахара». «砂糖なしでお願いします» — вежливый отказ. 入れて просит добавить сахар, а 別に — подать отдельно.',
  },
];

const practiceById = new Map(activities.map(item => [item.id, item]));

function confirmation(accepted) {
  if (accepted?.assisted === true || accepted?.assisted === 1) return 'assisted';
  if (accepted?.assisted === false || accepted?.assisted === 0) return 'independent';
  return 'unconfirmed';
}

export function buildSenseiConversationReview(evidence, context = []) {
  if (!evidence?.sessionId || !evidence.completedAt) return null;
  const { sessionId, completedAt, attempts = [], practice: records = [] } = evidence;
  const practiceByProgress = new Map(records.map(record => [record.itemId, record]));
  const practice = [];
  const steps = activities.map(({ stepId, title, id, prompt, options, explanation }) => {
    const relevant = attempts.filter(attempt => attempt.stepId === stepId);
    const accepted = relevant.filter(attempt => attempt.outcome === 'accepted');
    const retries = relevant.filter(attempt => attempt.outcome === 'retry').length;
    const unassessed = relevant.filter(attempt => attempt.outcome === 'review').length;
    if (retries > 0 || accepted.some(attempt => confirmation(attempt) === 'assisted')) {
      const record = practiceByProgress.get(id);
      const count = Number.isSafeInteger(record?.attempts) && record.attempts > 0 ? record.attempts : 0;
      const passed = count > 0 && record.passed === true;
      practice.push({ id, stepId, prompt, options: options.map(option => ({ ...option })), attempts: count, passed,
        ...(passed ? { explanation } : {}) });
    }
    return { stepId, title, confirmed: confirmation(accepted.at(-1)), retries, unassessed };
  });
  return { sessionId, completedAt, context, steps, practice };
}

export function gradeSenseiConversationPractice(itemId, optionId) {
  const item = practiceById.get(itemId);
  if (!item?.options.some(option => option.id === optionId)) return null;
  return { correct: optionId === item.correctId, explanation: item.explanation };
}
