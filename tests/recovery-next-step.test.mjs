import assert from 'node:assert/strict';
import test from 'node:test';
import { applyRecoveryAction, recoveryKanaTopicId, recoveryProbeEligibility } from '../lib/recovery-flow.mjs';
import { coursePracticeRoute, selectCourseContinuation, selectN4EntryCheck,
  selectRecoveryNextStep } from '../lib/recovery-next-step.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';

const early = '2026-01-03T08:00:00.000Z';
const middle = '2026-01-04T08:00:00.000Z';
const late = '2026-01-05T08:00:00.000Z';

test('Для входа в N4 нужны актуальные самостоятельные свидетельства чтения, слуха и ответа', () => {
  const topic = { id: 'n5-actions-and-invitations', level: 'N5' };
  const text = 'recovery-n5-invitation-reading-picnic';
  const audio = 'listen-minna-invitation-drawing';
  const first = 'recovery-n5-invitation-writing-invite-tennis';
  const second = 'recovery-n5-invitation-writing-agree-to-rest';
  const reading = { skillId: 'reading', kind: 'choice' };
  const listening = { skillId: 'listening', kind: 'choice', audio: { file: 'dialogue.mp3' } };
  const writing = { skillId: 'writing', kind: 'input', ja: '' };
  const questions = new Map([
    [text, reading], [audio, listening], [first, writing], [second, writing], ['new-full', writing],
    ['cloze', { ...writing, ja: 'ここに＿＿か。' }], ['retired-level', { ...writing, level: 'N4' }],
  ].map(([id, fields]) => [id, { id, topicId: topic.id, level: topic.level, ...fields }]));
  const snapshots = new Map(['reading', 'listening', 'writing'].map(id => [id, { evidence: [], reviewedIds: new Set() }]));
  const answer = (id, fields) => {
    const { skillId, level, topicId } = questions.get(id);
    const { evidence, reviewedIds } = snapshots.get(skillId);
    evidence.push({ exerciseId: id, level, topicId, status: 'correct', practice: false, at: middle,
      purpose: 'n4-entry', topicCheck: true, ...fields });
    reviewedIds.add(id);
  };
  const block = { id: 'writing-practice', version: 'v1' };
  const practice = new Map([[recoveryPracticeKey(topic.id, 'writing'), block]]);
  let practicedAt = early;
  const select = () => selectN4EntryCheck({ bank: { topics: new Map([[topic.id, topic]]), questions },
    getProgress: skillId => snapshots.get(skillId), practice,
    getPractice: () => ({ status: 'correct', createdAt: practicedAt }) });
  assert.equal(select().skillId, 'reading');
  answer(text, { purpose: undefined });
  assert.notEqual(select().kind, 'entry-check-confirmed');
  assert.equal(select().skillId, 'listening');
  snapshots.get('reading').evidence.at(-1).purpose = 'n4-entry';
  assert.equal(select().skillId, 'listening');
  answer(audio);
  answer('new-full');
  answer('cloze');
  answer('retired-level');
  assert.equal(select().skillId, 'writing');
  answer(first, { status: 'incorrect' });
  assert.equal(select().blockId, block.id);
  practicedAt = late;
  assert.equal(select().action, 'recheck');
  answer(second, { practice: true });
  assert.equal(select().kind, 'entry-check-exhausted');
  answer(second);
  assert.equal(select().kind, 'entry-check-confirmed');
  for (const snapshot of snapshots.values()) {
    for (const probe of snapshot.evidence) delete probe.purpose;
  }
  assert.notEqual(select().kind, 'entry-check-confirmed');
});

function fixture() {
  const skills = new Map([
    ['grammar', 'Грамматика'], ['writing', 'Письмо'], ['listening', 'Аудирование'],
    ['speaking', 'Речь'], ['kanji', 'Кандзи'],
  ]);
  const topics = new Map([
    ['first', { id: 'first', level: 'N5', title: 'Встреча', skillIds: ['grammar', 'writing'] }],
    ['second', { id: 'second', level: 'N4', title: 'Покупки', skillIds: ['grammar', 'listening', 'speaking'] }],
  ]);
  const questions = new Map();
  const practice = new Map();
  for (const topic of topics.values()) {
    for (const skillId of topic.skillIds) {
      const key = recoveryPracticeKey(topic.id, skillId);
      for (const sequence of [1, 2]) {
        const id = key + '-' + sequence;
        questions.set(id, { id, topicId: topic.id, level: topic.level, skillId });
      }
      practice.set(key, { id: key, title: topic.title, version: 'v2' });
    }
  }
  const snapshots = new Map([...skills.keys()].map(id => [id, {
    view: { step: 'intro' }, evidence: [], reviewedIds: new Set(), assessed: true,
  }]));
  const results = new Map();
  const getPractice = block => results.get(block.id + '/' + block.version) ?? null;
  const run = (voiceAvailable, getVariation, continuation) => selectRecoveryNextStep({
    bank: { topics, questions }, skills, getProgress: skill => snapshots.get(skill), practice, getPractice, voiceAvailable,
    getVariation, continuation,
  });
  const answer = (id, at, fields) => {
    const { skillId, topicId, level } = questions.get(id);
    snapshots.get(skillId).evidence.push({ exerciseId: id, topicId, level, status: 'incorrect', practice: false, at, ...fields });
  };
  return { run, answer, results, snapshots, skills, topics, questions, practice };
}

test('план и старт темы отдают приоритет готовой повторной пробе каны, затем переносу', () => {
  const { run, answer, snapshots, skills, topics, questions, practice } = fixture();
  const topic = { id: recoveryKanaTopicId, level: 'N5', title: 'Кана', skillIds: ['kana'] };
  const scope = { topicId: topic.id, level: topic.level, skillId: 'kana' };
  topics.set(topic.id, topic);
  skills.set('kana', 'Кана');
  const relatedProbeIds = ['read', 'type', 'read-repair', 'type-transfer'];
  const read = { ...scope, id: 'read', roleId: 'read', pairedProbeId: 'type', relatedProbeIds, repairProbeId: 'read-repair' };
  const type = { ...scope, id: 'type', roleId: 'type', pairedProbeId: 'read', relatedProbeIds };
  const repair = { ...read, id: 'read-repair', kanaStage: 'repair' };
  const transfer = { ...type, id: 'type-transfer', kanaStage: 'transfer72h' };
  const kanaQuestions = [{ ...scope, id: 'ordinary' }, read, type, transfer, repair];
  for (const question of kanaQuestions) {
    questions.set(question.id, question);
  }
  const block = { id: 'kana-practice', title: 'Практика каны', version: 'v1' };
  practice.set(recoveryPracticeKey(topic.id, 'kana'), block);
  const bank = { topics, questions, version: 'recovery-v28' };
  let now = new Date(Date.parse(late) - 1);
  const reviewed = new Set();
  const kana = {
    view: { step: 'complete' }, evidence: [], assessed: true,
    get reviewedIds() {
      return new Set([...reviewed, ...kanaQuestions
        .filter(question => !recoveryProbeEligibility(question, this.evidence, [], now).eligible)
        .map(question => question.id)]);
    },
  };
  snapshots.set('kana', kana);
  answer(type.id, early, { status: 'correct', bankVersion: bank.version });
  answer(read.id, middle, { bankVersion: bank.version });
  const open = () => applyRecoveryAction(bank, { ...scope, step: 'complete', bankVersion: bank.version,
    attempts: [], evidence: kana.evidence, seenIds: [...reviewed] }, { ...scope, action: 'start' }, now);
  const expected = { kind: 'recovery-check', action: 'recheck', ...scope, title: topic.title };

  assert.equal(run(false).blockId, block.id);
  now = new Date(late);
  assert.deepEqual(action(run(false)), expected);
  assert.equal(open().state.exerciseId, repair.id);
  reviewed.add(repair.id);
  assert.equal(run(false).blockId, block.id);
  reviewed.delete(repair.id);

  now = new Date('2026-01-06T08:00:00.000Z');
  assert.equal(recoveryProbeEligibility(transfer, kana.evidence, [], now).eligible, true);
  assert.match(run(false).reason, /новая самостоятельная проба/u);
  assert.equal(open().state.exerciseId, repair.id);

  const continuation = { kind: 'recovery-practice', action: 'resume', blockId: 'continue' };
  assert.equal(run(false, undefined, continuation), continuation);
  const grammar = snapshots.get('grammar');
  grammar.view = { step: 'question' };
  assert.equal(run(false, undefined, continuation).action, 'resume');
  grammar.view = { step: 'complete' };
  answer('first:grammar-1', late);
  assert.equal(run(false).blockId, 'first:grammar');
  grammar.evidence.length = 0;

  answer(repair.id, late, { status: 'correct', bankVersion: bank.version });
  assert.deepEqual(action(run(false)), expected);
  assert.match(run(false).reason, /отложенная проверка/u);
  assert.equal(open().state.exerciseId, transfer.id);
  answer(transfer.id, now.toISOString(), { status: 'correct', bankVersion: bank.version });
  assert.equal(run(false), null);
});

test('ожидающая проба не подменяет продолжение курса и не открывает проверку заново', () => {
  const { snapshots, run } = fixture();
  snapshots.set('grammar', { view: { step: 'question', availableAt: late }, assessed: false, evidence: [] });
  const continuation = { kind: 'recovery-practice', blockId: 'other' };
  assert.equal(run(true, undefined, continuation), continuation);
  assert.equal(run(true), null);
});

function action(step) {
  assert(step.reason.length > 0);
  const { reason, ...fields } = step;
  return fields;
}

test('resumes the freshest eligible check before suggesting practice and preserves only an actual target', () => {
  const { run, answer, snapshots } = fixture();
  answer('first:grammar-1', late);
  Object.assign(snapshots.get('grammar'), { view: { step: 'question', currentLevel: 'N4' }, latestAt: early });
  Object.assign(snapshots.get('listening'), { view: { step: 'feedback', targetTopic: {
    id: 'second', title: 'Покупки', level: 'N4',
  } }, latestAt: middle });
  Object.assign(snapshots.get('speaking'), { view: { step: 'question' }, latestAt: late });
  assert.deepEqual(action(run(false)), {
    kind: 'recovery-check', action: 'resume', skillId: 'listening', topicId: 'second', level: 'N4', title: 'Покупки',
  });
  assert.deepEqual(action(run(true)), { kind: 'recovery-check', action: 'resume', skillId: 'speaking', title: 'Речь' });
  snapshots.get('listening').view.purpose = 'voice-delayed';
  assert.equal(action(run(false)).purpose, 'voice-delayed');
  snapshots.get('listening').view.step = 'complete';
  assert.deepEqual(action(run(false)), { kind: 'recovery-check', action: 'resume', skillId: 'grammar', title: 'Грамматика' });
});

test('chooses the newest gap using only matched current independent attempts and resolves a gap on a later correct answer', () => {
  const { run, answer } = fixture();
  answer('second:grammar-1', early);
  answer('first:writing-1', middle);
  answer('first:writing-2', late, { status: 'skipped' });
  answer('first:grammar-1', late, { practice: true });
  answer('first:grammar-2', late, { exerciseId: 'retired-id' });
  answer('second:grammar-2', late, { level: 'N5' });
  answer('first:grammar-2', late, { topicId: 'second', level: 'N4' });
  answer('first:grammar-2', late, { exerciseId: 'first:writing-2' });
  answer('second:speaking-1', late);
  assert.deepEqual(action(run(false)), { kind: 'recovery-practice', blockId: 'first:writing', title: 'Встреча' });
  answer('first:writing-2', late, { status: 'correct' });
  assert.deepEqual(action(run(false)), { kind: 'recovery-practice', blockId: 'second:grammar', title: 'Покупки' });
});

test('requires a success no earlier than the error and excludes used or reviewed probes', () => {
  const { run, answer, results, snapshots } = fixture();
  answer('first:writing-1', middle);
  answer('second:grammar-1', early);
  results.set('first:writing/v1', { status: 'correct', createdAt: late });
  assert.equal(run(false).blockId, 'first:writing');
  results.set('first:writing/v2', { status: 'correct', createdAt: early });
  assert.equal(run(false).blockId, 'first:writing');
  results.set('first:writing/v2', { status: 'correct', createdAt: middle });
  assert.deepEqual(action(run(false)), {
    kind: 'recovery-check', action: 'recheck', skillId: 'writing', topicId: 'first', level: 'N5', title: 'Встреча',
  });
  snapshots.get('writing').reviewedIds.add('first:writing-2');
  assert.equal(run(false).blockId, 'second:grammar');
});

test('falls back to the first generally unassessed eligible skill, then returns null', () => {
  const { run, snapshots } = fixture();
  for (const id of ['kanji', 'speaking', 'listening', 'writing']) snapshots.get(id).assessed = false;
  snapshots.get('writing').view.step = 'complete';
  assert.deepEqual(action(run(false)), { kind: 'recovery-check', action: 'start', skillId: 'writing', title: 'Письмо' });
  snapshots.get('writing').assessed = true;
  assert.equal(run(false).skillId, 'listening');
  snapshots.get('listening').assessed = true;
  assert.equal(run(false), null);
  assert.equal(run(true).skillId, 'speaking');
});

test('предлагает дополнительную практику только после статической и при отсутствии свежей пробы и других шагов', () => {
  const { run, answer, results, snapshots } = fixture();
  const extra = () => ({ id: 'authored-variant', title: 'Встреча' });
  answer('first:grammar-1', early);
  assert.equal(run(false, extra).blockId, 'first:grammar');
  results.set('first:grammar/v2', { status: 'correct', createdAt: middle });
  assert.equal(run(false, extra).action, 'recheck');
  snapshots.get('grammar').reviewedIds.add('first:grammar-2');
  assert.deepEqual(action(run(false, extra)), {
    kind: 'recovery-practice', action: 'variation', blockId: 'authored-variant', title: 'Встреча',
  });
  snapshots.get('writing').assessed = false;
  assert.equal(run(false, extra).action, 'start');
  snapshots.get('writing').assessed = true;
  assert.equal(run(false, () => undefined), null);
});

test('Начатая цепочка уступает активной самостоятельной пробе и опережает общее назначение', () => {
  const { run, snapshots } = fixture();
  const resume = { kind: 'recovery-practice', action: 'resume', blockId: 'n4-writing' };
  snapshots.get('grammar').assessed = false;
  assert.equal(run(false, undefined, resume), resume);
  const grammar = snapshots.get('grammar');
  grammar.view = { step: 'question', question: { practice: true } };
  assert.equal(run(false, undefined, resume), resume);
  grammar.view.question.practice = false;
  assert.equal(run(false, undefined, resume).kind, 'recovery-check');
});

test('Начатые цепочки сравниваются по свежему принятому ответу текущих блоков', () => {
  const topics = new Map([
    ['first', { id: 'first', level: 'N4', title: 'Планы', prerequisites: ['earlier'] }],
    ['second', { id: 'second', level: 'N4', title: 'Рассказ', prerequisites: ['first'] }],
  ]);
  const blocks = new Map([...topics.keys()].flatMap(topicId => ['grammar', 'reading', 'writing'].map(skillId => {
    const id = topicId + '-' + skillId;
    return [id, { id, topicId, skillId, title: id, version: 'v2' }];
  })));
  const checks = new Map([...topics.keys()].map(id => [id, { requiredBlocks: [...blocks.values()]
    .filter(block => block.topicId === id).map(({ id, version }) => ({ id, version })) }]));
  const answers = new Map();
  const correct = new Set();
  const key = ({ id, version }) => id + '/' + version;
  let revision = 0;
  const run = () => selectCourseContinuation({ topics, blocks,
    getRoute: topic => coursePracticeRoute({ topic, written: checks.get(topic.id).requiredBlocks, byTopicSkill: new Map() }),
    attemptRevision: block => answers.get(key(block))?.revision ?? 0,
    passed: block => correct.has(key(block)), latest: block => answers.get(key(block)) });
  const save = (id, status, createdAt, version = 'v2') => {
    const item = key({ id, version });
    answers.set(item, { status, createdAt, revision: ++revision });
    if (status === 'correct') correct.add(item);
  };
  save('second-grammar', 'correct', late, 'v1');
  save('practice-variant-first-grammar', 'correct', late);
  assert.equal(run(), undefined);
  save('first-grammar', 'correct', early);
  assert.deepEqual(action(run()), { kind: 'recovery-practice', action: 'resume', blockId: 'first-reading',
    topicId: 'first', level: 'N4', skillId: 'reading', title: 'first-reading' });
  save('second-writing', 'review', early);
  assert.equal(run().blockId, 'second-grammar');
  save('second-grammar', 'incorrect', late);
  assert.match(run().reason, /Вернитесь к разбору/u);
  save('first-reading', 'correct', late);
  save('first-writing', 'correct', late);
  assert.equal(run().blockId, 'second-grammar');
  save('second-grammar', 'correct', late);
  save('second-reading', 'correct', late);
  save('second-writing', 'correct', late);
  assert.equal(run(), undefined);
});

test('Слух и речь следуют за письменными блоками, с отдельными результатами и доступностью', () => {
  const topic = { id: 'one', level: 'N5', title: 'Планы', prerequisites: [] };
  const another = { id: 'two', level: 'N5', title: 'Действия', prerequisites: [topic.id] };
  const block = (topicId, skillId) => ({ id: topicId + '-' + skillId, skillId, version: 'v1', title: skillId });
  const written = Object.freeze(['grammar', 'reading', 'writing'].map(skill => block(topic.id, skill)));
  const listening = block(topic.id, 'listening');
  const speaking = block(topic.id, 'speaking');
  const next = block(another.id, 'reading');
  const finish = block(another.id, 'writing');
  const byTopicSkill = new Map([['one:listening', listening], ['one:speaking', speaking]]);
  const blocks = new Map([...written, listening, speaking, next, finish].map(item => [item.id, item]));
  const correct = new Set(written.map(item => item.id));
  const route = (candidate, voiceAvailable) => coursePracticeRoute({ topic: candidate, byTopicSkill, voiceAvailable,
    written: candidate.id === topic.id ? written : [next, finish] });
  const select = voiceAvailable => selectCourseContinuation({
    topics: new Map([[topic.id, topic], [another.id, another]]), blocks,
    positions: [
      { edition: 2, volume: 'I', lesson: 1, title: topic.title, topicIds: [topic.id] },
      { edition: 2, volume: 'I', lesson: 2, title: another.title, topicIds: [another.id] },
    ],
    getRoute: candidate => route(candidate, voiceAvailable), latest: () => null, passed: item => correct.has(item.id),
  });
  assert.deepEqual(route(topic, true).steps, [...written, listening, speaking]);
  assert.deepEqual(route(topic, false), { written, steps: [...written, listening], unavailableSpeaking: speaking });
  assert.equal(select(true).blockId, listening.id);
  assert.equal(select(false).blockId, listening.id);
  correct.add(listening.id);
  assert.equal(select(true).blockId, speaking.id);
  assert.equal(select(false).blockId, next.id);
  correct.add(next.id);
  assert.equal(select(true).blockId, speaking.id);
  correct.add(speaking.id);
  assert.equal(select(true).blockId, finish.id);
  correct.delete(next.id);
  assert.equal(select(true).blockId, next.id);
});

test('Автоматический маршрут удерживает начатую письменную тему и позже возвращает первый голосовой шаг', () => {
  const topics = new Map(['first', 'second', 'third'].map(id => [id, { id, title: id, level: 'N5' }]));
  const blocks = new Map([...topics.keys()].flatMap(topicId => ['grammar', 'reading', 'listening', 'speaking'].map(skillId => {
    const id = topicId + '-' + skillId;
    return [id, { id, topicId, skillId, title: id, version: 'v2' }];
  })));
  const positions = [...topics.values()].map(({ id, title }, index) =>
    ({ edition: 2, volume: 'I', lesson: index + 1, title, topicIds: [id] }));
  const committed = new Map();
  const key = ({ id, version }) => id + '/' + version;
  const save = (id, status, version = 'v2') => committed.set(key({ id, version }), { status });
  const select = voiceAvailable => selectCourseContinuation({
    topics, positions, blocks,
    getRoute: topic => coursePracticeRoute({
      topic, written: ['grammar', 'reading'].map(skill => ({ id: topic.id + '-' + skill, version: 'v2' })),
      byTopicSkill: new Map(['listening', 'speaking'].map(skill => [recoveryPracticeKey(topic.id, skill),
        blocks.get(topic.id + '-' + skill)])),
      voiceAvailable,
    }),
    passed: block => committed.get(key(block))?.status === 'correct',
    latest: block => committed.get(key(block)),
  });

  save('first-grammar', 'correct');
  save('second-grammar', 'incorrect');
  assert.equal(select(true).blockId, 'first-reading');
  committed.delete(key(blocks.get('second-grammar')));
  save('first-reading', 'correct');
  assert.equal(select(true).blockId, 'first-listening');

  save('second-grammar', 'correct', 'v1');
  save('third-grammar', 'review');
  save('second-listening', 'correct');
  assert.equal(select(true).blockId, 'first-listening');
  save('second-grammar', 'incorrect');
  assert.equal(select(true).blockId, 'second-grammar');
  assert.match(select(true).reason, /Вернитесь к разбору/u);
  save('second-grammar', 'review');
  assert.equal(select(true).blockId, 'second-grammar');
  assert.match(select(true).reason, /ожидает разбора/u);

  save('second-grammar', 'correct');
  const before = new Map(committed);
  const resumed = select(true);
  assert.equal(resumed.blockId, 'second-reading');
  assert.equal(resumed.action, 'course');
  const withoutSpeech = select(false);
  assert.equal(withoutSpeech.blockId, resumed.blockId);
  assert.equal(withoutSpeech.action, resumed.action);
  assert.match(resumed.reason, /Блок 2 из 4/u);
  assert.match(withoutSpeech.reason, /Блок 2 из 3/u);
  assert.deepEqual(committed, before);
  assert.equal(committed.has(key(blocks.get('first-listening'))), false);

  save('second-reading', 'correct');
  assert.equal(select(true).blockId, 'third-grammar');
  committed.delete(key(blocks.get('third-grammar')));
  assert.equal(select(true).blockId, 'first-listening');
  save('first-listening', 'correct');
  assert.equal(select(true).blockId, 'first-speaking');
  assert.equal(select(false).blockId, 'third-grammar');
});
