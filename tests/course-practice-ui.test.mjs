import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  coursePracticeLink, deepPracticeCourseOrigin, isStudyRouteNotice, mountSenseiSession, preparationOrigin,
  readSenseiBudget, senseiSessionHref, studyEnding, studyStep,
} from '../public/sensei-session.js';

const wishesTopicId = 'n5-wishes-and-purpose';
const requestsTopicId = 'n4-requests-help-and-actions';
const course = { lessons: [] };
const requests = {
  kind: 'recovery-practice', action: 'course', topicId: requestsTopicId, level: 'N4', skillId: 'reading',
  blockId: 'practice-n4-minna-14-reading', title: 'Просьбы и помощь', minutes: 2, reason: 'Учебный блок курса.',
};
const wishes = {
  ...requests, topicId: wishesTopicId, level: 'N5', skillId: 'writing', blockId: 'practice-n5-wishes-writing',
};
const baseOrigin = step => '#/recovery-practice/' + step.blockId + '?from=course';
const params = href => new URLSearchParams(href.split('?')[1]);
const run = {
  duration: 120, remaining: 111, start: 117, run: '1797150000000-1caaef4f-2099-4095-9d26-af150f506c95',
  reviewOnly: false, finished: false,
};
const assigned = { ...run, step: '67d550c0-f31e-4af1-97b8-8d01c437d3c4', cost: 2, item: 0 };
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

test('Поддержанные фазы обоих пилотов сохраняют назначенный блок курса', () => {
  for (const [step, page] of [[wishes, 'wishes'], [requests, 'requests']]) {
    for (const [phase, action, label] of [
      ['intro', 'start', 'Открыть углублённую практику'], ['question', 'resume', 'Продолжить практику по теме'],
      ['feedback', 'resume', 'Продолжить практику по теме'], ['summary', 'test', 'К итоговой проверке'],
      ['summary', 'more', 'Ещё задания по теме'], ['summary', 'review', 'Повторить знакомые ситуации'],
    ]) {
      const current = studyStep({ ...step, practice: { page, action, phase } }, course);
      assert.equal(current.href.split('?')[0], '#/' + page);
      assert.deepEqual([...params(current.href)], [['origin', baseOrigin(step)]]);
      assert.equal(current.practicePage, page);
      assert.equal(current.courseHref, baseOrigin(step));
      assert.equal(current.label, label);
    }
  }
});

test('Запросы другой темы, навыка или контрольной фазы оставляют прежний переход', () => {
  const hint = { page: 'requests', action: 'resume', phase: 'question' };
  const without = { ...requests };
  for (const [override, practice] of [
    [{ topicId: undefined }, hint], [{ topicId: wishesTopicId }, hint],
    [{ skillId: 'grammar' }, hint], [{ blockId: 'practice-n4-minna-14-grammar' }, hint],
    [{ level: 'N3' }, hint], [{ action: 'resume' }, hint], [{ selected: true }, hint],
    [{ purpose: 'n4-entry' }, hint], [{ preparation: { phase: 'words', action: 'start' } }, hint],
    [{}, { ...hint, page: 'wishes' }], [{}, { ...hint, page: 'toString' }],
    [{}, { ...hint, phase: 'intro' }], [{}, { ...hint, phase: 'summary', action: 'delayed' }],
  ]) {
    const step = { ...without, ...override };
    assert.deepEqual(studyStep({ ...step, practice }, course), studyStep(step, course));
  }
  assert.deepEqual(studyStep(requests, course), { href: baseOrigin(requests), label: 'Продолжить курс' });
});

test('Переход из Sensei не списывает время, а доп. подготовка сохраняет курс без поручения Sensei', () => {
  const acceptsBlock = id => id === requests.blockId;
  const action = studyStep({ ...requests, practice: { page: 'requests', phase: 'intro', action: 'start' } }, course, assigned);
  const target = params(action.href).get('origin');
  assert.equal(action.courseHref, target);
  assert.deepEqual(readSenseiBudget(params(action.href), 'session'), run);
  assert.deepEqual(readSenseiBudget(params(target), 'session'), assigned);
  assert.equal(deepPracticeCourseOrigin('requests', target, acceptsBlock), target);

  const forPreparation = preparationOrigin(action.href, acceptsBlock, undefined, 'requests');
  const preparedTarget = params(forPreparation).get('origin');
  assert.ok(forPreparation.length <= 550);
  assert.equal(preparedTarget.split('?')[0], target.split('?')[0]);
  assert.equal(params(preparedTarget).get('from'), 'course');
  assert.deepEqual(readSenseiBudget(params(forPreparation), 'session'), run);
  assert.deepEqual(readSenseiBudget(params(preparedTarget), 'session'), run);
  const stored = new URLSearchParams({ origin: forPreparation }).get('origin');
  assert.equal(preparationOrigin(stored, acceptsBlock, undefined, 'requests'), forPreparation);

  const external = 'https://outside.invalid/anything';
  for (const invalid of [external, '#/requests?origin=' + encodeURIComponent(target), baseOrigin(wishes),
    baseOrigin({ blockId: 'practice-n4-minna-14-grammar' }), target.replace('from=course', 'from=review'),
    target + '&purpose=n4-entry', target + '&view=example']) {
    assert.equal(deepPracticeCourseOrigin('requests', invalid, () => true), null, invalid);
  }
  assert.equal(deepPracticeCourseOrigin('requests', target, () => false), null);
  const malicious = '#/requests?' + new URLSearchParams({ origin: '#/requests?origin=' + encodeURIComponent(target) });
  assert.equal(preparationOrigin(malicious, acceptsBlock, undefined, 'requests'), '#/requests');
  assert.equal(preparationOrigin(forPreparation.padEnd(551, 'x'), acceptsBlock, undefined, 'requests'), null);
});

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
function appScope(names, globals) {
  const functions = names.map(name => {
    const start = app.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name);
    return app.slice(start, app.indexOf('\n}', start) + 2);
  });
  const scope = { course, URLSearchParams, studyStep, preparationOrigin, deepPracticeCourseOrigin,
    coursePracticeLink, isStudyRouteNotice, studyEnding, escape, wishesTopicId, requestsTopicId, ...globals };
  runInNewContext(functions.join('\n'), scope, { filename: 'public/app.js' });
  return scope;
}

test('Верхний экран пилота восстанавливает только проверенный адрес назначенного блока', () => {
  const action = studyStep({ ...requests, practice: { page: 'requests', phase: 'question', action: 'resume' } }, course, assigned);
  const scope = appScope(['readRoute', 'wishesPage'], {
    location: { hash: action.href },
    lessonTopics: new Map([[requestsTopicId, { blocks: [requests.blockId] }], [wishesTopicId, { blocks: [wishes.blockId] }]]),
  });
  scope.route = scope.readRoute();
  assert.equal(scope.route.courseHref, action.courseHref);
  const markup = scope.wishesPage();
  assert.ok(markup.indexOf('data-course-practice-continue') < markup.indexOf('id="wishes"'));
  assert.ok(markup.includes('href="' + escape(action.courseHref) + '">Продолжить курс</a>'));

  for (const invalid of ['#/requests?' + new URLSearchParams({ origin: baseOrigin(wishes) }),
    action.href.replace('#/requests', '#/requests/extra'), action.href.padEnd(551, 'x')]) {
    scope.location.hash = invalid;
    scope.route = scope.readRoute();
    assert.equal(scope.route.courseHref, null);
    assert.doesNotMatch(scope.wishesPage(), /data-course-practice-continue/u);
  }
});

test('Главная и Сегодня передают панели только действительно показанного пилота', () => {
  const choices = [];
  const step = { ...requests, practice: { page: 'requests', phase: 'feedback', action: 'resume' } };
  const action = studyStep(step, course);
  const decorations = { wishes: { action: 'delayed' }, requests: { action: 'delayed' } };
  const scope = appScope(['homeStepButton', 'planStepLink', 'planContent'], {
    button: (href, label) => '<a href="' + href + '">' + label + '</a>',
    preparationLinks: () => '',
    practicePanels: (data, _, pendingOnly, budget, hiddenPage) => {
      choices.push({ pendingOnly, budget, hiddenPage, wishes: data.wishes, requests: data.requests });
      return '';
    },
    format: String, cardText: escape,
  });
  assert.match(scope.homeStepButton({ ...action, ...decorations }), /data-course-practice-continue/u);
  const data = { steps: [step], nextRecovery: step, deferred: { errors: 0, cards: 0, transfers: 0 }, ...decorations };
  const today = scope.planContent({ page: 'today', data });
  assert.equal((today.match(/data-course-practice-continue/gu) ?? []).length, 1);
  assert.match(today, /data-today-primary>Продолжить практику по теме/u);
  const deferred = scope.planContent({ page: 'today', data: { ...data, steps: [] } });
  assert.match(deferred, /data-today-primary>Продолжить практику по теме/u);
  for (const choice of choices) assert.deepEqual(choice,
    { pendingOnly: false, budget: undefined, hiddenPage: 'requests', ...decorations });
});

test('Sensei сохраняет очередь, вторичный маршрут, следующее явное действие и панель отложенной проверки', async () => {
  const practice = { ...requests, practice: { page: 'requests', phase: 'question', action: 'resume' } };
  const due = { kind: 'transfers', title: 'Повторение', reason: 'Наступил срок.', minutes: 2, limit: 1 };
  const originals = Object.getOwnPropertyDescriptors(globalThis);
  try {
    for (const [steps, nextRecovery, primary, hidden] of [
      [[practice], undefined, 'Продолжить практику по теме', 'requests'],
      [[due, practice], undefined, 'Пройти отложенные проверки', undefined],
      [[due], practice, 'Пройти отложенные проверки', 'requests'],
      [[], practice, 'Продолжить практику по теме', 'requests'],
    ]) {
      const budget = steps.length ? run : { ...run, remaining: 0 };
      const panels = [];
      Object.assign(globalThis, {
        document: { activeElement: null }, location: { hash: senseiSessionHref(budget) }, window: new EventTarget(),
      });
      const root = { isConnected: true, addEventListener() {}, contains() { return false; } };
      const close = mountSenseiSession(root, {
        profileId: 'fixture', budget, escape, course,
        request: async () => ({
          profileId: 'fixture', duration: budget.duration, minutes: budget.remaining, durations: [120], steps, nextRecovery,
          ending: { status: 'time' }, review: { errors: 0, cards: 0, transfers: 1 },
          wishes: { action: 'delayed' }, requests: { action: 'resume' },
        }),
        practicePanels: (data, _, pendingOnly, returnBudget, hiddenPage) => {
          panels.push({ pendingOnly, returnBudget, hiddenPage, wishes: data.wishes });
          return '';
        },
      });
      try {
        await setImmediate();
        assert.match(root.innerHTML, new RegExp('data-sensei-session-next>' + primary, 'u'));
        assert.equal(root.innerHTML.includes('data-course-practice-continue'), Boolean(hidden));
        assert.deepEqual(panels, [{ pendingOnly: true, returnBudget: { ...budget, step: undefined },
          hiddenPage: hidden, wishes: { action: 'delayed' } }]);
      } finally { close(); }
    }
  } finally {
    for (const key of ['document', 'location', 'window']) {
      if (originals[key]) Object.defineProperty(globalThis, key, originals[key]);
      else delete globalThis[key];
    }
  }
});
