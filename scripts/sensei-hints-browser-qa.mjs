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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-hints-'));
const build = join(workspace, 'release');
const endpoint = 'sensei-conversation';
const draftText = 'すみません、';
const scenes = [
  {
    route: '/#/lesson/cafe-order?conversation=1', api: endpoint, version: 'sensei-conversation-v1', stepId: 'order-tea',
    first: 'Назови напиток из урока и закончи реплику вежливой просьбой.',
    second: '«冷たい» значит «холодный», «紅茶» — «чёрный чай». Поставь «を» после названия напитка.',
  },
  {
    route: '/#/lesson/cafe-order?conversation=free', api: endpoint + '?mode=free',
    version: 'sensei-conversation-free-v1', stepId: 'order-tea',
    first: 'Укажи напиток и температуру. Можно добавить количество и закончить вежливой просьбой.',
    second: '«冷たい» описывает холодный напиток, «温かい» — горячий. Поставь выбранное слово перед «紅茶» (чёрный чай) или «コーヒー» (кофе). Для числа чашек после числительного ставят «杯».',
  },
  {
    route: '/#/lesson/meeting-plans?conversation=meeting', api: endpoint + '?mode=meeting',
    version: 'sensei-meeting-v1', stepId: 'meeting-place',
    first: 'Назови место перед станцией или восточный выход. Можно коротко обозначить выбор.',
    second: '«駅» значит «станция», «前» — «перед», а «東» и «口» обозначают восток и выход. После выбранного места поставь «で», чтобы указать, где состоится встреча.',
  },
];
const [standard] = scenes;
const attempts = [];
const hintPosts = [];
const errors = [];
let server, browser, page;
let dropNextHint = true;
let dropNextSubmit = false;
let hold;

const button = (page, name) => page.getByRole('button', { name, exact: true });
const draft = page => page.locator('#sensei-conversation-answer');
const hint = page => page.locator('.sensei-cafe-hint');

async function api(segment) {
  const response = await fetch(server.url + '/api/' + segment);
  assert.equal(response.status, 200);
  return response.json();
}

async function press(control) {
  await control.waitFor();
  await control.focus();
  await control.press('Enter');
}

async function pause(page) {
  await press(button(page, 'Дай подумать'));
  await page.getByRole('heading', { name: 'Пауза', exact: true }).waitFor();
  assert.equal(await hint(page).isVisible(), false);
  assert.equal(await hint(page).textContent(), '');
  assert.equal(await button(page, 'Подсказка').isEnabled(), true);
  assert.equal(await button(page, 'Ещё подсказка').count(), 0);
}

async function showFirst(page, scene) {
  await press(button(page, 'Подсказка'));
  await page.getByText(scene.first, { exact: true }).waitFor();
  assert.equal(await hint(page).evaluate(node => document.activeElement === node), true);
  assert.equal(await button(page, 'Ещё подсказка').isEnabled(), true);
  assert.equal(await page.getByText(scene.second, { exact: true }).count(), 0);
}

async function showSecond(page, scene) {
  await page.keyboard.press('Tab');
  assert.equal(await button(page, 'Ещё подсказка').evaluate(node => document.activeElement === node), true);
  await page.keyboard.press('Enter');
  await page.getByText(scene.second, { exact: true }).waitFor();
  assert.equal(await button(page, 'Ещё подсказка').count(), 0);
}

function watch(page) {
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname !== '/api/sensei-conversation' || request.method() !== 'POST') return;
    const input = request.postDataJSON();
    if (input.action === 'hint') hintPosts.push(input);
    if (input.action === 'submit') attempts.push(input);
  });
  return page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    globalThis.senseiHintMicrophones = 0;
    navigator.mediaDevices.getUserMedia = options => {
      globalThis.senseiHintMicrophones += 1;
      return original(options);
    };
  });
}

function delayNextHint() {
  let ready;
  let resume;
  const seen = new Promise(resolve => { ready = resolve; });
  const wait = new Promise(resolve => { resume = resolve; });
  hold = { ready, wait };
  return { seen, resume };
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  await watch(page);
  await page.route(/\/api\/sensei-conversation$/u, async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.continue();
    const { action } = request.postDataJSON();
    if (action === 'submit' && dropNextSubmit) {
      dropNextSubmit = false;
      await route.abort('failed');
      return;
    }
    if (action !== 'hint') return route.continue();
    if (!dropNextHint && !hold) return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    if (dropNextHint) {
      dropNextHint = false;
      await route.abort('failed');
      return;
    }
    const delayed = hold;
    hold = null;
    delayed.ready();
    await delayed.wait;
    // Leaving the old pause may already have cancelled this browser request.
    await route.fulfill({ response }).catch(() => {});
  });

  await page.goto(server.url + standard.route);
  await press(button(page, 'Начать разговор'));
  await draft(page).fill(draftText);
  await pause(page);
  await press(button(page, 'Подсказка'));
  await page.getByText('Не удалось получить подсказку. Попробуйте ещё раз.', { exact: true }).waitFor();
  assert.equal((await api(standard.api)).step.hintLevel, 1);
  assert.equal(await button(page, 'Ещё подсказка').count(), 0);
  assert.equal(await draft(page).inputValue(), draftText);

  await showFirst(page, standard);
  assert.deepEqual(hintPosts.map(input => input.level), [1, 1]);
  await showSecond(page, standard);
  assert.deepEqual(hintPosts.map(input => input.level), [1, 1, 2]);
  const saved = await api(standard.api);
  assert.equal(saved.step.hintLevel, 2);
  assert.equal(Object.hasOwn(saved, 'hint'), false);
  assert.deepEqual(hintPosts[0], hintPosts[1]);
  await press(button(page, 'Продолжить'));
  assert.equal(await draft(page).inputValue(), draftText);
  assert.equal(await hint(page).textContent(), '');
  await pause(page);
  await showFirst(page, standard);

  await page.reload();
  await draft(page).waitFor();
  assert.equal(await draft(page).inputValue(), draftText);
  assert.equal(await hint(page).textContent(), '');
  assert.equal(await button(page, 'Подсказка').count(), 0);
  assert.deepEqual(hintPosts.map(input => input.level), [1, 1, 2, 1]);

  const another = await browser.newPage({ viewport: { width: 320, height: 844 } });
  another.setDefaultTimeout(15000);
  await watch(another);
  await another.goto(server.url + standard.route);
  await draft(another).waitFor();
  assert.equal(await draft(another).inputValue(), '');
  assert.equal(await hint(another).textContent(), '');
  await pause(another);
  await showFirst(another, standard);
  await showSecond(another, standard);
  assert.equal(await draft(another).inputValue(), '');
  assert.equal(await another.evaluate(() => globalThis.senseiHintMicrophones), 0);
  await another.close();
  assert.deepEqual(hintPosts.map(input => input.level), [1, 1, 2, 1, 1, 2]);
  assert.equal(attempts.length, 0);
  assert.equal((await api('progress/export')).senseiConversation.attempts.length, 0);

  await pause(page);
  const delayed = delayNextHint();
  try {
    await press(button(page, 'Подсказка'));
    await delayed.seen;
    await press(button(page, 'Продолжить'));
    await draft(page).fill('アイスティーをください。');
    await press(button(page, 'Отправить ответ'));
    await page.getByText('Шаг 2 из 3', { exact: true }).waitFor();
  } finally {
    delayed.resume();
  }
  assert.equal((await api(standard.api)).step.hintLevel, 0);
  assert.equal(await draft(page).inputValue(), '');
  assert.equal(await hint(page).textContent(), '');
  assert.equal(attempts.length, 1);
  assert.equal((await api('progress/export')).senseiConversation.attempts[0].assisted, true);
  assert.equal(await page.evaluate(() => globalThis.senseiHintMicrophones), 0);

  const needsRetry = '持ち帰りでお願いします。';
  dropNextSubmit = true;
  await draft(page).fill(needsRetry);
  await press(button(page, 'Отправить ответ'));
  await button(page, 'Повторить отправку').waitFor();
  assert.equal(attempts.at(-1).assisted, false);

  const otherTab = await browser.newPage({ viewport: { width: 320, height: 844 } });
  otherTab.setDefaultTimeout(15000);
  await watch(otherTab);
  await otherTab.goto(server.url + standard.route);
  await draft(otherTab).waitFor();
  await pause(otherTab);
  await press(button(otherTab, 'Подсказка'));
  await hint(otherTab).waitFor();
  await otherTab.close();
  assert.equal((await api(standard.api)).step.hintLevel, 1);
  assert.equal((await api('progress/export')).senseiConversation.attempts.length, 1);

  await page.reload();
  await button(page, 'Повторить отправку').waitFor();
  assert.equal(await draft(page).inputValue(), needsRetry);
  dropNextSubmit = true;
  await press(button(page, 'Повторить отправку'));
  await button(page, 'Повторить отправку').waitFor();
  await page.reload();
  await press(button(page, 'Повторить отправку'));
  await page.getByText('Шаг 3 из 3', { exact: true }).waitFor();
  assert.equal(attempts.length, 4);
  assert.deepEqual(attempts[1], attempts[2]);
  assert.deepEqual(attempts[1], attempts[3]);
  const historyAfterRetry = (await api('progress/export')).senseiConversation.attempts;
  assert.equal(historyAfterRetry.length, 2);
  assert.equal(historyAfterRetry.find(attempt => attempt.stepId === 'takeaway').assisted, true);

  for (const scene of scenes.slice(1)) {
    await page.goto(server.url + scene.route);
    await press(button(page, 'Начать разговор'));
    await draft(page).fill(draftText);
    await pause(page);
    const before = hintPosts.length;
    await showFirst(page, scene);
    await showSecond(page, scene);
    const state = await api(scene.api);
    assert.deepEqual(hintPosts.slice(before), [1, 2].map(level => ({
      action: 'hint', profileId: state.profileId, attemptContext: state.attemptContext, version: scene.version, sessionId: state.session.id,
      stepId: scene.stepId, level,
    })));
    assert.equal(state.step.hintLevel, 2);
    assert.equal(await draft(page).inputValue(), draftText);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  }
  assert.equal(attempts.length, 4);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены уровни в трёх сценах, клавиатура, повтор после сбоя, пауза, перезагрузка, другой контекст и черновик.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
