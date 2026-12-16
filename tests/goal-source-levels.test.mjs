import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { minnaCoursePositions, minnaSequence } from '../lib/minna-sequence.mjs';
import { buildGoalSourceReport, formatGoalSourceReport } from '../scripts/goal-source-report.mjs';

const root = resolve(import.meta.dirname, '..');
const content = loadLearningContent(root);
const mapping = JSON.parse(readFileSync(join(root, 'knowledge/goal-source-pilots.json'), 'utf8'));
const build = overrides => buildGoalSourceReport({ root, content, mapping, wordSources: [], ...overrides });
const coverageOf = (report, level) => report.levelCoverage.find(item => item.level === level);
const gapFor = (data, id) => data.openRequiredGaps.find(({ topicId }) => topicId === id)?.gaps;

test('Сводка использует текущую карту, подключённую практику и фактический файл источников', () => {
  const report = build();
  const linked = new Set(minnaCoursePositions().flatMap(({ topicIds }) => topicIds));
  const mapped = new Set(mapping.goals.map(({ topicId }) => topicId));
  assert.deepEqual(report.levelCoverage.map(({ level }) => level), ['N5', 'N4']);
  for (const data of report.levelCoverage) {
    const level = content.coverage.levels.find(({ id }) => id === data.level);
    const ids = [...new Set(level.topics.map(({ id }) => id))];
    assert.deepEqual(data.topicIds, ids);
    assert.deepEqual(data.sequencePracticeTopicIds, ids.filter(id => linked.has(id) && content.practices.has(id)));
    assert.deepEqual(data.sequenceWithoutPracticeTopicIds, ids.filter(id => linked.has(id) && !content.practices.has(id)));
    assert.deepEqual(data.outsideSequenceTopicIds, ids.filter(id => !linked.has(id)));
    assert.deepEqual(data.sourceMappedTopicIds, ids.filter(id => mapped.has(id)));
    assert.equal(data.requiredGoalCount, null);
    assert.deepEqual(data.acceptedFullCycleTopicIds, []);
  }
  const n5 = coverageOf(report, 'N5');
  for (const id of ['n5-kana-and-input', 'n5-daily-actions', 'meeting-plans']) {
    assert.ok(n5.outsideSequenceTopicIds.includes(id));
    assert.equal(gapFor(n5, id), undefined);
  }
  assert.ok(n5.sourceMappedTopicIds.includes('meeting-plans'));
  assert.ok(gapFor(n5, 'n5-nominal-identity').some(gap => gap.includes('Содержательная опора')));
  const n4 = coverageOf(report, 'N4');
  assert.ok(n4.sequencePracticeTopicIds.includes('n4-respectful-actions'));
  for (const id of ['n4-plain-forms-and-plans', 'n4-te-form-and-requests', 'n4-reasons-and-short-story']) {
    assert.ok(n4.outsideSequenceTopicIds.includes(id));
    assert.equal(gapFor(n4, id), undefined);
  }
  assert.ok(n4.sourceMappedTopicIds.includes('n4-te-form-and-requests'));
  assert.ok(gapFor(n4, 'n4-respectful-actions').some(gap => gap.includes('живой речи')));
  assert.ok(!gapFor(n4, 'n4-respectful-actions').some(gap => gap.includes('только письмо')));
  assert.ok(report.goals.find(({ id }) => id === 'n4-respectful-actions').gaps.some(gap => gap.includes('только письмо')));
});

test('Привязка 50 пересчитывает темы, а наличие банка и записи источника проверяется по отдельности', () => {
  const topicId = 'test-minna-50';
  const baseTopic = content.coverage.levels.find(({ id }) => id === 'N4').topics.find(
    ({ id }) => id === 'n4-respectful-actions');
  const topic = { ...baseTopic, id: topicId, lessonId: topicId, title: 'Синтетическая тема урока 50' };
  const coverage = { ...content.coverage, levels: content.coverage.levels.map(level => level.id === 'N4'
    ? { ...level, topics: [...level.topics, topic, topic] } : level) };
  const withTopic = { ...content, coverage };
  const baseline = minnaSequence.map(row => row.lesson === 50 ? { ...row, topicIds: [] } : row);
  const optional50 = build({ content: withTopic, sequence: baseline });
  assert.ok(optional50.unmappedMinnaPositions.some(({ lesson }) => lesson === 50));
  assert.ok(coverageOf(optional50, 'N4').outsideSequenceTopicIds.includes(topicId));
  assert.equal(gapFor(coverageOf(optional50, 'N4'), topicId), undefined);

  const sequence = baseline.map(row => row.lesson === 50
    ? { ...row, topicIds: [topicId, topicId, 'n4-respectful-actions', 'n4-plain-forms-and-plans'] } : row);
  const withoutPractice = build({ content: withTopic, sequence });
  const n4 = coverageOf(withoutPractice, 'N4');
  assert.ok(!withoutPractice.unmappedMinnaPositions.some(({ lesson }) => lesson === 50));
  assert.equal(n4.topicIds.filter(id => id === topicId).length, 1);
  assert.deepEqual(n4.sequenceWithoutPracticeTopicIds.filter(id => id === topicId), [topicId]);
  assert.deepEqual(n4.sequencePracticeTopicIds, coverageOf(optional50, 'N4').sequencePracticeTopicIds);
  assert.ok(!n4.outsideSequenceTopicIds.includes(topicId));
  assert.ok(n4.outsideSequenceTopicIds.includes('n4-plain-forms-and-plans'));
  assert.equal(n4.sourceMappedTopicIds.includes(topicId), false);
  assert.match(gapFor(n4, topicId).join(' '), /банк практики.*файле источников/u);

  const practices = new Map(content.practices).set(topicId, { topicId });
  const bankOnly = build({ content: { ...withTopic, practices }, sequence });
  const withBank = coverageOf(bankOnly, 'N4');
  assert.ok(withBank.sequencePracticeTopicIds.includes(topicId));
  assert.ok(!withBank.sequenceWithoutPracticeTopicIds.includes(topicId));
  assert.deepEqual(gapFor(withBank, topicId), ['В файле источников отсутствует сопоставление для цели последовательности.']);

  const goal = { topicId, scope: 'minna', objective: 'Синтетическая цель', minna: [] };
  const withMapping = coverageOf(build({ content: { ...withTopic, practices }, sequence,
    mapping: { ...mapping, goals: [...mapping.goals, goal] } }), 'N4');
  assert.ok(withMapping.sourceMappedTopicIds.includes(topicId));
  assert.ok(gapFor(withMapping, topicId).some(gap => gap.includes('Содержательная опора')));
  assert.ok(gapFor(withMapping, topicId).every(gap => !gap.includes('отсутствует сопоставление')));
  assert.deepEqual(withMapping.acceptedFullCycleTopicIds, []);
  assert.equal(withMapping.requiredGoalCount, null);
});

test('Сводка Markdown показывает идентификаторы, незакрытые проверки и неизвестный итог', () => {
  const report = build();
  const [summary] = formatGoalSourceReport(report).split('## Последовательность Minna no Nihongo');
  assert.match(summary, /## Сводка покрытия F5-02e/u);
  for (const data of report.levelCoverage) {
    assert.ok(summary.includes('| ' + [data.level, data.topicIds.length, data.sequencePracticeTopicIds.length,
      data.sequenceWithoutPracticeTopicIds.length, data.outsideSequenceTopicIds.length,
      data.sourceMappedTopicIds.length, 0, 'Неизвестно.'].join(' | ') + ' |'));
    assert.ok(data.topicIds.every(id => summary.includes('`' + id + '`')));
  }
  assert.match(summary, /Вне последовательности Minna — .*n5-kana-and-input/u);
  assert.match(summary, /Сопоставление в файле источников — .*n4-te-form-and-requests/u);
  assert.match(summary, /Открытые обязательные пробелы по целям первого ввода Minna/u);
  assert.doesNotMatch(summary, /Отложенный перенос в этом маршруте охватывает только письмо/u);
  for (const { volume, edition, lesson } of report.unmappedMinnaPositions) {
    assert.ok(summary.includes(volume + '/' + edition + ' ' + lesson));
  }
});
