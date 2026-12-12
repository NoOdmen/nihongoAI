import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-knowledge-library-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const reviewedName = 'Проверенные фразы 日本語.TXT';
const quarantinedName = 'Фразы в карантине.txt';
const firstFragment = '風の音を聞く。';
const adaptedText = 'かぜの おとを ききます。';
const selected = '学校から駅へ';
const literalTag = '<b data-library-probe="synthetic">буквальный тег</b>';
const sourceLabel = reviewedName + ' · Строки 4–5';
const answer = 'От школы до станции';
const errors = [];
let server, browser;

const button = (page, name) => page.getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const link = (page, name) => page.getByRole('link', { name, exact: true });
const fragments = page => page.locator('#library-fragments [data-library-fragment]');

function knowledge(...args) {
  const stdout = execFileSync(process.execPath, [
    '--disable-warning=ExperimentalWarning', join(build, 'scripts', 'knowledge.mjs'), ...args,
  ], {
    cwd: build, encoding: 'utf8', windowsHide: true, timeout: 15_000,
    env: { SystemRoot: process.env.SystemRoot, NIHONGO_DATA_DIR: profile },
  });
  return JSON.parse(stdout);
}

async function assertNoOverflow(page, width) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    true, `Горизонтальная прокрутка при ширине ${width} px.`);
}

async function openLibrary(page) {
  await page.getByRole('navigation').getByRole('link', { name: 'Библиотека', exact: true }).click();
  await heading(page, 'Библиотека').waitFor();
}

function isLibraryRead(response, sourceId, q) {
  const url = new URL(response.url());
  return response.request().method() === 'GET' && url.pathname === '/api/library' &&
    url.searchParams.get('sourceId') === sourceId && (q === undefined || url.searchParams.get('q') === q);
}

async function search(page, sourceId, q) {
  await page.getByLabel('Поиск по документу', { exact: true }).fill(q);
  const searchButton = button(page, 'Найти');
  assert.equal(await searchButton.isEnabled(), true, 'Поиск должен быть доступен после загрузки документа.');
  const [response] = await Promise.all([
    page.waitForResponse(response => isLibraryRead(response, sourceId, q)),
    searchButton.click(),
  ]);
  assert.equal(response.status(), 200);
  return response.json();
}

async function selectFragmentText(text, phrase) {
  const selection = await text.evaluate((element, value) => {
    const start = element.textContent.indexOf(value);
    if (start < 0) return null;
    const end = start + value.length;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let offset = 0;
    let started = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const next = offset + node.length;
      if (!started && start < next) {
        range.setStart(node, start - offset);
        started = true;
      }
      if (started && end <= next) {
        range.setEnd(node, end - offset);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return selection.toString();
      }
      offset = next;
    }
    return null;
  }, phrase);
  assert.equal(selection, phrase, 'В документе должно выделяться нужное японское выражение.');
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const reviewedPath = join(workspace, reviewedName);
  const quarantinedPath = join(workspace, quarantinedName);
  await Promise.all([
    writeFile(reviewedPath, [
      firstFragment,
      'Русский пример о ветре. ' + 'syntheticword'.repeat(14),
      '',
      selected + '。 Затем поверните направо.',
      literalTag,
      '',
    ].join('\n'), 'utf8'),
    writeFile(quarantinedPath, '秘密の文章。 Этот текст остаётся в карантине.\n', 'utf8'),
  ]);
  const reviewed = knowledge('stage', reviewedPath);
  const parsed = knowledge('work');
  assert.equal(parsed.sourceId, reviewed.sourceId);
  assert.equal(parsed.report.status, 'extracted');
  assert.equal(parsed.report.fragmentCount, 2);
  const inspected = knowledge('inspect', reviewed.sourceId);
  assert.ok(inspected.reviewToken);
  const review = knowledge('review', reviewed.sourceId, inspected.reviewToken, 'Авторская синтетика для проверки');
  assert.equal(review.status, 'reviewed');
  const anchor = { sourceId: reviewed.sourceId, sourceSha256: inspected.sha256, reviewRevision: review.revision,
    position: inspected.fragments[0].position, fragmentSha256: inspected.fragments[0].sha256 };
  const adaptationPath = join(workspace, 'adaptation.json');
  await writeFile(adaptationPath, JSON.stringify({ ...anchor, expectedRevision: 0, requestId: randomUUID(),
    author: 'Автор', text: adaptedText, rights: 'author-owned', rightsEvidence: 'Авторский образец.', offlineAllowed: true }));
  assert.equal(knowledge('adaptation-publish', adaptationPath).status, 'ok');
  const quarantined = knowledge('stage', quarantinedPath);
  assert.equal(knowledge('work').sourceId, quarantined.sourceId);
  assert.equal(knowledge('list').sources.find(source => source.id === quarantined.sourceId).status, 'quarantined');

  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', error => errors.push(error.message));
  const listResponse = await page.request.get(server.url + '/api/library');
  assert.equal(listResponse.status(), 200);
  const { sources: listed } = await listResponse.json();
  assert.deepEqual(listed.map(source => [source.id, source.displayName]), [[reviewed.sourceId, reviewedName]]);
  const privateSource = await page.request.get(server.url + '/api/library?sourceId=' + quarantined.sourceId);
  assert.equal(privateSource.status(), 404);
  const { profileId } = await page.request.get(server.url + '/api/session').then(response => response.json());
  const noteText = 'Мой маршрут 駅へ.';
  const second = inspected.fragments[1];
  const { attemptContext } = await page.request.get(server.url + '/api/library/annotations').then(response => response.json());
  const noteResponse = await page.request.post(server.url + '/api/library/annotations', { data: {
    action: 'save', attemptContext, sourceId: reviewed.sourceId, fragmentSha256: second.sha256, position: second.position,
    text: noteText, kind: 'note', revision: 0, requestId: randomUUID(),
  } });
  assert.equal(noteResponse.status(), 200);
  const { id: noteId } = await noteResponse.json();
  for (const title of ['Маршрут до станции', 'Первая встреча', 'Куда идти', 'Дорога к вокзалу']) {
    const endpoint = server.url + '/api/library/personal-lessons';
    const { attemptContext } = await page.request.get(endpoint).then(response => response.json());
    const lesson = await page.request.post(endpoint, { data: {
      profileId, attemptContext, id: randomUUID(), revision: 0, requestId: randomUUID(),
      title, text: 'Читаем выражение 駅へ.', references: [], archived: false, folder: 'Чтение', tags: ['дневник'],
    } });
    assert.equal(lesson.status(), 200);
  }
  await page.goto(server.url);
  await openLibrary(page);
  const sources = page.locator('#library-sources');
  await link(sources, reviewedName).waitFor();
  assert.equal(await link(sources, quarantinedName).count(), 0);
  await assertNoOverflow(page, 390);
  await link(page, 'Поиск по библиотеке').press('Enter');
  await page.setViewportSize({ width: 320, height: 800 });
  const query = page.getByLabel('Поисковый запрос', { exact: true });
  const category = page.getByLabel('Категория', { exact: true });
  const group = kind => page.locator(`[data-library-search-group="${kind}"]`);
  const items = kind => group(kind).locator('[data-library-search-item]');
  await query.fill('駅へ');
  await query.press('Enter');
  await group('notes').getByText(noteText, { exact: true }).waitFor();
  assert.equal(await category.inputValue(), 'all');
  assert.equal(await items('materials').count(), 1);
  assert.equal(await items('lessons').count(), 3);
  assert.equal(await page.locator('[data-library-probe="synthetic"]').count(), 0);
  const exactHref = await link(group('materials'), reviewedName).getAttribute('href');
  assert.match(exactHref, /anchorSha256=[0-9a-f]{64}.*reviewRevision=1/u);
  await link(group('materials'), reviewedName).press('Enter');
  await fragments(page).first().getByText(selected, { exact: false }).waitFor();
  assert.equal(await fragments(page).count(), 1);
  await page.goBack();
  await link(group('notes'), 'Открыть заметку').press('Enter');
  const note = page.locator(`[data-annotation-id="${noteId}"]`);
  await note.getByText(noteText, { exact: true }).waitFor();
  assert.equal(await page.locator('[data-annotation-id]').count(), 1);
  await page.goBack();

  const pageSize = '**/api/library/search?*';
  await page.route(pageSize, async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('kind') !== 'lessons') return route.continue();
    url.searchParams.set('limit', '2');
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  await group('lessons').getByRole('link', { name: /Все результаты в категории/u }).press('Enter');
  await items('lessons').nth(1).waitFor();
  assert.equal(await category.inputValue(), 'lessons');
  assert.equal(await query.inputValue(), '駅へ');
  assert.match(page.url(), /kind=lessons$/u);
  assert.equal(await items('lessons').count(), 2);
  await button(group('lessons'), 'Ещё результаты').press('Enter');
  await items('lessons').nth(3).waitFor();
  assert.equal(await items('lessons').count(), 4);
  await link(group('lessons'), 'Маршрут до станции').press('Enter');
  await heading(page, 'Маршрут до станции').waitFor();
  await page.unroute(pageSize);
  await page.goBack();
  await query.fill('不在館');
  assert.equal(await page.locator('[data-library-search-item]').count(), 0);
  await query.press('Enter');
  await page.getByText('По этому запросу ничего не найдено.', { exact: true }).waitFor();
  await assertNoOverflow(page, 320);

  await page.setViewportSize({ width: 390, height: 844 });
  await openLibrary(page);
  await link(sources, reviewedName).click();
  await heading(page, reviewedName).waitFor();
  await fragments(page).nth(1).waitFor();
  assert.equal(await fragments(page).count(), 2);
  await assertNoOverflow(page, 390);

  const adapted = fragments(page).first();
  assert.ok((await adapted.locator('.library-fragment-text').textContent()).includes(firstFragment));
  const edition = button(adapted, 'Адаптация');
  await edition.focus();
  await page.keyboard.press('Enter');
  assert.equal(await adapted.locator('.library-fragment-text').textContent(), adaptedText);
  assert.ok((await adapted.locator('[data-library-edition-credit]').textContent()).includes('Автор'));
  assert.equal(await button(adapted, 'Оригинал').evaluate(node => document.activeElement === node), true);
  await button(adapted, 'В закладки').click();
  await button(adapted, 'Убрать закладку').waitFor();
  await button(adapted, 'Оригинал').press('Space');
  assert.ok((await adapted.locator('.library-fragment-text').textContent()).includes(firstFragment));
  await button(adapted, 'Убрать закладку').click();
  await button(adapted, 'В закладки').waitFor();
  await button(adapted, 'Адаптация').press('Enter');
  assert.equal(await adapted.locator('.library-fragment-text').textContent(), adaptedText);
  await button(adapted, 'В карточку').click();
  const adaptationEditor = page.locator('#card-editor-form');
  await adaptationEditor.waitFor();
  assert.equal(await adaptationEditor.getByLabel('Вопрос', { exact: true }).inputValue(), adaptedText);
  assert.equal(await adaptationEditor.locator('#card-editor-source').inputValue(),
    reviewedName + ' · Строки 1–2 · Адаптация, редакция 1');
  await button(adaptationEditor, 'Отмена').click();
  await openLibrary(page);
  await link(sources, reviewedName).click();
  await fragments(page).first().waitFor();
  const staleAdaptation = fragments(page).first();
  await button(staleAdaptation, 'Адаптация').click();
  await writeFile(adaptationPath, JSON.stringify({ ...anchor, expectedRevision: 1, requestId: randomUUID() }));
  assert.equal(knowledge('adaptation-revoke', adaptationPath).status, 'ok');
  await button(staleAdaptation, 'В карточку').click();
  await page.getByText('Адаптация изменилась или больше недоступна. Черновик не создан.', { exact: true }).waitFor();
  assert.equal(await page.locator('#card-editor-form').count(), 0);

  await page.setViewportSize({ width: 320, height: 800 });
  await assertNoOverflow(page, 320);
  assert.equal((await search(page, reviewed.sourceId, '不在館')).total, 0);
  await page.getByText('По этому запросу ничего не найдено.', { exact: true }).waitFor();
  const found = await search(page, reviewed.sourceId, 'БУКВАЛЬНЫЙ 駅へ');
  assert.equal(found.total, 1);
  assert.deepEqual(found.fragments[0].position, { kind: 'lines', startLine: 4, endLine: 5 });
  const matching = fragments(page).filter({ hasText: selected });
  await matching.waitFor();
  assert.equal(await fragments(page).count(), 1);
  assert.ok(!(await page.locator('#library-fragments').textContent()).includes(firstFragment));
  assert.equal((await matching.locator('.library-fragment-position').textContent()).trim(), 'Строки 4–5');
  const text = matching.locator('.library-fragment-text');
  assert.ok((await text.textContent()).includes(literalTag));
  assert.equal(await page.locator('[data-library-probe="synthetic"]').count(), 0);
  await assertNoOverflow(page, 320);

  await selectFragmentText(text, selected);
  await button(matching, 'В карточку').click();
  const editor = page.locator('#card-editor-form');
  await editor.waitFor();
  assert.equal(await editor.getByLabel('Вопрос', { exact: true }).inputValue(), selected);
  assert.equal(await editor.getByLabel('Ответ', { exact: true }).inputValue(), '');
  assert.equal(await editor.locator('#card-editor-source').inputValue(), sourceLabel);
  const beforeSave = await page.request.get(server.url + '/api/cards/editor');
  assert.equal(beforeSave.status(), 200);
  assert.equal((await beforeSave.json()).cards.length, 0);
  await assertNoOverflow(page, 320);
  await editor.getByLabel('Ответ', { exact: true }).fill(answer);
  const [saved] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/cards/editor' &&
      response.request().method() === 'POST'),
    button(editor, 'Сохранить').click(),
  ]);
  assert.equal(saved.status(), 200);
  await heading(page, selected).waitFor();
  const entries = await page.request.get(server.url + '/api/cards/editor');
  assert.equal(entries.status(), 200);
  const { cards } = await entries.json();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].origin, 'manual');
  assert.equal(cards[0].prompt, selected);
  assert.equal(cards[0].answer, answer);
  assert.equal(cards[0].sourceLabel, sourceLabel);

  await openLibrary(page);
  await link(sources, reviewedName).click();
  await heading(page, reviewedName).waitFor();
  const staleFragment = fragments(page).filter({ hasText: selected });
  await staleFragment.waitFor();
  assert.equal(knowledge('quarantine', reviewed.sourceId).status, 'quarantined');
  const [unavailableDraft] = await Promise.all([
    page.waitForResponse(response => isLibraryRead(response, reviewed.sourceId)),
    button(staleFragment, 'В карточку').click(),
  ]);
  assert.equal(unavailableDraft.status(), 404);
  await heading(page, 'Материал недоступен').waitFor();
  assert.equal(await editor.count(), 0);

  const [missing] = await Promise.all([
    page.waitForResponse(response => isLibraryRead(response, reviewed.sourceId)),
    page.reload(),
  ]);
  assert.equal(missing.status(), 404);
  await heading(page, 'Материал недоступен').waitFor();
  await page.locator('#library-error').waitFor();
  await link(page, 'Все материалы').click();
  await heading(page, 'Библиотека').waitFor();
  await page.getByText('Проверенных материалов пока нет.', { exact: true }).waitFor();
  const emptyList = await page.request.get(server.url + '/api/library');
  assert.equal(emptyList.status(), 200);
  assert.deepEqual(await emptyList.json(), { sources: [], hasMore: false });
  await link(page, 'Поиск по библиотеке').press('Enter');
  await query.fill('駅へ');
  await query.press('Enter');
  await group('notes').getByText('Исходный фрагмент недоступен', { exact: true }).waitFor();
  assert.equal(await group('materials').count(), 0);
  assert.equal(await page.getByText(reviewedName, { exact: true }).count(), 0);
  await link(group('notes'), 'Открыть заметку').press('Enter');
  await note.getByText(noteText, { exact: true }).waitFor();
  await heading(note, 'Исходный фрагмент недоступен').waitFor();
  assert.equal(await note.getByText(reviewedName, { exact: true }).count(), 0);
  await assertNoOverflow(page, 320);
  assert.deepEqual(errors, []);
  console.log('Библиотека: общий и точный поиск, переходы, страницы выдачи, карточки и отзыв, 390 и 320 px.');
} finally {
  if (browser) await browser.close();
  if (server) await server.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
