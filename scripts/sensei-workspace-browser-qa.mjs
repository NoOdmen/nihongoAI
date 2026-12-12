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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-workspace-'));
const build = join(workspace, 'release');
const roles = ['lesson', 'conversation', 'assessment', 'listening', 'pronunciation', 'review'];
const hubHash = '#/sensei';
const workspaceApi = 'sensei-workspace';
const sceneApi = 'sensei-conversation';
const meeting = {
  actionId: 'meeting', mode: 'meeting', heading: 'Встреча с Sensei', start: 'Начать разговор',
  draft: '午後五時に', url: '#/lesson/meeting-plans?conversation=meeting',
};
const check = {
  actionId: 'check-meeting', mode: 'check-meeting', heading: 'Проверка без подсказок', start: 'Начать проверку',
  draft: '午後四時に', url: '#/lesson/meeting-plans?conversation=check-meeting',
};
let server, browser;
const errors = [];
const heading = (page, name) => page.getByRole('heading', { name, exact: true, level: 1 });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const action = (page, id) => page.locator('a[data-sensei-action="' + id + '"]');
const navLink = page => page.locator('#nav a[href="' + hubHash + '"]');
const recommendation = page => page.locator('[data-sensei-recommendation]');
const focus = page => page.getByLabel('С чего начинать', { exact: true });
const topic = page => page.getByLabel('Тема общения', { exact: true });
const answer = page => page.locator('#sensei-conversation-answer');
const stepTwo = page => page.getByText('Шаг 2 из 3', { exact: true });

async function api(segment, body) {
  const response = await fetch(server.url + '/api/' + segment, body === undefined ? undefined : {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, segment);
  return response.json();
}

async function use(control) {
  await control.waitFor();
  await control.focus();
  await control.press('Enter');
}

async function keyboardNavigation(page) {
  const link = navLink(page);
  await link.waitFor();
  for (let index = 0; index < 18; index++) {
    if (await link.evaluate(item => document.activeElement === item)) {
      await page.keyboard.press('Enter');
      return;
    }
    await page.keyboard.press('Tab');
  }
  assert.fail('Вкладка Sensei недоступна с Tab.');
}

async function hub(page) {
  await heading(page, 'Sensei').waitFor();
  await recommendation(page).waitFor();
  assert.equal(new URL(page.url()).hash, hubHash);
  assert.deepEqual(await page.locator('[data-sensei-role]').evaluateAll(items =>
    items.map(item => item.getAttribute('data-sensei-role'))), roles);
}

async function backToHub(page, { nav = false } = {}) {
  await use(nav ? navLink(page) : page.getByRole('link', { name: 'К Sensei', exact: true }));
  await hub(page);
}

async function assertRecommendation(page, actionId, status) {
  const recommended = recommendation(page).locator('a[data-sensei-action="' + actionId + '"]');
  await recommended.waitFor();
  assert.equal(await recommended.getAttribute('data-sensei-status'), status);
  assert.equal(await action(page, actionId).count(), 1);
}

async function save(page, expectedStatus = 200, label = 'Сохранить настройки') {
  const received = page.waitForResponse(response => new URL(response.url()).pathname === '/api/' + workspaceApi &&
    response.request().method() === 'PUT');
  await use(button(page, label));
  const response = await received;
  assert.equal(response.status(), expectedStatus);
  return { sent: response.request().postDataJSON(), data: await response.json() };
}

async function assertWidth(page, width) {
  const view = await page.evaluate(() => ({
    width: document.documentElement.clientWidth, content: document.documentElement.scrollWidth,
  }));
  assert.equal(view.width, width);
  assert.ok(view.content <= width, 'Содержимое шире окна: ' + view.content + ' > ' + width);
}

async function enterScene(page, scene, { resume = false, expectedDraft = scene.draft } = {}) {
  assert.equal(await action(page, scene.actionId).getAttribute('href'), scene.url);
  await use(action(page, scene.actionId));
  await heading(page, scene.heading).waitFor();
  assert.equal(new URL(page.url()).hash, scene.url);
  if (!resume) {
    await use(button(page, scene.start));
    await answer(page).fill('東口で会いましょう。');
    await use(button(page, 'Отправить ответ'));
  }
  await stepTwo(page).waitFor();
  if (resume) assert.equal(await answer(page).inputValue(), expectedDraft);
  else await answer(page).fill(scene.draft);
  const view = await api(sceneApi + '?mode=' + scene.mode);
  assert.equal(view.session.stepIndex, 1);
  assert.equal(view.step.id, 'meeting-time');
  return view.session.id;
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  const opening = await api(workspaceApi);
  const session = await api('session');
  await api('learning-entry', { attemptContext: session.attemptContext, previousEntry: session.learningEntry, profileId: opening.profileId, path: 'beginner', previousLevel: null });
  const { minutes: previousMinutes, attemptContext } = await api('study-plan');
  await api('study-plan', { minutes: 20, previousMinutes, attemptContext });
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const context = await browser.newContext({ viewport: { width: 320, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url + '/#/');
  await keyboardNavigation(page);
  await hub(page);
  assert.equal(await navLink(page).getAttribute('aria-current'), 'page');
  await assertWidth(page, 320);
  await assertRecommendation(page, 'foundations', 'ready');
  assert.equal(await focus(page).getAttribute('id'), 'sensei-focus');
  assert.equal(await topic(page).getAttribute('id'), 'sensei-scene');

  const meetingId = await enterScene(page, meeting);
  await backToHub(page);
  const checkId = await enterScene(page, check);
  assert.notEqual(checkId, meetingId);
  await backToHub(page);
  assert.equal(await action(page, 'meeting').getAttribute('data-sensei-status'), 'active');
  assert.equal(await action(page, 'check-meeting').getAttribute('data-sensei-status'), 'active');
  assert.equal(await action(page, 'check-cafe').getAttribute('data-sensei-status'), 'ready');
  const baseline = await api('progress/export');
  assert.equal(baseline.senseiConversation.attempts.length, 2);

  await focus(page).selectOption('conversation');
  await topic(page).selectOption('meeting');
  const savedMeeting = await save(page);
  assert.equal(savedMeeting.data.preferences.revision, opening.preferences.revision + 1);
  await assertRecommendation(page, 'meeting', 'active');
  assert.match(await recommendation(page).innerText(), /незавершённая сессия/u);
  for (const hidden of [meetingId, checkId, meeting.draft, check.draft]) {
    assert.ok(!JSON.stringify(savedMeeting.data).includes(hidden), 'В рабочем пространстве раскрыты данные сессии.');
  }

  await page.reload();
  await hub(page);
  assert.equal(await focus(page).inputValue(), 'conversation');
  assert.equal(await topic(page).inputValue(), 'meeting');
  await assertRecommendation(page, 'meeting', 'active');
  assert.equal(await enterScene(page, meeting, { resume: true }), meetingId);
  await backToHub(page);
  await focus(page).selectOption('assessment');
  const savedAssessment = await save(page);
  await assertRecommendation(page, 'check-meeting', 'active');
  assert.equal(await enterScene(page, check, { resume: true }), checkId);
  await backToHub(page);

  const peer = await context.newPage();
  peer.setDefaultTimeout(15000);
  peer.on('pageerror', error => errors.push(error.message));
  await peer.goto(server.url + '/' + hubHash);
  await hub(peer);
  const initialRevision = savedAssessment.data.preferences.revision;
  assert.equal(await topic(peer).inputValue(), 'meeting');
  await focus(peer).selectOption('conversation');
  await topic(page).selectOption('cafe');
  const savedCafe = await save(page);
  assert.equal(savedCafe.sent.revision, initialRevision);
  await assertRecommendation(page, 'check-cafe', 'ready');

  const conflict = await save(peer, 409);
  assert.equal(conflict.sent.revision, initialRevision);
  assert.equal(conflict.sent.scene, 'meeting');
  assert.equal(conflict.data.preferences.revision, initialRevision + 1);
  const notice = peer.locator('[data-sensei-error]');
  await notice.waitFor();
  assert.match(await notice.innerText(), /изменились в другой вкладке/u);
  await button(peer, 'Сохранить мой выбор').waitFor();
  assert.equal(await focus(peer).inputValue(), 'conversation');
  assert.equal(await topic(peer).inputValue(), 'cafe');
  assert.deepEqual((await api(workspaceApi)).preferences, savedCafe.data.preferences);

  const resolved = await save(peer, 200, 'Сохранить мой выбор');
  assert.equal(resolved.sent.revision, conflict.data.preferences.revision);
  assert.equal(resolved.sent.focus, 'conversation');
  assert.equal(resolved.sent.scene, 'cafe');
  assert.equal(resolved.data.preferences.revision, initialRevision + 2);
  await assertRecommendation(peer, 'standard', 'ready');
  await peer.reload();
  await hub(peer);
  assert.equal(await focus(peer).inputValue(), 'conversation');
  assert.equal(await topic(peer).inputValue(), 'cafe');
  await assertRecommendation(peer, 'standard', 'ready');

  assert.equal(await enterScene(peer, meeting, { resume: true, expectedDraft: '' }), meetingId);
  await backToHub(peer);
  assert.equal(await enterScene(peer, check, { resume: true, expectedDraft: '' }), checkId);
  await backToHub(peer);
  await page.reload();
  await hub(page);
  assert.equal(await enterScene(page, meeting, { resume: true }), meetingId);
  await backToHub(page);
  assert.equal(await enterScene(page, check, { resume: true }), checkId);
  await backToHub(page);

  await peer.setViewportSize({ width: 1280, height: 900 });
  await assertWidth(peer, 1280);
  const routes = [
    { id: 'foundations', hash: '#/foundations', heading: 'Кана и первые фразы', content: '[data-supplemental-content] h2' },
    { id: 'today', hash: '#/today', heading: 'Сегодня', content: '[data-today-primary]', nav: true },
    { id: 'standard', hash: '#/lesson/cafe-order?conversation=1', heading: 'Разговор с Sensei', control: 'Начать разговор' },
    { id: 'free', hash: '#/lesson/cafe-order?conversation=free', heading: 'Свободный заказ', control: 'Начать разговор' },
    { id: 'check-cafe', hash: '#/lesson/cafe-order?conversation=check-cafe', heading: 'Проверка без подсказок', control: 'Начать проверку' },
    { id: 'cafe-listening', hash: '#/lesson/cafe-order?dialogue=1', heading: 'Диалог с Sensei',
      content: '#sensei-cafe details summary', text: 'Аудирование' },
    { id: 'colloquial', hash: '#/lesson/cafe-order?dialogue=1&listen=colloquial', heading: 'Диалог с Sensei',
      content: '#sensei-cafe details[open] #sensei-listening-prompt', text: 'Что сейчас делает говорящий?' },
    { id: 'noise', hash: '#/lesson/cafe-order?dialogue=1&listen=noise', heading: 'Диалог с Sensei',
      content: '#sensei-cafe details[open] #sensei-listening-prompt', text: 'Как в этом кафе можно получить воду?' },
    { id: 'dictation', hash: '#/lesson/cafe-order?dialogue=1&listen=dictation', heading: 'Диалог с Sensei',
      content: '#sensei-cafe details[open] #sensei-listening-dictation' },
    { id: 'comprehension', hash: '#/lesson/cafe-order?dialogue=1&listen=comprehension', heading: 'Диалог с Sensei',
      content: '#sensei-cafe details[open] #sensei-listening-comprehension' },
    { id: 'retell', hash: '#/lesson/cafe-order?dialogue=1&listen=retell', heading: 'Диалог с Sensei',
      content: '#sensei-cafe details[open] #sensei-listening-retell' },
    { id: 'listening-check', hash: '#/recovery/listening', heading: 'Оценка по навыкам', content: '[data-recovery-form="start"]' },
    { id: 'phonetics', hash: '#/phonetics', heading: 'Практика произношения', content: '[data-phonetics-section]' },
    { id: 'repeat', hash: '#/review', heading: 'Повторение ошибок', content: '#cards-title' },
  ];
  for (const route of routes) {
    assert.equal(await action(peer, route.id).getAttribute('href'), route.hash);
    await use(action(peer, route.id));
    assert.equal(new URL(peer.url()).hash, route.hash);
    await heading(peer, route.heading).waitFor();
    const content = route.control ? button(peer, route.control) : peer.locator(route.content).first();
    await content.waitFor();
    if (route.text) assert.equal(await content.innerText(), route.text);
    await backToHub(peer, { nav: route.nav });
  }
  await assertWidth(peer, 1280);
  assert.deepEqual(errors, []);
  const { senseiPreferences, ...after } = await api('progress/export');
  assert.deepEqual(senseiPreferences, resolved.data.preferences);
  assert.deepEqual(after, baseline, 'Настройки Sensei изменили обычный прогресс.');
  const port = new URL(server.url).port;
  const oldWorkspace = await api(workspaceApi);
  await focus(peer).selectOption(oldWorkspace.preferences.focus === 'listening' ? 'review' : 'listening');
  await server.stop();
  server = await launch(build, join(workspace, 'profile'), port);
  const stale = await save(peer, 409);
  assert.equal(stale.data.code, 'stale_session');
  assert.equal(stale.sent.attemptContext, oldWorkspace.attemptContext);
  await peer.getByRole('alert').getByText('Сессия Sensei обновилась. Откройте настройки ещё раз.', { exact: true }).waitFor();
  await use(button(peer, 'Открыть текущий профиль'));
  await hub(peer);
  assert.equal(await focus(peer).inputValue(), oldWorkspace.preferences.focus);
  assert.deepEqual((await api('progress/export')).senseiPreferences, senseiPreferences);
  console.log('В Chromium на 320 и 1280 px проверены навигация, рабочие ссылки, независимые черновики, сохранение выбора и реальный конфликт вкладок 409.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
