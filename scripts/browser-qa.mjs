import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href
  : 'playwright-core');
const artifacts = process.env.NIHONGO_QA_SCREENSHOTS;
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-browser-'));
const build = join(workspace, 'release');
let browser;
let server;
const errors = [];
const external = [];
const root = resolve(import.meta.dirname, '..');

async function pageAt(width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (!request.url().startsWith(server.url + '/')) external.push(request.url());
  });
  return page;
}

async function answer(page, value, correct) {
  const input = page.getByLabel('Ваш ответ');
  if (await input.count()) await input.fill(value);
  else await page.getByRole('radio', { name: value, exact: true }).check();
  await page.getByRole('button', { name: 'Проверить ответ' }).click();
  await page.locator('.feedback-title').getByText(correct ? 'Верно' : 'Есть ошибка', { exact: true }).waitFor();
}

async function advance(page) {
  await page.getByRole('button', { name: /^(Дальше|К результату)$/u }).click();
}

async function checkWidth(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
}

async function capture(page, name) {
  if (artifacts) await page.screenshot({ path: join(artifacts, name), fullPage: true });
}

async function diagnostic(page, answers, title) {
  await page.goto(server.url + '/#/diagnostic');
  await page.getByRole('heading', { name: 'Входная диагностика' }).waitFor();
  for (const [value, correct] of answers) {
    await answer(page, value, correct);
    await advance(page);
  }
  await page.getByRole('heading', { name: 'Диагностика завершена' }).waitFor();
  await page.getByRole('link', { name: new RegExp(title + ' →', 'u') }).click();
  await page.getByRole('heading', { level: 1, name: title }).waitFor();
}

try {
  if (artifacts) await mkdir(artifacts, { recursive: true });
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const data = join(build, '.local');
  server = await launch(build, data);
  browser = await chromium.launch({
    executablePath: process.env.NIHONGO_BROWSER,
    headless: true,
  });
  const wide = await pageAt(1440, 1000);
  await wide.goto(server.url);
  await wide.getByRole('heading', { level: 1, name: /Возвращаемся/u }).waitFor();
  await checkWidth(wide);
  await capture(wide, '01-home-wide.png');
  await wide.locator('.lesson-card[href="#/lesson/introductions"]').click();
  await wide.getByText('はじめまして。ミラです。', { exact: true }).waitFor();
  await wide.getByRole('button', { name: 'К упражнениям' }).click();
  const chosen = wide.getByRole('radio', { name: 'を', exact: true });
  await chosen.check();
  await wide.getByRole('button', { name: 'Подсказка преподавателя' }).click();
  await wide.locator('#tutor-text').getByText(/частицу темы/u).waitFor();
  assert.ok(await chosen.isChecked());
  await answer(wide, 'を', false);
  await wide.getByRole('button', { name: 'Объяснение преподавателя' }).click();
  await wide.locator('#tutor-text').getByText(/поставь は/u).waitFor();
  await wide.getByText('Задание сохранено в очереди повторения.').waitFor();
  await wide.locator('.feedback').getByText(/произносят/u).waitFor();
  await capture(wide, '02-lesson-feedback-wide.png');
  await advance(wide);
  await answer(wide, 'だいがくせいです', true);
  await advance(wide);
  await answer(wide, 'ですか', true);
  await advance(wide);
  await wide.getByRole('link', { name: /Повторить ошибки/u }).click();
  await answer(wide, 'は', true);
  await advance(wide);
  await wide.getByRole('heading', { name: 'Очередь повторения пуста' }).waitFor();
  await wide.context().close();
  console.log('1440 px: неверный ответ, разбор, верный ввод каны, повтор ошибки.');

  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, data, port);
  const narrow = await pageAt(390, 844);
  await narrow.goto(server.url + '/#/progress');
  await narrow.getByRole('heading', { name: 'Учебный прогресс' }).waitFor();
  assert.deepEqual(await narrow.locator('.stat strong').allTextContents(), ['1 / 3', '4', '0']);
  await narrow.getByText('Доля верных ответов в обычных упражнениях — 75%.', { exact: true }).waitFor();
  const download = narrow.waitForEvent('download');
  await narrow.getByRole('link', { name: 'Скачать историю' }).click();
  assert.equal((await download).suggestedFilename(), 'nihongoai-progress.json');
  await checkWidth(narrow);
  await capture(narrow, '03-progress-mobile.png');
  await diagnostic(narrow, [['を・です', false], ['を', true], ['に・で', true]], 'Знакомство');
  await checkWidth(narrow);
  await narrow.goto(server.url + '/#/lesson/cafe-order');
  await narrow.getByRole('heading', { level: 1, name: 'Заказ в кафе' }).waitFor();
  await capture(narrow, '04-lesson-mobile.png');
  for (const value of ['を', 'ください', 'みずをください']) {
    await answer(narrow, value, true);
    await advance(narrow);
  }
  await narrow.getByRole('link', { name: /Следующий урок/u }).click();
  await narrow.getByRole('heading', { level: 1, name: 'Время и место встречи' }).waitFor();
  await narrow.getByRole('button', { name: 'Начать урок' }).waitFor();
  await narrow.getByRole('link', { name: 'Прежние упражнения урока' }).click();
  for (const value of ['に', 'で', 'にで']) {
    await answer(narrow, value, true);
    await advance(narrow);
  }
  await narrow.getByRole('link', { name: /Мой прогресс/u }).click();
  assert.deepEqual(await narrow.locator('.stat strong').allTextContents(), ['3 / 3', '10', '3']);
  await narrow.getByText('Доля верных ответов в обычных упражнениях — 90%.', { exact: true }).waitFor();
  await narrow.setViewportSize({ width: 320, height: 720 });
  await checkWidth(narrow);
  await narrow.getByRole('navigation').getByRole('link', { name: 'Уроки' }).click();
  await narrow.getByRole('heading', { level: 1, name: /Возвращаемся/u }).waitFor();
  await checkWidth(narrow);
  assert.ok(await narrow.locator('.hero h1').evaluate(title => title.scrollWidth <= title.clientWidth));
  await narrow.getByRole('navigation').getByRole('link', { name: /Повторение/u }).click();
  await answer(narrow, 'は・です', true);
  await advance(narrow);
  await narrow.getByRole('heading', { name: 'Очередь повторения пуста' }).waitFor();
  await narrow.context().close();
  console.log('390 и 320 px: прогресс после рестарта, первая ветка диагностики, все три урока, повтор ошибки диагностики.');

  await server.stop();
  server = await launch(build, join(workspace, 'diagnostic'));
  const fresh = await pageAt(390, 844);
  await diagnostic(fresh, [['は・です', true], ['を', true], ['に・で', true]], 'Время и место встречи');
  await checkWidth(fresh);
  await fresh.context().close();
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log('Чистый профиль: вторая ветка диагностики. Ошибок JS и внешних сетевых запросов нет.');
} finally {
  if (browser) await browser.close();
  if (server) await server.stop();
  await rm(workspace, { force: true, recursive: true, maxRetries: 3 });
}
