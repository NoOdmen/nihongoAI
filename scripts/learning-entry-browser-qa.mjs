import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const shared = process.argv[2] === '--shared-release';
if (shared && !process.argv[3]) throw Error('Укажите путь к общей сборке');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-learning-entry-browser-'));
const build = shared ? resolve(process.argv[3]) : join(workspace, 'release');
const profile = join(workspace, 'profile');
const errors = [];
let server, peer, browser, page;

const button = name => page.getByRole('button', { name, exact: true });
const link = name => page.getByRole('link', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const entry = () => page.locator('#learning-entry');
const label = name => entry().getByLabel(name, { exact: true });
const homeNext = () => page.locator('#home-next-step a.button.primary');
const beginner = { path: 'beginner', previousLevel: null };
const returning = { path: 'returning', previousLevel: 'N4' };

async function get(path, instance = server) {
  const response = await fetch(instance.url + '/api/' + path);
  assert.equal(response.status, 200);
  return response.json();
}

const session = (instance = server) => get('session', instance);

async function openPage(instance, path, width, { touch = false, beforeNavigation } = {}) {
  page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: touch, isMobile: touch, serviceWorkers: 'block' });
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  if (beforeNavigation) await beforeNavigation(page);
  await page.goto(instance.url + path);
}

async function checkNextStep(instance, href) {
  for (const [view, selector] of [
    ['#/', '#home-next-step a'], ['#/today', '#plan [data-today-primary]'],
    ['#/plan', '#plan-steps li:first-child a'], ['#/sensei/session', '[data-sensei-session-next]'],
  ]) {
    await page.goto(instance.url + '/' + view);
    if (view === '#/sensei/session') {
      await page.locator(`${selector}[href^="${href}${href.includes('?') ? '&' : '?'}session="]`).waitFor();
    } else await page.locator(`${selector}[href="${href}"]`).waitFor();
    if (view === '#/today') assert.equal(await page.locator('#plan [data-action="plan-duration"]').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  }
}

async function checkEntryOptions() {
  await entry().getByRole('button', { name: 'Я уже изучал японский', exact: true }).waitFor();
  assert.deepEqual((await entry().getByRole('group', { name: 'Учебный маршрут' }).getByRole('button').allTextContents())
    .map(value => value.trim()), ['Я не знаю японский вообще', 'Я уже изучал японский']);
  assert.equal(await entry().getByRole('button', { name: 'Выбрать тему и навык', exact: true }).count(), 0);
}

async function openTopicEntry() {
  await button('Сменить маршрут').click();
  await checkEntryOptions();
  await button('Я уже изучал японский').click();
  await label('Прошлый уровень').waitFor();
  assert.equal(await entry().getByRole('button', { name: /Minna|учебник/u }).count(), 0);
  assert.equal(await entry().getByRole('combobox', { name: /том|урок/iu }).count(), 0);
  await button('Выбрать тему и навык').click();
}

function targetEntry(topic, skill) {
  return { path: 'returning', previousLevel: topic.level, target: { topicId: topic.id, skillId: skill.id } };
}

function targetHref({ previousLevel, target }) {
  return '#/recovery/' + encodeURIComponent(target.skillId) +
    '?' + new URLSearchParams({ level: previousLevel, topic: target.topicId });
}

async function checkExportedTarget(instance, previous, next) {
  const exported = await get('progress/export', instance);
  assert.deepEqual(exported.preferences.learningEntry, next);
  // The route preference is the only expected export difference before a check starts.
  delete exported.preferences.learningEntry;
  assert.deepEqual(exported, previous);
}

const homeTarget = selection => homeNext().and(page.locator(`[href="${targetHref(selection)}"]`));

async function chooseN4Grammar(excludeTopic) {
  const catalog = await get('learning-entry?catalog=1');
  const topic = catalog.topics.find(({ id, level, skills }) => level === 'N4' && id !== excludeTopic &&
    skills.some(skill => skill.id === 'grammar' && skill.available));
  assert.ok(topic, 'Нужна доступная тема грамматики N4.');
  return targetEntry(topic, { id: 'grammar' });
}

async function checkImmediateHomeEntry() {
  const selection = await chooseN4Grammar();
  await openPage(server, '/#/', 320, { touch: true });
  await homeNext().waitFor();
  assert.notEqual(await homeNext().getAttribute('href'), targetHref(selection));
  await openTopicEntry();
  await label('Уровень темы').selectOption('N4');
  await label('Тема').selectOption(selection.target.topicId);
  await label('Навык').selectOption('grammar');
  const url = page.url();
  const timeOrigin = await page.evaluate(() => {
    window.entryQAFocusEvents = 0;
    window.addEventListener('focus', () => { window.entryQAFocusEvents++; });
    return performance.timeOrigin;
  });
  const saved = page.waitForResponse(response => response.url() === server.url + '/api/learning-entry' &&
    response.request().method() === 'PUT');
  await button('Сохранить маршрут').tap();
  const result = await saved;
  assert.equal(result.status(), 200);
  assert.deepEqual((await result.json()).learningEntry, selection);
  await homeTarget(selection).waitFor({ timeout: 8000 });
  assert.equal(page.url(), url);
  assert.deepEqual(await page.evaluate(() => [performance.timeOrigin, window.entryQAFocusEvents]), [timeOrigin, 0]);
  return selection;
}

async function checkPendingSessionAfterRestart(selection) {
  const old = await session();
  assert.deepEqual(old.learningEntry, selection);
  const sessionUrl = server.url + '/api/session';
  const planUrl = server.url + '/api/study-plan';
  const captured = Promise.withResolvers();
  const release = Promise.withResolvers();
  // Hold delivery to the application after the real HTTP body has arrived.
  // A slow server restart must not turn a stale-session test into a fetch timeout.
  await page.exposeFunction('entryQAWaitForSession', async data => {
    captured.resolve(data);
    await release.promise;
  });
  await page.evaluate(url => {
    window.entryQAOnlineEvents = 0;
    window.addEventListener('online', () => { window.entryQAOnlineEvents++; });
    const readJson = Response.prototype.json;
    Response.prototype.json = async function (...args) {
      const data = await readJson.apply(this, args);
      if (this.url === url) {
        Response.prototype.json = readJson;
        window.entryQAHeldSession = true;
        await window.entryQAWaitForSession(data);
        window.entryQADeliveredSession = data.attemptContext;
      }
      return data;
    };
  }, sessionUrl);

  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  const originalPlan = page.waitForResponse(planUrl);
  const originalSession = page.waitForResponse(sessionUrl);
  const requests = [];
  const track = request => {
    if (request.url() === sessionUrl) requests.push(request.method());
  };
  page.on('request', track);
  try {
    await page.evaluate(() => { location.hash = '#/plan'; });
    const [oldPlan, response] = await Promise.all([
      originalPlan.then(response => response.json()), originalSession,
    ]);
    assert.equal(response.status(), 200);
    await page.waitForFunction(() => window.entryQAHeldSession === true);
    const held = await captured.promise;
    assert.deepEqual(held, await response.json());
    assert.equal(held.attemptContext, old.attemptContext);
    assert.equal(oldPlan.attemptContext, old.attemptContext);
    assert.deepEqual(held.learningEntry, selection);

    const port = new URL(server.url).port;
    await server.stop();
    server = await launch(build, profile, port);
    const current = await session();
    assert.equal(current.profileId, old.profileId);
    assert.notEqual(current.attemptContext, old.attemptContext);
    const replacement = await chooseN4Grammar(selection.target.topicId);
    const changed = await page.request.put(server.url + '/api/learning-entry', {
      data: { profileId: current.profileId, previousEntry: selection, attemptContext: current.attemptContext, ...replacement },
    });
    assert.equal(changed.status(), 200);
    const before = await get('progress/export');

    const homeUrl = planUrl + '?mode=today&home=1';
    await page.evaluate(({ url, context }) => {
      const readJson = Response.prototype.json;
      Response.prototype.json = async function (...args) {
        const data = await readJson.apply(this, args);
        if (this.url === url && data.attemptContext === context) {
          Response.prototype.json = readJson;
          // Give the plan handler a turn to join the still-pending session request.
          setTimeout(() => { window.entryQAObservedPlan = context; }, 0);
        }
        return data;
      };
    }, { url: homeUrl, context: current.attemptContext });
    const home = page.waitForResponse(homeUrl);
    const startedSession = context => page.waitForResponse(async response => response.url() === sessionUrl &&
      response.status() === 200 && (await response.json()).attemptContext === context);
    const fresh = startedSession(current.attemptContext);
    await page.evaluate(() => { location.hash = '#/'; });
    const homeData = await (await home).json();
    assert.equal(homeData.attemptContext, current.attemptContext);
    assert.deepEqual(homeData.homeSnapshot.learningEntry, replacement);
    await page.waitForFunction(context => window.entryQAObservedPlan === context, current.attemptContext);
    assert.deepEqual(requests, ['GET']);
    assert.equal(await page.evaluate(() => window.entryQADeliveredSession), undefined);
    const retriedPlan = page.waitForResponse(homeUrl);
    release.resolve();

    const [newSession, newPlan] = await Promise.all([fresh, retriedPlan]);
    assert.deepEqual((await newSession.json()).learningEntry, replacement);
    assert.equal(newPlan.status(), 200);
    assert.equal((await newPlan.json()).attemptContext, current.attemptContext);
    assert.equal(await page.evaluate(() => window.entryQADeliveredSession), old.attemptContext);
    assert.deepEqual(requests, ['GET', 'GET']);
    await homeTarget(replacement).waitFor();
    assert.deepEqual(await page.evaluate(() => [performance.timeOrigin, window.entryQAFocusEvents, window.entryQAOnlineEvents]),
      [timeOrigin, 0, 0]);
    assert.deepEqual(await get('progress/export'), before);
  } finally {
    release.resolve();
    page.off('request', track);
  }
  await page.close();
}

async function checkUnknownPreparationTopic() {
  const topicId = 'n4-permission-and-state';
  const origin = '#/recovery-practice/practice-n4-minna-15-grammar?from=course&session=10&remaining=7';
  const hash = '#/lesson-preparation/' + topicId + '?' + new URLSearchParams({ origin });
  const before = await get('progress/export');
  const preparation = await get('lesson-preparation?topic=' + topicId);
  assert.deepEqual([preparation.topicId, preparation.phase, preparation.step], [topicId, 'words', 'study']);
  let intercepted = 0;
  await openPage(server, '/' + hash, 320, {
    touch: true,
    beforeNavigation: target => target.route(server.url + '/lesson-pronunciation.js', async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      const source = await response.text();
      intercepted++;
      // Drop a shipped topic from this document's catalog to simulate an older shell.
      const body = source + `\nwindow.entryQARemovedTopic = lessonTopics.delete(${JSON.stringify(topicId)});\n`;
      await route.fulfill({ body, contentType: 'text/javascript; charset=utf-8', headers: { 'cache-control': 'no-store' } });
    }, { times: 1 }),
  });

  const reload = button('Обновить страницу').and(page.locator('[data-action="preparation-reload"]'));
  await reload.waitFor();
  assert.equal(intercepted, 1);
  assert.equal(await page.evaluate(() => window.entryQARemovedTopic), true);
  assert.equal(await page.locator('#lesson-preparation').count(), 0);
  assert.equal(new URL(page.url()).hash, hash);
  const oldDocument = await page.evaluate(() => performance.timeOrigin);
  const navigation = page.waitForEvent('load');
  await reload.tap();
  await navigation;
  const preparationPanel = page.locator('#lesson-preparation');
  await preparationPanel.getByRole('heading', { name: 'Слова', exact: true }).waitFor();
  assert.notEqual(await page.evaluate(() => performance.timeOrigin), oldDocument);
  assert.equal(await reload.count(), 0);
  assert.equal(new URL(page.url()).hash, hash);
  const back = await link('К занятию Sensei').getAttribute('href');
  const [backPage, backQuery] = back.split('?');
  assert.equal(backPage, '#/sensei/session');
  const budget = new URLSearchParams(backQuery);
  assert.deepEqual([budget.get('minutes'), budget.get('remaining')], ['10', '7']);
  assert.deepEqual(await get('progress/export'), before);
  await page.close();
}

async function checkTopicEntry(instance) {
  await openPage(instance, '/#/plan', 390);
  const catalogPath = url => url.pathname === '/api/learning-entry' && url.searchParams.get('catalog') === '1';
  const catalog = await get('learning-entry?catalog=1', instance);
  const topics = catalog.topics.filter(topic => topic.level === 'N5' && topic.skills.some(skill => skill.id === 'grammar' && skill.available));
  assert.ok(topics.length >= 2, 'Для проверки конфликта нужны две доступные темы грамматики N5.');
  const [topic, newerTopic] = topics;
  const skill = topic.skills.find(item => item.id === 'grammar');
  const selected = targetEntry(topic, skill);
  const newer = targetEntry(newerTopic, skill);
  const before = await get('progress/export', instance);
  assert.equal(before.preferences.learningEntry.previousLevel, 'N2');
  delete before.preferences.learningEntry;

  const delivered = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route(catalogPath, async route => {
    delivered.resolve();
    await release.promise;
    await route.fulfill({ json: { ...catalog, topics: [{
      ...topic, skills: [{ ...skill, available: false }],
    }] } });
  });
  const lateCatalog = page.waitForResponse(response => catalogPath(new URL(response.url())));
  try {
    await openTopicEntry();
    await delivered.promise;
    await button('Диагностика по уровню').click();
    await label('Прошлый уровень').selectOption('unknown');
  } finally {
    release.resolve();
  }
  await (await lateCatalog).finished();
  assert.equal(await label('Прошлый уровень').inputValue(), 'unknown');
  assert.equal(await label('Уровень темы').count(), 0);
  await button('Выбрать тему и навык').click();
  await label('Уровень темы').selectOption('N5');
  await label('Тема').selectOption(topic.id);
  await label('Навык').selectOption(skill.id);
  await entry().getByText('Для этой темы проверки пока недоступны. Выберите другую тему или диагностику.', { exact: true }).waitFor();
  assert.equal(await button('Сохранить маршрут').count(), 0);
  assert.equal(await button('Диагностика по уровню').isEnabled(), true);
  await page.unroute(catalogPath);
  await page.reload();

  await openTopicEntry();
  await label('Уровень темы').waitFor();
  const levels = await label('Уровень темы').locator('option').evaluateAll(options => options.map(option => option.value));
  assert.deepEqual(levels, ['N5', 'N4', 'N3', 'N2', 'N1']);
  await label('Уровень темы').selectOption('N5');
  const topicIds = await label('Тема').locator('option').evaluateAll(options => options.map(option => option.value));
  assert.deepEqual(topicIds, ['', ...catalog.topics.filter(topic => topic.level === 'N5').map(topic => topic.id)]);
  await label('Тема').selectOption(topic.id);
  await label('Навык').selectOption(skill.id);
  const save = button('Сохранить маршрут');
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    for (const field of ['Уровень темы', 'Тема', 'Навык']) {
      assert.equal(await label(field).isVisible(), true, `Поле «${field}» скрыто на ${width} px`);
    }
    assert.equal(await save.isVisible(), true, `Кнопка сохранения скрыта на ${width} px`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      true, `Горизонтальная прокрутка формы на ${width} px`);
  }
  const form = entry().locator('#learning-entry-form');
  assert.equal(await form.getByRole('combobox').count(), 3);
  assert.equal(await form.getByRole('combobox', { name: /Minna|учебник|том|урок/iu }).count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await save.focus();
  await page.keyboard.press('Enter');
  const target = () => entry().getByRole('link', { name: 'Открыть целевую проверку', exact: true });
  await target().waitFor();
  assert.equal(await target().getAttribute('href'), targetHref(selected));
  await entry().getByText('Пропущенные темы и навыки остаются без зачёта.', { exact: true }).waitFor();
  assert.deepEqual((await session(instance)).learningEntry, selected);
  await checkExportedTarget(instance, before, selected);
  await page.reload();
  await target().waitFor();
  assert.equal(await target().getAttribute('href'), targetHref(selected));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await target().click();
  await page.getByText(`Тема «${topic.title}» · N5`, { exact: true }).waitFor();
  await button('Проверить эту тему').waitFor();
  await page.goto(instance.url + '/#/plan');

  await openTopicEntry();
  assert.equal(await label('Тема').inputValue(), topic.id);
  assert.equal(await label('Навык').inputValue(), skill.id);
  const { profileId, attemptContext } = await session(instance);
  const external = await page.request.put(instance.url + '/api/learning-entry', {
    data: { profileId, attemptContext, previousEntry: selected, ...newer },
  });
  assert.equal(external.status(), 200);
  const stale = page.waitForResponse(response => response.url().endsWith('/api/learning-entry') && response.request().method() === 'PUT');
  await save.click();
  const rejected = await stale;
  assert.equal(rejected.status(), 409);
  assert.deepEqual(rejected.request().postDataJSON().previousEntry, selected);
  await target().and(entry().locator(`[href="${targetHref(newer)}"]`)).waitFor();
  assert.equal(await target().getAttribute('href'), targetHref(newer));
  assert.deepEqual((await session(instance)).learningEntry, newer);
  await checkExportedTarget(instance, before, newer);
  await page.close();
}

try {
  if (!shared) execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  await openPage(server, '/#/', 320);
  await checkEntryOptions();
  const posts = [];
  await page.route('**/api/learning-entry', async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    posts.push(route.request().postDataJSON());
    if (posts.length !== 1) return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort('connectionreset');
  });
  const chooseBeginner = button('Я не знаю японский вообще');
  await chooseBeginner.focus();
  await page.keyboard.press('Enter');
  await button('Повторить сохранение').waitFor();
  assert.deepEqual((await session()).learningEntry, beginner);
  await button('Повторить сохранение').click();
  await page.locator('#home-next-step [href="#/foundations?limit=3"]').waitFor();
  await checkNextStep(server, '#/foundations?limit=3');
  await page.goto(server.url + '/#/');
  await entry().getByText('Выбрать другой шаг', { exact: true }).click();
  await entry().getByRole('link', { name: 'Первые фразы', exact: true }).waitFor();
  await entry().getByRole('link', { name: 'К диагностике', exact: true }).waitFor();
  assert.deepEqual(posts[1], posts[0]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await entry().getByRole('link', { name: 'Первые фразы', exact: true }).click();
  await heading('Знакомство').waitFor();
  await link('План занятия').click();
  await button('Сменить маршрут').click();
  await button('Я уже изучал японский').click();
  await page.getByLabel('Прошлый уровень', { exact: true }).selectOption('N4');
  await button('Сохранить маршрут').click();
  await entry().getByText('Выбрать другой шаг', { exact: true }).click();
  await entry().getByRole('link', { name: 'Начать диагностику', exact: true }).click();
  assert.deepEqual((await session()).learningEntry, returning);
  await page.getByRole('radio', { name: 'は・です', exact: true }).check();
  await button('Проверить ответ').click();
  await button('Дальше').click();
  assert.deepEqual((await session()).state.diagnostics, { 'diagnostic-introductions': true });

  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, profile, port);
  await page.goto(server.url + '/#/');
  await entry().getByText('Выбрать другой шаг', { exact: true }).click();
  await entry().getByRole('link', { name: 'Продолжить диагностику', exact: true }).click();
  await page.getByRole('heading', { name: /Ты заказываешь какао/u }).waitFor();
  await link('Прогресс').click();
  const status = page.locator('#learning-entry-progress');
  await status.waitFor();
  assert.match(await status.textContent(), /N4/u);
  assert.deepEqual((await session()).learningEntry, returning);
  await page.close();

  peer = await launch(build, join(workspace, 'other-profile'));
  await openPage(peer, '/#/plan', 1440);
  assert.equal((await session(peer)).learningEntry, null);
  await button('Я уже изучал японский').click();
  await page.getByLabel('Прошлый уровень', { exact: true }).selectOption('unknown');
  await button('Сохранить маршрут').click();
  await entry().getByText('Выбрать другой шаг', { exact: true }).click();
  await entry().getByRole('link', { name: 'Начать диагностику', exact: true }).waitFor();
  assert.deepEqual((await session(peer)).learningEntry, { path: 'returning', previousLevel: 'unknown' });
  await button('Сменить маршрут').click();
  await button('Я уже изучал японский').click();
  await page.getByLabel('Прошлый уровень', { exact: true }).selectOption('N2');
  await button('Сохранить маршрут').click();
  await entry().getByText('Возвращение к японскому · самооценка N2').waitFor();
  await checkNextStep(peer, '#/recovery/grammar');
  await page.locator('[data-sensei-session-next]').click();
  await page.getByLabel('Уровень для первого задания').waitFor();
  assert.equal(await page.getByLabel('Уровень для первого задания').inputValue(), 'N2');
  await page.getByRole('link', { name: 'К занятию Sensei', exact: true }).waitFor();
  assert.deepEqual((await session()).learningEntry, returning);
  await page.close();
  await checkTopicEntry(peer);
  const homeSelection = await checkImmediateHomeEntry();
  await checkPendingSessionAfterRestart(homeSelection);
  await checkUnknownPreparationTopic();
  assert.deepEqual(errors, []);
  console.log('Вход с нуля и диагностика проверены на 320 и 1440 px. На 390 px проверены выбор темы и навыка, сохранение, точная ссылка, отсутствие зачёта и конфликт старой формы.');
  console.log('На 320 px главная обновляет целевой маршрут после сохранения и после поздней сессии. Устаревший каталог предлагает явное обновление и открывает подготовку по тому же адресу.');
} finally {
  await browser?.close();
  await Promise.all([server?.stop(), peer?.stop()]);
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
