import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { loadLearningContent } from '../lib/learning-content.mjs';
import {
  applyParticlePracticeAction, classifyParticlePracticeFact, particlePracticeFactExerciseIds, particlePracticeScope,
  particlePracticeTrigger, particlePracticeVersion, particlePracticeView, startParticlePractice,
} from '../lib/particle-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const { course, lessonRoutes, recoveryBank } = loadLearningContent(root);
const t = new Date('2026-12-10T12:00:00.000Z');
const at = (hours, ms = 0) => new Date(t.getTime() + hours * 60 * 60 * 1000 + ms);
const exercise = id => recoveryBank.questions.get(id) ?? course.diagnostic.find(item => item.id === id) ??
  course.lessons.find(lesson => lesson.id === 'meeting-plans').exercises.find(item => item.id === id) ??
  lessonRoutes.get('meeting-plans').grammar.checks.find(item => item.id === id);
const fact = (id, answer, clock = t, independent = true) =>
  classifyParticlePracticeFact(exercise(id), answer, { independent, at: clock });
const diagnostic = 'diagnostic-meeting-plans';
const guided = 'meeting-check-grammar-place';
const terrace = 'recovery-recheck-n5-cafe-grammar-terrace';
const drawer = 'recovery-n5-location-writing-drawer-pen';
const park = 'meeting-plans-place';
const facts = [fact(terrace, 'に', at(-2)), fact(drawer, '机の引き出しでペンがあります', at(-1))];
const answers = [
  { contrast: 'に・で', faded: 'でに', independent: 'だいどころ に りんご が あります！\n台所で昼ご飯を作ります.',
    transfer: 'カフェでケーキを食べます。\nへやにとけいがあります' },
  { contrast: 'で・に', faded: 'にで', independent: 'こうえんにいぬがいます。\n公園でえをかきます',
    transfer: '庭で車を洗います\n入り口のちかくに木があります。' },
];
const act = (state, action, changes = {}, now = t) =>
  applyParticlePracticeAction(state, { action, revision: state.revision, ...changes }, now);

function answer(state, value, now = t) {
  return act(state, 'answer', { questionId: particlePracticeView(state, now).question.id, answer: value }, now);
}

function pass(state, now = t) {
  const feedback = answer(state, answers[state.variant][state.step], now);
  assert.equal(particlePracticeView(feedback, now).feedback.result, 'correct');
  return act(feedback, 'continue', {}, now);
}

test('Основание берётся из конкретной подмены частицы в действующих материалах', () => {
  assert.deepEqual(particlePracticeScope, {
    entryTopicId: 'meeting-plans', topicIds: ['n5-actions-and-invitations', 'n5-presence-and-location'],
    textbook: 'Minna no Nihongo 初級 I', edition: 2, objectives: ['6.2', '10.1–3'],
  });
  assert.ok(particlePracticeFactExerciseIds.every(id => exercise(id)));
  assert.deepEqual(fact(terrace, 'に'), { exerciseId: terrace, outcome: 'swap', expected: 'で', at: t.toISOString() });
  assert.deepEqual(fact(drawer, 'つくえ の ひきだしで ボールペンがあります。'),
    { exerciseId: drawer, outcome: 'swap', expected: 'に', at: t.toISOString() });
  assert.equal(fact(drawer, '机の引き出しでペンがいます'), null);
  assert.equal(fact(drawer, 'キッチンでペンがあります'), null);
  assert.equal(fact(drawer, '机の引き出しにペンがあります。').outcome, 'correct');
  assert.equal(fact(drawer, '机の引き出しでペンがあります？'), null);
  assert.equal(fact(drawer, '机の引き出しにペンがあります?'), null);
  assert.equal(fact(drawer, '机の引き出しでペンがあります。。'), null);
  assert.equal(fact(drawer, '机の引き出しにペンがあります。！'), null);
  assert.equal(fact(diagnostic, 'に・に').outcome, 'swap');
  assert.equal(fact(diagnostic, 'で・に'), null);
  assert.equal(fact(terrace, 'を'), null);
  assert.equal(fact(terrace, 'に', t, false), null);
  assert.equal(fact('recovery-n5-location-grammar-being', 'で'), null);
  assert.equal(fact('recovery-n5-invitation-reading-kitchen', 'で'), null);
});

test('Переоценка того же контекста и будущее время не считаются независимыми основаниями', () => {
  assert.equal(particlePracticeTrigger([fact(diagnostic, 'に・に'), fact(guided, 'に')], t), null);
  assert.equal(particlePracticeTrigger([facts[0], facts[0]], t), null);
  assert.equal(particlePracticeTrigger([facts[0], fact(drawer, '机の引き出しでペンがあります', at(0, 1))], t), null);
  assert.equal(particlePracticeTrigger([facts[0], { exerciseId: drawer, status: 'incorrect', at: t.toISOString() }], t), null);
  assert.equal(particlePracticeTrigger([...facts, fact(terrace, 'で')], t), null);
  assert.equal(particlePracticeTrigger([facts[0], fact(guided, 'に'), fact(diagnostic, 'に・で')], t), null);
  assert.ok(particlePracticeTrigger([facts[0], fact(park, 'に')], t));
  const trigger = particlePracticeTrigger(facts, t);
  assert.deepEqual(trigger.exerciseIds, [drawer, terrace]);
  assert.equal(trigger.at, facts[1].at);
  assert.match(trigger.seed, /^[a-f0-9]{16}$/u);
  assert.deepEqual(particlePracticeTrigger([...facts].reverse(), at(1)), trigger);
  assert.equal(startParticlePractice([facts[0]], t), null);
});

test('Снятие опор, независимое письмо и перенос возобновляются без пересчёта точного срока', () => {
  let state = startParticlePractice(facts, t);
  assert.equal(state.version, particlePracticeVersion);
  assert.deepEqual(particlePracticeView(state, t).actions, ['continue', 'exit']);
  assert.ok(particlePracticeView(state, t).explanation.examples.length);
  const original = structuredClone(state);
  state = act(state, 'continue');
  assert.deepEqual(original, startParticlePractice(facts, t));
  assert.ok(particlePracticeView(state, t).question.support);
  assert.equal(particlePracticeView(state, t).question.options.length, 4);
  state = pass(state);
  const faded = particlePracticeView(state, t).question;
  assert.equal(faded.support, undefined);
  assert.equal(faded.options, undefined);
  state = pass(state);
  const independent = particlePracticeView(state, t).question;
  assert.deepEqual(Object.keys(independent).sort(), ['id', 'kind', 'prompt']);
  assert.equal(independent.kind, 'writing');
  assert.equal(act(state, 'answer', { questionId: faded.id, answer: answers[state.variant].independent }), null);
  assert.equal(answer(state, 'abc'), null);
  state = answer(state, answers[state.variant].independent);
  const earlyFeedback = particlePracticeView(state, t).feedback;
  assert.equal(earlyFeedback.result, 'correct');
  assert.ok(earlyFeedback.expected);
  assert.equal(particlePracticeView(state, at(72)).feedback.expected, undefined);
  assert.equal(particlePracticeView(state, at(72)).feedback.explanation, undefined);
  state = act(state, 'continue');
  assert.equal(state.dueAt, at(72).toISOString());
  const savedDue = state.dueAt;
  state = act(state, 'exit', {}, at(4));
  state = JSON.parse(JSON.stringify(state));
  assert.deepEqual(particlePracticeView(state, at(60)).actions, ['resume']);
  state = act(state, 'resume', {}, at(60));
  assert.equal(state.dueAt, savedDue);
  assert.equal(particlePracticeView(state, at(72, -1)).question, undefined);
  assert.equal(act(state, 'start-transfer', {}, at(72, -1)), null);
  assert.equal(particlePracticeView(state, at(72)).question, undefined);
  state = act(state, 'start-transfer', {}, at(72));
  const transfer = particlePracticeView(state, at(72)).question;
  assert.deepEqual(Object.keys(transfer).sort(), ['id', 'kind', 'prompt']);
  assert.notEqual(transfer.id, independent.id);
  assert.notEqual(transfer.prompt, independent.prompt);
  assert.equal(particlePracticeView(state, at(72, -1)).question, undefined);
  state = pass(state, at(72));
  assert.deepEqual(particlePracticeView(state, at(72)), {
    version: particlePracticeVersion, step: 'complete', revision: state.revision,
    dueAt: at(72).toISOString(), outcome: 'confirmed', actions: [],
  });
  assert.equal(state.attempts.length, 4);
  assert.ok(state.attempts.every(attempt => !Object.hasOwn(attempt, 'answer')));
});

test('При первой ошибке меняются разбор и задания, а вторая прекращает обязательную серию', () => {
  let state = startParticlePractice(facts, t);
  const oldExplanation = particlePracticeView(state, t).explanation;
  const seed = state.trigger.seed;
  state = act(state, 'continue');
  const oldQuestion = particlePracticeView(state, t).question;
  const snapshot = structuredClone(state);
  state = answer(state, 'で・で');
  assert.equal(particlePracticeView(state, t).feedback.result, 'incorrect');
  assert.equal(act(state, 'answer', { revision: snapshot.revision, questionId: oldQuestion.id, answer: 'で・で' }), null);
  state = act(state, 'continue');
  assert.equal(state.trigger.seed, seed);
  assert.notDeepEqual(particlePracticeView(state, t).explanation, oldExplanation);
  state = act(state, 'exit');
  assert.equal(particlePracticeView(state, t).step, 'paused');
  assert.equal(particlePracticeView(state, t).question, undefined);
  state = act(state, 'resume');
  state = act(state, 'continue');
  assert.notEqual(particlePracticeView(state, t).question.id, oldQuestion.id);
  state = answer(state, 'で・で');
  state = act(state, 'continue');
  assert.equal(state.attempts.length, 2);
  assert.equal(state.dueAt, undefined);
  assert.equal(particlePracticeView(state, t).outcome, 'not-confirmed');
  assert.equal(act(state, 'continue'), null);
});

test('Ошибку в письменной пробе можно исправить на другом наборе, а неуспешный перенос завершает серию', () => {
  let state = pass(pass(act(startParticlePractice(facts, t), 'continue')));
  const failedVariant = state.variant;
  const probe = particlePracticeView(state, t).question;
  const swap = ['台所でりんごがあります。台所で昼ご飯を作ります。', '公園で犬がいます。公園で絵を描きます。'];
  const wrong = answer(state, swap[failedVariant]);
  assert.equal(particlePracticeView(wrong, t).feedback.result, 'incorrect');
  assert.equal(wrong.dueAt, undefined);
  state = act(wrong, 'continue');
  assert.notEqual(state.variant, failedVariant);
  assert.equal(state.dueAt, undefined);
  state = pass(pass(act(state, 'continue', {}, at(1)), at(1)), at(1));
  assert.notEqual(particlePracticeView(state, at(1)).question.id, probe.id);
  state = pass(state, at(1));
  assert.equal(state.dueAt, at(73).toISOString());
  assert.equal(act(state, 'start-transfer', {}, at(73, -1)), null);
  state = act(state, 'start-transfer', {}, at(73));
  const transferSwap = ['カフェにケーキを食べます。部屋に時計があります。', '庭に車を洗います。入口の近くに木があります。'];
  state = answer(state, transferSwap[state.variant], at(73));
  assert.equal(particlePracticeView(state, at(73)).feedback.result, 'incorrect');
  state = act(state, 'continue', {}, at(73));
  assert.equal(state.outcome, 'not-confirmed');
  assert.equal(state.attempts.length, 7);
  assert.equal(new Set(state.attempts.map(({ questionId }) => questionId)).size, 7);
  assert.equal(act(state, 'start-transfer', {}, at(74)), null);
});

test('Естественные частицы темы, запятая и подлежащее сохраняют верный смысл обеих фраз', () => {
  const natural = [
    { independent: '台所には、りんごがあります。 台所では、私は 昼食を作ります。',
      transfer: 'カフェでは私はケーキを食べます\r\n部屋には、時計があります。' },
    { independent: '公園には犬がいます.\n公園で、わたしは、絵を描きます。',
      transfer: '庭では、私は車を洗います。 入口の近くには木があります。' },
  ];
  for (const [variant, prepared] of natural.entries()) {
    let state = act({ ...startParticlePractice(facts, t), variant }, 'continue');
    state = pass(pass(state));
    const feedback = answer(state, prepared.independent);
    assert.equal(particlePracticeView(feedback, t).feedback.result, 'correct');
    state = act(feedback, 'continue');
    state = act(state, 'start-transfer', {}, at(72));
    const transferred = answer(state, prepared.transfer, at(72));
    assert.equal(particlePracticeView(transferred, at(72)).feedback.result, 'correct');
    assert.equal(act(transferred, 'continue', {}, at(72)).outcome, 'confirmed');
  }
});

test('Вопросительный знак и лишняя пунктуация не превращаются в правильные утверждения', () => {
  const state = pass(pass(act({ ...startParticlePractice(facts, t), variant: 1 }, 'continue')));
  const current = particlePracticeView(state, t);
  assert.equal(current.feedback, undefined);
  assert.match(current.question.prompt, /утверждения.*ます/u);
  assert.doesNotMatch(JSON.stringify(current), /公園に(?:は)?犬がいます/u);
  const second = '公園では、私は絵を描きます';
  for (const raw of [
    `公園には犬がいます？\n${second}。`,
    `公園には犬がいますか。\n${second}。`,
    `公園には犬がいます。\n${second}?`,
    `公園には犬がいます。。\n${second}。`,
    `。公園には犬がいます。\n${second}。`,
    `公園には犬がいます。\n${second}。！！`,
    `公園には私は犬がいます。\n${second}。`,
    `公園には、、犬がいます。\n${second}。`,
  ]) {
    const result = answer(state, raw);
    const feedback = particlePracticeView(result, t).feedback;
    assert.equal(feedback.result, 'review', raw);
    assert.equal(feedback.expected, '公園に犬がいます。\n公園で絵を描きます。');
    assert.match(feedback.explanation, /с образцом/u);
    assert.ok(!JSON.stringify(result).includes(raw));
    assert.equal(result.dueAt, undefined);
    assert.equal(act(result, 'continue').outcome, 'needs-review');
  }
  const swap = answer(state, '公園では、犬がいます。\n公園では、私は絵を描きます。');
  assert.equal(particlePracticeView(swap, t).feedback.result, 'incorrect');
  assert.equal(swap.dueAt, undefined);
  assert.equal(act(swap, 'continue').step, 'explanation');
  const waiting = pass(state);
  const transfer = act(waiting, 'start-transfer', {}, at(72));
  const question = answer(transfer, '庭で車を洗います。\n入口の近くに木があります？', at(72));
  assert.equal(particlePracticeView(question, at(72)).feedback.result, 'review');
  assert.equal(act(question, 'continue', {}, at(72)).outcome, 'needs-review');
});

test('Неизвестная письменная формулировка уходит на сверку без автоматического переноса', () => {
  let state = act(startParticlePractice(facts, t), 'continue');
  state = pass(pass(state));
  const entered = '公園に猫がいます。そこで遊びます。';
  state = answer(state, entered);
  const feedback = particlePracticeView(state, t).feedback;
  assert.equal(feedback.result, 'review');
  assert.ok(feedback.expected);
  assert.match(feedback.explanation, /с образцом/u);
  assert.ok(!JSON.stringify(state).includes(entered));
  state = act(state, 'continue');
  assert.equal(state.dueAt, undefined);
  assert.equal(particlePracticeView(state, at(72)).outcome, 'needs-review');
  assert.equal(act(state, 'start-transfer', {}, at(72)), null);
});
