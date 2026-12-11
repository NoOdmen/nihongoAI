import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildSenseiAssessmentReport, buildSenseiAssessments, cafeAssessmentVersion, gradeSenseiAssessment,
  isSenseiAssessmentVersion, meetingAssessmentVersion,
} from '../lib/sensei-assessment.mjs';
import { freeOrderVersion } from '../lib/sensei-free-order.mjs';
import { meetingVersion } from '../lib/sensei-meeting.mjs';

const cafeContent = JSON.parse(readFileSync(new URL('../knowledge/sensei-conversation.json', import.meta.url), 'utf8'));
const meeting = JSON.parse(readFileSync(new URL('../knowledge/sensei-meeting.json', import.meta.url), 'utf8'));
const freeOrder = {
  id: 'tea-free-order',
  version: freeOrderVersion,
  steps: cafeContent.steps.map(step => ({ ...step, line: typeof step.line === 'string'
    ? { ja: 'いらっしゃいませ。', ru: 'Добро пожаловать!' } : step.line })),
  closing: { ja: 'はい、かしこまりました。', ru: 'Хорошо.' },
};

test('две проверки используют локальные реплики и убирают подсказки из задания', () => {
  const { cafe, meeting: assessment } = buildSenseiAssessments(freeOrder, meeting);
  for (const [source, scene, id, version] of [
    [freeOrder, cafe, 'cafe-assessment', cafeAssessmentVersion],
    [meeting, assessment, 'meeting-assessment', meetingAssessmentVersion],
  ]) {
    assert.equal(scene.id, id);
    assert.equal(scene.version, version);
    assert.equal(isSenseiAssessmentVersion(version), true);
    assert.equal(isSenseiAssessmentVersion(source.version), false);
    assert.equal(scene.closing, source.closing);
    assert.equal(scene.steps.length, 3);
    for (const [index, step] of scene.steps.entries()) {
      assert.equal(step.id, source.steps[index].id);
      assert.equal(step.line, source.steps[index].line);
      assert.deepEqual(Object.keys(step).sort(), ['id', 'instruction', 'line']);
      assert.match(step.instruction, /\p{Script=Cyrillic}/u);
      assert.doesNotMatch(step.instruction, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
    }
  }
});

test('проверка в кафе требует горячий кофе, две чашки, зал и сахар', () => {
  const grade = (stepId, answer) => gradeSenseiAssessment(cafeAssessmentVersion, stepId, answer);
  for (const answer of ['ホットコーヒーを二杯お願いします。', '温かいコーヒーを２杯ください。']) {
    assert.equal(grade('order-tea', answer), 'accepted', answer);
  }
  for (const answer of ['アイスコーヒーを二杯お願いします。', 'ホットコーヒーを一杯お願いします。', 'ホットコーヒーをお願いします。']) {
    assert.equal(grade('order-tea', answer), 'retry', answer);
  }
  assert.equal(grade('takeaway', '店内でお願いします。'), 'accepted');
  assert.equal(grade('takeaway', 'ここで飲みます。'), 'accepted');
  assert.equal(grade('takeaway', '持ち帰りでお願いします。'), 'retry');
  assert.equal(grade('no-sugar', '砂糖を入れてください。'), 'accepted');
  assert.equal(grade('no-sugar', 'はい、お願いします。'), 'accepted');
  assert.equal(grade('no-sugar', '砂糖なしでお願いします。'), 'retry');
  assert.equal(grade('no-sugar', '砂糖を入れてください。やっぱり持ち帰りでお願いします。'), 'retry');
  assert.equal(grade('order-tea', 'ホットコーヒーを二杯お願いします。アイスコーヒーを二杯お願いします。'), 'review');
  assert.equal(grade('order-tea', '何がありますか。'), 'review');
  assert.equal(grade('order-tea', 'いつもと同じものをお願いします。'), 'review');
  assert.equal(grade('order-tea', 'Две чашки'), null);
});

test('проверка встречи требует восточный выход, 17:00 и явное согласие', () => {
  const grade = (stepId, answer) => gradeSenseiAssessment(meetingAssessmentVersion, stepId, answer);
  assert.equal(grade('meeting-place', '東口で会いましょう。'), 'accepted');
  assert.equal(grade('meeting-place', 'ひがしぐち'), 'accepted');
  assert.equal(grade('meeting-place', '駅の前で会いましょう。'), 'retry');
  assert.equal(grade('meeting-time', '午後五時にしましょう。'), 'accepted');
  assert.equal(grade('meeting-time', '１７：００でお願いします。'), 'accepted');
  assert.equal(grade('meeting-time', '午後三時に会いましょう。'), 'retry');
  assert.equal(grade('meeting-confirmation', 'はい、それで大丈夫です。'), 'accepted');
  assert.equal(grade('meeting-confirmation', '東口で午後五時で大丈夫です。'), 'accepted');
  assert.equal(grade('meeting-confirmation', '東口で午後五時に会いましょう。'), 'retry');
  assert.equal(grade('meeting-confirmation', 'やっぱり午後四時にしましょう。それで大丈夫です。'), 'retry');
  assert.equal(grade('meeting-confirmation', 'やっぱり駅の前で会いましょう。'), 'retry');
  assert.equal(grade('meeting-confirmation', 'それでは難しいです。'), 'retry');
  assert.equal(grade('meeting-confirmation', '東口はありますか？'), 'review');
  assert.equal(grade('meeting-confirmation', '今日は雨かもしれませんね。'), 'review');
  assert.equal(grade('meeting-place', '東口で会いましょう。駅の前で会いましょう。'), 'review');
  assert.equal(grade('order-tea', 'はい。'), null);
  assert.equal(gradeSenseiAssessment(meetingVersion, 'meeting-time', '午後五時'), null);
});

test('отчёт требует по одному результату каждого шага и сохраняет три разных статуса', () => {
  const evidence = {
    sessionId: 'session', completedAt: '2026-12-11T00:00:00Z',
    attempts: [{ stepId: 'no-sugar', outcome: 'review' }, { stepId: 'order-tea', outcome: 'accepted' },
      { stepId: 'takeaway', outcome: 'retry' }],
  };
  const report = buildSenseiAssessmentReport(cafeAssessmentVersion, evidence);
  assert.equal(report.sessionId, evidence.sessionId);
  assert.equal(report.completedAt, evidence.completedAt);
  assert.deepEqual(report.steps.map(step => [step.stepId, step.status]), [
    ['order-tea', 'confirmed'], ['takeaway', 'mismatch'], ['no-sugar', 'review'],
  ]);
  assert.ok(report.steps.every(step => step.title && step.explanation));
  assert.match(report.steps[2].explanation, /требует разбора/u);
  assert.equal(buildSenseiAssessmentReport(cafeAssessmentVersion, null), null);
  assert.equal(buildSenseiAssessmentReport(meetingAssessmentVersion, evidence), null);
  assert.equal(buildSenseiAssessmentReport(cafeAssessmentVersion, { ...evidence, attempts: [] }), null);
  assert.equal(buildSenseiAssessmentReport(cafeAssessmentVersion,
    { ...evidence, attempts: [...evidence.attempts.slice(0, 2), evidence.attempts[0]] }), null);
});
