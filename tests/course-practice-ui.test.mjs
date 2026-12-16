import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { practiceTopicByPage, practiceTopics } from '../public/practice-topics.js';
import { mountRecovery } from '../public/recovery.js';
import { mountRecoveryPractice } from '../public/recovery-practice.js';
import {
  coursePracticeLink, deepPracticeCourseOrigin, isStudyRouteNotice, mountSenseiSession, nextStudyDate, preparationOrigin,
  readSenseiBudget, senseiSessionHref, studyEnding, studyStep,
} from '../public/sensei-session.js';
import { mountWishes, practicePanels } from '../public/wishes.js';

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
const beginnerPractice = [
  ['identity', 'n5-nominal-identity', 'practice-n5-identity-reading'],
  ['objects', 'n5-reference-and-possession', 'practice-n5-reference-reading'],
  ['places', 'n5-place-origin-and-price', 'practice-n5-place-reading'],
  ['routine', 'n5-time-and-polite-verbs', 'practice-n5-routine-reading'],
  ['travel', 'n5-travel-and-companions', 'practice-n5-journey-reading'],
  ['invitations', 'n5-actions-and-invitations', 'practice-n5-invitation-reading'],
  ['giving', 'n5-means-and-giving', 'practice-n5-means-reading'],
  ['adjectives', 'n5-adjective-description', 'practice-n5-adjective-reading'],
  ['preferences', 'n5-preferences-understanding-and-reasons', 'practice-n5-preference-reading'],
  ['presence', 'n5-presence-and-location', 'practice-n5-location-reading'],
  ['quantity', 'n5-quantity-duration-frequency', 'practice-n5-quantity-reading'],
  ['comparison', 'n5-past-descriptions-and-comparison', 'practice-n5-comparison-reading'],
].map(([page, topicId, blockId]) => [{ ...requests, topicId, blockId, level: 'N5' }, page]);
const firstVolumePractice = [
  ['permission', 'n4-permission-and-state', 'practice-n4-minna-15-reading'],
  ['sequence', 'n4-sequences-and-descriptions', 'practice-n4-minna-16-reading'],
  ['obligations', 'n4-negative-requests-and-obligations', 'practice-n4-minna-17-reading'],
  ['abilities', 'n4-abilities-and-hobbies', 'practice-n4-minna-18-reading'],
  ['experience', 'n4-experience-and-changes', 'practice-n4-minna-19-reading'],
  ['plain', 'n4-plain-conversation', 'practice-n4-minna-20-reading'],
  ['opinions', 'n4-opinions-and-quotes', 'practice-n4-minna-21-reading'],
  ['modifiers', 'n4-noun-modifiers', 'practice-n4-minna-22-reading'],
  ['timing', 'n4-time-and-results', 'practice-n4-minna-23-reading'],
  ['favors', 'n4-favors-and-gifts', 'practice-n4-minna-24-reading'],
  ['conditions', 'n4-conditional-plans', 'practice-n4-minna-25-reading'],
].map(([page, topicId, blockId]) => [{ ...requests, topicId, blockId }, page]);
const secondVolumePractice = [
  ['explanations', 'n4-explanations-and-help', 'practice-n4-minna-26-reading'],
  ['potential', 'n4-potential-and-perception', 'practice-n4-minna-27-reading'],
  ['habits', 'n4-habits-and-reasons', 'practice-n4-minna-28-reading'],
  ['mishaps', 'n4-resulting-states-and-mishaps', 'practice-n4-minna-29-reading'],
  ['arrangements', 'n4-preparations-and-arrangements', 'practice-n4-minna-30-reading'],
  ['intentions', 'n4-intentions-and-schedules', 'practice-n4-minna-31-reading'],
  ['advice', 'n4-advice-and-probability', 'practice-n4-minna-32-reading'],
  ['messages', 'n4-signs-and-messages', 'practice-n4-minna-33-reading'],
  ['instructions', 'n4-instructions-and-order', 'practice-n4-minna-34-reading'],
  ['provisos', 'n4-conditions-and-advice', 'practice-n4-minna-35-reading'],
  ['efforts', 'n4-goals-and-efforts', 'practice-n4-minna-36-reading'],
  ['passive', 'n4-passive-events', 'practice-n4-minna-37-reading'],
  ['nominalization', 'n4-actions-as-topics', 'practice-n4-minna-38-reading'],
  ['causes', 'n4-causes-and-reactions', 'practice-n4-minna-39-reading'],
  ['inquiries', 'n4-indirect-questions-and-trials', 'practice-n4-minna-40-reading'],
  ['courtesies', 'n4-polite-gifts-and-help', 'practice-n4-minna-41-reading'],
  ['purposes', 'n4-purpose-and-use', 'practice-n4-minna-42-reading'],
  ['appearances', 'n4-appearances-and-returns', 'practice-n4-minna-43-reading'],
  ['excess', 'n4-excess-ease-and-change', 'practice-n4-minna-44-reading'],
  ['setbacks', 'n4-contingencies-and-setbacks', 'practice-n4-minna-45-reading'],
  ['stages', 'n4-stages-and-expectations', 'practice-n4-minna-46-reading'],
  ['reports', 'n4-reports-and-clues', 'practice-n4-minna-47-reading'],
  ['assignments', 'n4-instructions-and-permission', 'practice-n4-minna-48-reading'],
  ['respect', 'n4-respectful-actions', 'practice-n4-minna-49-reading'],
  ['humility', 'n4-humble-messages', 'practice-n4-minna-50-reading'],
].map(([page, topicId, blockId]) => [{ ...requests, topicId, blockId }, page]);
const newerPractice = [...firstVolumePractice, ...secondVolumePractice];
const practiceCases = [...beginnerPractice, [wishes, 'wishes'], [requests, 'requests'], ...newerPractice];
const baseOrigin = step => '#/recovery-practice/' + step.blockId + '?from=course';
const params = href => new URLSearchParams(href.split('?')[1]);
const run = {
  duration: 120, remaining: 111, start: 117, run: '1797150000000-1caaef4f-2099-4095-9d26-af150f506c95',
  reviewOnly: false, finished: false,
};
const assigned = { ...run, step: '67d550c0-f31e-4af1-97b8-8d01c437d3c4', cost: 2, item: 0 };
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

test('Итог Sensei показывает оба срока независимо от очередности и совпадения дат', async t => {
  const first = '2026-12-19T05:03:00Z';
  const later = '2026-12-20T23:43:00Z';
  const budget = { ...run, finished: true };
  for (const [name, value] of Object.entries({
    window: new EventTarget(), document: { activeElement: null }, location: { hash: senseiSessionHref(budget) },
  })) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => { if (saved) Object.defineProperty(globalThis, name, saved); else delete globalThis[name]; });
    globalThis[name] = value;
  }
  for (const [card, transfer] of [[later, first], [first, later], [first, first], [null, first], [first, null], [null, null]]) {
    const root = { isConnected: true, addEventListener() {}, querySelector: () => ({ focus() {} }), contains() { return false; } };
    const close = mountSenseiSession(root, {
      profileId: 'fixture', budget, escape, course,
      request: async () => ({
        profileId: 'fixture', duration: budget.duration, minutes: budget.remaining, durations: [120], steps: [],
        ending: { status: 'time' }, review: { errors: 0, cards: 0, transfers: 0 },
        nextAt: [card, transfer].filter(Boolean).sort()[0] ?? null, nextDueAt: card,
        ...(transfer && { transfers: { due: 0, nextDueAt: transfer } }),
      }),
    });
    try {
      await setImmediate();
      assert.match(root.innerHTML, /Итог занятия/u);
      const repeat = 'Ближайший новый срок повторения';
      const delayed = 'Ближайшая отложенная проверка откроется';
      assert.equal(root.innerHTML.includes(repeat), Boolean(card));
      assert.equal(root.innerHTML.includes(delayed), Boolean(transfer));
      if (card) assert.ok(root.innerHTML.includes(repeat + ' — ' + nextStudyDate(card)));
      if (transfer) assert.ok(root.innerHTML.includes(delayed + ' ' + nextStudyDate(transfer)));
    } finally { close(); }
  }
});

test('Поддержанные фазы практики 1–50 сохраняют назначенный блок курса', () => {
  for (const [step, page] of practiceCases) {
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
    [{}, { ...hint, page: 'wishes' }], [{}, { ...hint, page: 'permission' }], [{}, { ...hint, page: 'toString' }],
    [{ topicId: undefined }, { ...hint, page: 'toString' }],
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

  for (const [step, page] of [...beginnerPractice, ...newerPractice]) {
    const { href, courseHref } = studyStep({ ...step, practice: { page, phase: 'intro', action: 'start' } }, course, assigned);
    const forPreparation = preparationOrigin(href, block => block === step.blockId, undefined, page);
    assert.ok(forPreparation.length <= 550);
    assert.deepEqual(readSenseiBudget(params(href), 'session'), run);
    assert.deepEqual(readSenseiBudget(params(courseHref), 'session'), assigned);
    assert.deepEqual(readSenseiBudget(params(forPreparation), 'session'), run);
    assert.deepEqual(readSenseiBudget(params(params(forPreparation).get('origin')), 'session'), run);
    assert.equal(deepPracticeCourseOrigin(page, baseOrigin(requests), () => true), null);
    assert.equal(preparationOrigin(href, () => true, undefined, 'requests'), null);
  }
});

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
function appScope(names, globals) {
  const functions = names.map(name => {
    const start = app.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name);
    return app.slice(start, app.indexOf('\n}', start) + 2);
  });
  const scope = { course, URLSearchParams, studyStep, preparationOrigin, deepPracticeCourseOrigin,
    coursePracticeLink, isStudyRouteNotice, studyEnding, escape, practiceTopicByPage, ...globals };
  runInNewContext(functions.join('\n'), scope, { filename: 'public/app.js' });
  return scope;
}

test('Общий экран восстанавливает только проверенный адрес назначенного блока своей темы', () => {
  const lessonTopics = new Map(practiceCases.map(([step]) => [step.topicId, { blocks: [step.blockId] }]));
  for (const [index, [step, page]] of practiceCases.entries()) {
    const action = studyStep({ ...step, practice: { page, phase: 'question', action: 'resume' } }, course, assigned);
    const scope = appScope(['readRoute', 'wishesPage'], { location: { hash: action.href }, lessonTopics });
    scope.route = scope.readRoute();
    assert.equal(scope.route.courseHref, action.courseHref);
    assert.equal(scope.route.practiceTopic.topicId, step.topicId);
    const markup = scope.wishesPage(scope.route.practiceTopic.title);
    assert.ok(markup.includes('id="wishes"'));
    assert.doesNotMatch(markup, /К восстановлению/u);

    const [other, otherPage] = practiceCases[(index + 1) % practiceCases.length];
    assert.deepEqual(studyStep({ ...step, practice: { page: otherPage, phase: 'question', action: 'resume' } }, course),
      studyStep(step, course));
    for (const invalid of ['#/' + page + '?' + new URLSearchParams({ origin: baseOrigin(other), topic: other.topicId }),
      action.href.padEnd(551, 'x')]) {
      scope.location.hash = invalid;
      scope.route = scope.readRoute();
      assert.equal(scope.route.practiceTopic.topicId, step.topicId);
      assert.equal(scope.route.courseHref, null);
      assert.doesNotMatch(scope.wishesPage(scope.route.practiceTopic.title), /data-course-practice-continue/u);
    }
    scope.location.hash = action.href.replace('#/' + page, '#/' + page + '/extra');
    assert.equal(scope.readRoute().page, 'home');
  }
});

for (const group of [beginnerPractice.slice(-3), firstVolumePractice.slice(-5, -2), firstVolumePractice.slice(-3),
  secondVolumePractice.slice(0, 3), secondVolumePractice.slice(3, 6), secondVolumePractice.slice(6, 9),
  secondVolumePractice.slice(9, 12), secondVolumePractice.slice(12, 15), secondVolumePractice.slice(15, 18), secondVolumePractice.slice(18, 21), secondVolumePractice.slice(21, 24), secondVolumePractice.slice(-3)]) {
  test('Главная и Сегодня учитывают основной переход · ' + group[1][1], () => {
    const choices = [];
    const [[first, firstPage], [active, activePage], [last, lastPage]] = group;
    const step = { ...active, practice: { page: activePage, phase: 'feedback', action: 'resume' } };
    const action = studyStep(step, course);
    const decorations = { wishes: { action: 'delayed' }, requests: { action: 'delayed' },
      [firstPage]: { action: 'resume', title: first.title, description: first.reason },
      [activePage]: { action: 'resume', title: active.title, description: active.reason },
      [lastPage]: { action: 'delayed', title: last.title, description: last.reason } };
    const scope = appScope(['homeStepButton', 'planStepLink', 'planContent'], {
      button: (href, label) => '<a href="' + href + '">' + label + '</a>',
      preparationLinks: () => '',
      practicePanels: (data, _, pendingOnly, budget, hiddenPage) => {
        choices.push({ pendingOnly, budget, hiddenPage });
        return practicePanels(data, escape, pendingOnly, budget, hiddenPage);
      },
      format: String, cardText: escape,
    });
    const home = scope.homeStepButton({ ...action, plan: decorations });
    assert.match(home, /data-course-practice-continue/u);
    const data = { steps: [step], nextRecovery: step, deferred: { errors: 0, cards: 0, transfers: 0 }, ...decorations };
    const today = scope.planContent({ page: 'today', data });
    assert.equal((today.match(/data-course-practice-continue/gu) ?? []).length, 1);
    assert.match(today, /data-today-primary>Продолжить практику по теме/u);
    const deferred = scope.planContent({ page: 'today', data: { ...data, steps: [] } });
    assert.match(deferred, /data-today-primary>Продолжить практику по теме/u);
    for (const markup of [home, today, deferred]) {
      assert.ok(markup.includes('href="#/' + firstPage + '"'));
      assert.ok(markup.includes('href="#/' + lastPage + '"'));
      assert.ok(!markup.includes('id="' + activePage + '-plan-title"'));
    }
    for (const choice of choices) assert.deepEqual(choice, { pendingOnly: false, budget: undefined, hiddenPage: activePage });
  });

  test('Sensei сохраняет очередь, вторичный маршрут, явное действие и отложенную проверку · ' + group[2][1], async () => {
    const [[, delayedPage], , [last, page]] = group;
    const practice = { ...last, practice: { page, phase: 'question', action: 'resume' } };
    const due = { kind: 'transfers', title: 'Повторение', reason: 'Наступил срок.', minutes: 2, limit: 1 };
    const delayed = { action: 'delayed', title: delayedPage, description: 'Пора вернуться к повторной проверке.' };
    const originals = Object.getOwnPropertyDescriptors(globalThis);
    try {
      for (const [steps, nextRecovery, primary, hidden] of [
        [[practice], undefined, 'Продолжить практику по теме', page],
        [[due, practice], undefined, 'Пройти отложенные проверки', undefined],
        [[due], practice, 'Пройти отложенные проверки', page],
        [[], practice, 'Продолжить практику по теме', page],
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
            [delayedPage]: delayed, [page]: { action: 'resume' },
          }),
          practicePanels: (data, _, pendingOnly, returnBudget, hiddenPage) => {
            panels.push({ pendingOnly, returnBudget, hiddenPage, delayed: data[delayedPage] });
            return practicePanels(data, escape, pendingOnly, returnBudget, hiddenPage);
          },
        });
        try {
          await setImmediate();
          assert.match(root.innerHTML, new RegExp('data-sensei-session-next>' + primary, 'u'));
          assert.equal(root.innerHTML.includes('data-course-practice-continue'), Boolean(hidden));
          assert.ok(root.innerHTML.includes('href="#/' + delayedPage + '?session=120&amp;remaining=' + budget.remaining));
          assert.deepEqual(panels, [{ pendingOnly: true, returnBudget: { ...budget, step: undefined },
            hiddenPage: hidden, delayed }]);
        } finally { close(); }
      }
    } finally {
      for (const key of ['document', 'location', 'window']) {
        if (originals[key]) Object.defineProperty(globalThis, key, originals[key]);
        else delete globalThis[key];
      }
    }
  });
}

function practiceRoot(key = 'wishesAction') {
  const listeners = new Map();
  return {
    isConnected: true,
    setAttribute() {},
    querySelector() { return null; },
    addEventListener(type, listener, { signal }) {
      listeners.set(type, listener);
      signal.addEventListener('abort', () => listeners.delete(type), { once: true });
    },
    click(action) { listeners.get('click')?.({ target: { closest: () => ({ dataset: { [key]: action } }) } }); },
  };
}

test('Текстовый выход с говорения ждёт подтверждения и повторяет тот же пропуск', async () => {
  const root = practiceRoot('practiceAction');
  const blockId = 'practice-n4-minna-14-speaking';
  const sourceHash = '#/recovery-practice/' + blockId + '?from=course';
  const oldLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { hash: sourceHash } });
  const commands = [];
  const close = mountRecoveryPractice(root, {
    blockId, fromCourse: true, sourceHash, profileId: 'fixture', escape, glossaryButton: () => '',
    async request(path, { method = 'GET', body }) {
      if (path === 'recovery-practice?block=' + blockId) return {
        profileId: 'fixture', attemptContext: 'block-context', attemptRevision: 0, reviews: [],
        block: { id: blockId, topicId: requestsTopicId, level: 'N4', skillId: 'speaking', title: 'Говорение',
          topicTitle: 'Просьбы', version: 'block-v1', explanation: 'Пример', example: { ja: '例', ru: 'Пример' },
          exercise: { id: 'speech', kind: 'input', spoken: true, prompt: 'Скажите фразу.' } },
        route: { position: 5, total: 5, final: { kind: 'course-final', action: 'course', topicId: requestsTopicId, level: 'N4',
          textOnly: true, practice: { page: 'requests', phase: 'intro', action: 'start' } } },
      };
      if (method === 'GET') {
        assert.equal(path, 'requests?course=final-text');
        return { profileId: 'fixture', attemptContext: 'practice-context', revision: 3, version: 'requests-v1',
          canDeclineCourseFinal: true, courseFinalTextAvailable: true };
      }
      assert.equal(path, 'requests');
      commands.push(JSON.parse(body));
      if (commands.length === 1) throw new Error('Потеря подтверждения');
      return { revision: 4 };
    },
  });
  try {
    await setImmediate();
    root.click('start');
    assert.match(root.innerHTML, /data-practice-action="final-text"/u);
    root.click('final-text');
    await setImmediate();
    assert.match(root.innerHTML, /Повторить отправку/u);
    assert.equal(location.hash, sourceHash);
    root.click('final-text');
    await setImmediate();
    assert.equal(commands.length, 2);
    assert.deepEqual(commands[0], commands[1]);
    assert.equal(commands[1].action, 'continue-course-final-text');
    assert.equal(commands[1].attemptContext, 'practice-context');
    assert.equal(location.hash, '#/requests?course=final-text');
  } finally {
    close();
    if (oldLocation) Object.defineProperty(globalThis, 'location', oldLocation);
    else delete globalThis.location;
  }
});

test('Отказ от итоговой формы использует ту же транзакцию после потери подтверждения', async () => {
  const root = practiceRoot();
  const window = new EventTarget();
  window.location = { hash: '#/requests?course=final' };
  root.ownerDocument = { defaultView: window };
  const commands = [];
  const view = {
    version: 'requests-v1', profileId: 'fixture', attemptContext: 'attempt', revision: 3,
    title: 'Практика', description: 'Самостоятельное задание', step: 'summary', actions: ['test'],
    canDeclineCourseFinal: true,
    stats: { unique: 1, total: 3, answered: 0, independent: 0, correct: 0, passed: true, mastered: false },
  };
  const close = mountWishes(root, {
    topicId: requestsTopicId, courseFinal: 'final', profileId: 'fixture', sessionContext: () => 'session', escape,
    onAnswer: () => assert.fail('Отказ не является ответом'),
    async request(path, { method = 'GET', body }) {
      if (method === 'GET') {
        assert.equal(path, 'requests?course=final');
        return view;
      }
      commands.push(JSON.parse(body));
      if (commands.length === 1) throw new Error('Потеря подтверждения');
      return { ...view, revision: 4, canDeclineCourseFinal: undefined };
    },
  });
  try {
    await setImmediate();
    assert.match(root.innerHTML, /data-wishes-action="decline-course-final"/u);
    root.click('decline-course-final');
    await setImmediate();
    assert.match(root.innerHTML, /data-wishes-action="retry"/u);
    assert.equal(window.location.hash, '#/requests?course=final');
    root.click('retry');
    await setImmediate();
    assert.equal(commands.length, 2);
    assert.deepEqual(commands[0], commands[1]);
    assert.equal(commands[1].action, 'decline-course-final');
    assert.equal(commands[1].courseFinal, 'final');
    assert.equal(commands[1].answer, undefined);
    assert.equal(window.location.hash, '#/today');
  } finally { close(); }
});

test('Один экран открывает правильный API и скрывает помощь во время итоговой и повторной проверки', async () => {
  for (const [step, page] of practiceCases) {
    const root = practiceRoot();
    const calls = [];
    const view = {
      version: page + '-v1', profileId: 'fixture', attemptContext: 'attempt', revision: 3,
      title: 'Практика', description: 'Самостоятельное задание', step: 'question',
      question: { id: 'check-1', section: ['objects', 'travel', 'adjectives', 'quantity', 'sequence', 'experience', 'modifiers', 'conditions',
        'potential', 'arrangements', 'messages', 'efforts', 'causes', 'purposes', 'setbacks', 'assignments', 'humility'].includes(page)
        ? 'delayed' : 'final',
        kind: 'input', prompt: 'Условие' },
      actions: ['answer', 'help', 'easy', 'skip'], help: { text: 'Учебная подсказка' },
      stats: { unique: 1, total: 3, answered: 0, independent: 0, correct: 0, passed: false, mastered: false },
    };
    const close = mountWishes(root, {
      topicId: step.topicId, profileId: 'fixture', sessionContext: () => 'session', escape, budget: run,
      async request(path, { method = 'GET', body }) {
        calls.push({ path, method, body: JSON.parse(body ?? 'null') });
        return method === 'POST' ? { ...view, revision: 4, step: 'summary', question: undefined, actions: [] } : view;
      },
    });
    try {
      await setImmediate();
      assert.match(root.innerHTML, /data-wishes-action="answer"/u);
      assert.match(root.innerHTML, /data-wishes-action="skip"/u);
      assert.doesNotMatch(root.innerHTML, /Учебная подсказка|wishes-help|data-wishes-action="(?:help|easy)"|lesson-preparation/u);
      assert.ok(root.innerHTML.includes(escape(senseiSessionHref(run))));
      root.click('help');
      root.click('easy');
      assert.deepEqual(calls, [{ path: page, method: 'GET', body: null }]);
      root.click('skip');
      await setImmediate();
      assert.equal(calls.length, 2);
      const { requestId, ...body } = calls[1].body;
      assert.match(requestId, /^[0-9a-f-]{36}$/u);
      assert.deepEqual({ ...calls[1], body }, {
        path: page, method: 'POST', body: { profileId: 'fixture', attemptContext: 'attempt', version: page + '-v1', revision: 3, action: 'skip' },
      });
      assert.match(root.innerHTML, /Итоги практики/u);
    } finally { close(); }
  }
});

test('Аудирование использует запись своей темы и отклоняет ответ другого API', async () => {
  for (const [step, page] of [...beginnerPractice, ...newerPractice]) {
    for (const [version, audioPage] of [[page, page], [page, 'requests'], ['requests', page]]) {
      const root = practiceRoot();
      const close = mountWishes(root, {
        topicId: step.topicId, profileId: 'fixture', sessionContext: () => 'session', escape,
        request: async () => ({
          version: version + '-v1', profileId: 'fixture', attemptContext: 'attempt', revision: 1,
          title: 'Практика', description: 'Аудирование', step: 'question', actions: ['answer', 'skip'],
          question: { id: 'listening-1', section: 'listening', kind: 'choice', prompt: 'Послушайте запись.',
            options: ['Первый', 'Второй'], ja: 'Расшифровка', audio: { url: '/audio/' + audioPage + '-listening-01.mp3' } },
          stats: { unique: 1, total: 3, answered: 0, independent: 0, correct: 0, passed: false, mastered: false },
        }),
      });
      try {
        await setImmediate();
        assert.doesNotMatch(root.innerHTML, /Расшифровка/u);
        if (version !== page) assert.match(root.innerHTML, /Не удалось загрузить занятие/u);
        else if (audioPage !== page) assert.match(root.innerHTML, /Запись недоступна/u);
        else {
          assert.ok(root.innerHTML.includes('src="/audio/' + page + '-listening-01.mp3"'));
          assert.match(root.innerHTML, /data-wishes-action="answer" disabled/u);
          continue;
        }
        assert.doesNotMatch(root.innerHTML, /<audio /u);
      } finally { close(); }
    }
  }
});

test('Восстановление показывает один список с прямыми ссылками на все темы и сохраняет бюджет Sensei', async () => {
  for (const budget of [undefined, run]) {
    const root = practiceRoot();
    const close = mountRecovery(root, {
      profileId: 'fixture', request: async () => ({ profileId: 'fixture', version: 'recovery-test', skills: [] }),
      escape, sessionReturn: budget && (() => senseiSessionHref(budget)),
    });
    try {
      await setImmediate();
      const markup = root.innerHTML.match(/<section class="lesson-route-panel wishes-recovery-entry"[^>]*>.*?<\/section>/su)?.[0];
      assert.ok(markup);
      assert.equal((root.innerHTML.match(/wishes-recovery-entry/gu) ?? []).length, 1);
      assert.equal((markup.match(/<li>/gu) ?? []).length, practiceCases.length);
      for (const { page, title } of practiceTopics) {
        assert.ok(markup.includes('>' + escape(title) + '</a>'));
        const href = markup.match(new RegExp('href="(#/' + page + '(?:\\?[^"]*)?)"', 'u'))?.[1].replaceAll('&amp;', '&');
        assert.equal(href?.split('?')[0], '#/' + page);
        assert.deepEqual(budget ? readSenseiBudget(params(href), 'session') : href, budget ?? '#/' + page);
      }
    } finally { close(); }
  }
});
