import { assessCourseAnswer, guidedPhraseIssues, normalizeClockHours, phraseWithOptionalPunctuation } from './answer-format.mjs';
import { normalizeAnswer } from './course.mjs';

const transferDelayMs = 72 * 60 * 60 * 1000;
const nextStep = new Map([
  ['intro', 'words'], ['words', 'words-check'], ['words-check', 'kanji'],
  ['kanji', 'kanji-check'], ['kanji-check', 'grammar'],
  ['grammar', 'grammar-check'], ['grammar-check', 'reinforcement'],
]);

export function initialLessonRoute() {
  return {
    step: 'intro', revision: 0, index: 0, knownWords: [],
    hintUsed: false, feedback: null, completedAt: null, reinforcement: null,
    delayedHintUsed: false, delayed: null, delayedFeedback: null,
  };
}

export function routeTransferStatus(route, state, now) {
  if (!state?.completedAt) return null;
  const dueAt = new Date(Date.parse(state.completedAt) + transferDelayMs).toISOString();
  return {
    lessonId: route.lessonId, exerciseId: route.delayed.id, title: route.delayed.title,
    status: state.delayed ? 'complete' : now.toISOString() < dueAt ? 'waiting' : 'due',
    dueAt,
  };
}

export function lessonRouteStep(route, state, part, now) {
  if (part === 'main') return state.step;
  const transfer = routeTransferStatus(route, state, now);
  if (transfer?.status === 'complete') return 'delayed-complete';
  return transfer?.status === 'due' ? 'delayed' : 'delayed-locked';
}

function checksFor(route, step) {
  if (!step.endsWith('-check')) return null;
  return route[step.slice(0, -6)]?.checks ?? null;
}

export function remainingGuidedAnswers(route, state) {
  let remaining = 0;
  for (let step = state?.step ?? 'intro'; step; step = nextStep.get(step)) {
    const checks = checksFor(route, step);
    if (checks) {
      const completed = step === state?.step ? state.index + Number(Boolean(state.feedback)) : 0;
      remaining += Math.max(0, checks.length - completed);
    }
    if (step === 'reinforcement') remaining++;
  }
  return remaining;
}

function questionFor(route, state, step) {
  if (step === 'reinforcement' || step === 'delayed') return route[step];
  return checksFor(route, step)?.[state.index] ?? null;
}

function activeHint(state, step) {
  return step === 'delayed' ? state.delayedHintUsed : state.hintUsed;
}

export function lessonRouteView(route, lesson, saved, part, now) {
  const state = saved ?? initialLessonRoute();
  const step = lessonRouteStep(route, state, part, now);
  const known = new Set(state.knownWords);
  const withKnowledge = tokens => tokens.map(token => ({
    ...token, ...(token.wordId ? { known: known.has(token.wordId) } : {}),
  }));
  let content = null;
  if (step === 'intro') {
    const { title, context, goal } = lesson;
    content = { title, context, goal };
  } else if (step === 'words') {
    content = { cards: route.words.cards.map(card => ({
      ...card, known: known.has(card.id), example: withKnowledge(card.example),
    })) };
  } else if (step === 'kanji') {
    const words = new Map(route.words.cards.map(word => [word.id, word]));
    content = { cards: route.kanji.cards.map(card => {
      const { term, reading: wordReading, meaning: wordMeaning } = words.get(card.wordId);
      return { ...card, term, wordReading, wordMeaning, known: known.has(card.wordId) };
    }) };
  } else if (step === 'grammar') {
    const { explanation, example, translation } = route.grammar;
    content = { explanation, example: withKnowledge(example), translation };
  } else {
    const question = questionFor(route, state, step);
    if (question) {
      const { id, kind, prompt, ja, options, hint } = question;
      const checks = checksFor(route, step);
      content = {
        question: { id, kind, prompt, ...(ja ? { ja } : {}), ...(options ? { options } : {}) },
        ...(checks ? { index: state.index, total: checks.length } : {}),
        canHint: Boolean(hint),
        ...(hint && activeHint(state, step) ? { hint } : {}),
      };
    }
  }
  const { completedAt, reinforcement, delayed } = state;
  return {
    step, revision: state.revision, content,
    progress: { completedAt, reinforcement, delayed, dueAt: routeTransferStatus(route, state, now)?.dueAt ?? null },
    feedback: part === 'main' ? state.feedback : state.delayedFeedback,
  };
}

export function normalizeLessonRoutePhrase(answer) {
  return phraseWithOptionalPunctuation(answer);
}

export function applyLessonRouteAction(route, saved, input, now) {
  const state = saved ?? initialLessonRoute();
  const { part, action, answer } = input;
  const step = lessonRouteStep(route, state, part, now);
  if (input.step !== step) return null;
  const question = questionFor(route, state, step);
  const checks = checksFor(route, step);

  if (action === 'advance' && part === 'main' && nextStep.has(step) && (!checks || state.feedback)) {
    const sameStep = checks && state.index + 1 < checks.length;
    return { state: {
      ...state, step: sameStep ? step : nextStep.get(step),
      index: sameStep ? state.index + 1 : 0, hintUsed: false, feedback: null,
    } };
  }
  if (!question || (checks && state.feedback)) return null;
  if (action === 'hint' && question.hint && !activeHint(state, step)) {
    const key = part === 'delayed' ? 'delayedHintUsed' : 'hintUsed';
    return { state: { ...state, [key]: true } };
  }
  if (action !== 'answer') return null;

  if (checks) {
    const evaluated = assessCourseAnswer(question, answer);
    if (!evaluated) return null;
    const { assessment } = evaluated;
    if (evaluated.status === 'format') return { state, format: assessment, exerciseId: question.id };
    const correct = evaluated.status === 'correct';
    const assisted = activeHint(state, step);
    const feedback = {
      part, status: correct ? (assisted ? 'assisted' : 'correct') : 'incorrect',
      explanation: question.explanation,
      ...(assessment ? { assessment: { ...assessment, status: correct && assisted ? 'assisted' : assessment.status } } : {}),
      ...(question.source ? { source: question.source } : {}),
    };
    const knownWords = correct && !assisted && question.wordId
      ? [...new Set([...state.knownWords, question.wordId])]
      : state.knownWords;
    return { state: { ...state, feedback, knownWords }, feedback };
  }

  const phraseKey = value => normalizeClockHours(normalizeLessonRoutePhrase(value));
  const phrase = phraseKey(answer);
  const matched = question.answers.some(accepted => phraseKey(accepted) === phrase);
  const feedbackKey = part === 'delayed' ? 'delayedFeedback' : 'feedback';
  const source = question.source ? { source: question.source } : {};
  if (!matched && question.mistakes?.some(mistake => phraseKey(mistake) === phrase)) {
    const feedback = { part, status: 'incorrect', ...source,
      assessment: { entered: answer, status: 'incorrect', issues: [] },
      explanation: 'Сверь время, место и частицы с условием. Попробуй ещё раз.' };
    return { state: { ...state, [feedbackKey]: feedback }, feedback };
  }
  const assisted = activeHint(state, step) || state[feedbackKey]?.status === 'incorrect';
  const status = matched ? (assisted ? 'assisted' : 'independent') : 'review';
  const exact = matched && question.answers.some(accepted => normalizeAnswer(accepted) === normalizeAnswer(answer));
  const feedback = { part, status, ...source, ...(matched ? { explanation: question.explanation } : {}),
    assessment: { entered: answer, status, issues: matched && !exact ? guidedPhraseIssues(answer, question.answers) : [] } };
  const result = part === 'delayed' ? { ...state, delayed: status, delayedFeedback: feedback } : {
    ...state, step: 'complete', completedAt: now.toISOString(), reinforcement: status, feedback,
  };
  return { state: result, feedback, ...(!matched ? { reviewAnswer: answer } : {}) };
}
