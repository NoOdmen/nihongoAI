import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { submitAttempt } from './qa-attempt.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const { recoveryBank } = loadLearningContent(root);
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-particle-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const clock = join(workspace, 'clock.txt');
const initialTime = Date.parse('2026-12-10T12:00:00Z');
const setClock = (time = initialTime) => writeFile(clock, new Date(time).toISOString(), 'utf8');
const env = { NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(`
  import { readFileSync } from 'node:fs';
  const RealDate = globalThis.Date;
  const current = () => RealDate.parse(readFileSync(${JSON.stringify(clock)}, 'utf8'));
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [current()])); }
    static now() { return current(); }
  };
`) };
const answers = new Map(Object.entries({
  'pp-a1': 'に・で', 'pp-a2': 'でに', 'pp-a3': '台所にりんごがあります。\n台所で昼ご飯を作ります。',
  'pp-a4': 'カフェでケーキを食べます。\n部屋に時計があります。',
  'pp-b1': 'で・に', 'pp-b2': 'にで', 'pp-b3': '公園に犬がいます。\n公園で絵を描きます。',
  'pp-b4': '庭で車を洗います。\n入口の近くに木があります。',
}));
const errors = [];
const particlePath = 'particle-practice';
const recoveryPath = 'recovery?skill=grammar&level=N5&topic=cafe-order';
const terrace = 'recovery-recheck-n5-cafe-grammar-terrace';
let server, browser;

function call(path, command) {
  return fetch(server.url + '/api/' + path, command && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
  });
}

async function ok(path, command) {
  const response = await call(path, command);
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  return data;
}

function recoveryCommand(view, action, fields) {
  const { profileId, version, skillId, revision, attemptContext } = view;
  return ok('recovery', { profileId, version, skillId, revision, attemptContext, requestId: randomUUID(), action, ...fields });
}

async function swapOnTerrace() {
  async function start() {
    const view = await ok(recoveryPath);
    return recoveryCommand(view, 'start', { level: 'N5', topicId: 'cafe-order', skillId: 'grammar',
      version: view.startVersion, revision: view.startRevision });
  }
  let view = await start();
  for (const id of ['recovery-core-cafe-combined-order', 'recovery-core-cafe-availability-question']) {
    assert.equal(view.question.id, id);
    view = await recoveryCommand(view, 'answer', { skillId: 'grammar', exerciseId: id, answer: recoveryBank.questions.get(id).answers[0] });
    assert.equal(view.feedback.status, 'correct');
    view = await recoveryCommand(view, 'advance', { skillId: 'grammar' });
  }
  assert.equal(view.step, 'complete');
  view = await start();
  assert.equal(view.question.id, terrace);
  assert.equal(view.question.practice, false);
  view = await recoveryCommand(view, 'answer', { skillId: 'grammar', exerciseId: terrace, answer: 'に' });
  assert.equal(view.feedback.status, 'incorrect');
  view = await recoveryCommand(view, 'advance', { skillId: 'grammar' });
  while (view.step === 'question') {
    const { id } = view.question;
    view = await recoveryCommand(view, 'answer', { skillId: 'grammar', exerciseId: id, answer: recoveryBank.questions.get(id).answers[0] });
    assert.equal(view.feedback.status, 'correct');
    view = await recoveryCommand(view, 'advance', { skillId: 'grammar' });
  }
  assert.equal(view.step, 'complete');
}

function watch(page) {
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  return page;
}

function screen(page) {
  return page.locator('#particle-practice');
}

function action(page, name) {
  return screen(page).getByRole('button', { name, exact: true });
}

async function checkQuestion(page, step) {
  const view = await ok(particlePath);
  const panel = screen(page);
  const answer = answers.get(view.question.id);
  assert.equal(view.step, step);
  assert.ok(answer);
  assert.equal(view.feedback, undefined);
  assert.deepEqual(Object.keys(view.question).sort(), (step === 'contrast'
    ? ['id', 'ja', 'kind', 'options', 'prompt', 'support'] : step === 'faded' ? ['id', 'ja', 'kind', 'prompt'] : ['id', 'kind', 'prompt']));
  await action(page, 'Ответить').waitFor();
  assert.equal(await panel.locator('details').count(), step === 'contrast' ? 1 : 0);
  assert.doesNotMatch(await panel.innerText(), /Один подходящий ответ|Разбор ответа/u);
  if (step === 'contrast') await panel.getByRole('radio', { name: answer, exact: true }).check();
  else await panel.getByLabel('Ответ', { exact: true }).fill(answer);
  return view;
}

try {
  await setClock();
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile, '0', 'local', env);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const desktop = watch(await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' }));
  const phone = watch(await browser.newPage({ viewport: { width: 320, height: 780 }, serviceWorkers: 'block' }));
  const practiceUrl = server.url + '/#/particle-practice';
  await desktop.goto(practiceUrl);
  await screen(desktop).getByText(/Практика откроется/u).waitFor();
  assert.notEqual((await ok(particlePath)).attemptContext, (await ok('session')).attemptContext);
  assert.equal(await action(desktop, 'Начать практику').count(), 0);
  await submitAttempt(server.url, { requestId: randomUUID(), mode: 'diagnostic', exerciseId: 'diagnostic-meeting-plans', answer: 'に・に' });
  assert.equal((await ok(particlePath)).step, 'unavailable');
  await swapOnTerrace();
  assert.equal((await ok(particlePath)).step, 'intro');
  const courseProgress = (await ok('session')).state;

  // Open the joint plan on each surface and retain the original Sensei run on return.
  await desktop.goto(server.url + '/#/today');
  const today = await ok('study-plan?mode=today');
  assert.equal(today.steps[0].kind, 'particle-practice');
  assert.equal(today.steps.filter(step => step.kind === 'particle-practice').length, 1);
  assert.ok(today.steps.some(step => step.kind === 'errors'));
  await desktop.locator('a[href="#/particle-practice"][data-today-primary]').click();
  await action(desktop, 'Начать практику').click();
  await action(desktop, 'Продолжить').waitFor();
  await phone.goto(server.url + '/#/sensei/session?minutes=10');
  const senseiLink = phone.locator('[data-sensei-session-next][href^="#/particle-practice?"]');
  await senseiLink.waitFor();
  const budget = await phone.locator('[data-sensei-budget]').innerText();
  const senseiUrl = phone.url();
  await senseiLink.click();
  await action(phone, 'Выйти из практики').click();
  await phone.waitForURL(senseiUrl);
  await phone.locator('[data-sensei-budget]').waitFor();
  assert.equal(await phone.locator('[data-sensei-budget]').innerText(), budget);
  assert.equal((await ok(particlePath)).step, 'paused');
  await phone.getByRole('link', { name: 'Вернуться к практике に и で' }).waitFor();

  // The competing device has an earlier form. It must load the pause without resending the old action.
  let requests = 0;
  desktop.on('request', request => {
    if (request.url().endsWith('/api/particle-practice') && request.method() === 'POST') requests++;
  });
  await action(desktop, 'Продолжить').click();
  await screen(desktop).getByRole('alert').filter({ hasText: /Практика обновилась/u }).waitFor();
  await action(desktop, 'Продолжить практику').waitFor();
  assert.equal(requests, 1);

  const paused = await ok(particlePath);
  await server.stop();
  server = await launch(build, profile, new URL(server.url).port, 'local', env);
  assert.notEqual((await ok(particlePath)).attemptContext, paused.attemptContext);
  await action(desktop, 'Продолжить практику').click();
  await screen(desktop).getByRole('alert').filter({ hasText: /Практика обновилась/u }).waitFor();
  assert.equal((await ok(particlePath)).step, 'paused');
  await action(desktop, 'Продолжить практику').click();
  await action(desktop, 'Продолжить').click();
  await checkQuestion(desktop, 'contrast');
  await screen(desktop).getByText('Подсказка', { exact: true }).click();
  assert.equal(await screen(desktop).locator('details[open]').count(), 1);

  const delivered = [];
  const apiUrl = '**/api/particle-practice';
  await desktop.route(apiUrl, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    delivered.push(route.request().postDataJSON());
    if (delivered.length > 1) return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort();
  });
  await action(desktop, 'Ответить').click();
  await screen(desktop).getByRole('alert').filter({ hasText: /Сервер не подтвердил отправку/u }).waitFor();
  assert.ok(await action(desktop, 'Ответить').isDisabled());
  await action(desktop, 'Повторить отправку').click();
  await screen(desktop).getByText('Ответ принят.', { exact: true }).waitFor();
  assert.equal(delivered.length, 2);
  assert.deepEqual(delivered[1], delivered[0]);
  await desktop.unroute(apiUrl);

  await action(desktop, 'Продолжить').click();
  await screen(desktop).getByRole('heading', { name: 'Выбери частицы самостоятельно' }).waitFor();
  assert.equal((await call(particlePath, delivered[0])).status, 409);
  await checkQuestion(desktop, 'faded');
  await action(desktop, 'Ответить').click();
  await screen(desktop).getByText('Ответ принят.', { exact: true }).waitFor();
  await action(desktop, 'Продолжить').click();
  await screen(desktop).getByRole('heading', { name: 'Самостоятельный ответ' }).waitFor();

  await phone.goto(practiceUrl);
  const independent = await checkQuestion(phone, 'independent');
  const writing = screen(phone).locator('textarea[lang="ja"][maxlength="240"]');
  assert.equal(await writing.count(), 1);
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await action(phone, 'Ответить').click();
  await screen(phone).getByText('Ответ принят.', { exact: true }).waitFor();
  await action(phone, 'Продолжить').click();
  await screen(phone).getByRole('heading', { name: 'Ждём отложенную проверку' }).waitFor();
  const waiting = await ok(particlePath);
  assert.equal(Date.parse(waiting.dueAt) - initialTime, 72 * 60 * 60 * 1000);
  assert.equal(waiting.outcome, undefined);
  assert.equal(waiting.question, undefined);
  await setClock(Date.parse(waiting.dueAt) - 1);
  await action(phone, 'Проверить доступность').click();
  await action(phone, 'Проверить доступность').waitFor();
  assert.equal(await action(phone, 'Начать отложенную проверку').count(), 0);
  await action(phone, 'Выйти из практики').click();
  await phone.waitForURL(server.url + '/#/today');

  await setClock(Date.parse(waiting.dueAt));
  await desktop.reload();
  await action(desktop, 'Продолжить практику').click();
  await action(desktop, 'Начать отложенную проверку').click();
  await screen(desktop).getByRole('heading', { name: 'Отложенная проверка' }).waitFor();
  const transfer = await checkQuestion(desktop, 'transfer');
  assert.notEqual(transfer.question.id, independent.question.id);
  assert.notEqual(transfer.question.prompt, independent.question.prompt);
  await action(desktop, 'Ответить').click();
  await screen(desktop).getByText('Ответ принят.', { exact: true }).waitFor();
  await action(desktop, 'Продолжить').click();
  await screen(desktop).getByText(/Отложенная проверка пройдена/u).waitFor();
  assert.equal((await ok(particlePath)).outcome, 'confirmed');
  assert.deepEqual((await ok('session')).state, courseProgress);
  await screen(desktop).getByRole('link', { name: 'К экрану «Сегодня»' }).click();
  await desktop.waitForURL(server.url + '/#/today');
  assert.deepEqual(errors, []);
  console.log('На 1440 и 320 px проверены вход по двум ошибкам, выход, перезапуск, повтор записи и перенос через 72 часа.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
