import { grade, normalizeAnswer } from './course.mjs';

const writtenFragments = new Map([
  ['introductions-affirmative', {}],
  ['diagnostic-cafe-order', { hiragana: true }],
  ['cafe-order-request', { hiragana: true, spellings: { '下さい': 'ください' } }],
  ['cafe-order-water', {}],
  ['meeting-plans-time', { hiragana: true }],
  ['meeting-plans-combine', { hiragana: true }],
  ['meeting-check-reading-what-time', { hiragana: true, word: '何時' }],
  ['meeting-check-reading-library', { hiragana: true, word: '図書館' }],
  ['meeting-check-grammar-time', { hiragana: true }],
  ['meeting-check-grammar-place-question', { hiragana: true }],
]);

const hours = new Map(['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五',
  '十六', '十七', '十八', '十九', '二十', '二十一', '二十二', '二十三', '二十四'].map((value, index) => [value, index]));

export function normalizeClockHours(value) {
  return value.replace(/(?<![〇零一二三四五六七八九十百千万\p{Nd}])([〇一二三四五六七八九十]{1,3})時(?!間)/gu,
    (written, number) => hours.has(number) ? hours.get(number) + '時' : written);
}

export function phraseWithOptionalPunctuation(value) {
  return value.normalize('NFKC').replace(/\s+/gu, '').replace(/[。.!！]+$/u, '');
}

export function hasClockNotationPolicy(exerciseId) {
  return exerciseId === 'recovery-n5-write-leave-building-at-two';
}

function looksLikeDuplicate(value, answers) {
  const characters = [...value];
  return characters.length >= 4 && characters.some((character, index) =>
    character === characters[index + 1] && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(character) &&
      answers.has(characters.slice(0, index).concat(characters.slice(index + 1)).join('')));
}

export function assessCourseAnswer(exercise, answer) {
  const correct = grade(exercise, answer);
  if (correct === null) return null;
  const policy = writtenFragments.get(exercise.id);
  const status = correct ? 'correct' : 'incorrect';
  if (correct || !policy || exercise.kind !== 'input') {
    return { status, ...(policy ? { assessment: { entered: answer, status, issues: [] } } : {}) };
  }
  const answers = new Set(exercise.answers.map(normalizeAnswer));
  const issues = [];
  let value = normalizeAnswer(answer);
  function apply(next, issue) {
    if (value !== next) issues.push(issue);
    value = next;
  }
  apply(value.replace(/[\uFF01-\uFF5E]/gu, character => String.fromCodePoint(character.codePointAt(0) - 0xFEE0))
    .replace(/[\uFF61-\uFF9F]+/gu, characters => characters.normalize('NFKC')), 'width');
  apply(value.replace(/\p{Zs}+/gu, ''), 'spacing');
  apply(value.replace(/[。.！!]+$/u, ''), 'terminal-punctuation');
  if (policy.hiragana) apply(value.replace(/[ァ-ヶ]/gu, character => String.fromCodePoint(character.codePointAt(0) - 0x60)), 'hiragana');
  if (policy.spellings && Object.hasOwn(policy.spellings, value)) apply(policy.spellings[value], 'hiragana');
  if (value === policy.word) return { status: 'format', assessment: { entered: answer, status: 'format', issues: ['reading-required'] } };
  if (looksLikeDuplicate(value, answers)) issues.push('possible-duplicate');
  const verdict = (issues.length && answers.has(value)) || issues.includes('possible-duplicate') ? 'format' : 'incorrect';
  return { status: verdict, assessment: { entered: answer, status: verdict, issues: verdict === 'format' ? issues : [] } };
}

export function guidedPhraseIssues(answer, accepted) {
  const entered = normalizeAnswer(answer);
  const width = entered.normalize('NFKC');
  const joined = width.replace(/\s+/gu, '');
  const phrase = phraseWithOptionalPunctuation(answer);
  const comparable = accepted.map(phraseWithOptionalPunctuation);
  return [
    ...(entered !== width ? ['width'] : []),
    ...(width !== joined ? ['spacing'] : []),
    ...(!comparable.includes(phrase) && comparable.some(candidate => normalizeClockHours(candidate) === normalizeClockHours(phrase))
      ? ['clock-notation'] : []),
  ];
}
