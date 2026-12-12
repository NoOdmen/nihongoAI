import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { submitAttempt } from './qa-attempt.mjs';
import { launch } from './qa-server.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-candidates-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const errors = [];
const candidatesPath = '/api/cards/candidates';
let server, browser;

const button = (page, name) => page.getByRole('button', { name, exact: true });
const row = (page, candidate) => page.locator(`[data-candidate-id="${candidate.id}"]`);
const approve = (page, candidate) => button(row(page, candidate), 'Добавить в повторение');
const remaining = page => page.locator('#candidate-remaining');
const listing = () => api('cards/candidates?offset=0&limit=100');
const editorCards = async () => (await api('cards/editor')).cards;

async function api(path, body) {
  const response = await fetch(`${server.url}/api/${path}`, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, path);
  return response.json();
}

async function newPage() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', error => errors.push(error.message));
  return page;
}

async function openCandidates(page) {
  await page.goto(server.url);
  await page.getByRole('navigation').getByRole('link', { name: 'Карточки', exact: true }).click();
  await page.getByRole('heading', { name: 'Карточки', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Кандидаты', exact: true }).click();
  await page.getByRole('heading', { name: 'Кандидаты в карточки', exact: true }).waitFor();
}

function isCandidateAction(request, action, fields) {
  if (new URL(request.url()).pathname !== candidatesPath || request.method() !== 'POST') return false;
  const payload = request.postDataJSON();
  return payload.action === action && Object.entries(fields).every(([key, value]) => payload[key] === value);
}

async function submit(page, action, fields, trigger) {
  const [response] = await Promise.all([
    page.waitForResponse(response => isCandidateAction(response.request(), action, fields)),
    trigger(),
  ]);
  assert.match(response.request().postDataJSON().requestId, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u);
  return response;
}

async function setLimit(page, dailyLimit) {
  await page.getByRole('spinbutton', { name: 'Дневной лимит', exact: true }).fill(String(dailyLimit));
  const response = await submit(page, 'set-limit', { dailyLimit }, () => button(page, 'Сохранить лимит').click());
  assert.equal(response.status(), 200);
  await page.locator('#candidate-notice').getByText(/лимит/iu).waitFor();
  assert.equal((await listing()).workload.dailyLimit, dailyLimit);
}

function checkWorkload({ dailyLimit, activatedToday, dueToday, remaining, forecast }) {
  for (const value of [dailyLimit, activatedToday, dueToday, remaining]) {
    assert.ok(Number.isInteger(value) && value >= 0);
  }
  assert.equal(remaining, Math.max(0, Math.min(dailyLimit - activatedToday, dailyLimit - dueToday)));
  assert.equal(forecast.length, 7);
  const now = new Date();
  const expectedDates = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now);
    date.setUTCDate(date.getUTCDate() + index);
    return date.toISOString().slice(0, 10);
  });
  assert.deepEqual(forecast.map(day => day.date), expectedDates);
  assert.ok(forecast.every(day => Number.isInteger(day.due) && day.due >= 0));
}

async function checkForecast(page, workload) {
  checkWorkload(workload);
  await page.getByRole('heading', { name: 'Прогноз на 7 дней', exact: true }).waitFor();
  const times = page.locator('#candidate-forecast li time');
  await times.nth(6).waitFor();
  assert.deepEqual(await times.evaluateAll(elements => elements.map(time => time.dateTime)),
    workload.forecast.map(day => day.date));
  assert.deepEqual(await page.locator('#candidate-forecast li strong').allTextContents(),
    workload.forecast.map(day => String(day.due)));
  await remaining(page).filter({ hasText: new RegExp(`^${workload.remaining}$`, 'u') }).waitFor();
}

const forContent = (cards, candidate) => cards.filter(card =>
  card.prompt === candidate.prompt && card.answer === candidate.answer);

async function raceApproval(first, second, candidate) {
  const pages = [first, second];
  const ready = Promise.withResolvers();
  const fields = { candidateId: candidate.id };
  const url = '**' + candidatesPath;
  let arrived = 0;
  for (const page of pages) {
    await page.route(url, async route => {
      if (isCandidateAction(route.request(), 'approve', fields)) {
        arrived++;
        if (arrived === pages.length) ready.resolve();
        await ready.promise;
      }
      await route.continue();
    });
  }
  try {
    const responses = await Promise.all(pages.map(page =>
      submit(page, 'approve', fields, () => approve(page, candidate).click())));
    assert.equal(arrived, 2);
    assert.notEqual(responses[0].request().postDataJSON().requestId, responses[1].request().postDataJSON().requestId);
    assert.deepEqual(responses.map(response => response.status()).sort(), [200, 409]);
    return pages[responses.findIndex(response => response.status() === 409)];
  } finally {
    ready.resolve();
    await Promise.all(pages.map(page => page.unroute(url)));
  }
}

async function retryLostApproval(page, candidate, otherCandidate) {
  const url = '**' + candidatesPath;
  const fields = { candidateId: candidate.id };
  const before = (await listing()).workload.activatedToday;
  let lost;
  await page.route(url, async route => {
    if (lost || !isCandidateAction(route.request(), 'approve', fields)) {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    lost = { request: route.request().postDataJSON(), status: response.status(), receipt: await response.json() };
    await route.abort('connectionreset');
  });
  try {
    await approve(page, candidate).click();
    const retry = button(page, 'Повторить отправку');
    await retry.waitFor();
    assert.equal(lost?.status, 200);
    assert.equal((await listing()).workload.activatedToday, before + 1);
    assert.equal(await approve(page, otherCandidate).isDisabled(), true);
    assert.equal(await button(row(page, otherCandidate), 'Скрыть').isDisabled(), true);
    assert.equal(await button(page, 'Сохранить лимит').isDisabled(), true);

    const response = await submit(page, 'approve', fields, () => retry.click());
    assert.equal(response.status(), 200);
    assert.deepEqual(response.request().postDataJSON(), lost.request);
    assert.deepEqual(await response.json(), lost.receipt);
    await retry.waitFor({ state: 'hidden' });
    await row(page, candidate).waitFor({ state: 'hidden' });
    assert.equal((await listing()).workload.activatedToday, before + 1);
    assert.deepEqual(forContent(await editorCards(), candidate).map(card => card.id), [lost.receipt.cardId]);
  } finally {
    await page.unroute(url);
  }
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  assert.deepEqual((await listing()).candidates, []);
  const attempt = await submitAttempt(server.url, {
    requestId: randomUUID(), exerciseId: 'introductions-topic', mode: 'lesson', answer: 'は',
  });
  assert.equal(attempt.result.correct, true);

  const initial = await listing();
  assert.ok(initial.candidates.length >= 3);
  assert.ok(initial.candidates.every(candidate => candidate.lessonId === 'introductions'));
  assert.ok(initial.workload.remaining >= 2);
  assert.equal((await api('cards/candidates?offset=0&limit=1')).hasMore, true);
  const { lessons } = JSON.parse(await readFile(join(build, 'public', 'course.json'), 'utf8'));
  const lesson = lessons.find(entry => entry.id === 'introductions');
  const example = initial.candidates.find(candidate => lesson.examples.some(
    item => candidate.prompt.includes(item.ja) && candidate.answer.includes(item.ru)));
  const rule = initial.candidates.find(candidate => lesson.points.some(
    item => candidate.prompt.includes(item.pattern) && candidate.answer.includes(item.explanation)));
  assert.ok(example, 'В списке должен быть пример из пройденного урока.');
  assert.ok(rule, 'В списке должно быть правило из пройденного урока.');
  assert.notEqual(example.id, rule.id);
  assert.equal(forContent(await editorCards(), example).length, 0);

  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const page = await newPage();
  await openCandidates(page);
  for (const candidate of [example, rule]) {
    assert.ok(candidate.sourceLabel.includes(lesson.title));
    const candidateRow = row(page, candidate);
    await candidateRow.getByRole('heading', { name: candidate.prompt, exact: true }).waitFor();
    await candidateRow.locator('.candidate-answer').filter({ hasText: candidate.answer }).waitFor();
    const sourceLink = candidateRow.locator('.candidate-source')
      .getByRole('link', { name: candidate.sourceLabel, exact: true });
    await sourceLink.waitFor();
    assert.equal(await sourceLink.getAttribute('href'), '#/lesson/' + lesson.id);
  }
  await checkForecast(page, initial.workload);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    true, 'Список кандидатов должен помещаться на экране шириной 390 px.');

  const defaultLimit = initial.workload.dailyLimit;
  await setLimit(page, 0);
  await page.locator('#candidate-limit-note').waitFor();
  assert.equal(await approve(page, example).isDisabled(), true);
  assert.equal((await listing()).workload.remaining, 0);
  await setLimit(page, defaultLimit);
  await page.locator('#candidate-limit-note').waitFor({ state: 'hidden' });
  assert.equal(await approve(page, example).isEnabled(), true);
  await checkForecast(page, initial.workload);

  const approved = await submit(page, 'approve', { candidateId: example.id }, () => approve(page, example).click());
  assert.equal(approved.status(), 200);
  await row(page, example).waitFor({ state: 'hidden' });
  const afterApproval = (await listing()).workload;
  assert.equal(afterApproval.activatedToday, initial.workload.activatedToday + 1);
  assert.equal(afterApproval.dueToday, initial.workload.dueToday + 1);
  assert.ok(afterApproval.remaining < initial.workload.remaining);
  await checkForecast(page, afterApproval);
  const [created, ...duplicates] = forContent(await editorCards(), example);
  assert.ok(created, 'Подтверждённая карточка должна появиться в редакторе.');
  assert.equal(duplicates.length, 0);
  assert.equal(created.linkedLessonId, lesson.id);
  assert.equal(created.sourceLabel, example.sourceLabel);
  await page.getByRole('navigation').getByRole('link', { name: 'Карточки', exact: true }).click();
  await page.getByRole('heading', { name: example.prompt, exact: true }).waitFor();
  await page.getByRole('link', { name: 'Кандидаты', exact: true }).click();

  const dismissed = await submit(page, 'dismiss', { candidateId: rule.id }, () => button(row(page, rule), 'Скрыть').click());
  assert.equal(dismissed.status(), 200);
  await row(page, rule).waitFor({ state: 'hidden' });
  assert.equal(forContent(await editorCards(), rule).length, 0);
  const { candidates } = await listing();
  const contender = candidates[0];
  assert.ok(contender, 'Для проверки гонки нужен ещё один кандидат.');
  const peer = await newPage();
  await openCandidates(peer);
  const stalePage = await raceApproval(page, peer, contender);
  await stalePage.locator('#candidate-error').waitFor();
  await button(stalePage, 'Обновить список').click();
  await Promise.all([page, peer].map(view => row(view, contender).waitFor({ state: 'hidden' })));
  const reconciled = await listing();
  assert.equal(reconciled.workload.activatedToday, initial.workload.activatedToday + 2);
  assert.equal(forContent(await editorCards(), contender).length, 1);
  const [unacknowledged, blockedByRetry] = reconciled.candidates;
  assert.ok(unacknowledged && blockedByRetry, 'Для проверки повтора нужны два неразрешённых кандидата.');
  await retryLostApproval(page, unacknowledged, blockedByRetry);

  const persistedLimit = defaultLimit === 3 ? 4 : 3;
  await setLimit(page, persistedLimit);
  const persistedWorkload = (await listing()).workload;
  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, profile, port);
  await openCandidates(page);
  const restarted = await listing();
  assert.deepEqual(restarted.workload, persistedWorkload);
  await checkForecast(page, restarted.workload);
  assert.equal(await page.getByRole('spinbutton', { name: 'Дневной лимит', exact: true }).inputValue(),
    String(persistedLimit));
  for (const resolved of [example, rule, contender, unacknowledged]) {
    assert.ok(!restarted.candidates.some(candidate => candidate.id === resolved.id));
    await row(page, resolved).waitFor({ state: 'hidden' });
  }
  assert.equal(forContent(await editorCards(), example)[0].id, created.id);
  assert.equal(forContent(await editorCards(), rule).length, 0);
  assert.equal(forContent(await editorCards(), contender).length, 1);
  const backup = join(workspace, 'backup');
  const restored = join(workspace, 'restored');
  await backupProfile(profile, backup);
  await openCandidates(peer);
  const oldContext = await listing();
  for (const view of [page, peer]) await view.getByRole('spinbutton', { name: 'Дневной лимит' }).fill('0');
  const switchProfile = async directory => {
    const origin = server.url;
    await server.stop();
    server = undefined;
    server = await launch(build, directory, port);
    assert.equal(server.url, origin);
  };
  await switchProfile(join(workspace, 'other'));
  const rejected = await submit(page, 'set-limit', { dailyLimit: 0 }, () => button(page, 'Сохранить лимит').click());
  assert.equal(rejected.status(), 409);
  assert.equal((await rejected.json()).code, 'stale_session');
  assert.equal(rejected.request().postDataJSON().attemptContext, oldContext.attemptContext);
  await page.locator('#profile-change').waitFor();
  await page.getByText('Кандидатов пока нет.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('spinbutton', { name: 'Дневной лимит' }).inputValue(), String(defaultLimit));
  assert.equal((await listing()).workload.dailyLimit, defaultLimit);
  await page.route(url => url.pathname === candidatesPath && Boolean(url.search),
    route => route.fulfill({ json: oldContext }), { times: 1 });
  await button(page, 'Обновить список').click();
  await page.locator('#candidate-error').filter({ hasText: /изменился/u }).waitFor();
  assert.equal(await page.locator('[data-candidate-id]').count(), 0);
  await button(page, 'Обновить список').click();
  await page.getByText('Кандидатов пока нет.', { exact: true }).waitFor();

  await restoreProfile(backup, restored);
  await switchProfile(restored);
  const rolledBack = await submit(peer, 'set-limit', { dailyLimit: 0 }, () => button(peer, 'Сохранить лимит').click());
  assert.equal(rolledBack.status(), 409);
  assert.equal((await rolledBack.json()).code, 'stale_session');
  assert.equal(rolledBack.request().postDataJSON().attemptContext, oldContext.attemptContext);
  await peer.locator('#candidate-error').filter({ hasText: /изменился/u }).waitFor();
  await button(peer, 'Обновить список').click();
  await peer.waitForFunction(value => document.querySelector('#candidate-daily-limit')?.value === String(value), persistedLimit);
  assert.equal((await listing()).workload.dailyLimit, persistedLimit);
  await setLimit(peer, persistedLimit + 1);
  assert.deepEqual(errors, []);
  console.log('Кандидаты: источник, прогноз, конкуренция, потеря подтверждения, смена профиля и откат.');
} finally {
  if (browser) await browser.close();
  if (server) await server.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
