import { randomUUID } from 'node:crypto';
import { isActiveAnswerMs } from './study-activity.mjs';

const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const permittedLine = value => typeof value === 'string' && value.isWellFormed() && value.length <= 240 &&
  japanese.test(value) && !/[\x00-\x1f\x7f]/u.test(value);
export const speakingKey = value => value.normalize('NFKC').replace(/[\p{Punctuation}\s]/gu, '');

export function verifySpeakingExercise(exercise) {
  const { id, kind, ja, prompt, spoken, answers, missed, options, audio } = exercise;
  const require = (condition, message) => {
    if (!condition) throw new Error('Говорение. ' + message + ': ' + id);
  };
  require(spoken === true && kind === 'input' && ja === '' && options === undefined && audio === undefined,
    'Задание должно проверять самостоятельный устный ответ');
  require(Array.isArray(answers) && answers.length >= 3 && Array.isArray(missed) && missed.length >= 2 &&
    [...answers, ...missed].every(permittedLine), 'Нужны японские примеры подходящих ответов и смысловых ошибок');
  const keys = [...answers, ...missed].map(speakingKey);
  require(new Set(keys).size === keys.length, 'Подходящие варианты и ошибки должны отличаться');
  require(keys.every(key => !speakingKey(prompt).includes(key)), 'Условие раскрывает готовую реплику');
}

export function gradeSpeaking(exercise, transcript, { reviewUnlisted = false } = {}) {
  if (!exercise?.spoken || !permittedLine(transcript)) return null;
  const key = speakingKey(transcript);
  if (exercise.answers.some(example => speakingKey(example) === key)) return true;
  if (exercise.missed.some(example => speakingKey(example) === key)) return false;
  // Without a known key, a Han-only transcription does not identify a Japanese utterance.
  return reviewUnlisted && kana.test(key) ? 'review' : null;
}

export function openSpeakingReviews({ now = Date.now, lifetime = 10 * 60 * 1000, capacity = 32 } = {}) {
  const pending = new Map();
  return {
    issue(scope, result, speechDurationMs) {
      if (typeof result !== 'boolean' && result !== 'review') return null;
      const current = now();
      for (const [id, review] of pending) {
        if (review.expires <= current) pending.delete(id);
      }
      if (pending.size >= capacity) pending.delete(pending.keys().next().value);
      const id = randomUUID();
      const receipt = Object.freeze({
        ...(result === 'review' ? { reviewOnly: true } : { correct: result }),
        ...(isActiveAnswerMs(speechDurationMs) ? { speechDurationMs } : {}),
      });
      pending.set(id, { scope, receipt, expires: current + lifetime });
      return id;
    },
    get(id, scope) {
      const review = pending.get(id);
      if (!review) return undefined;
      if (review.expires <= now()) {
        pending.delete(id);
        return undefined;
      }
      return review.scope === scope ? review.receipt : undefined;
    },
    consume(id) {
      pending.delete(id);
    },
  };
}
