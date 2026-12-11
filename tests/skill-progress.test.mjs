import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { loadCourse } from '../lib/course.mjs';
import { buildSkillProgress } from '../lib/skill-progress.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = resolve(import.meta.dirname, '..');
const course = loadCourse(resolve(root, 'public/course.json'));
const registry = loadSourceRegistry(resolve(root, 'knowledge/sources.json'));
const coverage = loadCourseCoverage(resolve(root, 'knowledge/coverage.json'), course, verifyCourseAssessment(course, registry));
const initialState = { attempted: [], solved: [], pending: [], diagnostics: {} };
const findSkill = ({ levels }, levelId, skillId) => levels
  .find(item => item.id === levelId).skills.find(item => item.id === skillId);

test('Охват включает доступные задания и темы без заданий со всеми уровнями карты', () => {
  const result = buildSkillProgress(coverage, initialState);
  assert.deepEqual(result.levels.map(({ id }) => id), ['N5', 'N4', 'N3', 'N2', 'N1']);
  assert.deepEqual(findSkill(result, 'N5', 'grammar'), {
    id: 'grammar', title: 'Грамматика', topics: 18, coveredTopics: 3,
    available: 12, attempted: 0, correct: 0, needsReview: 0, assisted: 0,
  });
  assert.deepEqual(findSkill(result, 'N5', 'kanji'), {
    id: 'kanji', title: 'Кандзи', topics: 5, coveredTopics: 0,
    available: 0, attempted: 0, correct: 0, needsReview: 0, assisted: 0,
  });
  assert.equal(findSkill(result, 'N3', 'kana'), undefined);
});

test('Результаты учитывают верные решения, открытые ошибки и исправленную диагностику', () => {
  const result = buildSkillProgress(coverage, {
    attempted: ['introductions-affirmative', 'meeting-plans-time', 'unmapped'],
    solved: ['introductions-affirmative', 'meeting-plans-time'],
    pending: ['diagnostic-introductions', 'meeting-plans-time', 'unmapped'],
    diagnostics: { 'diagnostic-introductions': false, 'diagnostic-cafe-order': false, 'diagnostic-meeting-plans': true },
  });
  assert.deepEqual(findSkill(result, 'N5', 'grammar'), {
    id: 'grammar', title: 'Грамматика', topics: 18, coveredTopics: 3,
    available: 12, attempted: 5, correct: 4, needsReview: 2, assisted: 0,
  });
  assert.equal(findSkill(result, 'N5', 'vocabulary').correct, 1);
});

test('Дополнительные задания учитываются только по существующей связи, по одному разу на навык и уровень', () => {
  const supplements = [
    { topicId: 'meeting-plans', skillId: 'kanji', exerciseId: 'meeting-context', status: 'correct' },
    { topicId: 'meeting-plans', skillId: 'kanji', exerciseId: 'meeting-context', status: 'correct' },
    { topicId: 'n5-menus-and-schedules', skillId: 'kanji', exerciseId: 'meeting-context', status: 'correct' },
    { topicId: 'n5-movement-and-existence', skillId: 'kanji', exerciseId: 'movement-context', status: 'assisted' },
    { topicId: 'meeting-plans', skillId: 'kanji', exerciseId: 'library-context', status: 'review' },
    { topicId: 'meeting-plans', skillId: 'kanji', exerciseId: 'station-context', status: 'incorrect' },
    { topicId: 'meeting-plans', skillId: 'kanji', exerciseId: 'time-context', status: 'unseen' },
    { topicId: 'n5-daily-actions', skillId: 'kanji', exerciseId: 'unmapped-context', status: 'correct' },
    { topicId: 'missing-topic', skillId: 'kanji', exerciseId: 'missing-context', status: 'correct' },
    { topicId: 'meeting-plans', skillId: 'kanji', exerciseId: 'invalid-context', status: 'unverified' },
    { topicId: 'meeting-plans', skillId: 'reading', exerciseId: 'meeting-context', status: 'correct' },
    { topicId: 'n4-permission-and-prohibition', skillId: 'kanji', exerciseId: 'meeting-context', status: 'correct' },
  ];
  const result = buildSkillProgress(coverage, initialState, supplements);
  assert.deepEqual(findSkill(result, 'N5', 'kanji'), {
    id: 'kanji', title: 'Кандзи', topics: 5, coveredTopics: 3,
    available: 5, attempted: 4, correct: 1, needsReview: 2, assisted: 1,
  });
  assert.equal(findSkill(result, 'N5', 'reading').correct, 1);
  assert.equal(findSkill(result, 'N4', 'kanji').correct, 1);
});
