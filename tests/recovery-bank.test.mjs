import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { grade, loadCourse } from '../lib/course.mjs';
import { loadRecoveryBank, verifyRecoveryBank } from '../lib/recovery-bank.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = resolve(import.meta.dirname, '..');
const filename = resolve(root, 'knowledge/recovery.json');
const course = loadCourse(resolve(root, 'public/course.json'));
const registry = () => loadSourceRegistry(resolve(root, 'knowledge/sources.json'));
const coverage = loadCourseCoverage(resolve(root, 'knowledge/coverage.json'), course, verifyCourseAssessment(course, registry()));
const content = () => JSON.parse(readFileSync(filename, 'utf8'));

test('Банк содержит отдельные пробы по каждому уровню и использует проверенные связи карты', () => {
  const { version, questions, topics } = loadRecoveryBank(filename, coverage, registry());
  assert.equal(version, 'recovery-v1');
  assert.equal(questions.size, 56);
  for (const { id, topics: levelTopics } of coverage.levels) {
    const levelQuestions = [...questions.values()].filter(question => question.level === id);
    const expectedSkills = ['grammar', 'vocabulary', 'reading', 'kanji', 'writing'];
    if (levelTopics.some(topic => topic.skills.some(skill => skill.id === 'kana'))) expectedSkills.push('kana');
    assert.deepEqual(new Set(levelQuestions.map(question => question.skillId)), new Set(expectedSkills));
    for (const skillId of expectedSkills) {
      assert.equal(levelQuestions.filter(question => question.skillId === skillId).length, 2, `${id} ${skillId}`);
    }
    assert.ok(levelQuestions.filter(question => question.skillId === 'writing').every(question => question.kind === 'input'));
    for (const topic of levelTopics) {
      assert.deepEqual(topics.get(topic.id), {
        id: topic.id, title: topic.title, level: id, lessonId: topic.lessonId,
        prerequisites: topic.prerequisites.map(item => item.id), skillIds: topic.skills.map(item => item.id),
      });
    }
  }
  for (const [index, question] of [...questions.values()].entries()) {
    assert.ok(topics.get(question.topicId).skillIds.includes(question.skillId));
    assert.ok(!['listening', 'speaking'].includes(question.skillId));
    assert.equal(question.source.chapterId, question.level.toLowerCase());
    assert.equal(question.source.position.pointer, `/questions/${index}`);
    assert.ok(question.answers.every(answer => grade(question, answer)));
    if (question.kind === 'choice') {
      assert.ok(question.options.filter(option => !question.answers.includes(option)).every(option => !grade(question, option)));
    }
  }
});

test('Контролируемый письменный ввод принимает предусмотренные варианты записи', () => {
  const { questions } = loadRecoveryBank(filename, coverage, registry());
  const wait = questions.get('recovery-n4-please-wait');
  assert.equal(grade(wait, 'まって'), true);
  assert.equal(grade(wait, '待って'), true);
  assert.equal(grade(wait, '待つ'), false);
  const report = questions.get('recovery-n1-limit-conclusion');
  assert.equal(grade(report, '断定出来ない'), true);
  assert.equal(grade(report, '断定できる'), false);
  assert.equal(report.source.position.pointer, '/questions/44');
  const materials = questions.get('recovery-n3-humble-check-materials');
  assert.equal(grade(materials, '拝見いたします'), true);
  assert.equal(grade(materials, 'ご覧になります'), false);
});

test('Банк отклоняет повтор вопроса и тему без соответствующего навыка', () => {
  const duplicate = content();
  duplicate.questions.unshift({ ...duplicate.questions[0] });
  assert.throws(() => verifyRecoveryBank(duplicate, coverage, registry()), /повторный идентификатор/u);

  const repeatedScreen = content();
  repeatedScreen.questions.push({ ...repeatedScreen.questions[0], id: 'recovery-n5-repeated' });
  assert.throws(() => verifyRecoveryBank(repeatedScreen, coverage, registry()), /повторное условие/iu);

  const invalidMapping = content();
  invalidMapping.questions[0].skillId = 'kanji';
  assert.throws(() => verifyRecoveryBank(invalidMapping, coverage, registry()), /связь с темой/iu);

  const audio = content();
  Object.assign(audio.questions[0], { topicId: 'n4-permission-and-prohibition', skillId: 'listening' });
  assert.throws(() => verifyRecoveryBank(audio, coverage, registry()), /текстовым навыком/u);
});

test('Сверка происхождения отклоняет изменённый текст, подмену позиции и отсутствие допуска', () => {
  const changed = content();
  changed.questions[0].explanation += ' Правка.';
  assert.throws(() => verifyRecoveryBank(changed, coverage, registry()), /зарегистрированным фрагментом/u);

  const moved = content();
  moved.questions.reverse();
  assert.throws(() => verifyRecoveryBank(moved, coverage, registry()), /зарегистрированным фрагментом/u);

  const restricted = registry();
  restricted.sources.find(source => source.id === 'nihongoai-recovery').editions[0].rights.redistribution = false;
  assert.throws(() => loadRecoveryBank(filename, coverage, restricted), /отсутствует допуск/u);
});
