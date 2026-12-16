import { createHash } from 'node:crypto';
import { normalizeAnswer } from './course.mjs';

export const particlePracticeVersion = 'particle-practice-v1';
export const particlePracticeScope = Object.freeze({
  entryTopicId: 'meeting-plans',
  topicIds: Object.freeze(['n5-actions-and-invitations', 'n5-presence-and-location']),
  textbook: 'Minna no Nihongo 初級 I',
  edition: 2,
  objectives: Object.freeze(['6.2', '10.1–3']),
});
const transferInterval = 72 * 60 * 60 * 1000;
const sources = new Map([
  ['diagnostic-meeting-plans', { context: 'station-meeting', expected: 'で', key: 'に・で', swap: 'に・に', kind: 'choice' }],
  ['meeting-check-grammar-place', { context: 'station-meeting', expected: 'で', key: 'で', swap: 'に', kind: 'choice' }],
  ['meeting-plans-combine', { context: 'station-meeting', expected: 'で', key: 'にで', swap: 'にに', kind: 'input' }],
  ['meeting-plans-place', { context: 'park-meeting', expected: 'で', key: 'で', swap: 'に', kind: 'choice' }],
  ['recovery-recheck-n5-cafe-grammar-terrace', { context: 'terrace-drink', expected: 'で', key: 'で', swap: 'に', kind: 'choice' }],
  ['recovery-n5-location-writing-drawer-pen', { context: 'drawer-pen', expected: 'に', kind: 'input' }],
  ['recovery-n5-location-writing-behind-the-shop', { context: 'behind-shop', expected: 'に', kind: 'input' }],
  ['recovery-n5-location-writing-bank-left-of-hotel', { context: 'bank-location', expected: 'に', kind: 'input' }],
]);
export const particlePracticeFactExerciseIds = Object.freeze([...sources.keys()]);

function validClock(value) {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function validAnswer(value) {
  return typeof value === 'string' && value.length <= 240 && value.isWellFormed() && Boolean(value.trim());
}

function assertionKey(value) {
  const entered = value.normalize('NFKC').replace(/\s+/gu, '');
  return /^[^。.!?]+[。.!]?$/u.test(entered) ? entered.replace(/[。.!]$/u, '') : null;
}

export function classifyParticlePracticeFact(exercise, answer, { independent, at } = {}) {
  const source = sources.get(exercise?.id);
  if (!source || independent !== true || !validClock(at) || !validAnswer(answer) ||
      exercise.kind !== source.kind || !Array.isArray(exercise.answers) || !exercise.answers.length ||
      !exercise.answers.every(validAnswer)) return null;
  const { expected, key, swap } = source;
  let outcome;
  if (key) {
    if (!exercise.answers.includes(key) || source.kind === 'choice' &&
        (!Array.isArray(exercise.options) || !exercise.options.includes(swap))) return null;
    const entered = normalizeAnswer(answer);
    if (entered === key) outcome = 'correct';
    else if (entered === swap) outcome = 'swap';
  } else {
    const entered = assertionKey(answer);
    if (!entered) return null;
    const answers = exercise.answers.map(assertionKey).filter(Boolean);
    if (answers.includes(entered)) outcome = 'correct';
    else if (answers.some(accepted => {
      const parts = accepted.split(expected);
      return parts.length === 2 && parts.join('で') === entered;
    })) outcome = 'swap';
  }
  return outcome ? { exerciseId: exercise.id, outcome, expected, at: at.toISOString() } : null;
}

export function particlePracticeTrigger(facts, now = new Date()) {
  if (!Array.isArray(facts) || !validClock(now)) return null;
  const latest = new Map();
  for (const fact of facts) {
    const source = sources.get(fact?.exerciseId);
    if (!source || source.expected !== fact.expected || !['correct', 'swap'].includes(fact.outcome) ||
        typeof fact.at !== 'string') continue;
    const time = Date.parse(fact.at);
    if (!Number.isFinite(time) || time > now.getTime()) continue;
    const previous = latest.get(source.context);
    if (previous && (previous.time > time || previous.time === time && (
      previous.outcome === 'correct' || fact.outcome === 'swap' && previous.exerciseId <= fact.exerciseId
    ))) continue;
    latest.set(source.context, { exerciseId: fact.exerciseId, outcome: fact.outcome, time });
  }
  const repeated = [...latest.values()].filter(fact => fact.outcome === 'swap')
    .sort((left, right) => right.time - left.time || left.exerciseId.localeCompare(right.exerciseId, 'en')).slice(0, 2);
  if (repeated.length < 2) return null;
  const seed = createHash('sha256').update(JSON.stringify([particlePracticeVersion, repeated])).digest('hex').slice(0, 16);
  return { seed, exerciseIds: repeated.map(fact => fact.exerciseId), at: new Date(repeated[0].time).toISOString() };
}

const explanations = [
  {
    title: 'Где что-то есть и где что-то делают',
    text: 'В этих примерах に отмечает место, где кто-то или что-то находится с います или あります. で показывает, где выполняют действие.',
    examples: [
      { ja: '教室に学生がいます。', ru: 'В классе есть учащиеся.' },
      { ja: '教室で日本語を勉強します。', ru: 'В классе изучают японский.' },
    ],
  },
  {
    title: 'Сначала посмотри на конец фразы',
    text: 'Сравни две фразы об одной комнате. Первая сообщает, что в комнате есть, а вторая описывает действие. Чтобы выбрать частицу в этих фразах, посмотри на глагол в конце.',
    examples: [
      { ja: '部屋にいすがあります。', ru: 'В комнате есть стул.' },
      { ja: '部屋で音楽を聞きます。', ru: 'В комнате слушают музыку.' },
    ],
  },
];

const writingPrompt = 'Запиши два утверждения по порядку. Каждое начни с указанного места и закончи вежливой формой на ます.';
const contrastOptions = ['に・に', 'で・に', 'に・で', 'で・で'];
const variants = [
  {
    contrast: {
      id: 'pp-a1', kind: 'choice',
      prompt: 'Обе фразы о библиотеке. Выбери частицы по порядку.',
      ja: '図書館＿＿子どもがいます。\n図書館＿＿本を読みます。',
      support: 'Сначала определи, какая фраза сообщает о присутствии, а какая описывает действие.',
      options: contrastOptions, key: 'に・で',
      explanation: 'В первой фразе дети находятся в библиотеке. Во второй в библиотеке читают книги.',
    },
    faded: {
      id: 'pp-a2', kind: 'input',
      prompt: 'Хлеб покупают в магазине. Там же есть молоко. Напиши только две частицы по порядку, слитно.',
      ja: '店＿＿パンを買います。\n店＿＿牛乳があります。', key: 'でに',
      explanation: 'Покупка происходит в магазине. Наличие молока сообщается про это же место.',
    },
    independent: {
      id: 'pp-a3', kind: 'writing',
      prompt: '«На кухне есть яблоки. На кухне я готовлю обед». ' + writingPrompt + ' Используй あります и 作ります.',
      lines: [
        { place: ['台所', 'だいどころ'], particle: 'に', rest: ['りんごがあります', 'リンゴがあります', '林檎があります'] },
        { place: ['台所', 'だいどころ'], particle: 'で', rest: ['昼ごはんを作ります', '昼ご飯を作ります', 'ひるごはんをつくります',
          '昼ごはんをつくります', '昼ご飯をつくります', 'ひるごはんを作ります', '昼食を作ります', '昼食をつくります'] },
      ],
      explanation: 'Первая фраза говорит, что на кухне есть яблоки. Вторая описывает приготовление обеда.',
    },
    transfer: {
      id: 'pp-a4', kind: 'writing',
      prompt: '«В кафе я ем торт. В комнате есть часы». ' + writingPrompt + ' Используй 食べます и あります.',
      lines: [
        { place: ['カフェ', '喫茶店', 'きっさてん'], particle: 'で', rest: ['ケーキを食べます', 'ケーキをたべます'] },
        { place: ['部屋', 'へや'], particle: 'に', rest: ['時計があります', 'とけいがあります'] },
      ],
      explanation: 'Торт едят в кафе, а наличие часов относится к комнате. Места в этих сообщениях разные.',
    },
  },
  {
    contrast: {
      id: 'pp-b1', kind: 'choice',
      prompt: 'В классе пишут письмо. Там же находится учитель. Выбери частицы по порядку.',
      ja: '教室＿＿手紙を書きます。\n教室＿＿先生がいます。',
      support: 'Задай к каждой фразе один вопрос. Что там делают? Кто там находится?',
      options: contrastOptions, key: 'で・に',
      explanation: 'Письмо пишут в классе. Во второй фразе сказано, что в классе находится учитель.',
    },
    faded: {
      id: 'pp-b2', kind: 'input',
      prompt: 'Напиши только две частицы по порядку. Пиши слитно.',
      ja: '駅の前＿＿友だちがいます。\n駅の前＿＿写真を撮ります。', key: 'にで',
      explanation: 'В первой фразе указан ориентир, у которого находится друг. Во второй фотографируются перед вокзалом.',
    },
    independent: {
      id: 'pp-b3', kind: 'writing',
      prompt: '«В парке есть собака. В парке я рисую картину». ' + writingPrompt + ' Используй います и 描きます.',
      lines: [
        { place: ['公園', 'こうえん'], particle: 'に', rest: ['犬がいます', 'いぬがいます'] },
        { place: ['公園', 'こうえん'], particle: 'で', rest: ['絵を描きます', '絵をかきます', 'えをかきます', 'えを描きます'] },
      ],
      explanation: 'Собака находится в парке, а рисование происходит в парке.',
    },
    transfer: {
      id: 'pp-b4', kind: 'writing',
      prompt: '«Во дворе я мою машину. Рядом со входом есть дерево». ' + writingPrompt + ' Используй 洗います и あります.',
      lines: [
        { place: ['庭', 'にわ'], particle: 'で', rest: ['車を洗います', '車をあらいます', 'くるまを洗います', 'くるまをあらいます'] },
        { place: ['入口の近く', '入り口の近く', '入口のちかく', '入り口のちかく', 'いりぐちのちかく'],
          particle: 'に', rest: ['木があります', 'きがあります'] },
      ],
      explanation: 'Машину моют во дворе, а дерево находится рядом со входом.',
    },
  },
];

function publicQuestion(question) {
  const { id, kind, prompt, ja, options, support } = question;
  return { id, kind, prompt, ...(ja ? { ja } : {}),
    ...(options ? { options: [...options] } : {}), ...(support ? { support } : {}) };
}

function answerKey(question) {
  return question.key ?? question.lines.map(line => line.place[0] + line.particle + line.rest[0] + '。').join('\n');
}

function matchesPlaceSentence(value, line, particle) {
  for (const place of line.place) {
    const start = place + particle;
    if (!value.startsWith(start)) continue;
    let tail = value.slice(start.length).replace(/^は?、?/u, '');
    if (line.particle === 'で') tail = tail.replace(/^(?:私は|わたしは)、?/u, '');
    if (line.rest.includes(tail)) return true;
  }
  return false;
}

function assess(question, answer) {
  if (!validAnswer(answer)) return null;
  if (question.kind === 'choice') {
    return question.options.includes(answer) ? (answer === question.key ? 'correct' : 'incorrect') : null;
  }
  const entered = answer.normalize('NFKC').trim();
  if (question.kind === 'input') {
    const letters = entered.replace(/\s+/gu, '');
    return /^[にで]{2}$/u.test(letters) ? (letters === question.key ? 'correct' : 'incorrect') : null;
  }
  if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(entered)) return null;
  const pair = entered.match(/^([^。.!?\r\n]+?)(?:[。.!]\s*|[^\S\r\n]*\r?\n\s*)([^。.!?\r\n]+?)[。.!]?$/u);
  if (!pair) return 'review';
  let swapped = false;
  for (const [index, line] of question.lines.entries()) {
    const sentence = pair[index + 1].replace(/\s+/gu, '');
    if (matchesPlaceSentence(sentence, line, line.particle)) continue;
    const opposite = line.particle === 'に' ? 'で' : 'に';
    if (!matchesPlaceSentence(sentence, line, opposite)) return 'review';
    swapped = true;
  }
  return swapped ? 'incorrect' : 'correct';
}

export function startParticlePractice(facts, now = new Date()) {
  const trigger = particlePracticeTrigger(facts, now);
  if (!trigger) return null;
  const at = now.toISOString();
  return {
    version: particlePracticeVersion, trigger, variant: Number.parseInt(trigger.seed[0], 16) % variants.length,
    step: 'explanation', round: 0, revision: 0, startedAt: at, updatedAt: at, attempts: [],
  };
}

function promptFor(state) {
  return variants[state.variant][state.step];
}

export function particlePracticeView(state, now = new Date()) {
  if (state?.version !== particlePracticeVersion || !validClock(now)) return null;
  const { version, revision, step, dueAt, paused, round, attempts, outcome } = state;
  const base = { version, revision, ...(dueAt ? { dueAt } : {}) };
  if (paused) return { ...base, step: 'paused', actions: ['resume'] };
  if (step === 'complete') return { ...base, step, outcome, actions: [] };
  if (step === 'explanation') {
    const explanation = explanations[round];
    return { ...base, step, explanation: structuredClone(explanation), actions: ['continue', 'exit'] };
  }
  if (step === 'waiting' || step === 'transfer' && now.getTime() < Date.parse(dueAt)) {
    const canStart = now.getTime() >= Date.parse(dueAt);
    return { ...base, step: 'waiting', actions: canStart ? ['start-transfer', 'exit'] : ['exit'] };
  }
  if (step === 'feedback') {
    const attempt = attempts.at(-1);
    const question = variants[state.variant][attempt.stage];
    const keyAvailable = attempt.stage !== 'independent' || !dueAt || now.getTime() < Date.parse(dueAt);
    return { ...base, step, feedback: { result: attempt.result,
      ...(keyAvailable ? { expected: answerKey(question),
        explanation: attempt.result === 'review'
          ? 'Сверь свои фразы с образцом. ' + question.explanation : question.explanation } : {}) },
    actions: ['continue', 'exit'] };
  }
  return { ...base, step, question: publicQuestion(promptFor(state)), actions: ['answer', 'exit'] };
}

export function applyParticlePracticeAction(state, command, now = new Date()) {
  if (state?.version !== particlePracticeVersion || !validClock(now) || command?.revision !== state.revision ||
      now.getTime() < Date.parse(state.updatedAt)) return null;
  const view = particlePracticeView(state, now);
  if (!view.actions.includes(command.action)) return null;
  const at = now.toISOString();
  const next = { ...state, revision: state.revision + 1, updatedAt: at };
  const { step } = state;
  if (command.action === 'exit') return { ...next, paused: true };
  if (command.action === 'resume') return { ...next, paused: false };
  if (command.action === 'start-transfer') return { ...next, step: 'transfer' };
  if (step === 'explanation') return { ...next, step: 'contrast' };
  if (command.action === 'answer') {
    const question = promptFor(state);
    if (command.questionId !== question.id) return null;
    const result = assess(question, command.answer);
    if (!result) return null;
    const attempts = [...state.attempts, { questionId: question.id, stage: step, result, at }];
    const schedule = step === 'independent' && result === 'correct'
      ? { dueAt: new Date(now.getTime() + transferInterval).toISOString() } : {};
    return { ...next, step: 'feedback', attempts, ...schedule };
  }
  const { stage, result } = state.attempts.at(-1);
  if (result === 'review') return { ...next, step: 'complete', outcome: 'needs-review' };
  if (stage === 'transfer') {
    return { ...next, step: 'complete', outcome: result === 'correct' ? 'confirmed' : 'not-confirmed' };
  }
  if (result === 'incorrect') {
    if (state.round === 1) return { ...next, step: 'complete', outcome: 'not-confirmed' };
    return { ...next, step: 'explanation', round: 1, variant: 1 - state.variant };
  }
  return { ...next, step: { contrast: 'faded', faded: 'independent', independent: 'waiting' }[stage] };
}
