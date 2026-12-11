import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSenseiConversationReview, gradeSenseiConversationPractice } from '../lib/sensei-conversation-review.mjs';
import { interpretFreeOrder } from '../lib/sensei-free-order.mjs';
import { interpretSenseiMeeting } from '../lib/sensei-meeting.mjs';

const sessionId = 'cafe-session';
const completedAt = '2026-12-11T13:45:00.000Z';
const context = [
  { stepId: 'order-tea', label: 'Холодный кофе × 2' },
  { stepId: 'takeaway', label: 'С собой' },
  { stepId: 'no-sugar', label: 'Без сахара' },
];
const evidence = (attempts, practice = []) => ({ sessionId, completedAt, attempts, practice });
const attempt = (stepId, outcome = 'accepted', assisted = false) => ({ stepId, outcome, assisted });

test('разбор встречи даёт собственные задания по месту, времени и подтверждению', () => {
  const meetingSteps = [
    ['meeting-place', 'meeting-review-place', { meetingPlace: 'east-exit' }],
    ['meeting-time', 'meeting-review-time', { meetingTime: 3 }],
    ['meeting-confirmation', 'meeting-review-confirmation', { meetingConfirmed: 'confirmed' }],
  ];
  const review = buildSenseiConversationReview(evidence(meetingSteps.map(([stepId]) => attempt(stepId, 'accepted', true))),
    [], 'station-meeting');
  assert.deepEqual(review.steps.map(step => step.stepId), meetingSteps.map(([stepId]) => stepId));
  assert.deepEqual(review.practice.map(item => item.id), meetingSteps.map(([, itemId]) => itemId));
  for (const [stepId, itemId, expected] of meetingSteps) {
    const item = review.practice.find(candidate => candidate.id === itemId);
    const correct = item.options.filter(option => gradeSenseiConversationPractice(itemId, option.id)?.correct);
    assert.equal(correct.length, 1);
    assert.deepEqual(interpretSenseiMeeting(stepId, correct[0].text)?.facts, expected);
    assert.equal(Object.hasOwn(item, 'explanation'), false);
  }
});

test('разбор появляется только после завершения и показывает согласованный контекст', () => {
  assert.equal(buildSenseiConversationReview(null, context), null);
  assert.equal(buildSenseiConversationReview({ sessionId, completedAt: null, attempts: [] }, context), null);
  const review = buildSenseiConversationReview(evidence([
    attempt('order-tea'), attempt('takeaway'), attempt('no-sugar'),
  ]), context);
  assert.deepEqual(review, {
    sessionId, completedAt, context,
    steps: [
      { stepId: 'order-tea', title: 'Напиток и количество', confirmed: 'independent', retries: 0, unassessed: 0 },
      { stepId: 'takeaway', title: 'Здесь или с собой', confirmed: 'independent', retries: 0, unassessed: 0 },
      { stepId: 'no-sugar', title: 'Сахар', confirmed: 'independent', retries: 0, unassessed: 0 },
    ],
    practice: [],
  });
});

test('retry и принятый ответ с подсказкой дают по одному заданию, неизвестные ответы и вопросы учитываются отдельно', () => {
  const review = buildSenseiConversationReview(evidence([
    attempt('order-tea', 'retry'), attempt('order-tea', 'retry', true), attempt('order-tea', 'review'),
    attempt('order-tea'),
    attempt('takeaway', 'review', true), attempt('takeaway', 'accepted', true),
    attempt('no-sugar', 'review'), attempt('no-sugar', 'review', true), attempt('no-sugar'),
    attempt('unknown', 'retry'),
  ]), context);
  assert.deepEqual(review.steps.map(({ stepId, confirmed, retries, unassessed }) => [stepId, confirmed, retries, unassessed]), [
    ['order-tea', 'independent', 2, 1],
    ['takeaway', 'assisted', 0, 1],
    ['no-sugar', 'independent', 0, 2],
  ]);
  assert.deepEqual(review.practice.map(({ id, stepId, attempts, passed }) => [id, stepId, attempts, passed]), [
    ['cafe-review-drink', 'order-tea', 0, false],
    ['cafe-review-service', 'takeaway', 0, false],
  ]);
});

test('данные без подтверждённого ответа не считаются самостоятельными', () => {
  const review = buildSenseiConversationReview(evidence([
    attempt('order-tea', 'review', true), attempt('takeaway', 'accepted', 1),
    { stepId: 'no-sugar', outcome: 'accepted' },
  ]), context);
  assert.deepEqual(review.steps.map(step => step.confirmed), ['unconfirmed', 'assisted', 'unconfirmed']);
  assert.deepEqual(review.practice.map(item => item.id), ['cafe-review-service']);
});

test('прогресс мини-практики и объяснение после зачёта восстанавливаются без изменения результата беседы', () => {
  const input = evidence([
    attempt('order-tea'),
    attempt('takeaway', 'retry'), attempt('takeaway'),
    attempt('no-sugar', 'accepted', true),
  ], [
    { itemId: 'cafe-review-drink', attempts: 4, passed: true },
    { itemId: 'cafe-review-service', attempts: 2, passed: false },
    { itemId: 'cafe-review-sugar', attempts: 2, passed: true },
  ]);
  const review = buildSenseiConversationReview(input, context);
  assert.deepEqual(review.practice.map(({ id, attempts, passed }) => [id, attempts, passed]), [
    ['cafe-review-service', 2, false], ['cafe-review-sugar', 2, true],
  ]);
  assert.equal(review.steps[2].confirmed, 'assisted');
  for (const item of review.practice) {
    const { explanation, ...publicItem } = item;
    assert.deepEqual(Object.keys(publicItem).sort(), ['attempts', 'id', 'options', 'passed', 'prompt', 'stepId']);
    assert.equal(typeof explanation, item.passed ? 'string' : 'undefined');
    assert.equal(item.options.length, 3);
    item.options.forEach(option => assert.deepEqual(Object.keys(option).sort(), ['id', 'text']));
  }
  review.practice[0].options[0].text = 'Changed by caller';
  assert.equal(buildSenseiConversationReview(input, context).practice[0].options[0].text, '持ち帰りでお願いします。');
});

test('явная проверка выбирает ровно один ответ и даёт объяснение по-русски', () => {
  const review = buildSenseiConversationReview(evidence(context.map(({ stepId }) => attempt(stepId, 'accepted', true))), context);
  for (const [item, correctOptionId, expectedFacts] of [
    [review.practice[0], 'option-2', { drink: 'hot-coffee', quantity: 2 }],
    [review.practice[1], 'option-1', { service: 'takeaway' }],
    [review.practice[2], 'option-3', { sugar: 'without' }],
  ]) {
    for (const option of item.options) {
      const result = gradeSenseiConversationPractice(item.id, option.id);
      assert.equal(result.correct, option.id === correctOptionId);
      assert.match(result.explanation, /[А-Яа-яЁё]/u);
      assert.equal(result.correct,
        JSON.stringify(interpretFreeOrder(item.stepId, option.text)?.facts) === JSON.stringify(expectedFacts));
    }
  }
  assert.equal(gradeSenseiConversationPractice('unknown', 'option-1'), null);
  assert.equal(gradeSenseiConversationPractice('cafe-review-drink', 'missing'), null);
});
