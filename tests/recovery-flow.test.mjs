import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openRecoveryProgress } from '../lib/recovery-progress.mjs';
import { migrateProgress } from '../lib/schema.mjs';
import { applyRecoveryAction, recoveryView } from '../lib/recovery-flow.mjs';

const initialTime = new Date('2026-01-02T03:04:05.000Z');
const nextTime = new Date('2026-01-02T03:05:06.000Z');
const key = 'verified-input';

function bankFrom(probes, definitions = {}, version = 'test-recovery-v1') {
  const questions = new Map(probes.map(([id, level, topicId, skillId = 'grammar', extra = {}]) => [id, {
    id, level, topicId, skillId, kind: 'input', prompt: 'Условие ' + id, ja: '日本語',
    answers: [key, 'another-verified-input'], explanation: 'Разбор ' + id,
    source: { sourceId: 'original-questions', chapterId: topicId, position: { kind: 'json-pointer', pointer: '/questions/' + id } },
    ...extra,
  }]));
  const topics = new Map(Object.entries(definitions).map(([id, override]) =>
    [id, { id, title: 'Тема ' + id, lessonId: null, level: 'N5', prerequisites: [], ...override }]));
  for (const { topicId: id, level } of questions.values()) {
    if (!topics.has(id)) topics.set(id, { id, level, title: 'Тема ' + id, lessonId: null, prerequisites: [] });
  }
  return { version, questions, topics };
}

function client(bank, { skillId = 'grammar', previousLevel, saved = null } = {}) {
  let state = saved;
  return {
    get state() { return state; },
    get view() { return recoveryView(bank, state, skillId, previousLevel); },
    action(action, payload, time = nextTime) {
      const changed = applyRecoveryAction(bank, state, { skillId, action, ...payload }, time, previousLevel);
      assert.ok(changed, action);
      state = structuredClone(changed.state);
      return changed;
    },
    start(level) { return this.action('start', { level }, initialTime); },
    answer(answer = key) { return this.action('answer', { exerciseId: this.view.question.id, answer }); },
    skip() { return this.action('skip', { exerciseId: this.view.question.id }); },
    advance() { return this.action('advance'); },
  };
}

test('Самооценка выбирает ближайшую покрытую полосу снизу, диапазоны одного навыка не переносятся на другой', () => {
  const bank = bankFrom([
    ['basic', 'N5', 'intro'], ['upper', 'N3', 'joined'],
    ['writing-upper', 'N2', 'written', 'writing'],
  ], { 'not-published': { level: 'N4', skillIds: ['grammar'] } });
  const grammar = client(bank, { previousLevel: 'N2' });
  assert.deepEqual(grammar.view, {
    step: 'intro', revision: 0, skillId: 'grammar', requestedLevel: 'N2', currentLevel: 'N3', startLevel: 'N3',
    coveredLevels: ['N5', 'N3'], uncoveredLevels: ['N4', 'N2', 'N1'],
    uncoveredTopics: [{ topicId: 'not-published', title: 'Тема not-published', level: 'N4', lessonId: null, reason: 'uncovered' }],
    progress: { answered: 0, limit: 6 },
  });
  grammar.start();
  assert.equal(grammar.view.question.id, 'upper');
  assert.equal(grammar.view.question.practice, false);
  for (const hidden of ['answers', 'explanation', 'source']) assert.equal(Object.hasOwn(grammar.view.question, hidden), false);

  const writing = client(bank, { skillId: 'writing' });
  assert.equal(writing.view.step, 'unavailable');
  assert.deepEqual(writing.view.coveredLevels, ['N2']);
  assert.equal(applyRecoveryAction(bank, null, { skillId: 'writing', action: 'start', level: 'N4' }, initialTime), null);
  writing.start('N1');
  assert.equal(writing.view.question.id, 'writing-upper');
  assert.equal(applyRecoveryAction(bank, grammar.state, { skillId: 'writing', action: 'start', level: 'N1' }, initialTime), null);
  assert.equal(client(bank, { skillId: 'speaking', previousLevel: 'N1' }).view.step, 'unavailable');
});

test('Два независимых ответа повышают сложность, ошибка возвращает к связанной предпосылке и сохраняет подтверждённую полосу', () => {
  const bank = bankFrom([
    ['intro-a', 'N5', 'intro'], ['intro-b', 'N5', 'intro'], ['unrelated', 'N5', 'extra'],
    ['requirement', 'N5', 'context'], ['upper-a', 'N4', 'upper'],
  ], {
    upper: { level: 'N4', lessonId: 'advanced-practice', prerequisites: ['context', 'unpublished'] },
    context: { lessonId: 'context-practice' },
    unpublished: { prerequisites: [] },
  });
  const session = client(bank, { previousLevel: 'unknown' });
  session.start();
  assert.equal(session.view.currentLevel, 'N5');
  const initial = session.state;
  assert.equal(applyRecoveryAction(bank, initial, { skillId: 'grammar', action: 'advance' }, nextTime), null);
  assert.equal(applyRecoveryAction(bank, initial, {
    skillId: 'grammar', action: 'answer', exerciseId: 'upper-a', answer: key,
  }, nextTime), null);
  session.answer(' another-verified-input ');
  assert.equal(initial.step, 'question');
  assert.equal(initial.attempts.length, 0);
  assert.equal(session.view.feedback.status, 'correct');
  assert.equal(session.view.feedback.source.chapterId, 'intro');
  assert.equal(session.view.feedback.explanation, 'Разбор intro-a');
  assert.equal(session.view.progress.answered, 1);
  assert.equal(applyRecoveryAction(bank, session.state, { skillId: 'grammar', action: 'start', level: 'N4' }, nextTime), null);
  session.advance();
  assert.equal(session.view.question.level, 'N5');
  assert.notEqual(session.view.question.id, 'intro-a');
  session.answer();
  session.advance();
  assert.equal(session.view.question.id, 'upper-a');
  session.answer('private-unmatched-input');
  session.advance();
  assert.equal(session.view.question.id, 'requirement');
  session.answer('wrong');
  while (session.view.step !== 'complete') {
    session.advance();
    if (session.view.step === 'question') session.skip();
  }
  const result = session.view.result;
  assert.equal(result.highestSupportedLevel, 'N5');
  assert.equal(result.requestedLevel, 'N5');
  assert.equal(result.startedAt, initialTime.toISOString());
  assert.equal(result.completedAt, nextTime.toISOString());
  assert.deepEqual(result.evidenceBands, [
    { level: 'N5', correct: 2, incorrect: 1 }, { level: 'N4', correct: 0, incorrect: 1 },
  ]);
  assert.ok(result.prerequisiteTopics.some(topic => topic.topicId === 'unpublished' && topic.reason === 'uncovered-prerequisite'));
  assert.ok(result.recommendedBlocks.some(topic => topic.lessonId === 'context-practice'));
  assert.ok(result.recommendedBlocks.some(topic => topic.lessonId === 'advanced-practice'));
  assert.equal(JSON.stringify(session.state).includes('private-unmatched-input'), false);
});

test('Диагностика говорения повышает уровень по двум подтверждённым репликам и отдельно учитывает пропуск', () => {
  const spoken = { spoken: true, ja: '' };
  const bank = bankFrom([
    ['low-one', 'N5', 'basics', 'speaking', spoken], ['low-two', 'N5', 'basics', 'speaking', spoken],
    ['low-three', 'N5', 'basics', 'speaking', spoken], ['upper-one', 'N4', 'extended', 'speaking', spoken],
  ]);
  const skillId = 'speaking';
  let state = applyRecoveryAction(bank, null, { skillId, action: 'start', level: 'N5' }, initialTime).state;
  const update = (action, confirmed) => {
    const result = applyRecoveryAction(bank, state, { skillId, action, exerciseId: state.exerciseId }, nextTime, undefined, confirmed);
    state = result.state;
  };
  assert.equal(applyRecoveryAction(bank, state, { skillId, action: 'speak', exerciseId: state.exerciseId,
    spokenCorrect: true }, nextTime), null);
  assert.equal(applyRecoveryAction(bank, state, { skillId, action: 'answer', exerciseId: state.exerciseId,
    answer: key }, nextTime), null);
  update('skip');
  assert.deepEqual(state.evidence, []);
  update('advance');
  update('speak', true);
  update('advance');
  update('speak', true);
  update('advance');
  assert.equal(state.exerciseId, 'upper-one');
  update('speak', false);
  update('advance');
  assert.equal(state.result.highestSupportedLevel, 'N5');
  assert.deepEqual(state.result.evidenceBands, [
    { level: 'N5', correct: 2, incorrect: 0 }, { level: 'N4', correct: 0, incorrect: 1 },
  ]);
});

test('Пропуски не повышают, не понижают и не создают независимую оценку, а знакомые задания остаются практикой', () => {
  const bank = bankFrom([
    ['a', 'N5', 'low'], ['b', 'N5', 'low'],
    ['c', 'N4', 'upper', 'grammar', { kind: 'choice', options: ['で', 'に'], answers: ['で'] }],
  ]);
  const session = client(bank, { previousLevel: 'N4' });
  session.start();
  assert.equal(applyRecoveryAction(bank, session.state, {
    skillId: 'grammar', action: 'answer', exerciseId: 'c', answer: 'を',
  }, nextTime), null);
  session.skip();
  assert.equal(session.view.feedback.status, 'skipped');
  assert.equal(Object.hasOwn(session.view.feedback, 'expected'), false);
  assert.equal(session.advance().summary.highestSupportedLevel, null);
  assert.deepEqual(session.view.result.evidenceBands, []);
  session.start('N5');
  session.answer();
  session.advance();
  session.answer();
  session.advance();
  assert.equal(session.view.question.id, 'c');
  assert.equal(session.view.question.practice, false);
  session.skip();
  assert.equal(session.advance().summary.highestSupportedLevel, 'N5');
  assert.ok(session.view.result.uncheckedTopics.some(topic => topic.topicId === 'upper'));

  const reloaded = client(bank, { saved: JSON.parse(JSON.stringify(session.state)) });
  reloaded.start('N5');
  assert.equal(reloaded.view.question.practice, true);
  reloaded.answer();
  reloaded.advance();
  assert.equal(reloaded.view.question.id, 'c');
  assert.equal(reloaded.view.question.practice, false);
  reloaded.answer('で');
  reloaded.advance();
  assert.equal(reloaded.view.result.highestSupportedLevel, 'N5');
  assert.deepEqual(reloaded.view.result.evidenceBands, [
    { level: 'N5', correct: 2, incorrect: 0 }, { level: 'N4', correct: 1, incorrect: 0 },
  ]);
  assert.equal(reloaded.view.result.checkedBands[0].practiceCorrect, 1);
  assert.equal(reloaded.view.result.checkedBands[0].correct, 0);
  assert.ok(!reloaded.view.result.uncheckedTopics.some(topic => topic.topicId === 'upper'));
});

test('Сильный навык предлагает свой диапазон для практики и следующей оценки, ручной выбор сохраняется', () => {
  const bank = bankFrom([
    ['basic-reading', 'N5', 'basics', 'reading'], ['middle-reading', 'N3', 'middle', 'reading'],
    ['reading-n2-a', 'N2', 'advanced', 'reading'], ['reading-n2-b', 'N2', 'advanced', 'reading'],
    ['reading-n1-a', 'N1', 'proficient', 'reading'], ['reading-n1-b', 'N1', 'proficient', 'reading'],
    ['basic-listening', 'N5', 'basics', 'listening'],
  ]);
  const reading = client(bank, { skillId: 'reading', previousLevel: 'N2' });
  reading.start();
  while (reading.view.step !== 'complete') {
    reading.answer();
    reading.advance();
  }
  assert.equal(reading.view.result.highestSupportedLevel, 'N1');
  assert.equal(reading.view.result.requestedLevel, 'N2');
  assert.equal(reading.view.nextStartLevel, 'N1');
  assert.deepEqual(reading.view.result.recommendedBlocks.map(item => [item.topicId, item.reason]), [['proficient', 'continue']]);
  assert.ok(reading.view.result.uncheckedTopics.some(item => item.topicId === 'basics'));

  const defaultRun = client(bank, { saved: reading.state, skillId: 'reading', previousLevel: 'N2' });
  defaultRun.start();
  assert.equal(defaultRun.view.currentLevel, 'N1');
  assert.equal(defaultRun.view.question.practice, true);
  const manual = client(bank, { saved: reading.state, skillId: 'reading', previousLevel: 'N2' });
  manual.start('N3');
  assert.equal(manual.view.question.id, 'middle-reading');
  assert.equal(manual.view.question.practice, false);
  assert.equal(client(bank, { skillId: 'listening', previousLevel: 'N2' }).view.currentLevel, 'N5');
});

test('Более свежие независимые ошибки требуют перепроверить полосу, прежние ответы остаются в истории', () => {
  const bank = bankFrom([
    ['basic', 'N5', 'basics'],
    ...Array.from({ length: 4 }, (_, index) => ['upper-' + index, 'N4', 'upper']),
  ], { upper: { level: 'N4', prerequisites: ['basics'] } });
  const session = client(bank);
  const skipToEnd = () => {
    while (session.view.step !== 'complete') {
      session.skip();
      session.advance();
    }
  };
  session.start('N4');
  session.answer();
  session.advance();
  session.answer();
  session.advance();
  skipToEnd();
  assert.equal(session.view.result.highestSupportedLevel, 'N4');

  for (const [confirmed, next] of [['N4', 'N4'], [null, 'N5']]) {
    session.start();
    assert.equal(session.view.currentLevel, 'N4');
    assert.equal(session.view.question.practice, false);
    session.answer('wrong');
    session.advance();
    assert.equal(session.view.question.id, 'basic');
    skipToEnd();
    assert.equal(session.view.result.highestSupportedLevel, confirmed);
    assert.equal(session.view.nextStartLevel, next);
  }
  assert.deepEqual(session.view.result.evidenceBands, [{ level: 'N4', correct: 2, incorrect: 2 }]);
});

test('Новая версия предпочитает незнакомые задания, а новый прогон ограничен шестью ответами', () => {
  const initial = bankFrom([['old', 'N5', 'intro']]);
  const first = client(initial);
  first.start();
  first.answer();
  first.advance();
  const expanded = bankFrom([
    ['old', 'N5', 'intro'],
    ...Array.from({ length: 8 }, (_, index) => ['new-' + index, 'N5', 'extra']),
  ], {}, 'test-recovery-v2');
  const session = client(expanded, { saved: first.state });
  session.start();
  for (let index = 0; index < 6; index++) {
    assert.equal(session.view.question.id, 'new-' + index);
    assert.equal(session.view.question.practice, false);
    session.answer();
    session.advance();
  }
  const { result } = session.view;
  assert.equal(result.finishReason, 'limit');
  assert.equal(result.checkedBands[0].correct, 6);
  assert.equal(result.evidenceBands[0].correct, 7);
  assert.equal(result.highestSupportedLevel, 'N5');
  assert.equal(new Set(result.attempts.map(item => item.exerciseId)).size, 6);
});

test('Подтверждённая речь на сверку восстанавливается без ключа, зачёта или закрытия пробы', () => {
  using db = new DatabaseSync(':memory:');
  migrateProgress(db);
  const profileId = db.prepare('SELECT id FROM profile_metadata').get().id;
  const skillId = 'speaking', topicId = 'oral-topic', exerciseId = 'fresh-voice';
  const bank = bankFrom([[exerciseId, 'N5', topicId, skillId, { spoken: true, ja: '' }]],
    { [topicId]: { skillIds: [skillId] } });
  const store = openRecoveryProgress(db);
  function write(input, saved, verdict, speechDurationMs) {
    const command = { profileId, requestId: randomUUID(), expectedRevision: saved?.revision ?? 0,
      signature: JSON.stringify(input) };
    const transition = (previous, date) => {
      const result = applyRecoveryAction(bank, previous, { skillId, ...input }, date, 'N5', verdict);
      return result && { ...result, speechDurationMs };
    };
    return { command, transition, result: store.record(skillId, bank.version, command, transition, initialTime) };
  }
  const start = { action: 'start', topicId, level: 'N5' };
  const opened = write(start).result.state;
  const input = { action: 'speak', exerciseId };
  assert.equal(applyRecoveryAction(bank, opened, { skillId, ...input, reviewOnly: true }, initialTime, 'N5'), null);
  const saved = write(input, opened, 'review', 1250);
  const peer = openRecoveryProgress(db);
  assert.deepEqual(peer.getLatest(skillId).state, saved.result.state);
  const view = recoveryView(bank, peer.getLatest(skillId).state, skillId, 'N5');
  assert.equal(view.feedback.status, 'review');
  assert.equal(view.feedback.skipReason, undefined);
  assert.equal(view.feedback.expected, undefined);
  assert.equal(view.feedback.reviewAnswer, undefined);
  assert.deepEqual(saved.result.state.evidence, []);
  assert.deepEqual(peer.record(skillId, bank.version, saved.command, () => assert.fail('Повтор не должен записывать ответ')), saved.result);
  assert.equal(write(input, opened, 'review', 1100).result, null);
  assert.deepEqual(peer.exportHistory().events.map(event => event.speechDurationMs), [undefined, 1250]);

  const finished = write({ action: 'advance' }, saved.result.state).result.state;
  assert.equal(finished.result.highestSupportedLevel, null);
  assert.deepEqual(finished.result.evidenceBands, []);
  assert.deepEqual(finished.result.checkedBands, [
    { level: 'N5', correct: 0, incorrect: 0, skipped: 0, review: 1, practiceCorrect: 0, practiceIncorrect: 0 },
  ]);
  assert.deepEqual(peer.reviewedExerciseIds(skillId), []);
  const reopened = write(start, finished).result.state;
  assert.equal(reopened.exerciseId, exerciseId);
  assert.equal(reopened.practice, false);
});
