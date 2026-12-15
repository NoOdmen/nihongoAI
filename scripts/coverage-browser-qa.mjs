import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-coverage-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const sourceName = 'Частное чтение.txt';
const chapterTitle = 'Глава для чтения';
const attribution = 'Авторский синтетический текст <b data-coverage-probe>для проверки</b>.';
const { practices } = JSON.parse(await readFile(join(root, 'knowledge', 'external-practice.json'), 'utf8'));
const errors = [];
let server, browser, page;

const heading = name => page.getByRole('heading', { name, exact: true });
const button = name => page.getByRole('button', { name, exact: true });
const link = name => page.getByRole('link', { name, exact: true });
const coverage = () => page.locator('#coverage');
const evidence = () => coverage().locator('[data-coverage-skill] > .coverage-evidence-list > .coverage-evidence');
const levels = () => page.locator('#coverage-levels');
const localChapter = () => coverage().locator('[data-coverage-local]');

function knowledge(...args) {
  const stdout = execFileSync(process.execPath, [
    '--disable-warning=ExperimentalWarning', join(build, 'scripts', 'knowledge.mjs'), ...args,
  ], {
    cwd: build, encoding: 'utf8', windowsHide: true, timeout: 15_000,
    env: { SystemRoot: process.env.SystemRoot, NIHONGO_DATA_DIR: profile },
  });
  return JSON.parse(stdout);
}

async function prepareLocalChapter() {
  const filename = join(workspace, sourceName);
  const phrase = '田中と申します。';
  await writeFile(filename, phrase + '\n\n' + phrase, 'utf8');
  const { sourceId } = knowledge('stage', filename);
  assert.equal(knowledge('work').sourceId, sourceId);
  const { reviewToken, fragments } = knowledge('inspect', sourceId);
  assert.equal(knowledge('review', sourceId, reviewToken, 'Авторская локальная проверка.').status, 'reviewed');
  const file = join(workspace, 'local-chapter.json');
  await writeFile(file, JSON.stringify({
    sourceId, topicId: 'introductions', skillId: 'reading', chapterTitle, attribution,
    fragmentSha256: fragments[1].sha256, position: fragments[1].position,
  }), 'utf8');
  assert.equal(knowledge('coverage-import', file).status, 'imported');
  return sourceId;
}

async function submit(answer) {
  await page.locator('#answer').fill(answer);
  await button('Проверить ответ').click();
  await button('К результату').click();
  await heading('Задание завершено').waitFor();
}

async function session() {
  const response = await fetch(server.url + '/api/session');
  assert.equal(response.status, 200);
  return response.json();
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const sourceId = await prepareLocalChapter();
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.on('pageerror', error => errors.push(error.stack ?? error.message));

  await page.goto(server.url + '/#/plan');
  await link('Карта программы').click();
  await heading('Карта программы').waitFor();
  await page.waitForURL(server.url + '/#/coverage?from=plan');
  await link('К плану занятия').waitFor();
  await coverage().locator('.coverage-goal').getByRole('link', { name: 'Пройти диагностику', exact: true }).waitFor();
  await link('Выбрать урок').waitFor();
  await levels().getByRole('link', { name: 'N5', exact: true }).waitFor();
  assert.deepEqual(await levels().getByRole('link').allTextContents(), ['N5', 'N4', 'N3', 'N2', 'N1']);
  const lessonQuestion = '#/lesson/meeting-plans?exercise=meeting-plans-combine';
  const diagnosticQuestion = '#/diagnostic?exercise=diagnostic-cafe-order';
  await evidence().locator('a[href="' + lessonQuestion + '"]').first().waitFor();
  await evidence().locator('a[href="' + diagnosticQuestion + '"]').first().waitFor();
  assert.equal(await coverage().locator('.coverage-gap').count(), 0);
  const lessonEvidence = evidence().filter({ has: page.locator('a[href="' + lessonQuestion + '"]') }).first();
  const position = lessonEvidence.locator('.coverage-source-position').getByText('/lessons/2/exercises/2', { exact: true });
  assert.equal(await position.isVisible(), false);
  await lessonEvidence.getByText('Сведения об источнике', { exact: true }).press('Enter');
  await position.waitFor();
  await localChapter().getByRole('heading', { name: chapterTitle, exact: true }).waitFor();
  assert.equal(await localChapter().getByText('Локальный допуск', { exact: true }).isVisible(), false);
  await localChapter().getByText('Сведения об источнике', { exact: true }).press('Enter');
  await localChapter().getByText('Атрибуция: ' + attribution, { exact: true }).waitFor();
  await localChapter().getByText('Локальный допуск', { exact: true }).waitFor();
  await localChapter().locator('.coverage-local-position').filter({ hasText: 'Строка 3' }).waitFor();
  assert.equal(await page.locator('[data-coverage-probe]').count(), 0);
  const localSkill = coverage().locator('[data-coverage-skill="reading"]').filter({ has: page.locator('[data-coverage-local]') });
  const practice = localSkill.getByRole('link', { name: 'Открыть блок восстановления', exact: true });
  await practice.waitFor();
  assert.ok((await practice.getAttribute('href')).startsWith('#/recovery-practice/'));
  await localChapter().getByRole('link', { name: 'Открыть место', exact: true }).click();
  await heading(sourceName).waitFor();
  assert.equal(new URL(page.url()).hash, '#/library/' + sourceId + '?offset=1');
  await page.locator('#library-fragments').getByText('Строка 3', { exact: true }).waitFor();
  await page.goto(server.url + '/#/coverage?level=N5');
  await localChapter().waitFor();

  await levels().getByRole('link', { name: 'N4', exact: true }).click();
  await coverage().getByRole('heading', { name: 'Планы и просьбы', exact: true }).waitFor();
  await coverage().getByRole('link', { name: 'Открыть блок восстановления', exact: true }).first().waitFor();
  assert.equal(await coverage().locator('.coverage-gap').count(), 0);
  assert.equal(await evidence().count(), 0);
  await levels().getByRole('link', { name: 'N1', exact: true }).click();
  await coverage().getByRole('heading', { name: 'Развёрнутые тексты и речь', exact: true }).waitFor();
  await coverage().getByRole('link', { name: 'Открыть блок восстановления', exact: true }).first().waitFor();
  assert.equal(await coverage().locator('.coverage-gap').count(), 0);
  assert.equal(await evidence().count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

  const beforeExternal = (await session()).state;
  const { levels: publishedLevels } = await page.request.get(server.url + '/api/coverage').then(response => response.json());
  const levelByTopic = new Map(publishedLevels.flatMap(({ id, topics }) => topics.map(topic => [topic.id, id])));
  const nextTopic = publishedLevels.find(level => level.id === 'N4').topics.find(topic => topic.id === 'n4-requests-help-and-actions');
  const skill = nextTopic.skills.find(item => item.id === 'grammar');
  assert.ok(skill.recoveryPracticeId);
  const nextHref = '#/recovery-practice/' + skill.recoveryPracticeId + '?from=course';
  const planRequest = url => url.pathname === '/api/study-plan' && !url.searchParams.has('home');
  await page.route(planRequest, async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, json: { ...data, steps: [
      { kind: 'cards', title: 'Карточки', reason: 'Наступил срок повторения.', limit: 1, minutes: 1 },
      { kind: 'recovery-practice', action: 'course', blockId: skill.recoveryPracticeId, topicId: nextTopic.id,
        level: 'N4', skillId: skill.id, title: 'Грамматика просьб', reason: 'Сформулируйте просьбу о помощи.', minutes: 2 },
    ] } });
  });
  await page.goto(server.url + '/#/plan');
  const planAction = page.locator('#plan-steps [data-kind="recovery-practice"]').getByRole('link');
  await planAction.waitFor();
  assert.equal(await planAction.getAttribute('href'), nextHref);
  await link('Карта программы').press('Enter');
  await page.waitForURL(server.url + '/#/coverage?from=plan');
  const planned = coverage().locator('[data-coverage-nearest] .coverage-goal a');
  await planned.waitFor();
  assert.equal(await planned.getAttribute('href'), nextHref);
  await link('К плану занятия').press('Enter');
  await page.waitForURL(server.url + '/#/plan');
  await planAction.waitFor();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(server.url + '/#/today');
    await page.locator('#plan-steps [data-kind="recovery-practice"]').waitFor();
    assert.equal(await page.locator('[data-today-primary]').getAttribute('href'), '#/review?cards=1');
    await link('Карта программы').press('Enter');
    await page.waitForURL(server.url + '/#/coverage?from=today');
    const nearest = coverage().locator('[data-coverage-nearest]');
    await nearest.getByRole('heading', { name: nextTopic.title, exact: true }).waitFor();
    assert.equal(await nearest.getAttribute('data-coverage-topic'), nextTopic.id);
    assert.equal(await nearest.locator('.coverage-goal a').getAttribute('href'), nextHref);
    await nearest.getByText('Следующая цель после повторения', { exact: true }).waitFor();
    await nearest.getByText('Сформулируйте просьбу о помощи.', { exact: true }).waitFor();
    assert.equal(await levels().getByRole('link', { name: 'N4', exact: true }).getAttribute('aria-current'), 'page');
    await page.waitForFunction(() => document.activeElement === document.querySelector('[data-coverage-nearest] h3'));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    await levels().getByRole('link', { name: 'N5', exact: true }).press('Enter');
    await page.waitForURL(server.url + '/#/coverage?level=N5&from=today');
    await coverage().locator('#coverage-topics').waitFor();
    assert.equal(await nearest.count(), 0);
    await link('К разделу «Сегодня»').press('Enter');
    await page.waitForURL(server.url + '/#/today');
    await page.locator('#plan-steps [data-kind="recovery-practice"]').waitFor();
  }
  await page.unroute(planRequest);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(server.url + '/#/coverage');
  await coverage().locator('#coverage-topics').waitFor();
  assert.equal(await coverage().locator('.coverage-goal').count(), 0);
  await page.goto(server.url + '/#/coverage?from=https%3A%2F%2Fexample.invalid%2F');
  await coverage().locator('#coverage-topics').waitFor();
  assert.equal(await link('К плану занятия').getAttribute('href'), '#/plan');
  assert.equal(await coverage().locator('.coverage-goal').count(), 0);

  const sourceRequestUrl = url => url.split('#', 1)[0];
  const sourceUrls = new Set(practices.flatMap(item => item.sources.map(source => sourceRequestUrl(source.url))));
  const externalRequests = [];
  const observeExternal = request => {
    if (sourceUrls.has(request.url())) externalRequests.push(request.url());
  };
  page.context().on('request', observeExternal);
  const directions = practices.find(item => item.id === 'tufs-listen-to-the-campus-directions');
  await page.goto(server.url + '/#/library');
  await page.locator('main').getByRole('link', { name: 'Материалы курса', exact: true }).press('Enter');
  await heading('Материалы курса').waitFor();
  assert.equal(await page.locator('nav a[href="#/library"]').getAttribute('aria-current'), 'page');
  for (const { id } of publishedLevels) {
    await levels().getByRole('link', { name: id, exact: true }).press('Enter');
    await page.waitForURL(server.url + '/#/library/course-materials?level=' + id);
    await levels().locator('[aria-current="page"]').getByText(id, { exact: true }).waitFor();
    await coverage().locator('#coverage-results h2').waitFor();
    const catalogIds = await coverage().locator('[data-coverage-external-practice]')
      .evaluateAll(entries => entries.map(entry => entry.dataset.coverageExternalPractice));
    const levelPractices = practices.filter(item => levelByTopic.get(item.topicId) === id);
    assert.deepEqual(catalogIds.sort(), levelPractices.map(item => item.id).sort());
    if (levelPractices.length) {
      const topics = new Set(levelPractices.map(item => item.topicId));
      const links = new Set(levelPractices.flatMap(item => item.sources.map(source => source.url)));
      await coverage().locator('#coverage-external-summary').getByText(
        `Внешние задания — ${levelPractices.length} · Темы — ${topics.size} · Уникальные ссылки — ${links.size}`, { exact: true },
      ).waitFor();
    } else {
      await coverage().getByText(`Для уровня ${id} пока нет внешних заданий.`).waitFor();
      assert.equal(await coverage().locator('#coverage-external-summary').count(), 0);
    }
  }
  await page.reload();
  await heading('Материалы курса').waitFor();
  assert.equal(await levels().getByRole('link', { name: 'N1', exact: true }).getAttribute('aria-current'), 'page');
  await levels().getByRole('link', { name: 'N5', exact: true }).press('Enter');
  await page.waitForURL(server.url + '/#/library/course-materials?level=N5');
  const directionsTopic = coverage().locator(`[data-coverage-topic="${directions.topicId}"]`);
  const directionsTask = directionsTopic.locator(`[data-coverage-external-practice="${directions.id}"]`);
  await directionsTask.locator('summary').first().press('Enter');
  await directionsTask.getByRole('link', { name: directions.sources[0].title, exact: true }).waitFor();
  await directionsTask.getByText('Сверить вывод', { exact: true }).press('Enter');
  await directionsTask.getByText(directions.selfCheck[0], { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await directionsTopic.getByRole('link', { name: 'Открыть тему в карте программы' }).press('Enter');
  await heading('Карта программы').waitFor();
  const topicHeading = directionsTopic.locator('h3');
  await topicHeading.waitFor();
  await page.waitForFunction(element => document.activeElement === element, await topicHeading.elementHandle());
  assert.deepEqual(externalRequests, []);
  for (const practice of practices) {
    const level = levelByTopic.get(practice.topicId);
    await page.goto(server.url + '/#/coverage?level=' + level + '&topic=' + practice.topicId);
    const skill = coverage().locator(`[data-coverage-topic="${practice.topicId}"] [data-coverage-skill="${practice.skillId}"]`);
    const task = skill.locator(`[data-coverage-external-practice="${practice.id}"]`);
    await task.locator('summary').first().press('Enter');
    await task.getByText(practice.prompt, { exact: true }).waitFor();
    for (const source of practice.sources) {
      const sourceLink = task.getByRole('link', { name: source.title, exact: true });
      assert.equal(await sourceLink.getAttribute('href'), source.url);
      assert.equal(await sourceLink.getAttribute('target'), '_blank');
      assert.equal(await sourceLink.getAttribute('rel'), 'noopener noreferrer');
      await task.getByText(source.locator, { exact: true }).waitFor();
    }
    assert.equal(await task.getByText(practice.selfCheck[0], { exact: true }).isVisible(), false);
    const writing = practice.skillId === 'writing';
    assert.equal(await task.getByRole('textbox', { name: 'Черновик ответа' }).isVisible(), writing);
    await task.getByText(writing ? 'Сверить текст' : 'Сверить вывод', { exact: true }).press('Enter');
    await task.getByText(practice.selfCheck[0], { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  }
  assert.deepEqual(externalRequests, []);
  const writing = practices.find(item => item.skillId === 'writing' && levelByTopic.get(item.topicId) === 'N4');
  const writingCard = coverage().locator(`[data-coverage-external-practice="${writing.id}"]`);
  const draft = writingCard.getByRole('textbox', { name: 'Черновик ответа' });
  const draftText = '\n本を探しています。\n<draft-text-probe> 書き方を教えてください。';
  await page.goto(server.url + '/#/coverage?level=N4&topic=' + writing.topicId);
  await writingCard.locator('summary').first().press('Enter');
  await draft.fill(draftText);
  await draft.press('Tab');
  assert.equal(await writingCard.getByText('Сверить текст', { exact: true }).evaluate(element =>
    document.activeElement === element), true);
  await page.goto(server.url + '/#/library/course-materials?level=N4');
  await writingCard.locator('summary').first().press('Enter');
  assert.equal(await draft.inputValue(), draftText);
  assert.equal(await writingCard.locator('draft-text-probe').count(), 0);
  await page.reload();
  await writingCard.locator('summary').first().press('Enter');
  assert.equal(await draft.inputValue(), draftText);
  await draft.fill('');
  await page.reload();
  await writingCard.locator('summary').first().press('Enter');
  assert.equal(await draft.inputValue(), '');

  const openedSources = [];
  for (const practice of [practices.at(-1), practices.find(item => item.id === 'minna-first-meeting-listening'), directions]) {
    const level = levelByTopic.get(practice.topicId);
    await page.goto(server.url + '/#/coverage?level=' + level + '&topic=' + practice.topicId);
    const task = coverage().locator(`[data-coverage-external-practice="${practice.id}"]`);
    if (!await task.evaluate(element => element.open)) await task.locator('summary').first().press('Enter');
    const source = practice.sources[0];
    const requestUrl = sourceRequestUrl(source.url);
    await page.context().route(requestUrl, route => route.fulfill({ contentType: 'text/html', body: '<title>Внешний источник</title>' }));
    const [opened] = await Promise.all([
      page.waitForEvent('popup'), task.getByRole('link', { name: source.title, exact: true }).press('Enter'),
    ]);
    await opened.waitForURL(source.url);
    assert.equal(await opened.evaluate(() => window.opener), null);
    await opened.close();
    openedSources.push(requestUrl);
    await page.context().unroute(requestUrl);
  }
  page.context().off('request', observeExternal);
  assert.deepEqual(externalRequests, openedSources);
  assert.deepEqual((await session()).state, beforeExternal);

  await page.goto(server.url + '/#/coverage?level=N5');
  const exactLesson = evidence().locator('a[href="' + lessonQuestion + '"]').first();
  await exactLesson.waitFor();
  const n5Practice = practices.filter(item => levelByTopic.get(item.topicId) === 'N5');
  assert.equal(await coverage().locator('[data-coverage-external-practice]').count(), n5Practice.length);
  const lessonPrompt = (await exactLesson.textContent()).trim();
  await exactLesson.click();
  await heading(lessonPrompt).waitFor();
  await submit('にで');
  const afterLesson = (await session()).state;
  assert.deepEqual(afterLesson.attempted, ['meeting-plans-combine']);
  assert.deepEqual(afterLesson.completed, []);

  await link('К карте программы').click();
  const exactDiagnostic = evidence().locator('a[href="' + diagnosticQuestion + '"]').first();
  const diagnosticPrompt = (await exactDiagnostic.textContent()).trim();
  await exactDiagnostic.click();
  await heading(diagnosticPrompt).waitFor();
  await submit('を');
  assert.deepEqual((await session()).state.diagnostics, { 'diagnostic-cafe-order': true });
  await page.reload();
  await heading('Задание уже выполнено').waitFor();
  await link('Ко всем заданиям диагностики').click();
  await page.getByRole('heading', { name: /Катя хочет представиться/u }).waitFor();

  await page.route('**/api/coverage', route => route.fulfill({ contentType: 'application/json', body: 'null' }));
  await page.goto(server.url + '/#/coverage?level=N5');
  await button('Загрузить карту ещё раз').waitFor();
  await page.unroute('**/api/coverage');
  await button('Загрузить карту ещё раз').click();
  await exactLesson.waitFor();
  await localChapter().waitFor();
  await page.context().setOffline(true);
  await localChapter().waitFor({ state: 'detached' });
  assert.equal(await exactLesson.isVisible(), true);
  assert.equal(knowledge('quarantine', sourceId).status, 'quarantined');
  const [checked] = await Promise.all([
    page.waitForResponse(item => new URL(item.url()).pathname === '/api/coverage/local'),
    page.context().setOffline(false),
  ]);
  assert.equal(checked.status(), 200);
  assert.deepEqual((await checked.json()).links, []);
  await exactLesson.waitFor();
  assert.equal(await localChapter().count(), 0);

  await page.route('**/api/coverage', async route => {
    const response = await route.fetch();
    const data = await response.json();
    const topic = data.levels.find(level => level.id === 'N1').topics.find(item => item.id === 'n1-source-synthesis');
    const skill = topic.skills.find(item => item.id === 'reading');
    assert.ok(skill.recoveryPracticeId);
    assert.deepEqual(skill.exercises, []);
    delete skill.recoveryPracticeId;
    delete skill.externalPractice;
    await route.fulfill({ response, json: data });
  });
  await page.goto(server.url + '/#/coverage?level=N1');
  await page.reload();
  const missingReading = coverage().locator('[data-coverage-topic="n1-source-synthesis"] [data-coverage-skill="reading"]');
  await missingReading.getByText('Проверенных заданий для навыка пока нет.', { exact: true }).waitFor();
  assert.equal(await coverage().locator('.coverage-gap').count(), 1);
  assert.deepEqual(errors, []);
  console.log('Карта программы проверена на 320 px. Точные ссылки и внешняя практика доступны с клавиатуры, самопроверка сохраняет учебный прогресс в прежнем состоянии.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
