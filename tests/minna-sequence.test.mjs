import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { hasRecoveryWorkBeforePreparation } from '../lib/course-preparation.mjs';
import { courseTopicPosition, minnaCoursePositions, minnaSequence, orderCourseTopics } from '../lib/minna-sequence.mjs';
import { selectCourseContinuation } from '../lib/recovery-next-step.mjs';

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
  assert.deepEqual(links(14), ['n4-requests-help-and-actions']);
  assert.deepEqual(links(15), ['n4-permission-and-state']);
  assert.deepEqual(links(16), ['n4-sequences-and-descriptions']);
  assert.deepEqual(links(17), ['n4-negative-requests-and-obligations']);
  assert.deepEqual(links(18), ['n4-abilities-and-hobbies']);
  assert.deepEqual(links(19), ['n4-experience-and-changes']);
  assert.deepEqual(links(20), ['n4-plain-conversation', 'n4-plain-forms-and-plans']);
  assert.deepEqual(links(21), ['n4-opinions-and-quotes', 'n3-reported-speech']);
  assert.deepEqual(links(22), ['n4-noun-modifiers']);
  assert.deepEqual(links(23), ['n4-time-and-results']);
  assert.deepEqual(links(24), ['n4-favors-and-gifts']);
  assert.deepEqual(links(25), ['n4-conditional-plans', 'n3-conditions-and-assumptions']);
  assert.deepEqual(links(26), ['n4-explanations-and-help', 'n3-study-and-work-registers']);
  assert.deepEqual(links(27), ['n4-potential-and-perception']);
  assert.deepEqual(links(28), ['n4-habits-and-reasons']);
  assert.deepEqual(links(29), ['n4-resulting-states-and-mishaps']);
  assert.deepEqual(links(30), ['n4-preparations-and-arrangements']);
  assert.deepEqual(links(31), ['n4-intentions-and-schedules', 'n4-plain-forms-and-plans']);
  assert.deepEqual(links(32), ['n4-advice-and-probability']);
  assert.deepEqual(links(33), ['n4-signs-and-messages', 'n3-reported-speech']);
  assert.deepEqual(links(34), ['n4-instructions-and-order']);
  assert.deepEqual(links(35), ['n4-conditions-and-advice', 'n3-conditions-and-assumptions']);
  assert.deepEqual(links(36), ['n4-goals-and-efforts']);
  assert.deepEqual(links(37), ['n4-passive-events']);
  assert.deepEqual(links(38), ['n4-actions-as-topics']);
  assert.deepEqual(links(39), ['n4-causes-and-reactions', 'n4-reasons-and-short-story']);
  assert.deepEqual(links(40), ['n4-indirect-questions-and-trials', 'n3-reported-speech']);
  assert.deepEqual(links(41), ['n4-polite-gifts-and-help']);
  assert.deepEqual(links(42), ['n4-purpose-and-use']);
  assert.deepEqual(links(43), ['n4-appearances-and-returns']);
  assert.deepEqual(links(44), ['n4-excess-ease-and-change']);
  assert.deepEqual(links(45), ['n4-contingencies-and-setbacks', 'n3-conditions-and-assumptions']);
  assert.deepEqual(links(46), ['n4-stages-and-expectations']);
  assert.deepEqual(links(47), ['n4-reports-and-clues', 'n3-reported-speech']);
  assert.deepEqual(links(48), ['n4-instructions-and-permission']);
  assert.deepEqual(links(49), ['n4-respectful-actions']);
  assert.deepEqual(links(50), ['n4-humble-messages']);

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
    ['n4-te-form-and-requests', null],
    ['n4-permission-and-prohibition', null],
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

test('первая сверенная позиция сохраняется и для учебных целей, и для ручных ссылок', () => {
  const references = new Map([
    ['n4-plain-forms-and-plans', 20], ['n3-reported-speech', 21],
    ['n3-conditions-and-assumptions', 25], ['n3-study-and-work-registers', 26], ['n4-reasons-and-short-story', 39],
  ]);
  for (const [id, lesson] of references) {
    assert.ok(topics.has(id), id);
    assert.deepEqual(courseTopicPosition(id), { lesson, kind: 'reference' });
  }
  for (const { topicIds } of minnaSequence) {
    for (const id of topicIds) {
      const firstLesson = minnaSequence.find(entry => entry.topicIds.includes(id)).lesson;
      assert.deepEqual(courseTopicPosition(id), { lesson: firstLesson, kind: references.has(id) ? 'reference' : 'goal' }, id);
    }
  }
  const position = courseTopicPosition('n4-plain-conversation');
  position.lesson = 50;
  assert.deepEqual(courseTopicPosition('n4-plain-conversation'), { lesson: 20, kind: 'goal' });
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

test('обязательные позиции сохраняют пробелы и не засчитывают позднюю ссылку по ранней цели', () => {
  const positions = minnaCoursePositions();
  assert.deepEqual(positions.map(({ volume, lesson }) => [volume, lesson]),
    minnaSequence.map(({ volume, lesson }) => [volume, lesson]));
  const goalsOf17 = positions.find(position => position.lesson === 17).topicIds;
  assert.ok(!goalsOf17.includes('n4-requests-help-and-actions') && !goalsOf17.includes('n4-permission-and-state'));
  const firstInSecondVolume = positions.find(position => position.volume === 'II');
  assert.equal(firstInSecondVolume.lesson, 26);
  assert.deepEqual(firstInSecondVolume.topicIds, ['n4-explanations-and-help']);
  assert.deepEqual(positions.at(-1).topicIds, ['n4-humble-messages']);
});

test('цель I/2 13 удерживает автоход до своего результата, затем действует явный рубеж I/2 14', () => {
  const wishes = 'n5-wishes-and-purpose';
  const firstN4 = 'n4-requests-help-and-actions';
  const following = 'n4-permission-and-state';
  const rows = minnaSequence.filter(({ lesson }) => lesson >= 13 && lesson <= 15)
    .map(position => position.lesson === 13 ? { ...position, topicIds: [wishes] } : position);
  const positions = minnaCoursePositions(rows);
  // Deliberately reverse the map and give the I/2 13 fixture an unrelated JLPT level.
  const catalog = new Map([following, firstN4, wishes].map(id =>
    [id, { id, title: id, level: id === wishes ? 'N3' : 'N4' }]));
  const blocks = new Map([...catalog.keys()].map(id => [id, { id, skillId: 'writing', title: id }]));
  const evidence = new Map([[firstN4, { status: 'correct' }], [wishes, { status: 'review' }]]);
  const probe = { kind: 'recovery-check', action: 'start', purpose: 'n4-entry' };
  let gate = probe;
  let gateCalls = 0;
  const run = () => selectCourseContinuation({ topics: catalog, positions, blocks,
    getRoute: topic => ({ steps: [{ id: topic.id }] }),
    passed: block => evidence.get(block.id)?.status === 'correct', latest: block => evidence.get(block.id),
    getN4EntryCheck: () => { gateCalls++; return gate; },
  });
  assert.equal(run().blockId, wishes);
  assert.match(run().reason, /ожидает разбора/u);
  assert.equal(gateCalls, 0);

  const saved = blocks.get(wishes);
  blocks.delete(wishes);
  assert.deepEqual(run().minna, { edition: 2, volume: 'I', lesson: 13, title: rows[0].title });
  assert.equal(run().kind, 'course-gap');
  assert.equal(gateCalls, 0);
  blocks.set(wishes, saved);
  evidence.set(wishes, { status: 'correct' });

  // Old activity may cover the topic blocks, but the explicit check remains due.
  assert.equal(run(), probe);
  assert.equal(gateCalls, 1);
  gate = { kind: 'entry-check-confirmed' };
  assert.equal(run().blockId, following);
  evidence.delete(firstN4);
  const entered = run();
  assert.equal(entered.blockId, firstN4);
  assert.equal(entered.purpose, 'n4-entry');
});

test('Отложенное медиа сохраняет входной барьер 14, пустую позицию и отсутствие актуальной версии блока', () => {
  const wishes = 'n5-wishes-and-purpose';
  const firstN4 = 'n4-requests-help-and-actions';
  const following = 'n4-permission-and-state';
  const positions = minnaCoursePositions(minnaSequence.filter(({ lesson }) => lesson >= 13 && lesson <= 15));
  const catalog = new Map([[wishes, 'N5'], [firstN4, 'N4'], [following, 'N4']]
    .map(([id, level]) => [id, { id, title: id, level }]));
  const createBlock = (topicId, skillId) => ({ id: topicId + '-' + skillId, version: 'v2', skillId, title: skillId });
  const hearing = createBlock(wishes, 'listening');
  const blocks = new Map([...catalog.keys()].map(id => createBlock(id, 'grammar')).concat(hearing)
    .map(block => [block.id, block]));
  const key = ({ id, version }) => id + '/' + version;
  const grammar = topicId => blocks.get(topicId + '-grammar');
  const attempts = new Map([
    [key(grammar(wishes)), { status: 'correct' }],
    [key(grammar(firstN4)), { status: 'incorrect' }],
    [key(grammar(following)), { status: 'incorrect' }],
  ]);
  const written = new Map([...catalog.keys()].map(id => [id, [{ ...grammar(id) }]]));
  const check = { kind: 'recovery-check', action: 'start', purpose: 'n4-entry' };
  let gate = check;
  const run = (rows = positions) => selectCourseContinuation({
    topics: catalog, positions: rows, blocks,
    getRoute: topic => ({
      written: written.get(topic.id),
      steps: topic.id === wishes ? [...written.get(topic.id), hearing] : written.get(topic.id),
    }),
    passed: block => attempts.get(key(block))?.status === 'correct',
    latest: block => attempts.get(key(block)),
    getN4EntryCheck: () => gate,
  });

  assert.equal(run().blockId, hearing.id);
  attempts.set(key(hearing), { status: 'correct' });
  assert.equal(run(), check);
  attempts.delete(key(hearing));
  gate = { kind: 'entry-check-confirmed' };
  const entry = run();
  assert.equal(entry.blockId, grammar(firstN4).id);
  assert.equal(entry.purpose, 'n4-entry');

  const empty = positions.map(position => position.lesson === 14 ? { ...position, topicIds: [] } : position);
  assert.equal(run(empty).blockId, hearing.id);
  attempts.set(key(hearing), { status: 'correct' });
  assert.equal(run(empty).minna.lesson, 14);
  attempts.delete(key(hearing));

  const actual = grammar(firstN4);
  blocks.set(actual.id, { ...actual, version: 'v1' });
  assert.equal(run().blockId, hearing.id);
  attempts.set(key(hearing), { status: 'correct' });
  assert.equal(run().kind, 'course-gap');
  assert.equal(run().minna.lesson, 14);
});

test('Маршрут 19–50 проходит отдельные цели, отсутствие последнего урока оставляет пробел II/2 50', () => {
  const lessons = [
    'n4-experience-and-changes', 'n4-plain-conversation', 'n4-opinions-and-quotes', 'n4-noun-modifiers',
    'n4-time-and-results', 'n4-favors-and-gifts', 'n4-conditional-plans',
    'n4-explanations-and-help', 'n4-potential-and-perception', 'n4-habits-and-reasons',
    'n4-resulting-states-and-mishaps', 'n4-preparations-and-arrangements', 'n4-intentions-and-schedules',
    'n4-advice-and-probability', 'n4-signs-and-messages', 'n4-instructions-and-order',
    'n4-conditions-and-advice', 'n4-goals-and-efforts', 'n4-passive-events',
    'n4-actions-as-topics', 'n4-causes-and-reactions', 'n4-indirect-questions-and-trials',
    'n4-polite-gifts-and-help', 'n4-purpose-and-use', 'n4-appearances-and-returns',
    'n4-excess-ease-and-change', 'n4-contingencies-and-setbacks', 'n4-stages-and-expectations',
    'n4-reports-and-clues', 'n4-instructions-and-permission', 'n4-respectful-actions',
    'n4-humble-messages',
  ];
  const manual = ['n4-plain-forms-and-plans', 'n3-reported-speech', 'n3-study-and-work-registers',
    'n3-conditions-and-assumptions', 'n4-reasons-and-short-story'];
  const allPositions = minnaCoursePositions();
  const positions = allPositions.slice(18);
  assert.deepEqual(positions.map(({ topicIds }) => topicIds), lessons.map(id => [id]));
  assert.ok(allPositions.every(row => manual.every(id => !row.topicIds.includes(id))));
  const catalog = new Map([...manual, ...lessons].map(id =>
    [id, { id, title: id, level: id.startsWith('n3-') ? 'N3' : 'N4' }]));
  const blocks = new Map([...catalog.keys()].map(id => [id, { id, skillId: 'grammar', title: id }]));
  const evidence = new Map(manual.map((id, index) => [id, { status: index % 2 ? 'incorrect' : 'correct' }]));
  const getRoute = topic => ({ written: [blocks.get(topic.id)], steps: [blocks.get(topic.id)] });
  const select = {
    topics: catalog, blocks, getRoute,
    passed: block => evidence.get(block.id)?.status === 'correct', latest: block => evidence.get(block.id),
  };
  for (const topicId of lessons) {
    const position = minnaSequence.find(entry => entry.topicIds[0] === topicId);
    if (position.topicIds.length > 1 || position.lesson >= 38) {
      const { edition, volume, lesson, title } = position;
      // Прежняя ручная практика не заменяет материал на этой позиции.
      const missing = selectCourseContinuation({ ...select, positions,
        passed: block => position.topicIds.slice(1).includes(block.id) || select.passed(block),
        getRoute: topic => topic.id === topicId ? undefined : getRoute(topic),
      });
      assert.equal(missing.kind, 'course-gap');
      assert.deepEqual(missing.minna, { edition, volume, lesson, title });
    }
    const step = selectCourseContinuation({ ...select, positions });
    assert.equal(step.topicId, topicId);
    assert.equal(step.action, 'course');
    evidence.set(topicId, { status: 'correct' });
  }
  assert.equal(positions.at(-1).lesson, 50);
  const end = selectCourseContinuation({ ...select, positions });
  if (end) assert.equal(end.kind, 'course-end');
  const withoutLastLesson = [...minnaSequence.slice(0, -1), { ...minnaSequence.at(-1), topicIds: [] }];
  const gap = selectCourseContinuation({ ...select, positions: minnaCoursePositions(withoutLastLesson).slice(18) });
  assert.equal(gap.kind, 'course-gap');
  assert.deepEqual(gap.minna, { edition: 2, volume: 'II', lesson: 50, title: minnaSequence[49].title });

  for (const [index, id] of manual.entries()) {
    const saved = { status: index % 2 ? 'incorrect' : 'correct' };
    assert.deepEqual(evidence.get(id), saved);
    if (saved.status !== 'incorrect') continue;
    const resumed = selectCourseContinuation({ ...select,
      attemptRevision: block => block.id === id ? 1 : 0 });
    assert.equal(resumed.topicId, id);
    assert.equal(resumed.action, 'resume');
  }
});

test('Продвинутая ручная диагностика не скрывает подготовку ко второму тому', () => {
  const conditions = 'n3-conditions-and-assumptions';
  const registers = 'n3-study-and-work-registers';
  const lesson = 26;
  const belongsToCourse = id => {
    const position = courseTopicPosition(id);
    return position?.kind === 'goal' && position.lesson >= lesson;
  };
  const states = [
    { step: 'feedback', targetTopicId: conditions, attempts: [{ topicId: conditions, status: 'correct' }] },
    { step: 'question', targetTopicId: registers, practice: false },
  ];
  assert.equal(hasRecoveryWorkBeforePreparation(states, belongsToCourse), false);
  const activeCourse = { step: 'question', targetTopicId: 'n4-explanations-and-help', practice: false };
  assert.equal(hasRecoveryWorkBeforePreparation([...states, activeCourse], belongsToCourse), true);
});
