import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { preparationOrigin, readSenseiBudget } from '../public/sensei-session.js';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const definitions = [...app.matchAll(/^(?:async )?function (\w+)\(/gmu)];

function withFunctions(names, globals) {
  const sources = names.map(name => {
    const index = definitions.findIndex(([, candidate]) => candidate === name);
    assert.notEqual(index, -1, name);
    const start = definitions[index].index;
    return app.slice(start, app.indexOf('\n}', start) + 2);
  });
  const scope = { AbortController, AbortSignal, URLSearchParams, ...globals };
  runInNewContext(sources.join('\n'), scope, { filename: 'public/app.js' });
  return scope;
}

test('Сохранённая грамматика N4 сразу становится основным шагом на главной', async () => {
  const active = { profileId: 'profile', attemptContext: 'context', saved: null };
  const entry = { path: 'returning', previousLevel: 'N4', target: { topicId: 'topic', skillId: 'grammar' } };
  const goal = '#/recovery/grammar?level=N4&topic=topic';
  const panel = { innerHTML: '', isConnected: true, contains: () => false };
  const response = Promise.withResolvers();
  const scope = withFunctions(['saveLearningEntry', 'loadHomeStep'], {
    main: { querySelector: id => id === '#home-next-step' ? panel : null },
    document: { activeElement: null }, route: { page: 'home' },
    offline: { profileId: 'profile' }, attemptContext: 'context', stateRevision: 1,
    learningEntryView: active, learningEntryGeneration: 0, homePlanRequest: null, course: {},
    normalizeLearningEntry: value => value, sameLearningEntry: (a, b) => a === b,
    loadAppSession: async () => 'profile',
    request: async () => ({ profileId: 'profile', learningEntry: entry }),
    requestCurrentPlan: () => response.promise,
    resetLearningEntryForm() {}, renderLearningEntry() {}, renderHomeIntro() {}, readLearningEntry() {}, applyHomeProgress() {},
    homeStep: () => ({ href: '#/recovery' }), homeStepButton: action => action.href,
    studyStep: step => step, studyEnding: () => ({}), isStudyRouteNotice: () => false,
  });
  await scope.saveLearningEntry(active, entry);
  assert.equal(scope.learningEntryGeneration, 2);
  assert.equal(active.busy, false);
  response.resolve({
    steps: [{ href: goal }],
    homeSnapshot: { attemptContext: 'context', stateRevision: 2, attemptRevisions: {}, learningEntry: entry },
  });
  await setImmediate();
  assert.equal(panel.innerHTML, goal);
});

function restartPlan({ nextProfile = 'profile', staleContext = 'before' } = {}) {
  const events = [];
  const previous = Promise.withResolvers();
  const active = previous.promise.finally(() => { scope.sessionRequest = null; });
  const scope = withFunctions(['waitWithSignal', 'requestCurrentPlan'], {
    offline: { profileId: 'profile' }, attemptContext: staleContext, stateRevision: 5,
    retiredAttemptContexts: new Set(), sessionRequest: active,
    request: async (path, { method = 'GET' }) => {
      events.push([method, path]);
      return { attemptContext: 'after', stateRevision: 2 };
    },
    loadAppSession() {
      if (scope.sessionRequest) {
        events.push(['joined', 'session']);
        return scope.sessionRequest;
      }
      events.push(['GET', 'session']);
      scope.attemptContext = 'after';
      scope.stateRevision = 1;
      scope.offline.profileId = nextProfile;
      return Promise.resolve(nextProfile);
    },
  });
  return { scope, events, previous };
}

test('Устаревший общий ответ сессии приводит к одному новому чтению и повтору GET плана', async () => {
  for (const failed of [false, true]) {
    const { scope, previous, events } = restartPlan();
    const result = scope.requestCurrentPlan('study-plan?mode=today&home=1');
    await setImmediate();
    if (failed) previous.reject(new Error('Предыдущее соединение закрыто'));
    else previous.resolve('profile');
    assert.equal((await result).stateRevision, 2);
    assert.equal(scope.stateRevision, 2);
    assert.deepEqual(events, [
      ['GET', 'study-plan?mode=today&home=1'], ['joined', 'session'], ['GET', 'session'], ['GET', 'study-plan?mode=today&home=1'],
    ]);
  }
});

test('Отмена плана прекращает ожидание общей сессии и повторные запросы', async () => {
  const { scope, previous, events } = restartPlan();
  const controller = new AbortController();
  const result = scope.requestCurrentPlan('study-plan', { signal: controller.signal });
  await setImmediate();
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  previous.resolve('profile');
  await setImmediate();
  assert.deepEqual(events, [['GET', 'study-plan'], ['joined', 'session']]);
  assert.equal(scope.stateRevision, 5);
});

test('Смена профиля в новой сессии останавливает повтор плана', async () => {
  const { scope, previous, events } = restartPlan({ nextProfile: 'other' });
  const result = scope.requestCurrentPlan('study-plan');
  await setImmediate();
  previous.resolve('profile');
  await assert.rejects(result, { status: 409 });
  assert.deepEqual(events, [['GET', 'study-plan'], ['joined', 'session'], ['GET', 'session']]);
  assert.equal(scope.stateRevision, 1);
});

test('Запоздавший GET не воскрешает закрытый контекст, PUT остаётся одноразовым', async () => {
  const { scope, previous, events } = restartPlan({ staleContext: 'after' });
  scope.retiredAttemptContexts.add('before');
  const snapshots = [
    { attemptContext: 'before', stateRevision: 30 }, { attemptContext: 'after', stateRevision: 6 },
    { attemptContext: 'before', stateRevision: 30 },
  ];
  scope.request = async (path, { method = 'GET' }) => {
    events.push([method, path]);
    return snapshots.shift();
  };
  assert.equal((await scope.requestCurrentPlan('study-plan')).stateRevision, 6);
  await assert.rejects(scope.requestCurrentPlan('study-plan', { method: 'PUT' }), { status: 409 });
  previous.resolve('profile');
  assert.deepEqual(events, [['GET', 'study-plan'], ['GET', 'study-plan'], ['PUT', 'study-plan']]);
  assert.equal(scope.stateRevision, 6);
});

function preparationReload() {
  const old = {};
  const next = {};
  const workers = new EventTarget();
  workers.controller = old;
  const registration = { active: old, installing: next, async update() {} };
  workers.getRegistration = async () => registration;
  const status = { textContent: '' };
  const attributes = new Map();
  const control = {
    isConnected: true,
    getAttribute: name => attributes.get(name),
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: name => attributes.delete(name),
  };
  const reloads = [];
  const scope = withFunctions(['preparationPage', 'waitWithSignal', 'reloadPreparation'], {
    lessonTopics: new Map(), route: { page: 'lesson-preparation', topicId: 'unknown' },
    navigator: { onLine: true, serviceWorker: workers },
    main: { querySelector: () => status },
    location: { hash: '#/lesson-preparation/unknown?origin=original', reload() { reloads.push(this.hash); } },
  });
  return { scope, registration, control, workers, next, status, reloads };
}

test('Незнакомая тема предлагает обновление по клику и сохраняет адрес до смены service worker', async () => {
  const { scope, control, workers, next, reloads } = preparationReload();
  assert.match(scope.preparationPage(), /data-action="preparation-reload">Обновить страницу/u);
  assert.deepEqual(reloads, []);
  const click = scope.reloadPreparation(control);
  await setImmediate();
  assert.deepEqual(reloads, []);
  assert.equal(control.getAttribute('aria-disabled'), 'true');
  workers.controller = {};
  workers.dispatchEvent(new Event('controllerchange'));
  await setImmediate();
  assert.deepEqual(reloads, []);
  workers.controller = next;
  workers.dispatchEvent(new Event('controllerchange'));
  await click;
  assert.deepEqual(reloads, ['#/lesson-preparation/unknown?origin=original']);
});

test('После ухода с экрана обновление не перезагружает вкладку, сбой оставляет повтор доступным', async () => {
  const fixture = preparationReload();
  const click = fixture.scope.reloadPreparation(fixture.control);
  await setImmediate();
  fixture.scope.location.hash = '#/today';
  fixture.control.isConnected = false;
  fixture.workers.controller = fixture.next;
  fixture.workers.dispatchEvent(new Event('controllerchange'));
  await click;
  assert.deepEqual(fixture.reloads, []);
  const failed = preparationReload();
  failed.registration.update = async () => { throw new Error('Сервис недоступен'); };
  await failed.scope.reloadPreparation(failed.control);
  assert.deepEqual(failed.reloads, []);
  assert.equal(failed.control.getAttribute('aria-disabled'), undefined);
  assert.match(failed.status.textContent, /Попробуйте ещё раз/u);
});

test('После временного сбоя сессии маршрут подготовки остаётся доступен для повторной загрузки', () => {
  const origin = '#/recovery-practice/grammar?from=course';
  const hash = '#/lesson-preparation/topic?' + new URLSearchParams({ origin });
  const scope = withFunctions(['readRoute', 'preparationPage'], {
    course: undefined, location: { hash }, route: null,
    lessonTopics: new Map([['topic', { title: 'Тема', grammar: 'grammar', blocks: ['grammar'] }]]),
    deepLessonHref: () => undefined, preparationOrigin, readSenseiBudget, escape: String, offline: {},
  });
  scope.route = scope.readRoute();
  assert.equal(scope.route.page, 'lesson-preparation');
  assert.equal(scope.route.awaitingSession, true);
  assert.equal(scope.location.hash, hash);
  assert.match(scope.preparationPage(), /Не удалось подключиться к серверу/u);
  assert.match(scope.preparationPage(), /data-action="preparation-reload"/u);
  scope.course = {};
  scope.route = scope.readRoute();
  assert.equal(scope.route.page, 'lesson-preparation');
  assert.equal(scope.route.continueHref, origin);
  assert.match(scope.preparationPage(), /id="lesson-preparation"/u);
});
