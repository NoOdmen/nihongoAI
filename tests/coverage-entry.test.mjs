import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { isStudyRouteNotice, studyStep } from '../public/sensei-session.js';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const functions = ['coverageHref', 'readCoverageRoute', 'coveragePlanEntry'];
const constants = source.slice(source.indexOf('const coverageLevels ='), source.indexOf('const learningEntryLevels ='));
const course = { lessons: [{ id: 'introductions', exercises: [] }] };
const context = { URLSearchParams, studyStep, isStudyRouteNotice, course };
runInNewContext(constants + functions.map(name => {
  const start = source.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}).join('\n'), context);
const { coverageHref, readCoverageRoute, coveragePlanEntry } = context;
const loader = ['waitWithSignal', 'loadCoverage'].map(name => {
  const start = source.indexOf('async function ' + name + '(');
  assert.notEqual(start, -1, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}).join('\n');
const parse = (query, inLibrary = false) => readCoverageRoute(new URLSearchParams(query), inLibrary);
const levels = [
  { id: 'N5', topics: [{ id: 'n5-kana-and-input', skills: [] }, { id: 'introductions', lessonId: 'introductions', skills: [] }] },
  { id: 'N4', topics: [{ id: 'n4-requests-help-and-actions', skills: [{ recoveryPracticeId: 'practice-n4-minna-14-grammar' }] }] },
];
const grammar = {
  kind: 'recovery-practice', action: 'course', blockId: 'practice-n4-minna-14-grammar',
  topicId: 'n4-requests-help-and-actions', level: 'N4', skillId: 'grammar',
  title: 'Грамматика просьб', reason: 'Сформулируйте просьбу о помощи.',
  preparation: { phase: 'words', action: 'resume' },
};

test('Карта помнит только две допустимые точки входа, а явный выбор уровня отключает рекомендацию', () => {
  assert.equal(coverageHref(null, null, 'today'), '#/coverage?from=today');
  assert.equal(coverageHref('N5', null, 'plan'), '#/coverage?level=N5&from=plan');
  assert.equal(coverageHref(null, null, 'https://example.invalid'), '#/coverage');
  for (const origin of ['today', 'plan']) {
    const automatic = parse('from=' + origin);
    assert.equal(automatic.from, origin);
    assert.equal(automatic.followPlan, true);
    const manual = parse('level=N4&topic=n4-requests-help-and-actions&from=' + origin);
    assert.equal(manual.from, origin);
    assert.equal(manual.level, 'N4');
    assert.equal(manual.topic, 'n4-requests-help-and-actions');
    assert.equal(manual.followPlan, false);
  }
  for (const path of ['', 'level=N9&topic=bad%2Fname', 'from=https%3A%2F%2Fexample.invalid', 'from=constructor']) {
    const direct = parse(path);
    assert.equal(direct.from, null);
    assert.equal(direct.topic, null);
    assert.equal(direct.followPlan, false);
  }
  assert.equal(parse('from=today', true).from, null);
  assert.equal(parse('from=today', true).page, 'library-course-materials');
});

test('Карта открывает ближайший учебный шаг после очереди повторения и использует действие из плана', () => {
  const result = coveragePlanEntry({ steps: [
    { kind: 'cards', limit: 1 }, { kind: 'transfers', limit: 1 }, grammar,
    { kind: 'lesson', lessonId: 'introductions' },
  ] }, levels);
  assert.equal(result.topicId, grammar.topicId);
  assert.equal(result.level, 'N4');
  assert.equal(result.title, grammar.title);
  assert.equal(result.reason, grammar.reason);
  assert.equal(result.afterReview, true);
  assert.deepEqual(result.action, studyStep(grammar, course));
  assert.equal(coveragePlanEntry({ steps: [{ kind: 'errors' }], nextRecovery: grammar }, levels).topicId, grammar.topicId);
});

test('Общий план показывает диагностику, кану и прежние уроки в пределах их действительных целей', () => {
  const diagnostic = coveragePlanEntry({ steps: [{ kind: 'diagnostic', title: 'Входная диагностика' }] }, levels);
  assert.equal(diagnostic.topicId, undefined);
  assert.equal(diagnostic.afterReview, false);
  assert.equal(diagnostic.action.href, '#/diagnostic');
  const kana = coveragePlanEntry({ steps: [{ kind: 'foundations', limit: 3 }] }, levels);
  assert.equal(kana.topicId, 'n5-kana-and-input');
  assert.equal(kana.level, 'N5');
  assert.equal(kana.action.href, '#/foundations?limit=3');
  const lesson = coveragePlanEntry({ steps: [], nextLesson: { id: 'introductions', title: 'Знакомство' } }, levels);
  assert.equal(lesson.topicId, 'introductions');
  assert.equal(lesson.action.href, '#/lesson/introductions');
});

test('При пробеле в плане или каталоге карта оставляет явный выбор без подстановки темы', () => {
  assert.equal(coveragePlanEntry({ steps: [{ kind: 'errors' }] }, levels), null);
  const missing = coveragePlanEntry({ steps: [{ ...grammar, topicId: 'missing' }] }, levels);
  assert.equal(missing.topicId, undefined);
  assert.equal(missing.action, undefined);
  assert.equal(missing.level, 'N4');
  const gap = coveragePlanEntry({ steps: [], ending: { status: 'course-gap', reason: 'Урок пока готовится.' } }, levels);
  assert.equal(gap.reason, 'Урок пока готовится.');
  assert.equal(gap.action, undefined);
});

test('Блок после общей проверки открывает только тему с тем же идентификатором блока', () => {
  const step = { kind: 'recovery-practice', blockId: grammar.blockId, title: grammar.title, reason: grammar.reason };
  const exact = coveragePlanEntry({ steps: [step] }, levels);
  assert.equal(exact.topicId, grammar.topicId);
  assert.equal(exact.level, 'N4');
  assert.equal(exact.action.href, '#/recovery-practice/' + grammar.blockId);
  const unknown = coveragePlanEntry({ steps: [{ ...step, blockId: 'other-block' }] }, levels);
  assert.equal(unknown.topicId, undefined);
  assert.equal(unknown.action, undefined);
});

test('Переход из плана ждёт уже отправленное изменение времени', async () => {
  const calls = [];
  const pending = Promise.withResolvers();
  const active = { controller: new AbortController(), from: 'plan', followPlan: true, level: 'N5', initialLevel: 'N5' };
  const globals = {
    AbortSignal, coverageView: active, offline: { profileId: 'profile' }, attemptContext: 'boot', lastCoverageLevel: 'N5',
    planDurationRequest: pending.promise, coveragePlanEntry,
    document: { activeElement: {}, body: {} }, main: { querySelector: () => null },
    renderCoverage() {}, resetCoverageLocal() {}, loadCoverageLocal() {},
    request(path) { calls.push(path); return { levels }; },
    requestCurrentPlan(path) { calls.push(path); return { attemptContext: 'boot', steps: [grammar] }; },
  };
  runInNewContext(loader, globals);
  const loading = globals.loadCoverage(active);
  await Promise.resolve();
  assert.deepEqual(calls, ['coverage']);
  pending.resolve();
  await loading;
  assert.deepEqual(calls, ['coverage', 'study-plan']);
  assert.equal(active.level, 'N4');
  assert.equal(active.entry.topicId, grammar.topicId);
});

test('Карта принимает план без открытого ID профиля и обновляет устаревший снимок', async () => {
  const catalog = Promise.withResolvers();
  const active = { controller: new AbortController(), from: 'today', followPlan: true, level: 'N5', initialLevel: 'N5' };
  const globals = {
    AbortSignal, coverageView: active, offline: { profileId: null }, attemptContext: 'boot', stateRevision: 1,
    lastCoverageLevel: 'N5', planDurationRequest: null, coveragePlanEntry,
    document: { activeElement: {}, body: {} }, main: { querySelector: () => null },
    renderCoverage() {}, resetCoverageLocal() {}, loadCoverageLocal() {},
    request: () => catalog.promise,
    async requestCurrentPlan(path) {
      assert.equal(path, 'study-plan?mode=today');
      const stateRevision = globals.stateRevision;
      return stateRevision === 1
        ? { attemptContext: 'boot', stateRevision, steps: [{ kind: 'diagnostic', title: 'Входная диагностика' }] }
        : { attemptContext: 'boot', stateRevision, steps: [grammar] };
    },
  };
  runInNewContext(loader, globals);
  const loading = globals.loadCoverage(active);
  await new Promise(resolve => setImmediate(resolve));
  globals.stateRevision = 2;
  catalog.resolve({ levels });
  await loading;
  assert.equal(active.entry.topicId, grammar.topicId);
  assert.equal(active.level, 'N4');
  let renders = 0;
  globals.renderCoverage = () => { renders += 1; };
  globals.request = () => { assert.fail('При возврате фокуса каталог уже загружен'); };
  await globals.loadCoverage(active, { refreshPlan: true });
  assert.equal(renders, 0);
});

function progressFixture() {
  const box = { textContent: '', innerHTML: '', replaceChildren() { this.textContent = this.innerHTML = ''; } };
  const details = { open: true, isConnected: true, dataset: { topicProgress: 'topic' }, querySelector: () => box };
  const active = { page: 'coverage', level: 'N4', controller: new AbortController() };
  const calls = [];
  const env = {
    AbortController, AbortSignal, URLSearchParams, coverageView: active, offline: { profileId: 'student' },
    navigator: { onLine: true }, attemptContext: 'boot', main: { querySelectorAll: () => [details] },
    request(path, { signal }) {
      const job = Promise.withResolvers();
      calls.push({ path, signal, ...job });
      return job.promise;
    },
    sessionRequest: null, loadAppSession: async () => env.offline.profileId,
    validN5Workload: (data, profile, level) => data.profileId === profile && data.level === level,
    n5WorkloadLesson: () => '', n5WorkloadTopicTransfer: () => '', n5WorkloadSkill: skill => skill.title,
  };
  runInNewContext(source.slice(source.indexOf('async function showCoverageProgress('),
    source.indexOf('function libraryCourseTopics(')), env);
  const response = title => ({ level: 'N4', profileId: 'student',
    topics: [{ id: 'other', skills: [{ title: 'другая тема' }] }, { id: 'topic', skills: [{ title }] }] });
  return { env, active, box, details, calls, response, open: () => env.showCoverageProgress(details) };
}

test('Прогресс на карте не запрашивается для закрытого раздела, библиотеки и отключённой сети', async () => {
  const { active, env, box, details, calls, open } = progressFixture();
  details.open = false;
  await open();
  details.open = true;
  active.page = 'library-course-materials';
  await open();
  active.page = 'coverage';
  env.navigator.onLine = false;
  await open();
  assert.equal(calls.length, 0);
  assert.match(box.textContent, /локальному профилю/u);
});

test('Прогресс ограничен темой, профилем, сеансом и последним открытием на карте', async () => {
  const { active, env, box, details, calls, response, open } = progressFixture();
  const old = open();
  assert.match(calls[0].path, /^n5-workload\?timeZone=.+&level=N4$/u);
  details.open = false;
  await open();
  assert.ok(calls[0].signal.aborted);
  details.open = true;
  const fresh = open();
  calls[1].resolve(response('доступная практика'));
  await fresh;
  calls[0].resolve(response('прежний результат'));
  await old;
  assert.match(box.innerHTML, /доступная практика/u);
  assert.doesNotMatch(box.innerHTML, /другая тема|прежний результат/u);
  const stale = open();
  env.attemptContext = 'new boot';
  env.clearCoverageProgress(active);
  calls[2].resolve(response('прошлый сеанс'));
  await stale;
  assert.equal(box.innerHTML, '');
  assert.equal(details.open, false);
  details.open = true;
  const foreign = open();
  calls[3].resolve({ ...response('чужая попытка'), profileId: 'another' });
  await foreign;
  assert.equal(box.innerHTML, '');
  assert.match(box.textContent, /Не удалось загрузить/u);
});

test('При смене уровня или профиля поздний ответ не подменяет карточку', async () => {
  for (const change of ['level', 'profile', 'controller', 'route']) {
    const { env, active, box, details, calls, response, open } = progressFixture();
    const pending = open();
    if (change === 'level') active.level = 'N5';
    if (change === 'profile') env.offline.profileId = 'another';
    if (change === 'controller') active.controller.abort();
    if (change === 'route') details.isConnected = false;
    calls[0].resolve(response('устарело'));
    await pending;
    assert.equal(box.innerHTML, '', change);
  }
});
