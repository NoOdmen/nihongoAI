import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const external = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(external ? pathToFileURL(resolve(external, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-grammar-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const topicId = 'n5-reference-and-possession';
const chapterTitle = 'Демонстрационный абзац';
const title = 'この перед названием предмета';
const text = 'この学校は駅の近くです。';
const digest = value => createHash('sha256').update(value).digest('hex');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const grammar = scope => scope.locator('.library-grammar');
const read = async file => JSON.parse(await readFile(join(build, 'knowledge', file), 'utf8'));
const write = (file, value) => writeFile(join(build, 'knowledge', file), JSON.stringify(value));
let server, browser, store;

function stage(displayName, contents) {
  const bytes = Buffer.from(contents);
  const sourceSha256 = digest(bytes);
  const { sourceId } = store.stage({ format: 'docx', displayName, bytes, sha256: sourceSha256 });
  const fragments = [2, 5, 6].map(index => ({ text, position: { kind: 'docx-paragraph', index } }));
  assert.equal(store.finish(store.claim(), { extractorVersion: 'synthetic-v1', status: 'extracted', fragments, issues: [] }), true);
  const { reviewToken } = store.inspect(sourceId);
  const review = store.review({ sourceId, reviewToken, evidence: 'Авторская синтетика.',
    scope: [{ chapterTitle, startParagraph: 5, endParagraph: 6 }] });
  assert.equal(review.status, 'reviewed');
  return { sourceId, sourceSha256, reviewRevision: review.revision, fragmentSha256: digest(text) };
}

async function writeNotes(manifest, registry) {
  const edition = registry.sources.find(source => source.id === 'nihongoai-library-grammar').editions[0];
  edition.sha256 = assessmentContentHash(manifest);
  edition.chapters[0].fragments[0].sha256 = assessmentContentHash(manifest.notes);
  await Promise.all([write('library-grammar.json', manifest), write('sources.json', registry)]);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  await mkdir(profile);
  store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
  const source = stage('Материал.docx', 'Авторский исходник.');
  const other = stage('Другая редакция.docx', 'Другие байты Word.');
  const { sourceId, sourceSha256, fragmentSha256 } = source;
  const position = { kind: 'docx-paragraph', index: 5 };
  const anchor = { ...source, position };
  assert.equal(store.importCoverageLink({ sourceId, topicId, skillId: 'grammar', chapterTitle, fragmentSha256, position,
    attribution: 'Авторская синтетика.' }).status, 'imported');
  assert.equal(store.publishAdaptation({ ...anchor, expectedRevision: 0, requestId: randomUUID(),
    author: 'NihongoAI', text: '駅の近くに学校があります。', rights: 'author-owned',
    rightsEvidence: 'Авторская синтетика.', offlineAllowed: true }).status, 'ok');
  assert.equal(store.publishReadings({ ...anchor, edition: 'original', expectedRevision: 0, requestId: randomUUID(),
    evidence: 'Авторская сверка.', spans: [{ start: 2, end: 4, reading: 'がっこう' }] }).status, 'ok');
  const [manifest, registry, catalog] = await Promise.all(
    ['library-grammar.json', 'sources.json', 'reference-docx-coverage.json'].map(read));
  const notes = [5, 2].map(paragraph => ({ id: 'synthetic-library-' + paragraph, sourceSha256, paragraph, fragmentSha256,
    topicId, title, explanation: 'После この назови предмет.', example: { ja: 'この花は黄色いです。', ru: 'Этот цветок жёлтый.' } }));
  catalog.sources.push({ sha256: sourceSha256, chapters: notes.map(({ paragraph }) => ({
    link: { topicId, position: { kind: 'docx-paragraph', index: paragraph }, fragmentSha256 },
  })) });
  manifest.notes.push(...notes);
  await Promise.all([write('reference-docx-coverage.json', catalog), writeNotes(manifest, registry)]);

  server = await launch(build, profile);
  const { url } = server;
  const { profileId } = await fetch(url + '/api/session').then(response => response.json());
  const readSource = id => fetch(url + '/api/library?' + new URLSearchParams({ sourceId: id })).then(response => response.json());
  const initial = await readSource(sourceId);
  assert.deepEqual(initial.fragments.map(({ position, grammar: notes }) => [position.index, Boolean(notes)]), [[5, true], [6, false]]);
  assert.equal((await readSource(other.sourceId)).fragments.some(fragment => fragment.grammar), false);
  const anchorQuery = new URLSearchParams({ sourceId, anchorSha256: fragmentSha256,
    anchorPosition: JSON.stringify({ ...position, index: 2 }), reviewRevision: source.reviewRevision });
  assert.equal((await fetch(url + '/api/library?' + anchorQuery)).status, 404);

  browser = await chromium.launchPersistentContext(join(workspace, 'browser'), {
    executablePath: process.env.NIHONGO_BROWSER, headless: true, viewport: { width: 320, height: 844 },
  });
  const page = browser.pages()[0];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url + '/#/coverage?level=N5&topic=' + topicId);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const topic = page.locator(`[data-coverage-topic="${topicId}"]`);
  const topicTitle = await topic.locator('h3').textContent();
  await topic.getByRole('link', { name: 'Открыть место', exact: true }).click();
  const fragments = page.locator('#library-fragments [data-library-fragment]');
  const first = fragments.first();
  await grammar(first).locator('summary').press('Enter');
  await grammar(first).getByText(title, { exact: true }).waitFor();
  assert.equal(await grammar(fragments.nth(1)).count(), 0);
  assert.equal(await first.locator('.library-fragment-text').evaluate(element => {
    const copy = element.cloneNode(true);
    copy.querySelectorAll('rt').forEach(reading => reading.remove());
    return copy.textContent;
  }), text);
  await grammar(first).getByText('Авторский пример NihongoAI', { exact: true }).waitFor();
  await grammar(first).getByText('この花は黄色いです。', { exact: true }).waitFor();
  const materialHref = page.url();
  await grammar(first).getByRole('link', { name: topicTitle, exact: true }).press('Enter');
  await topic.locator('h3').waitFor();
  await page.waitForFunction(id => document.activeElement?.closest('[data-coverage-topic]')?.dataset.coverageTopic === id, topicId);
  await page.goto(materialHref);
  await button(first, 'Адаптация').press('Enter');
  assert.equal(await grammar(first).count(), 0);
  await button(first, 'Сравнить версии').press('Enter');
  const original = first.locator('[data-library-edition-panel="original"]');
  const adapted = first.locator('[data-library-edition-panel="adaptation"]');
  await grammar(original).locator('summary').press('Enter');
  await grammar(original).getByText(title, { exact: true }).waitFor();
  assert.equal(await grammar(adapted).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

  await button(page, 'Сохранить для чтения без сети').click();
  await page.getByText('Копия сохранена для чтения без сети.', { exact: true }).waitFor();
  const copy = () => page.evaluate(async ({ profileId, sourceId }) =>
    (await import('/offline-store.js')).loadOfflineDocument(profileId, sourceId), { profileId, sourceId });
  const saved = await copy();
  assert.match(saved.version, /^[a-f0-9]{64}\.[a-f0-9]{64}\.r[a-f0-9]{64}\.g[a-f0-9]{64}$/u);
  await browser.setOffline(true);
  const offlineHref = url + '/#/library/offline/' + sourceId;
  await page.goto(offlineHref);
  await page.reload();
  const offlineFirst = page.locator('#offline-library-fragments [data-library-fragment]').first();
  await grammar(offlineFirst).locator('summary').press('Enter');
  await grammar(offlineFirst).getByText(title, { exact: true }).waitFor();
  assert.equal(await grammar(offlineFirst).getByRole('link').count(), 0);

  await server.stop();
  server = null;
  notes[0].title = 'Новая редакция пояснения';
  await writeNotes(manifest, registry);
  server = await launch(build, profile, new URL(url).port);
  await browser.setOffline(false);
  await page.goto(offlineHref);
  await page.getByText(/Пояснения грамматики изменились/u).waitFor();
  assert.equal(await grammar(offlineFirst).count(), 0);
  const updated = await copy();
  assert.equal(updated.version, saved.version.split('.').slice(0, -1).join('.'));
  assert.deepEqual(updated.fragments[0].readings, saved.fragments[0].readings);
  assert.deepEqual(updated.fragments[0].adaptation, saved.fragments[0].adaptation);
  await page.goto(materialHref);
  await grammar(first).locator('summary').press('Enter');
  await grammar(first).getByText(notes[0].title, { exact: true }).waitFor();
  await button(page, 'Сохранить для чтения без сети').click();
  await page.getByText('Копия сохранена для чтения без сети.', { exact: true }).waitFor();
  assert.ok((await copy()).fragments[0].grammar);
  assert.equal(store.quarantine(sourceId).status, 'quarantined');
  assert.equal((await fetch(url + '/api/library?' + new URLSearchParams({ sourceId }))).status, 404);
  await page.goto(offlineHref);
  await page.waitForFunction(async ({ profileId, sourceId }) =>
    !(await (await import('/offline-store.js')).loadOfflineDocument(profileId, sourceId)), { profileId, sourceId });
  assert.equal(await grammar(page).count(), 0);
  assert.deepEqual(errors, []);
  console.log('Грамматика в библиотеке: точный допуск, обе редакции, переходы по карте, офлайн и отзыв.');
} finally {
  store?.close();
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
