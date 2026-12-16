import { interpretFreeOrder } from './sensei-free-order.mjs';
import { interpretSenseiMeeting, readSenseiMeetingTransfer } from './sensei-meeting.mjs';

export const cafeAssessmentVersion = 'sensei-assessment-cafe-v1';
export const meetingAssessmentVersion = 'sensei-assessment-meeting-v1';

const assessments = new Map([
  [cafeAssessmentVersion, {
    id: 'cafe-assessment',
    title: 'Проверка общения в кафе',
    interpret: interpretFreeOrder,
    expected: { drink: 'hot-coffee', quantity: 2, service: 'here', sugar: 'with' },
    steps: [
      {
        stepId: 'order-tea', title: 'Напиток и количество', required: ['drink', 'quantity'],
        instruction: 'Ты заказываешь кофе в кафе. Попроси по-японски две чашки горячего кофе.',
        explanation: 'В заказе требовались вид напитка, температура и количество. ホットコーヒー — горячий кофе, 二杯 — две чашки.',
      },
      {
        stepId: 'takeaway', title: 'Здесь или с собой', required: ['service'],
        instruction: 'Ответь по-японски, что будешь пить кофе в зале.',
        explanation: 'Заказ нужно было оставить в зале. 店内で означает «в зале», а 持ち帰り — «с собой».',
      },
      {
        stepId: 'no-sugar', title: 'Сахар', required: ['sugar'],
        instruction: 'Попроси по-японски добавить сахар к заказу.',
        explanation: 'На этом шаге нужно было согласиться на сахар. 砂糖 означает «сахар», а форму 入れて можно использовать в просьбе его добавить.',
      },
    ],
  }],
  [meetingAssessmentVersion, {
    id: 'meeting-assessment',
    title: 'Проверка общения у станции',
    interpret: interpretSenseiMeeting,
    readOtherChoices: readSenseiMeetingTransfer,
    expected: { meetingPlace: 'east-exit', meetingTime: 5, meetingConfirmed: 'confirmed' },
    steps: [
      {
        stepId: 'meeting-place', title: 'Место встречи', required: ['meetingPlace'],
        instruction: 'Предложи по-японски встретиться у восточного выхода станции.',
        explanation: 'Нужно было выбрать восточный выход. 東口 — восточный выход, а 駅の前 — место перед станцией.',
      },
      {
        stepId: 'meeting-time', title: 'Время встречи', required: ['meetingTime'],
        instruction: 'Предложи по-японски встретиться в 17:00.',
        explanation: '午後五時 — пять часов после полудня, то есть 17:00. Частица に отмечает время встречи.',
      },
      {
        stepId: 'meeting-confirmation', title: 'Подтверждение встречи', required: ['meetingConfirmed'],
        instruction: 'Подтверди по-японски, что восточный выход и 17:00 тебе подходят.',
        explanation: 'Нужно было явно согласиться на выбранные место и время. «はい、それで大丈夫です» подтверждает оба условия.',
      },
    ],
  }],
]);

const reportStatuses = new Map([['accepted', 'confirmed'], ['retry', 'mismatch'], ['review', 'review']]);

export function isSenseiAssessmentVersion(version) {
  return assessments.has(version);
}

function buildScene(version, source) {
  const { id, title, steps } = assessments.get(version);
  const lines = new Map(source.steps.map(step => [step.id, step.line]));
  return {
    id, version, title,
    steps: steps.map(({ stepId, instruction }) => {
      if (!lines.has(stepId)) throw new TypeError('В исходном сценарии отсутствует реплика для ' + stepId);
      return { id: stepId, line: lines.get(stepId), instruction };
    }),
    closing: source.closing,
  };
}

export function buildSenseiAssessments(freeOrder, meeting) {
  return {
    cafe: buildScene(cafeAssessmentVersion, freeOrder),
    meeting: buildScene(meetingAssessmentVersion, meeting),
  };
}

export function gradeSenseiAssessment(version, stepId, answer) {
  const assessment = assessments.get(version);
  const step = assessment?.steps.find(item => item.stepId === stepId);
  if (!step) return null;
  const interpretation = assessment.interpret(stepId, answer);
  if (!interpretation) return null;
  if (interpretation.reply) return 'review';

  // The meeting parser can also identify explicit departures from the agreement
  // when the response has not confirmed the current step.
  const facts = interpretation.facts ?? assessment.readOtherChoices?.(stepId, answer) ?? {};
  const disagrees = Object.entries(facts).some(([field, value]) => value !== assessment.expected[field]);
  if (disagrees) return 'retry';
  if (interpretation.outcome !== 'accepted') return interpretation.outcome;
  return step.required.every(field => facts[field] === assessment.expected[field]) ? 'accepted' : 'retry';
}

export function buildSenseiAssessmentReport(version, evidence) {
  const assessment = assessments.get(version);
  if (!assessment || !evidence?.sessionId || !evidence.completedAt || !Array.isArray(evidence.attempts) ||
      evidence.attempts.length !== assessment.steps.length) return null;
  const outcomes = new Map();
  for (const attempt of evidence.attempts) {
    if (!reportStatuses.has(attempt?.outcome) || outcomes.has(attempt.stepId)) return null;
    outcomes.set(attempt.stepId, attempt.outcome);
  }
  if (!assessment.steps.every(step => outcomes.has(step.stepId))) return null;
  return {
    sessionId: evidence.sessionId,
    completedAt: evidence.completedAt,
    steps: assessment.steps.map(({ stepId, title, explanation }) => {
      const status = reportStatuses.get(outcomes.get(stepId));
      const feedback = status === 'review' ? 'Ответ требует разбора. ' + explanation : explanation;
      return { stepId, title, status, explanation: feedback };
    }),
  };
}
