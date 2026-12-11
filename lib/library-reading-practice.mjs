import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { prepareBundledPractice } from './knowledge-store.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const locator = 'knowledge/library-reading-practice.json';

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
  return exercises.map(({ noteId, range, question, options, expected, explanation } = {}) => {
    const reference = grammar.readingReferences.get(noteId);
    if (!reference || seen.has(noteId) || range?.start !== reference.range.start || range?.end !== reference.range.end) {
      throw new Error('Понимание прочитанного. Проверьте японский диапазон для задания ' + noteId + '.');
    }
    const exercise = prepareBundledPractice({ ...reference, question, options, expected, explanation });
    if (!exercise) throw new Error('Понимание прочитанного. Проверьте вопрос и ответы задания ' + noteId + '.');
    seen.add(noteId);
    return exercise;
  });
}
