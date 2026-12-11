import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { loadRecoveryEditions } from '../lib/recovery-editions.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = resolve(import.meta.dirname, '..');
const knowledge = join(root, 'knowledge');
const course = loadCourse(join(root, 'public', 'course.json'));
const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));

test('Прежние банки неизменны, а текущий покрывает текстовые и голосовые темы карты', () => {
  const { current, editions, practice, assets } = loadRecoveryEditions(knowledge, coverage, registry);
  const original = editions.get('recovery-v1');
  const textBank = editions.get('recovery-v2');
  const heardBank = editions.get('recovery-v3');
  const voiceBank = editions.get('recovery-v4');
  assert.equal(original.questions.size, 56);
  assert.equal(textBank.questions.size, 146);
  assert.equal(heardBank.questions.size, 176);
  assert.equal(voiceBank.questions.size, 204);
  assert.equal(current.version, 'recovery-v5');
  assert.equal(current.questions.size, 248);
  assert.equal(assets.size, 45);
  for (const [id, question] of original.questions) assert.deepEqual(current.questions.get(id), question);
  for (const [id, question] of textBank.questions) assert.deepEqual(current.questions.get(id), question);
  for (const [id, question] of heardBank.questions) assert.deepEqual(current.questions.get(id), question);
  for (const [id, question] of voiceBank.questions) assert.deepEqual(current.questions.get(id), question);

  const pairs = new Map();
  for (const { topicId, skillId } of current.questions.values()) {
    const key = recoveryPracticeKey(topicId, skillId);
    pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }
  const expected = new Set([...current.topics.values()].flatMap(topic => topic.skillIds
    .map(skillId => recoveryPracticeKey(topic.id, skillId))));
  assert.equal(expected.size, 124);
  assert.deepEqual(new Set(pairs.keys()), expected);
  assert.deepEqual(new Set(practice.byTopicSkill.keys()), expected);
  for (const key of expected) {
    assert.equal(pairs.get(key), 2, key);
    if (key.endsWith(':listening')) {
      assert.ok(practice.byTopicSkill.get(key).exercise.audio);
    }
    if (key.endsWith(':speaking')) {
      assert.equal(practice.byTopicSkill.get(key).exercise.spoken, true);
    }
  }
});
