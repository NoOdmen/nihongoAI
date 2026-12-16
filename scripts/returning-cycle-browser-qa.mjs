import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const playwright = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(playwright
  ? pathToFileURL(resolve(playwright, 'index.mjs')).href : 'playwright-core');
const args = process.argv.slice(2);
const sharedIndex = args.indexOf('--shared-release');
const shared = sharedIndex !== -1;
const releasePath = shared ? args[sharedIndex + 1] : undefined;
if (shared && (!releasePath || releasePath.startsWith('--'))) throw Error('Укажите путь к общей сборке');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-returning-cycle-'));
const build = shared ? resolve(releasePath) : join(workspace, 'release');
const scenarios = [
  {
    lesson: 13,
    level: 'N5',
    topicId: 'n5-wishes-and-purpose',
    bankFile: 'recovery-n5-wishes-grammar.json',
    probeIds: ['item-and-action', 'trip-for-lunch', 'question-and-negative', 'trip-for-a-friend']
      .map(suffix => 'recovery-n5-wishes-grammar-' + suffix),
    mistakenAnswer: '食堂で昼ごはんを食べたいです。',
    construction: /に行き(?:ます|ました)。?$/u,
    repair: {
      focus: 'purpose',
      goalLabel: 'Цель движения',
      ja: '午後は楽器店へ＿＿。',
      correct: 'ピアノを見に行きます',
      incorrect: 'バスで行きます',
      explanation: /добавить цель.*に перед 行きます/u,
      feedback: /ピアノを見に обозначает цель похода/u,
    },
  },
  {
    lesson: 14,
    level: 'N4',
    topicId: 'n4-requests-help-and-actions',
    bankFile: 'recovery-n4-minna-14-grammar.json',
    probeIds: [1, 2, 3, 4].map(position => 'recovery-n4-minna-14-grammar-0' + position),
    mistakenAnswer: '運んでください',
    construction: /ましょうか$/u,
    repair: {
      focus: 'offer',
      goalLabel: 'Предложение своей помощи',
      ja: '猫の部屋を＿＿。',
      correct: '掃除しましょうか',
      incorrect: '掃除してください',
      explanation: /ましょうか.*сам/u,
      feedback: /掃除しましょうか/u,
    },
  },
];

const requestRecheckScenario = {
  ...scenarios[1],
  requestRecheck: true,
  errorAt: 0,
  mistakenAnswer: '開けましょうか',
  construction: /てください$/u,
  repair: {
    focus: 'request',
    goalLabel: 'Просьба к собеседнику',
    ja: 'バスの運転手さんを＿＿。',
    correct: '呼んでください',
    incorrect: '呼びましょうか',
    explanation: /てください обращена к собеседнику/u,
    feedback: /呼んでください/u,
  },
};

const laterRechecks = [
  {
    lesson: 15, topicId: 'n4-permission-and-state', mistakenAnswer: '置きます', construction: /てもいいですか$/u,
    repair: { focus: 'permission', goalLabel: 'Разрешение', ja: 'この引き出しを＿＿。',
      correct: '開けてもいいですか', incorrect: '開けてはいけません', explanation: /разрешено ли тебе/u,
      feedback: /開けてもいいですか/u },
  },
  {
    lesson: 16, topicId: 'n4-sequences-and-descriptions', mistakenAnswer: '選びます', construction: /選んで$/u,
    repair: { focus: 'sequence', goalLabel: 'Последовательность действий', ja: '手帳を机に［置きます］、明日の予定を書きます。',
      correct: '置いて', incorrect: '置いた', explanation: /Первое действие/u, feedback: /置いて присоединяет/u },
  },
  {
    lesson: 17, topicId: 'n4-negative-requests-and-obligations', mistakenAnswer: '運んでください', construction: /ないでください$/u,
    repair: { focus: 'refrain', goalLabel: 'Просьба воздержаться от действия', ja: 'まだ地図を＿＿。',
      correct: '畳まないでください', incorrect: '畳んでください', explanation: /отрицательную форму/u,
      feedback: /畳まないでください/u },
  },
].map(scenario => {
  const name = 'recovery-n4-minna-' + scenario.lesson + '-grammar';
  return { ...scenario, level: 'N4', requestRecheck: true, errorAt: 0, bankFile: name + '.json',
    probeIds: [1, 2, 3, 4].map(position => name + '-0' + position) };
});

const skillId = 'grammar';
const todayPath = 'study-plan?mode=today';
let browser;

function routes({ topicId, level, blockId }) {
  const query = new URLSearchParams({ level, topic: topicId });
  return {
    checkPath: 'recovery?skill=' + skillId + '&' + query,
    checkHash: '#/recovery/' + skillId + '?' + query,
    practicePath: 'recovery-practice?' + new URLSearchParams({ block: blockId }),
    practiceHash: '#/recovery-practice/' + blockId,
  };
}
const recovery = page => page.locator('#recovery-workspace');
const practice = page => page.locator('#recovery-practice-workspace');
const button = (area, name) => area.getByRole('button', { name, exact: true });
const primary = page => page.locator('[data-today-primary]');
const click = (page, locator) => page.viewportSize().width === 320 ? locator.tap() : locator.click();

async function newPage(width, errors) {
  const mobile = width === 320;
  const context = await browser.newContext({
    viewport: { width, height: 840 }, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  return page;
}

async function observe(page, path, method, perform) {
  const url = new URL('/api/' + path, page.url()).href;
  const waiting = page.waitForResponse(response => response.url() === url &&
    response.request().method() === method);
  const [response] = await Promise.all([waiting, perform()]);
  const view = await response.json();
  assert.equal(response.status(), 200, path + ' · ' + (view.error ?? response.status()));
  return { view, sent: method === 'GET' ? undefined : response.request().postDataJSON() };
}

async function layout(page, control) {
  await control.scrollIntoViewIfNeeded();
  const { width, height } = page.viewportSize();
  assert.deepEqual(await page.evaluate(() => ({
    width: window.innerWidth, fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  })), { width, fits: true });
  assert.equal(await control.isVisible(), true);
  assert.equal(await control.isEnabled(), true);
  const box = await control.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0 && box.x >= 0 && box.x + box.width <= width &&
    box.y < height && box.y + box.height > 0, 'Кнопка доступна в видимой области');
}

async function openMapProgress(page, scope) {
  const { level, topicId } = scope;
  await page.goto(new URL('/#/coverage?' + new URLSearchParams({ level, topic: topicId }), page.url()).href);
  const panel = page.locator('[data-topic-progress="' + topicId + '"]');
  const summary = panel.locator('summary');
  await layout(page, summary);
  await click(page, summary);
  await panel.locator('.coverage-skill-list').waitFor();
  return panel;
}

async function verifyRestartedMap(page, scope, restart) {
  const panel = page.locator('[data-topic-progress="' + scope.topicId + '"]');
  const summary = panel.locator('summary');
  const requested = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route('**/api/n5-workload?*', async route => {
    try {
      const response = await route.fetch();
      const json = await response.json();
      const topic = json.topics.find(row => row.id === scope.topicId);
      topic.skills[0].title = 'Снимок старого запуска';
      requested.resolve();
      await release.promise;
      await route.fulfill({ response, json });
    } catch (error) {
      requested.reject(error);
    }
  }, { times: 1 });
  await click(page, summary);
  await panel.locator('[data-topic-result]:empty').waitFor({ state: 'attached' });
  await click(page, summary);
  try {
    await Promise.race([requested.promise, page.waitForTimeout(10000).then(() => { throw Error('Нет запроса карты'); })]);
    await restart();
  } finally {
    release.resolve();
  }
  await panel.locator('[data-topic-result]').getByText('Снимок старого запуска', { exact: true })
    .or(page.locator('[data-topic-progress="' + scope.topicId + '"]:not([open]) > summary')).waitFor();
  assert.equal(await panel.locator('[data-topic-result]').innerText(), '');
  assert.equal(await panel.evaluate(details => details.open), false);
  await click(page, summary);
  await panel.locator('.grammar-results').waitFor();
}

async function openToday(page, reload = false) {
  const nav = page.locator('#nav a[href="#/today"]');
  const { view } = await observe(page, todayPath, 'GET', () => reload ? page.reload() : click(page, nav));
  assert.equal(new URL(page.url()).hash, '#/today');
  return view;
}

async function fromToday(page, plan, expected, scope) {
  const { topicId, level, blockId, checkPath, checkHash, practicePath, practiceHash } = scope;
  const step = plan.steps[0];
  const attrs = step && [step.kind, step.action ?? null, step.topicId, step.skillId, step.level, step.blockId ?? null];
  const teaching = expected === 'repair';
  assert.deepEqual(attrs, [
    teaching ? 'recovery-practice' : 'recovery-check',
    teaching ? null : expected, topicId, skillId, level, teaching ? blockId : null,
  ], 'Первый шаг «Сегодня» для этапа ' + expected + ': ' + JSON.stringify(step));
  const destination = teaching ? practiceHash : checkHash;
  const cta = primary(page);
  await cta.waitFor();
  assert.equal(await cta.getAttribute('href'), destination, 'Ссылка первого шага «Сегодня» для этапа ' + expected);
  await layout(page, cta);
  const { view } = await observe(page, teaching ? practicePath : checkPath, 'GET', () => click(page, cta));
  assert.equal(new URL(page.url()).hash, destination);
  return view;
}

function position(view) {
  return [view.profileId, view.version, view.revision, view.skillId, view.targetTopic?.id, view.question?.id];
}

async function assertQuestion(page, view, probe, { topicId, level }) {
  assert.equal(view.step, 'question');
  assert.deepEqual([view.targetTopic.id, view.targetTopic.level, view.question.id, view.question.practice],
    [topicId, level, probe.id, false]);
  for (const key of ['answers', 'expected', 'explanation']) assert.equal(Object.hasOwn(view.question, key), false, key);
  const area = recovery(page);
  await area.getByText(probe.prompt, { exact: true }).waitFor();
  assert.equal(view.question.ja, probe.ja);
  const stimulus = area.locator('.prompt-ja[lang="ja"]');
  if (probe.ja) assert.equal(await stimulus.textContent(), probe.ja);
  else assert.equal(await stimulus.count(), 0);
  assert.equal(view.question.kind, probe.kind);
  assert.deepEqual(view.question.options, probe.options);
  if (probe.kind === 'input') assert.equal(await area.getByRole('textbox', { name: 'Ваш ответ' }).inputValue(), '');
  for (const option of probe.options ?? []) {
    assert.equal(await area.getByRole('radio', { name: option, exact: true }).isChecked(), false);
  }
  await layout(page, button(area, 'Проверить ответ'));
}

async function startCheck(page, { checkPath, level, topicId }) {
  const start = button(recovery(page), 'Проверить эту тему');
  await layout(page, start);
  const { view, sent } = await observe(page, checkPath, 'POST', () => click(page, start));
  assert.deepEqual([sent.action, sent.level, sent.topicId, sent.skillId], ['start', level, topicId, skillId]);
  assert.equal(sent.purpose, undefined);
  assert.equal(view.progress.limit, 2);
  return view;
}

async function choose(page, area, answer) {
  const option = area.getByRole('radio', { name: answer, exact: true });
  await click(page, option);
  assert.equal(await option.isChecked(), true);
}

async function submitAnswer(page, view, probe, answer, status, checkPath) {
  const area = recovery(page);
  if (probe.kind === 'input') {
    const field = area.getByRole('textbox', { name: 'Ваш ответ' });
    await layout(page, field);
    await click(page, field);
    await field.fill(answer);
    assert.equal(await field.inputValue(), answer);
  } else {
    await choose(page, area, answer);
  }
  const { view: feedback, sent } = await observe(page, checkPath, 'POST', () => click(page, button(area, 'Проверить ответ')));
  assert.deepEqual([sent.exerciseId, sent.answer, feedback.step, feedback.feedback.status, feedback.revision],
    [probe.id, answer, 'feedback', status, view.revision + 1]);
  assert.equal(sent.attemptContext, view.attemptContext);
  return feedback;
}

async function advance(page, checkPath) {
  const next = recovery(page).locator('[data-recovery-action="advance"]');
  return (await observe(page, checkPath, 'POST', () => click(page, next))).view;
}

async function answerAndAdvance(page, view, probe, answer, status, checkPath) {
  const feedback = await submitAnswer(page, view, probe, answer, status, checkPath);
  const area = recovery(page);
  const label = status === 'correct' ? 'Верно' : 'Разберём ответ';
  const title = area.locator('.feedback-title');
  await title.waitFor();
  assert.equal(await title.innerText(), label);
  if (status === 'incorrect') {
    assert.equal(feedback.feedback.expected, probe.answers[0]);
    await area.locator('.feedback').getByText(probe.explanation, { exact: true }).waitFor();
  }
  return advance(page, checkPath);
}

function summary(view, topicId, probes, statuses) {
  assert.equal(view.step, 'complete');
  assert.equal(view.result.targetTopic.id, topicId);
  assert.equal(view.result.highestSupportedLevel, null);
  assert.deepEqual(view.result.attempts.map(({ exerciseId, status, practice }) => [exerciseId, status, practice]),
    probes.map(({ id }, index) => [id, statuses[index], false]));
}

async function assertGrammarResult(page, result, work, repair, answered, correct) {
  const expected = { id: repair.focus, answered, correct };
  for (const data of [result, work]) {
    assert.deepEqual(data.grammarResults?.find(row => row.id === repair.focus), expected);
  }
  await recovery(page).locator('.grammar-results').getByText(
    repair.goalLabel + ' · верно ' + correct + ' из ' + answered, { exact: true }).waitFor();
}

async function assertReserveHidden(page, view, probe) {
  assert.equal(view.grammarRecheck, true);
  for (const payload of [view.question, view.feedback].filter(Boolean)) {
    for (const key of ['answers', 'expected', 'explanation', 'source', 'assessment', 'reviewAnswer']) {
      assert.equal(Object.hasOwn(payload, key), false, key);
    }
  }
  const area = recovery(page);
  if (view.step === 'feedback') {
    assert.deepEqual(view.feedback, { status: 'saved' });
    await area.getByText('Ответ сохранён.', { exact: true }).waitFor();
    for (const label of ['Верно', 'Разберём ответ', 'Пример ответа']) {
      assert.equal(await area.getByText(label, { exact: true }).count(), 0);
    }
  }
  assert.equal(await area.getByText(probe.explanation, { exact: true }).count(), 0);
  assert.equal(await area.getByText(probe.answers[0], { exact: true }).count(),
    view.step === 'question' && probe.kind === 'choice' ? 1 : 0);
  assert.equal(await area.locator('.grammar-results').count(), 0);
}

async function runRequestRecheck(desktop, phone, scope, api, restart) {
  const { checkPath, topicId } = scope;
  const bank = JSON.parse(await readFile(join(build, 'knowledge', 'recovery-minna-' + scope.lesson + '-grammar-recheck.json'), 'utf8'));
  const probes = [1, 2].map(position => {
    const id = 'grammar-minna-' + scope.lesson + '-' + scope.focus + '-0' + position;
    const probe = bank.questions.find(item => item.id === id);
    assert.ok(probe, 'Нет новой самостоятельной пробы ' + id);
    return probe;
  });
  const [choice, writing] = probes;
  assert.deepEqual(probes.map(({ kind }) => kind), ['choice', 'input']);

  const entry = await fromToday(desktop, await openToday(desktop), 'recheck', scope);
  assert.equal(entry.target.remaining, 2);
  const initial = await startCheck(desktop, scope);
  await assertQuestion(desktop, initial, choice, scope);
  await assertReserveHidden(desktop, initial, choice);
  const choiceFeedback = await submitAnswer(desktop, initial, choice, choice.answers[0], 'saved', checkPath);
  await assertReserveHidden(desktop, choiceFeedback, choice);
  const pending = await advance(desktop, checkPath);
  await assertQuestion(desktop, pending, writing, scope);
  await assertReserveHidden(desktop, pending, writing);
  assert.equal(pending.progress.answered, 1);

  const mobilePlan = await openToday(phone);
  assert.equal(mobilePlan.steps[0]?.action, 'resume');
  await restart();
  const resumed = await fromToday(phone, await openToday(phone, true), 'resume', scope);
  assert.deepEqual(position(resumed), position(pending));
  assert.deepEqual(resumed.question, pending.question);
  assert.equal(resumed.progress.answered, 1);
  assert.equal(resumed.target.remaining, 1);
  assert.notEqual(resumed.attemptContext, pending.attemptContext);
  await assertQuestion(phone, resumed, writing, scope);
  await assertReserveHidden(phone, resumed, writing);

  const before = (await api('progress/export')).recovery.events;
  const writingFeedback = await submitAnswer(phone, resumed, writing, writing.answers[0], 'saved', checkPath);
  await assertReserveHidden(phone, writingFeedback, writing);
  const after = (await api('progress/export')).recovery.events;
  assert.deepEqual(after.slice(0, before.length), before);
  assert.deepEqual(after.slice(before.length).map(({ skillId, revision }) => [skillId, revision]),
    [[skillId, writingFeedback.revision]]);
  const completed = await advance(phone, checkPath);
  summary(completed, topicId, probes, ['correct', 'correct']);
  return { completed, probes };
}

async function runScenario(scenario) {
  const { lesson, level, topicId, bankFile, probeIds, mistakenAnswer, construction, repair, requestRecheck,
    errorAt = 1 } = scenario;
  const blockId = 'practice-variant-' + topicId + '-repair-' + repair.focus;
  const scope = { lesson, focus: repair.focus, topicId, level, blockId, ...routes({ topicId, level, blockId }) };
  const { checkPath, practicePath } = scope;
  const entry = { path: 'returning', previousLevel: level, target: { topicId, skillId } };
  const profile = join(workspace, 'profile-' + lesson + (requestRecheck ? '-request-recheck' : ''));
  const bank = JSON.parse(await readFile(join(build, 'knowledge', bankFile), 'utf8'));
  const [firstProbe, secondProbe, freshProbe, followUpProbe] = probeIds.map(id => {
    const probe = bank.questions.find(item => item.id === id);
    assert.ok(probe, 'Нет авторской пробы ' + id);
    return probe;
  });
  const base = bank.blocks.find(item => item.topicId === topicId && item.skillId === skillId);
  assert.ok(base, 'Нет базового блока ' + topicId);
  const errorProbe = [firstProbe, secondProbe][errorAt];
  assert.ok(errorProbe.options.includes(mistakenAnswer) && !errorProbe.answers.includes(mistakenAnswer));
  assert.match(errorProbe.answers[0], construction);
  if (!requestRecheck) assert.match(followUpProbe.answers[0], construction);

  const errors = [];
  let server, desktop, phone;
  const api = async path => {
    const response = await fetch(server.url + '/api/' + path);
    assert.equal(response.status, 200, path);
    return response.json();
  };
  const workload = value => api('n5-workload?' + new URLSearchParams({ level: value, timeZone: 'UTC' }));
  const chosen = data => data.topics.find(topic => topic.id === topicId).skills.find(skill => skill.id === skillId);
  const unrelated = data => data.topics.flatMap(({ id, skills }) => skills
    .filter(skill => id !== topicId || skill.id !== skillId)
    .map(skill => [id, skill.id, skill.status, skill.freshProbes, Boolean(skill.activeCheck), skill.grammarResults ?? null]));

  try {
    server = await launch(build, profile);
    const port = new URL(server.url).port;
    const restart = async () => {
      await server.stop();
      server = undefined;
      server = await launch(build, profile, port);
    };
    const before = await api('progress/export');
    const courseBefore = (await api('session')).state;
    const otherLevel = level === 'N4' ? 'N5' : 'N4';
    const otherLevelBefore = unrelated(await workload(otherLevel));
    const originalWork = await workload(level);
    const otherSkills = unrelated(originalWork);
    const freshCount = chosen(originalWork).freshProbes;
    assert.ok(otherLevelBefore.length > 0 && otherSkills.some(([id]) => id === topicId));
    assert.equal(chosen(originalWork).status, 'check');
    assert.equal(freshCount, 4);

    desktop = await newPage(1440, errors);
    phone = await newPage(320, errors);
    await desktop.goto(server.url + '/#/');
    const form = desktop.locator('#learning-entry');
    await button(form, 'Я уже изучал японский').click();
    await button(form, 'Выбрать тему и навык').click();
    await form.getByLabel('Уровень темы', { exact: true }).selectOption(level);
    await form.getByLabel('Тема', { exact: true }).selectOption(topicId);
    await form.getByLabel('Навык', { exact: true }).selectOption(skillId);
    const { view: selected } = await observe(desktop, 'learning-entry', 'PUT', () => button(form, 'Сохранить маршрут').click());
    assert.deepEqual(selected.learningEntry, entry);
    await form.getByText('Пропущенные темы и навыки остаются без зачёта.', { exact: true }).waitFor();
    assert.deepEqual(await api('progress/export'), { ...before, preferences: { ...before.preferences, learningEntry: entry } });
    assert.equal(chosen(await workload(level)).freshProbes, freshCount);

    const firstView = await fromToday(desktop, await openToday(desktop), 'start', scope);
    assert.equal(firstView.step, 'intro');
    const first = await startCheck(desktop, scope);
    await assertQuestion(desktop, first, firstProbe, scope);
    const firstStatus = errorAt === 0 ? 'incorrect' : 'correct';
    const firstAnswer = errorAt === 0 ? mistakenAnswer : firstProbe.answers[0];
    const second = await answerAndAdvance(desktop, first, firstProbe, firstAnswer, firstStatus, checkPath);
    await assertQuestion(desktop, second, secondProbe, scope);
    assert.equal(second.progress.answered, 1);

    await phone.goto(server.url + '/#/');
    const mobile = await fromToday(phone, await openToday(phone), 'resume', scope);
    assert.deepEqual(position(mobile), position(second));
    assert.deepEqual(mobile.question, second.question);
    await assertQuestion(phone, mobile, secondProbe, scope);
    assert.equal(mobile.progress.answered, 1);
    const pendingMap = await openMapProgress(phone, scope);
    assert.equal(await pendingMap.locator('.grammar-results').count(), 0);
    const resumeLink = pendingMap.getByRole('link', { name: 'Продолжить проверку', exact: true });
    assert.equal(await resumeLink.getAttribute('href'), scope.checkHash);
    await layout(phone, resumeLink);

    // Resume the active probe through Today after restarting the same profile.
    const resumePlan = await openToday(desktop);
    assert.equal(resumePlan.steps[0]?.action, 'resume');
    await restart();
    const resumed = await fromToday(desktop, await openToday(desktop, true), 'resume', scope);
    assert.deepEqual(position(resumed), position(mobile));
    assert.deepEqual(resumed.question, mobile.question);
    assert.notEqual(resumed.attemptContext, mobile.attemptContext);
    await assertQuestion(desktop, resumed, secondProbe, scope);

    const secondStatus = errorAt === 1 ? 'incorrect' : 'correct';
    const secondAnswer = errorAt === 1 ? mistakenAnswer : secondProbe.answers[0];
    const gap = await answerAndAdvance(desktop, resumed, secondProbe, secondAnswer, secondStatus, checkPath);
    summary(gap, topicId, [firstProbe, secondProbe], [firstStatus, secondStatus]);
    await recovery(desktop).locator('.recovery-bands').getByText(/верно 1 · к разбору 1/u).waitFor();
    assert.ok(gap.result.recommendedBlocks.some(item =>
      item.topicId === topicId && item.reason === 'gap' && item.practiceBlockId === blockId));
    let work = chosen(await workload(level));
    assert.equal(work.status, 'practice');
    assert.equal(work.freshProbes, freshCount - 2);
    await assertGrammarResult(desktop, gap.result, work, repair, 1, 0);
    const mapRepair = await openMapProgress(desktop, scope);
    await mapRepair.locator('.grammar-results').getByText(repair.goalLabel + ' · верно 0 из 1', { exact: true }).waitFor();
    await layout(desktop, mapRepair.locator('a[href="' + scope.practiceHash + '"]'));

    const repairPlan = await openToday(desktop);
    assert.match(repairPlan.steps[0]?.reason ?? '', /Разберите ошибку в выбранной теме/u);
    const teaching = await fromToday(desktop, repairPlan, 'repair', scope);
    assert.equal(teaching.block.id, blockId);
    assert.equal(teaching.block.skillId, skillId);
    assert.equal(teaching.feedback, null);
    assert.match(teaching.block.explanation, repair.explanation);
    assert.equal(teaching.variants.baseId, base.id);
    assert.equal(teaching.variants.basePassed, false);
    assert.equal(teaching.route, undefined);
    const mobileRepair = await fromToday(phone, await openToday(phone), 'repair', scope);
    assert.deepEqual(mobileRepair.block, teaching.block);
    await layout(phone, button(practice(phone), 'Попробовать'));
    const training = practice(desktop);
    await training.locator('[data-lesson-sound-zone]').filter({ hasText: repair.explanation }).waitFor();
    await button(training, 'Попробовать').click();
    const exercise = teaching.block.exercise;
    assert.equal(exercise.id, blockId + '-exercise');
    assert.equal(exercise.ja, repair.ja);
    assert.ok(exercise.options.includes(repair.correct) && exercise.options.includes(repair.incorrect));
    assert.equal(Object.hasOwn(exercise, 'answers'), false);
    await training.getByText(exercise.prompt, { exact: true }).waitFor();
    await choose(desktop, training, repair.correct);
    const { view: repaired, sent: repairedCommand } = await observe(desktop, practicePath, 'POST',
      () => button(training, 'Проверить ответ').click());
    assert.equal(repairedCommand.exerciseId, exercise.id);
    assert.equal(repaired.feedback.status, 'correct');
    assert.match(repaired.feedback.explanation, repair.feedback);
    await training.locator('.feedback-title').waitFor();
    work = chosen(await workload(level));
    assert.equal(work.status, 'recheck');
    if (!requestRecheck) assert.equal(work.freshProbes, freshCount - 2);

    await fromToday(desktop, await openToday(desktop), 'recheck', scope);
    // The second pair includes a fresh use of the construction that caused the error.
    const fresh = await startCheck(desktop, scope);
    await assertQuestion(desktop, fresh, freshProbe, scope);
    const last = await answerAndAdvance(desktop, fresh, freshProbe, freshProbe.answers[0], 'correct', checkPath);
    await assertQuestion(desktop, last, followUpProbe, scope);
    const confirmed = await answerAndAdvance(desktop, last, followUpProbe, followUpProbe.answers[0], 'correct', checkPath);
    summary(confirmed, topicId, [freshProbe, followUpProbe], ['correct', 'correct']);
    await recovery(desktop).locator('.recovery-bands').getByText(/верно 2 · к разбору 0/u).waitFor();
    const regularWork = await workload(level);
    const expectedSessions = [[firstProbe.id, secondProbe.id], [freshProbe.id, followUpProbe.id]];
    let finalWork = regularWork;
    let finalPage = desktop;
    let goalScore = 'верно 1 из 2';
    if (requestRecheck) {
      const prior = chosen(regularWork);
      await assertGrammarResult(desktop, confirmed.result, prior, repair, 1, 0);
      assert.equal(prior.status, 'recheck');
      const { completed, probes } = await runRequestRecheck(desktop, phone, scope, api, restart);
      finalPage = phone;
      finalWork = await workload(level);
      const current = chosen(finalWork);
      await assertGrammarResult(phone, completed.result, current, repair, 3, 2);
      const otherResults = rows => rows.filter(row => row.id !== repair.focus);
      assert.deepEqual(otherResults(current.grammarResults), otherResults(prior.grammarResults));
      expectedSessions.push(probes.map(({ id }) => id));
      goalScore = 'верно 2 из 3';
    } else {
      await assertGrammarResult(desktop, confirmed.result, chosen(finalWork), repair, 2, 1);
    }

    const done = await openToday(finalPage);
    if (requestRecheck) assert.equal(done.steps.some(step => step.kind === 'recovery-check'), false);
    assert.equal(done.ending?.status, 'entry-check-exhausted');
    assert.equal(done.ending.selectedLevel, level);
    assert.match(done.ending.reason, /Доступные пробы выбранного навыка пройдены/u);
    await primary(finalPage).waitFor();
    assert.equal(await primary(finalPage).innerText(), 'Посмотреть другие темы');
    const [coveragePath, coverageQuery] = (await primary(finalPage).getAttribute('href')).split('?');
    assert.equal(coveragePath, '#/coverage');
    assert.equal(new URLSearchParams(coverageQuery).get('level'), level);

    const after = await api('progress/export');
    assert.deepEqual(after.preferences.learningEntry, entry);
    assert.deepEqual(after.recovery.sessions.map(({ skillId, targetTopic, attempts }) =>
      [skillId, targetTopic.id, attempts.map(({ exerciseId }) => exerciseId)]),
    expectedSessions.map(ids => [skillId, topicId, ids]));
    assert.deepEqual(after.recoveryPractice.attempts.map(({ blockId, status }) => [blockId, status]), [[blockId, 'correct']]);
    assert.deepEqual((await api('session')).state, courseBefore);
    assert.deepEqual(unrelated(await workload(otherLevel)), otherLevelBefore);
    assert.deepEqual(unrelated(finalWork), otherSkills);
    assert.equal(chosen(finalWork).status, 'confirmed');
    assert.equal(chosen(finalWork).freshProbes, 0);
    // The second client must show the same independent result in the study plan.
    await click(phone, phone.locator('#nav a[href="#/plan"]'));
    const panel = phone.locator('#n5-workload');
    await click(phone, panel.locator('summary'));
    const selectedLevel = panel.locator('#n5-workload-level');
    if (await selectedLevel.inputValue() !== level) await selectedLevel.selectOption(level);
    const score = panel.locator('.grammar-results').getByText(repair.goalLabel + ' · ' + goalScore, { exact: true });
    await score.scrollIntoViewIfNeeded();
    assert.equal(await score.isVisible(), true);
    assert.ok(await score.evaluate(element => {
      const area = element.getBoundingClientRect();
      return area.left >= 0 && area.right <= window.innerWidth && element.scrollWidth <= element.clientWidth;
    }), 'Результаты по конструкции должны помещаться на 320 px');
    const finalMap = await openMapProgress(phone, scope);
    const mapScore = finalMap.locator('.grammar-results').getByText(repair.goalLabel + ' · ' + goalScore, { exact: true });
    await layout(phone, mapScore);
    assert.ok((await finalMap.innerText()).includes('Последний ответ по каждой конструкции верный'));
    if (lesson === 13) await verifyRestartedMap(phone, scope, restart);
    const snapshot = await api('progress/export');
    assert.deepEqual(snapshot.recovery, after.recovery);
    assert.deepEqual(snapshot.recoveryPractice, after.recoveryPractice);
    assert.deepEqual(errors, []);
    console.log('Возвращение · Minna ' + lesson + ', ' + level +
      (requestRecheck ? ' · ' + repair.goalLabel + ' · 2/3 по конструкции и сохранённый ввод после перезапуска.' :
        ' · 1440 → 320 → 1440 через «Сегодня» и перезапуск. Целевая отработка и две свежие верные пробы.'));
  } finally {
    await Promise.all([desktop?.context().close(), phone?.context().close(), server?.stop()]);
  }
}

try {
  if (!shared) execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  for (const scenario of scenarios) await runScenario(scenario);
  if (args.includes('--recheck')) {
    for (const scenario of [requestRecheckScenario, ...laterRechecks]) await runScenario(scenario);
  }
} finally {
  await browser?.close();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
