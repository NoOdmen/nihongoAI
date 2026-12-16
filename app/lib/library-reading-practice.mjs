import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { prepareBundledPractice } from './knowledge-store.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const locator = 'knowledge/library-reading-practice.json';
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function validReadingCandidate(candidate, followUp) {
  const { prompt, answer } = candidate ?? {};
  const validText = text => typeof text === 'string' && text.isWellFormed() && text.trim() === text &&
    text.length > 0 && text.length <= 500 && text.normalize('NFC') === text;
  return validText(prompt) && japanese.test(prompt) && !/[\r\n]/u.test(prompt) &&
    validText(answer) && /\p{Script=Cyrillic}/u.test(answer) && prompt !== followUp?.passage;
}

function prepareReadingRecheck(reference, parentId, recheck) {
  const { text, question, options, expected, explanation } = recheck ?? {};
  if (typeof text !== 'string' || !text.isWellFormed() || text.trim() !== text || text.length > 200 ||
      /[\r\n]/u.test(text) || !japanese.test(text) || typeof question !== 'string' || !question.trim()) return null;
  const exercise = prepareBundledPractice({ ...reference, question: text + '\n\n' + question,
    options, expected, explanation });
  return exercise ? { ...exercise, parentId, passage: text, prompt: question.trim() } : null;
}

export function loadLibraryReadingPractice(file, grammar, registry) {
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const { version, exercises } = manifest ?? {};
  const match = findSourceFragment(registry, {
    sourceId: 'nihongoai-library-reading-practice', version, chapterId: 'reading', fragmentId: 'questions',
  });
  if (version !== 'library-reading-practice-v1' || !Array.isArray(exercises) || !exercises.length ||
      !allowsSourceAssessment(match, { bundled: true }) || match.edition.locator !== locator ||
      match.fragment.position.kind !== 'json-pointer' || match.fragment.position.pointer !== '/exercises' ||
      match.edition.sha256 !== assessmentContentHash(manifest) || match.fragment.sha256 !== assessmentContentHash(exercises)) {
    throw new Error('Понимание прочитанного. Требуется сверенный выпуск заданий.');
  }
  const seen = new Set();
  const ids = new Set();
  return exercises.map(({ noteId, range, question, options, expected, explanation, recheck, candidate } = {}) => {
    const reference = grammar.readingReferences.get(noteId);
    if (!reference || seen.has(noteId) || range?.start !== reference.range.start || range?.end !== reference.range.end) {
      throw new Error('Понимание прочитанного. Проверьте японский диапазон для задания ' + noteId + '.');
    }
    const exercise = prepareBundledPractice({ ...reference, question, options, expected, explanation });
    const followUp = exercise && recheck !== undefined && prepareReadingRecheck(reference, exercise.id, recheck);
    if (!exercise || ids.has(exercise.id) ||
        (recheck !== undefined && (!followUp || followUp.id === exercise.id || ids.has(followUp.id)))) {
      throw new Error('Понимание прочитанного. Проверьте вопрос и ответы задания ' + noteId + '.');
    }
    if (candidate !== undefined && !validReadingCandidate(candidate, followUp)) {
      throw new Error('Понимание прочитанного. Проверьте авторскую карточку задания ' + noteId + '.');
    }
    seen.add(noteId);
    ids.add(exercise.id);
    if (followUp) ids.add(followUp.id);
    if (candidate) exercise.candidate = { prompt: candidate.prompt, answer: candidate.answer };
    if (followUp) {
      if (candidate) followUp.candidate = exercise.candidate;
      exercise.followUp = followUp;
    }
    return exercise;
  });
}
