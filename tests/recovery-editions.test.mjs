import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { loadRecoveryEditions } from '../lib/recovery-editions.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { supportingRecoveryPractice, verifyRecoveryPrerequisites } from '../lib/recovery-prerequisites.mjs';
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

test('Для межнавыковых связей зарегистрированы доступные блоки, а непокрытая кана отображается без ссылки', () => {
  const { current, practice, prerequisites } = loadRecoveryEditions(knowledge, coverage, registry);
  const raw = JSON.parse(readFileSync(join(knowledge, 'recovery-prerequisites.json'), 'utf8'));
  const missing = new Set();
  for (const topic of current.topics.values()) {
    for (const prerequisiteId of topic.prerequisites) {
      const prerequisite = current.topics.get(prerequisiteId);
      for (const skillId of topic.skillIds) {
        if (!prerequisite.skillIds.includes(skillId)) missing.add(`${topic.id}:${skillId}:${prerequisiteId}`);
      }
    }
  }
  assert.equal(missing.size, 32);
  assert.ok(missing.delete('n1-abstract-vocabulary-and-style:kana:n1-argument-and-subtext'));
  assert.deepEqual(new Set(prerequisites.keys()), missing);
  assert.equal(prerequisites.size, 31);
  for (const item of prerequisites.values()) {
    assert.equal(item.practiceBlockId, practice.byTopicSkill.get(recoveryPracticeKey(item.topicId, item.skillId)).id);
  }
  const first = raw.bridges[0];
  for (const invalid of [[first, first], [{ ...first, prerequisiteSkillId: first.skillId }],
    [{ ...first, prerequisiteId: first.topicId }], [{ ...first, explanation: '' }]]) {
    assert.throws(() => verifyRecoveryPrerequisites({ ...raw, bridges: invalid }, current.topics, practice.byTopicSkill),
      /Некорректная дополнительная предпосылка/u);
  }
});

test('Межнавыковая практика дополняет пробел и учитывает только независимые ответы другого навыка', () => {
  const { current, prerequisites } = loadRecoveryEditions(knowledge, coverage, registry);
  const result = { skillId: 'listening', recommendedBlocks: [
    { topicId: 'n4-permission-and-prohibition', reason: 'gap' },
  ] };
  const saved = structuredClone(result);
  const practice = evidence => supportingRecoveryPractice(result, current.topics, prerequisites,
    id => id === 'grammar' ? evidence : []);
  const target = item => item.practiceBlockId === 'practice-n4-te-request';
  const answers = [...current.questions.values()].filter(item => item.topicId === 'n4-te-form-and-requests' &&
    item.skillId === 'grammar').map(item => ({ exerciseId: item.id, topicId: item.topicId, status: 'correct' }));
  assert.equal(answers.length, 2);
  assert.ok(practice([]).some(target));
  assert.ok(practice([answers[0], { ...answers[1], practice: true }]).some(target));
  assert.ok(!practice(answers).some(target));
  assert.ok(practice([...answers, { ...answers[0], status: 'incorrect' }]).some(target));
  assert.deepEqual(result, saved);
  const kana = { skillId: 'kana', recommendedBlocks: [{ topicId: 'n1-abstract-vocabulary-and-style', reason: 'gap' }] };
  assert.deepEqual(supportingRecoveryPractice(kana, current.topics, prerequisites, () => []), []);
});
