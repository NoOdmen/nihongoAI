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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-meeting-'));
const build = join(workspace, 'release');
const lessonPath = '/#/lesson/meeting-plans';
const conversationPath = lessonPath + '?conversation=meeting';
const lessonApi = 'lesson-route?lesson=meeting-plans&part=main';
const sceneApi = 'sensei-conversation?mode=meeting';
const version = 'sensei-meeting-v1';
const locationAnswer = '駅の前で会いましょう。';
const timeAnswer = '午後四時に会いましょう。';
const update = 'やっぱり午後五時にしましょう。それで大丈夫です。';
const cafeDrafts = [
  { path: '/#/lesson/cafe-order?conversation=1', api: 'sensei-conversation', draft: 'すみません、冷たい紅茶を' },
  { path: '/#/lesson/cafe-order?conversation=free', api: 'sensei-conversation?mode=free', draft: 'ホットコーヒーを' },
];
const posts = [];
const hints = [];
const errors = [];
let server, browser, page;

const button = name => page.getByRole('button', { name, exact: true });
const link = name => page.getByRole('link', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const textbox = () => page.locator('#sensei-conversation-answer');
const context = () => page.getByRole('region', { name: 'Что уже обсудили' }).getByRole('listitem');
const stages = () => page.locator('#lesson-route .lesson-route-stages li');

async function api(segment) {
  const response = await fetch(server.url + '/api/' + segment);
  assert.equal(response.status, 200, segment);
  return response.json();
}

async function press(control) {
  await control.waitFor();
  await control.focus();
  await page.keyboard.press('Enter');
}

async function answer(text) {
  await textbox().fill(text);
  await press(button('Отправить ответ'));
}

async function step(number, text) {
  await page.getByText('Шаг ' + number + ' из 3', { exact: true }).waitFor();
  assert.equal(await page.locator('.sensei-conversation .sensei-cafe-line p.utterance-ja').innerText(), text);
}

async function assertSmallLayout() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    globalThis.meetingAudio = [];
    document.addEventListener('playing', event => {
      const media = event.target;
      if (media.currentSrc?.includes('/audio/sensei-meeting-')) globalThis.meetingAudio.push(media.currentSrc);
    }, true);
  });
  page.on('request', request => {
    const path = new URL(request.url());
    if (path.pathname !== '/api/sensei-conversation') return;
    if (request.method() !== 'POST') return;
    const input = request.postDataJSON();
    posts.push(input);
    if (input.action === 'hint') hints.push(input);
  });

  for (const cafe of cafeDrafts) {
    await page.goto(server.url + cafe.path);
    await press(button('Начать разговор'));
    await textbox().fill(cafe.draft);
    cafe.id = (await api(cafe.api)).session.id;
  }

  await page.goto(server.url + lessonPath + '?classic=1');
  await heading('Ситуация').waitFor();
  assert.equal(await link('Встреча с Sensei').getAttribute('href'), '#/lesson/meeting-plans?conversation=meeting');
  await press(link('К маршруту урока'));
  await heading('Маршрут урока').waitFor();
  assert.equal(await button('Начать урок').isVisible(), true);
  const originalStages = await stages().allTextContents();
  assert.deepEqual(originalStages.map(text => text.trim()), ['Слова', 'Кандзи', 'Грамматика', 'Закрепление']);
  const before = await api(lessonApi);
  assert.equal(await link('Встреча с Sensei').getAttribute('href'), '#/lesson/meeting-plans?conversation=meeting');
  await press(link('Встреча с Sensei'));
  await heading('Встреча с Sensei').waitFor();
  await heading('Встреча у станции').waitFor();
  assert.ok(page.url().endsWith(conversationPath.slice(1)));
  await assertSmallLayout();

  await press(button('Начать разговор'));
  await step(1, '待ち合わせ場所は、駅の前と東口のどちらがいいですか。');
  const opened = await api(sceneApi);
  assert.equal(opened.scene.id, 'station-meeting');
  assert.equal(opened.scene.version, version);
  assert.equal(opened.step.id, 'meeting-place');
  assert.equal(await textbox().inputValue(), '');
  assert.deepEqual(await page.evaluate(() => globalThis.meetingAudio), []);
  await textbox().fill('すみません、');
  await press(button('Прослушать Sensei'));
  await page.waitForFunction(() => globalThis.meetingAudio.length >= 1);
  assert.match((await page.evaluate(() => globalThis.meetingAudio))[0], /\/audio\/sensei-meeting-place\.mp3$/u);
  await press(button('Дай подумать'));
  await heading('Пауза').waitFor();
  assert.equal(await textbox().inputValue(), 'すみません、');
  assert.equal(await page.locator('#sensei-conversation audio').evaluate(audio => audio.paused && !audio.hasAttribute('src')), true);
  assert.equal(posts.filter(input => input.version === version && input.action === 'submit').length, 0);
  await press(button('Подсказка'));
  await page.locator('.sensei-cafe-hint').waitFor();
  assert.equal(hints.length, 1);
  assert.equal(hints[0].version, version);
  assert.equal(hints[0].level, 1);
  assert.equal(hints[0].stepId, opened.step.id);
  assert.equal(hints[0].sessionId, opened.session.id);
  await press(button('Продолжить'));
  assert.equal(await textbox().inputValue(), 'すみません、');

  await answer('東口はありますか？');
  const clarification = page.getByRole('region', { name: 'Результат ответа' });
  await clarification.getByText('Sensei уточняет', { exact: true }).waitFor();
  assert.equal(await clarification.locator('[lang="ja"]').innerText(), '東口で待ち合わせることもできます。');
  assert.equal(await clarification.locator('[lang="ru"]').innerText(), 'Можно договориться о встрече у восточного выхода.');
  assert.equal(await clarification.getByRole('button', { name: 'Прослушать уточнение', exact: true }).count(), 1);
  assert.equal(await clarification.getByRole('button', { name: 'Прослушать уточнение медленнее', exact: true }).count(), 1);
  assert.equal(await textbox().inputValue(), '東口はありますか？');
  assert.equal((await api(sceneApi)).step.id, 'meeting-place');

  await answer(locationAnswer);
  await step(2, '午後三時、四時、五時のうち、何時がいいですか。');
  assert.deepEqual(await context().allTextContents(), ['Перед станцией']);
  await page.getByLabel('Голос Sensei', { exact: true }).selectOption('alternate');
  await press(button('Прослушать Sensei'));
  await page.waitForFunction(() => globalThis.meetingAudio.some(url => url.endsWith('/audio/sensei-meeting-voice-alternate-time.mp3')));
  await answer(timeAnswer);
  await step(3, 'では、この場所と時間で大丈夫ですか。');
  assert.deepEqual(await context().allTextContents(), ['Перед станцией', '16:00']);
  await textbox().fill(update);
  await page.reload();
  await step(3, 'では、この場所と時間で大丈夫ですか。');
  assert.equal(await textbox().inputValue(), update);
  assert.equal((await api(sceneApi)).step.id, 'meeting-confirmation');
  assert.deepEqual(await context().allTextContents(), ['Перед станцией', '16:00']);
  await press(button('Отправить ответ'));
  await heading('Разговор завершён').waitFor();
  assert.equal(await page.locator('.sensei-conversation .sensei-cafe-line p.utterance-ja').innerText(),
    'わかりました。楽しみにしています。');
  const after = await api(sceneApi);
  assert.equal(after.session.id, opened.session.id);
  assert.equal(after.session.status, 'completed');
  assert.deepEqual(await context().allTextContents(), ['Перед станцией', '17:00', 'Встреча подтверждена']);
  assert.equal(after.report.sessionId, opened.session.id);
  assert.deepEqual(after.report.steps.map(item => item.stepId), ['meeting-place', 'meeting-time', 'meeting-confirmation']);
  const review = page.locator('[data-conversation-report]');
  await review.getByRole('heading', { name: 'Практика по разговору' }).waitFor();
  assert.equal(await review.getByRole('link', { name: 'Отложенные проверки', exact: true }).getAttribute('href'), '#/transfers');
  assert.deepEqual(posts.filter(input => input.version === version && input.action === 'submit')
    .map(({ stepId, answer: text }) => [stepId, text]), [
    ['meeting-place', '東口はありますか？'], ['meeting-place', locationAnswer],
    ['meeting-time', timeAnswer], ['meeting-confirmation', update],
  ]);
  await assertSmallLayout();

  await press(link('К уроку «Время и место встречи»'));
  await heading('Маршрут урока').waitFor();
  assert.deepEqual(await stages().allTextContents(), originalStages);
  const returned = await api(lessonApi);
  assert.equal(returned.step, before.step);
  assert.equal(returned.revision, before.revision);
  assert.deepEqual(returned.progress, before.progress);
  for (const cafe of cafeDrafts) {
    await page.goto(server.url + cafe.path);
    await textbox().waitFor();
    assert.equal(await textbox().inputValue(), cafe.draft);
    const unchanged = await api(cafe.api);
    assert.equal(unchanged.session.id, cafe.id);
    assert.equal(unchanged.session.stepIndex, 0);
  }
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены вход из урока, пауза, JP/RU уточнение, обе озвучки, изменение времени после перезагрузки и раздельные черновики.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
