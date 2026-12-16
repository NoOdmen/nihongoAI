import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { courseFinalStep, textCourseFinal, withCoursePractice } from '../lib/course-practice.mjs';
import { coursePracticeRoute, selectCourseContinuation } from '../lib/recovery-next-step.mjs';
import { deepPracticeCourseOrigin, readSenseiBudget, studyStep } from '../public/sensei-session.js';
import { mountWishes } from '../public/wishes.js';

const topic = { id: 'n5-wishes-and-purpose', level: 'N5', title: 'Желания и цель движения' };
const base = 'practice-n5-wishes';
const ready = {
  title: topic.title, description: 'Практика пройдена. Проверьте себя на новых ситуациях без подсказок.',
  version: 'wishes-v1', step: 'summary', actions: ['test', 'more', 'review'],
  stats: { unique: 11, answered: 11, independent: 11, correct: 7, total: 117,
    passed: true, finalPassed: false, mastered: false },
};
const practice = { page: 'wishes', view: ready, freshFinal: true };
const skills = ['grammar', 'reading', 'writing', 'listening', 'speaking'];
const route = skills.map(skillId => ({ id: base + '-' + skillId, skillId, topicId: topic.id, title: skillId }));
const byTopicSkill = new Map(route.map(block => [topic.id + ':' + block.skillId, block]));
const escape = text => String(text).replace(/[&<>"']/gu, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

test('После пройденной тренировки курс отдаёт чтение, письмо и медиа, затем свежий итог', () => {
  const passedIds = new Set([route[0].id]);
  const passed = block => passedIds.has(block.id);
  let progress = practice;
  const blocks = new Map(route.map(block => [block.id, block]));
  const select = ({ writtenOnly = false, voiceAvailable = true } = {}) => {
    const next = selectCourseContinuation({
      topics: new Map([[topic.id, topic]]),
      getRoute: item => coursePracticeRoute({ topic: item, written: route.slice(0, 3), byTopicSkill, voiceAvailable, writtenOnly }),
      blocks, passed, latest: block => passed(block) ? { status: 'correct' } : undefined,
      positions: [{ edition: 2, volume: 'I', lesson: 13, title: topic.title, topicIds: [topic.id] }],
      getCourseFinal: item => courseFinalStep(item, progress),
    });
    return withCoursePractice(next, {
      automaticCourse: true, firstBlockFor: () => route[0].id,
      previousBlockFor: (_topicId, blockId) => {
        const previous = route[route.findIndex(block => block.id === blockId) - 1];
        return passed(previous) ? { ...previous, status: 'correct' } : undefined;
      },
      practiceFor: () => progress, hasLaterWork: () => false,
    });
  };
  for (const [index, block] of route.entries()) {
    if (index === 0) continue;
    const step = select();
    assert.equal(step.kind, 'recovery-practice');
    assert.equal(step.blockId, block.id);
    assert.equal(step.practice, undefined);
    assert.equal(passed(block), false);
    if (block.skillId === 'listening') {
      const fallback = textCourseFinal(step, select({ writtenOnly: true }), topic.id);
      assert.equal(fallback.textOnly, true);
      assert.equal(fallback.practice.action, 'test');
    }
    if (block.skillId === 'speaking') {
      assert.equal(select({ voiceAvailable: false }).kind, 'course-final');
    }
    passedIds.add(block.id);
  }
  assert.deepEqual(select().practice, { page: 'wishes', action: 'test', phase: 'summary' });
  progress = { ...practice, activeFinal: true, view: { ...ready, step: 'question', actions: ['answer', 'skip'] } };
  assert.deepEqual(select().practice, { page: 'wishes', action: 'resume', phase: 'question', testing: true });
});

async function practiceMarkup(view, options = {}) {
  const root = Object.assign(new EventTarget(), { isConnected: true, setAttribute() {}, querySelector() { return null; } });
  const calls = [];
  const close = mountWishes(root, {
    topicId: topic.id, profileId: 'synthetic', sessionContext: () => 'session', escape, ...options,
    request: async (path, request) => {
      calls.push({ path, method: request.method });
      return { ...view, profileId: 'synthetic', attemptContext: 'attempt', revision: 1 };
    },
  });
  try {
    await setImmediate();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, undefined);
    return root.innerHTML;
  } finally { close(); }
}

test('В итогах курса первым действием становится исходный блок с остатком Sensei', async () => {
  const budget = { duration: 20, remaining: 7, start: 17, spent: 10, run: '1797150000000-12345678-1234-4234-8234-123456789012' };
  const assigned = { ...budget, step: '67d550c0-f31e-4af1-97b8-8d01c437d3c4', cost: 2, item: 1 };
  const course = { lessons: [], diagnostic: [] };
  for (const skillId of ['reading', 'writing']) {
    const block = byTopicSkill.get(topic.id + ':' + skillId);
    const step = { ...block, blockId: block.id, kind: 'recovery-practice', action: 'course', level: topic.level,
      practice: { page: 'wishes', action: 'resume', phase: 'feedback' } };
    const { courseHref: origin } = studyStep(step, course, assigned);
    const courseHref = deepPracticeCourseOrigin('wishes', origin, id => id === block.id);
    assert.ok(courseHref);
    const params = new URLSearchParams(courseHref.split('?')[1]);
    const actualBudget = readSenseiBudget(params, 'session');
    assert.deepEqual([actualBudget.remaining, actualBudget.run, actualBudget.start], [7, budget.run, 17]);
    assert.deepEqual([actualBudget.step, actualBudget.cost, actualBudget.item], [assigned.step, 2, 1]);
    const markup = await practiceMarkup(ready, { courseHref, budget });
    assert.match(markup, /После чтения и письма.*доступные задания по аудированию и говорению\. Затем откроется итоговая проверка/u);
    assert.ok(markup.includes('class="button primary" data-course-practice-continue href="' + escape(courseHref) + '"'));
    assert.equal((markup.match(/data-course-practice-continue/gu) ?? []).length, 1);
    assert.doesNotMatch(markup, /data-wishes-action="test"/u);
    for (const action of ['more', 'review']) assert.match(markup, new RegExp('data-wishes-action="' + action + '"', 'u'));
    assert.ok(markup.indexOf('data-course-practice-continue') < markup.indexOf('data-wishes-action="more"'));
  }
});

test('Ручной экран и назначенная итоговая проверка сохраняют тест, а открытый тест сохраняет вопрос', async () => {
  const origin = '#/recovery-practice/' + base + '-reading?from=course';
  const wrongTopic = origin.replace(base, 'practice-n5-identity');
  assert.equal(deepPracticeCourseOrigin('wishes', wrongTopic, () => true), null);
  for (const options of [{}, { courseHref: null }, { courseFinal: 'final' }]) {
    const markup = await practiceMarkup(ready, options);
    assert.match(markup, /class="button primary"\s+data-wishes-action="test"/u);
    assert.doesNotMatch(markup, /data-course-practice-continue/u);
  }
  const training = await practiceMarkup({ ...ready, actions: ['more'], stats: { ...ready.stats, passed: false } }, { courseHref: origin });
  assert.match(training, /class="button outline" data-course-practice-continue/u);
  assert.match(training, /class="button primary"\s+data-wishes-action="more"/u);
  const assessment = await practiceMarkup({ ...ready, step: 'question', actions: ['answer', 'skip', 'help'],
    question: { id: 'active', section: 'final', kind: 'input', prompt: 'Составьте ответ.' },
  }, { courseHref: origin });
  assert.match(assessment, /Составьте ответ\./u);
  assert.match(assessment, /data-wishes-action="answer"/u);
  assert.match(assessment, /data-wishes-action="skip"/u);
  assert.doesNotMatch(assessment, /data-wishes-action="help"/u);
  assert.match(assessment, /class="button outline" data-course-practice-continue/u);
});
