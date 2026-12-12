import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { courseTopicPosition, minnaSequence, orderCourseTopics } from '../lib/minna-sequence.mjs';

const coverage = JSON.parse(readFileSync(new URL('../knowledge/coverage.json', import.meta.url), 'utf8'));
const topics = new Map(coverage.topics.map(topic => [topic.id, topic]));

test('Minna 初級 2-го издания сохраняет глобальные номера 1–50 и границу томов', () => {
  assert.equal(minnaSequence.length, 50);
  assert.deepEqual(minnaSequence.map(entry => entry.lesson), Array.from({ length: 50 }, (_, index) => index + 1));
  assert.deepEqual(minnaSequence.map(entry => entry.volume), [...Array(25).fill('I'), ...Array(25).fill('II')]);
  assert.ok(minnaSequence.every(entry => entry.edition === 2));
  assert.equal(new Set(minnaSequence.map(entry => entry.title)).size, 50);

  for (const entry of minnaSequence) {
    assert.deepEqual(Object.keys(entry).sort(), ['edition', 'lesson', 'title', 'topicIds', 'volume']);
    assert.equal(entry.title, entry.title.trim());
    assert.match(entry.title, /\p{Script=Cyrillic}/u);
    assert.ok(Array.isArray(entry.topicIds));
    assert.equal(new Set(entry.topicIds).size, entry.topicIds.length);
    for (const id of entry.topicIds) {
      assert.ok(topics.has(id), 'Неизвестная тема для урока ' + entry.lesson + ' — ' + id);
    }
  }
});

test('тематические связи продолжаются после 12-го урока и используют цели разных уровней', () => {
  const links = lesson => minnaSequence.find(entry => entry.lesson === lesson).topicIds;
  assert.deepEqual(links(1), ['n5-nominal-identity']);
  assert.deepEqual(links(12), ['n5-past-descriptions-and-comparison']);
  assert.deepEqual(links(13), ['n5-wishes-and-purpose']);
  assert.deepEqual(links(14), ['n4-te-form-and-requests']);
  assert.deepEqual(links(15), ['n4-permission-and-prohibition']);
  assert.deepEqual(links(17), ['n4-te-form-and-requests', 'n4-permission-and-prohibition']);
  assert.deepEqual(links(21), ['n3-reported-speech']);
  assert.deepEqual(links(25), ['n3-conditions-and-assumptions']);
  assert.deepEqual(links(26), ['n3-study-and-work-registers']);
  assert.deepEqual(links(31), ['n4-plain-forms-and-plans']);
  assert.deepEqual(links(33), ['n3-reported-speech']);
  assert.deepEqual(links(39), ['n4-reasons-and-short-story']);
  assert.deepEqual(links(40), ['n3-reported-speech']);
  assert.deepEqual(links(47), ['n3-reported-speech']);
  assert.deepEqual(links(50), []);

  const availableLevels = new Set(minnaSequence.flatMap(entry => entry.topicIds.map(id => topics.get(id).level)));
  assert.deepEqual(availableLevels, new Set(['N5', 'N4', 'N3']));
  assert.ok(minnaSequence.some(entry => entry.volume === 'II' && entry.topicIds.length > 0));
});

test('поздние ссылки ведут к действующим учебным пробам и практике', () => {
  const anchors = [
    [21, 'recovery-practice-basics.json', 'practice-n3-write-reported-speech'],
    [26, 'recovery-expansion-n3-n1.json', 'recovery-expansion-n3-polite-explanation-request'],
    [31, 'recovery-n4-plans-contrast.json', 'recovery-n4-plans-contrast-write-email'],
    [35, 'recovery-n3-conditions-writing.json', 'recovery-n3-write-condition-measure-door'],
    [39, 'recovery-expansion-n5-n4.json', 'practice-exp-n4-reason-after-noun'],
    [40, 'recovery-recheck-n3-condition-speech.json', 'recovery-n3-recheck-speech-question-key'],
    [45, 'recovery-n3-conditions-writing.json', 'recovery-n3-write-condition-elevator-breakdown'],
    [47, 'recovery-recheck-n3-condition-speech.json', 'recovery-n3-recheck-speech-staff-report'],
  ];
  for (const [lesson, catalogName, id] of anchors) {
    const catalog = JSON.parse(readFileSync(new URL('../knowledge/' + catalogName, import.meta.url), 'utf8'));
    const record = [...(catalog.questions ?? []), ...(catalog.blocks ?? [])].find(item => item.id === id);
    assert.ok(record, 'Проба или блок отсутствует — ' + id);
    assert.ok(minnaSequence[lesson - 1].topicIds.includes(record.topicId), 'Потеряна связь с уроком ' + lesson);
  }
});

test('старые темы сохраняют ID и различают техническую основу, применения и открытые позиции', () => {
  const expected = new Map([
    ['introductions', { lesson: 1, kind: 'application' }],
    ['cafe-order', null],
    ['meeting-plans', { lesson: 6, kind: 'application' }],
    ['n5-kana-and-input', { lesson: 0, kind: 'foundation' }],
    ['n5-daily-actions', { lesson: 6, kind: 'application' }],
    ['n5-movement-and-existence', null],
    ['n5-menus-and-schedules', { lesson: 4, kind: 'application' }],
    ['n5-message-and-dialogue', null],
  ]);
  for (const [id, position] of expected) {
    assert.ok(topics.has(id), 'Потерян прежний ID ' + id);
    assert.deepEqual(courseTopicPosition(id), position, id);
    assert.ok(!minnaSequence.some(entry => entry.topicIds.includes(id)), id);
  }
  assert.equal(courseTopicPosition('unknown-topic'), null);
});

test('у прямой цели сохраняется самый ранний из сверенных уроков', () => {
  for (const { topicIds } of minnaSequence) {
    for (const id of topicIds) {
      const firstLesson = minnaSequence.find(entry => entry.topicIds.includes(id)).lesson;
      assert.deepEqual(courseTopicPosition(id), { lesson: firstLesson, kind: 'goal' }, id);
    }
  }
  const position = courseTopicPosition('n4-plain-forms-and-plans');
  position.lesson = 50;
  assert.deepEqual(courseTopicPosition('n4-plain-forms-and-plans'), { lesson: 20, kind: 'goal' });
});

test('порядок сохраняет техническую основу, ввод перед применением и очередность тем без позиции', () => {
  const original = [
    'n5-message-and-dialogue', 'introductions', 'meeting-plans', 'n5-nominal-identity',
    'cafe-order', 'n5-kana-and-input', 'n5-actions-and-invitations', 'n5-menus-and-schedules',
    'n5-movement-and-existence', 'n5-daily-actions', 'n5-time-and-polite-verbs',
  ].map(id => topics.get(id));
  const expected = [
    'n5-kana-and-input', 'n5-nominal-identity', 'introductions', 'n5-time-and-polite-verbs',
    'n5-menus-and-schedules', 'n5-actions-and-invitations', 'meeting-plans', 'n5-daily-actions',
    'n5-message-and-dialogue', 'cafe-order', 'n5-movement-and-existence',
  ];
  const snapshot = [...original];
  const ordered = orderCourseTopics(original.values());
  assert.deepEqual(ordered.map(topic => topic.id), expected);
  assert.deepEqual(original, snapshot);
  for (const topic of ordered) assert.equal(topic, topics.get(topic.id));
});
