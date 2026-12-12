import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { recoveryTextFiles } from '../lib/recovery-editions.mjs';
import { writePcmWave } from '../lib/lesson-audio.mjs';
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
const text = 'この学校は駅の近くです。朝に来ます。';
const prohibitionTitle = 'Запрет с ～てはいけません';
const prohibitionText = 'この部屋で食べてはいけません。';
const prohibitionTopic = 'n4-permission-and-prohibition';
const readingGuide = { effort: 'basic', reason: 'Короткая фраза с указанием места.', range: { start: 0, end: 12 } };
const understanding = { noteId: 'synthetic-library-5', range: readingGuide.range, question: 'Где находится школа?',
  options: ['Рядом со станцией', 'Рядом с парком', 'Далеко от станции'], expected: 'Рядом со станцией',
  explanation: '駅の近く означает «около станции».',
  recheck: { text: '病院は郵便局の近くです。', question: 'Где находится больница?',
    options: ['Рядом со школой', 'Рядом с почтой', 'Далеко от центра'], expected: 'Рядом с почтой',
    explanation: '郵便局の近く означает «около почты».' },
  candidate: { prompt: '公園は銀行の近くです。', answer: 'Парк рядом с банком.' } };
const digest = value => createHash('sha256').update(value).digest('hex');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const grammar = scope => scope.locator('.library-grammar');
const preparation = scope => scope.locator('[data-library-reading-guide]');
const selectionButton = scope => button(scope, 'Пояснить выделение');
const selectionStatus = scope => scope.locator('[data-library-grammar-selection-status]');
const grammarHeading = scope => grammar(scope).locator('[data-library-grammar-note="synthetic-library-5"] [data-library-grammar-heading]');
const translationView = scope => scope.locator('[data-library-translation]');
const translationBody = scope => translationView(scope).locator('.library-translation-text[lang="ru"]');
const grammarCheck = scope => preparation(scope).locator('[data-library-grammar-check="' + topicId + '"]');
const selectText = (scope, mode) => scope.locator('[data-glossary-text]').evaluate((fragment, mode) => {
  const range = document.createRange();
  range.selectNodeContents(fragment);
  if (mode === 'ending') range.setStart(fragment.lastChild, 0);
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}, mode);
const read = async file => JSON.parse(await readFile(join(build, 'knowledge', file), 'utf8'));
const write = (file, value) => writeFile(join(build, 'knowledge', file), JSON.stringify(value));
let server, browser, store;

function stage(displayName, contents) {
  const bytes = Buffer.from(contents);
  const sourceSha256 = digest(bytes);
  const { sourceId } = store.stage({ format: 'docx', displayName, bytes, sha256: sourceSha256 });
  const fragments = [[2, text], [5, text], [6, text], [7, prohibitionText]].map(([index, text]) =>
    ({ text, position: { kind: 'docx-paragraph', index } }));
  assert.equal(store.finish(store.claim(), { extractorVersion: 'synthetic-v1', status: 'extracted', fragments, issues: [] }), true);
  const { reviewToken } = store.inspect(sourceId);
  const review = store.review({ sourceId, reviewToken, evidence: 'Авторская синтетика.',
    scope: [{ chapterTitle, startParagraph: 5, endParagraph: 7 }] });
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
  const translation = { ...anchor, expectedRevision: 0, requestId: randomUUID(), author: 'NihongoAI',
    text: 'Эта школа находится рядом со станцией.\nПриходят утром.', rights: 'author-owned',
    rightsEvidence: 'Проверенный перевод авторского фрагмента.', offlineAllowed: true };
  assert.equal(store.publishTranslation(translation).revision, 1);
  const wave = writePcmWave(Buffer.alloc(96_000));
  const recording = { ...anchor, expectedRevision: 0, requestId: randomUUID(),
    author: 'NihongoAI', kind: 'synthetic', label: 'Авторская озвучка для проверки', transcript: text,
    rights: 'author-owned', rightsEvidence: 'Авторский тестовый материал.', sourceAudioSha256: digest(wave) };
  assert.equal(store.publishLibraryAudio(recording, wave).revision, 1);
  assert.equal(store.importCoverageLink({ sourceId, topicId, skillId: 'grammar', chapterTitle, fragmentSha256, position,
    attribution: 'Авторская синтетика.' }).status, 'imported');
  assert.equal(store.publishAdaptation({ ...anchor, expectedRevision: 0, requestId: randomUUID(),
    author: 'NihongoAI', text: '駅の近くに学校があります。', rights: 'author-owned',
    rightsEvidence: 'Авторская синтетика.', offlineAllowed: true }).status, 'ok');
  assert.equal(store.publishReadings({ ...anchor, edition: 'original', expectedRevision: 0, requestId: randomUUID(),
    evidence: 'Авторская сверка.', spans: [{ start: 2, end: 4, reading: 'がっこう' }] }).status, 'ok');
  const [manifest, registry, catalog, practiceManifest] = await Promise.all(
    ['library-grammar.json', 'sources.json', 'reference-docx-coverage.json', 'library-reading-practice.json'].map(read));
  const notes = [5, 2].map(paragraph => ({ id: 'synthetic-library-' + paragraph, sourceSha256, paragraph, fragmentSha256,
    topicId, title, explanation: 'После この назови предмет.', example: { ja: 'この花は黄色いです。', ru: 'Этот цветок жёлтый.' } }));
  notes[0].readingGuide = readingGuide;
  const selectionRange = { start: 0, end: 2 };
  notes[0].selectionRange = selectionRange;
  notes.push({ id: 'synthetic-library-7', sourceSha256, paragraph: 7, fragmentSha256: digest(prohibitionText),
    topicId: prohibitionTopic, title: prohibitionTitle, explanation: 'Чтобы сообщить о запрете, поставь て-форму перед はいけません.',
    example: { ja: 'ここで泳いではいけません。', ru: 'Здесь нельзя плавать.' } });
  catalog.sources.push({ sha256: sourceSha256, chapters: notes.map(({ paragraph, topicId, fragmentSha256 }) => ({
    link: { topicId, position: { kind: 'docx-paragraph', index: paragraph }, fragmentSha256 },
  })) });
  manifest.notes.push(...notes);
  practiceManifest.exercises.push(understanding);
  const practiceEdition = registry.sources.find(source => source.id === 'nihongoai-library-reading-practice').editions[0];
  practiceEdition.sha256 = assessmentContentHash(practiceManifest);
  practiceEdition.chapters[0].fragments[0].sha256 = assessmentContentHash(practiceManifest.exercises);
  await Promise.all([write('reference-docx-coverage.json', catalog), write('library-reading-practice.json', practiceManifest),
    writeNotes(manifest, registry)]);

  server = await launch(build, profile);
  const { url } = server;
  const { profileId } = await fetch(url + '/api/session').then(response => response.json());
  const readSource = id => fetch(url + '/api/library?' + new URLSearchParams({ sourceId: id })).then(response => response.json());
  const questionPath = url + '/api/library/questions';
  const ask = (body, target = questionPath) => fetch(target, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body) });
  const search = params => fetch(url + '/api/library/grammar?' + new URLSearchParams(params));
  const searchResults = async params => {
    const response = await search(params);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const results = await response.json();
    assert.equal(results.profileId, profileId);
    return results;
  };
  const initial = await readSource(sourceId);
  assert.equal(initial.profileId, profileId);
  assert.equal(initial.reviewRevision, source.reviewRevision);
  const askPayload = { profileId, sourceId, anchor: { fragmentSha256, position, reviewRevision: initial.reviewRevision } };
  const readingQuestion = { ...askPayload, start: 2, end: 4, question: 'Как это читается?' };
  const readingReply = await ask(readingQuestion);
  assert.equal(readingReply.status, 200);
  assert.equal(readingReply.headers.get('cache-control'), 'no-store');
  const groundedReading = await readingReply.json();
  assert.equal(groundedReading.profileId, profileId);
  assert.deepEqual(groundedReading.answers, [{ kind: 'reading', items: [{ text: '学校', reading: 'がっこう' }] }]);
  assert.deepEqual(groundedReading.source, { id: sourceId, displayName: 'Материал.docx', position, fragmentSha256,
    offset: 0, reviewRevision: initial.reviewRevision });
  const meaning = await (await ask({ ...askPayload, start: 5, end: 6, question: 'Что означает это слово?' })).json();
  assert.ok(meaning.answers[0].items.some(item => item.text === '駅' && item.reading === 'えき'));
  const grammarReply = await (await ask({ ...askPayload, start: 0, end: 2, question: 'Почему грамматика такая?' })).json();
  assert.deepEqual(grammarReply.answers, [{ kind: 'grammar', items: [{ id: notes[0].id, title, explanation: notes[0].explanation }] }]);
  const translationReply = await (await ask({ ...askPayload, start: 0, end: text.length, question: 'Переведи на русский.' })).json();
  assert.deepEqual(translationReply.answers, [{ kind: 'translation',
    items: [{ author: translation.author, revision: 1, text: translation.text }] }]);
  const partialReply = await (await ask({ ...askPayload, start: 0, end: 2, question: 'Как перевести выделение?' })).json();
  assert.equal(partialReply.answers[0].items.length, 0);
  const unsupported = await (await ask({ ...askPayload, start: 2, end: 4, question: 'Кто автор этой книги?' })).json();
  assert.equal(unsupported.status, 'clarify');
  assert.equal((await ask({ ...readingQuestion, profileId: randomUUID() })).status, 409);
  assert.equal((await ask({ ...readingQuestion, end: text.length + 1 })).status, 400);
  assert.equal((await ask({ ...readingQuestion, anchor: { ...askPayload.anchor, reviewRevision: initial.reviewRevision + 1 } })).status, 404);
  assert.equal((await ask({ ...readingQuestion, anchor: { ...askPayload.anchor, position: { ...position, index: 2 } } })).status, 404);
  const secondOccurrence = await (await ask({
    ...readingQuestion, anchor: { ...askPayload.anchor, position: { ...position, index: 6 } },
  })).json();
  assert.equal(secondOccurrence.status, 'unavailable');
  assert.equal(secondOccurrence.source.position.index, 6);
  assert.deepEqual(initial.fragments.map(({ position, grammar: notes }) => [position.index, Boolean(notes)]),
    [[5, true], [6, false], [7, true]]);
  assert.deepEqual(initial.fragments[0].grammar[0].readingGuide, readingGuide);
  assert.equal(initial.fragments[0].translation.text, translation.text);
  assert.equal(initial.fragments[1].translation, undefined);
  assert.equal(initial.fragments[0].audio.author, recording.author);
  assert.equal(initial.fragments[0].audio.kind, 'synthetic');
  assert.equal(initial.fragments[1].audio, undefined);
  assert.equal((await readSource(other.sourceId)).fragments.some(fragment => fragment.translation), false);
  const onlineOnlyQuery = new URLSearchParams({ sourceId, adaptations: '1' });
  const withoutTranslation = await fetch(url + '/api/library/offline?' + onlineOnlyQuery).then(response => response.json());
  assert.equal(withoutTranslation.fragments[0].translation, undefined);
  const [initialCheck] = initial.fragments[0].grammarChecks;
  assert.deepEqual([initialCheck.topicId, initialCheck.status], [topicId, 'unchecked']);
  assert.ok(initialCheck.remaining >= 4);
  assert.equal(initial.fragments[1].grammarChecks, undefined);
  const [prepared] = initial.fragments[0].preparationExercises;
  assert.equal(prepared.question, understanding.question);
  assert.deepEqual(prepared.anchor, { fragmentSha256, position, reviewRevision: source.reviewRevision });
  assert.equal(initial.fragments[1].preparationExercises, undefined);
  assert.equal(Object.hasOwn(prepared, 'expected'), false);
  assert.equal((await readSource(other.sourceId)).fragments.some(fragment => fragment.grammar), false);
  const anchorQuery = new URLSearchParams({ sourceId, anchorSha256: fragmentSha256,
    anchorPosition: JSON.stringify({ ...position, index: 2 }), reviewRevision: source.reviewRevision });
  assert.equal((await fetch(url + '/api/library?' + anchorQuery)).status, 404);
  const firstSearchPage = await searchResults({ limit: 1 });
  assert.equal(firstSearchPage.hasMore, true);
  assert.deepEqual(firstSearchPage.items.map(item => item.id), ['synthetic-library-5']);
  const secondSearchPage = await searchResults({ limit: 1, offset: 1 });
  assert.equal(secondSearchPage.hasMore, false);
  assert.deepEqual(secondSearchPage.items.map(item => item.id), ['synthetic-library-7']);
  assert.equal((await searchResults({ offset: 2 })).items.length, 0);
  assert.deepEqual((await searchResults({ q: 'ЖЕЛТЫЙ, この', level: 'N5' })).items.map(item => item.id), ['synthetic-library-5']);
  assert.equal((await searchResults({ q: 'ЖЕЛТЫЙ, この', level: 'N4' })).items.length, 0);
  const { items: prohibited } = await searchResults({ q: '～てはいけません' });
  assert.deepEqual(prohibited.map(item => item.practice.id), ['practice-n4-prohibition']);
  assert.equal(prohibited[0].source.id, sourceId);
  assert.equal(prohibited[0].anchor.position.index, 7);
  assert.equal(prohibited[0].anchor.reviewRevision, source.reviewRevision);
  assert.equal(Object.hasOwn(prohibited[0], 'text'), false);
  assert.equal((await searchResults({ q: '%!!' })).items.length, 0);
  assert.equal((await search({ q: 'x'.repeat(201) })).status, 400);
  assert.equal((await search({ level: '' })).status, 400);

  browser = await chromium.launchPersistentContext(join(workspace, 'browser'), {
    executablePath: process.env.NIHONGO_BROWSER, headless: true, viewport: { width: 320, height: 844 },
  });
  const page = browser.pages()[0];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url + '/#/library');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const searchApi = '**/api/library/grammar?*';
  await page.route(searchApi, async route => {
    const requestUrl = new URL(route.request().url());
    requestUrl.searchParams.set('limit', '1');
    await route.fulfill({ response: await route.fetch({ url: requestUrl.toString() }) });
  });
  await page.getByRole('link', { name: 'Пояснения грамматики', exact: true }).press('Enter');
  const results = page.locator('#library-grammar-list');
  await results.getByRole('heading', { name: title, exact: true }).waitFor();
  assert.equal(await results.getByRole('heading', { name: prohibitionTitle, exact: true }).count(), 0);
  await button(page, 'Ещё пояснения').press('Enter');
  await results.getByRole('heading', { name: prohibitionTitle, exact: true }).waitFor();
  assert.equal(await results.getByRole('heading', { name: title, exact: true }).count(), 1);
  await page.unroute(searchApi);
  const query = page.getByLabel('Слово или конструкция', { exact: true });
  const level = page.getByLabel('Уровень', { exact: true });
  await query.fill('ЖЕЛТЫЙ');
  await level.selectOption('N5');
  await button(page, 'Найти').press('Enter');
  await results.getByRole('heading', { name: title, exact: true }).waitFor();
  await page.reload();
  await results.getByRole('heading', { name: title, exact: true }).waitFor();
  assert.equal(await query.inputValue(), 'ЖЕЛТЫЙ');
  assert.equal(await level.inputValue(), 'N5');
  assert.equal(await results.getByText('Материал.docx · Абзац 5', { exact: true }).count(), 1);
  const firstPractice = firstSearchPage.items[0].practice;
  assert.ok(firstPractice);
  assert.equal(await results.getByRole('link', { name: 'К практике', exact: true }).getAttribute('href'),
    '#/recovery-practice/' + firstPractice.id);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await results.getByRole('link', { name: 'Открыть фрагмент', exact: true }).press('Enter');
  const summary = page.locator('#library-fragment-grammar-target');
  await summary.waitFor();
  const exactHref = page.url();
  const exactAnchor = new URL(exactHref).hash;
  assert.match(exactAnchor, /grammar=synthetic-library-5/u);
  await page.waitForFunction(() => document.activeElement?.id === 'library-fragment-grammar-target');
  await page.reload();
  await page.waitForFunction(() => document.activeElement?.id === 'library-fragment-grammar-target');
  await page.locator('details[open].library-grammar').getByText('この花は黄色いです。', { exact: true }).waitFor();
  await page.goBack();
  await results.getByRole('heading', { name: title, exact: true }).waitFor();
  assert.equal(await query.inputValue(), 'ЖЕЛТЫЙ');
  await query.fill('～てはいけません');
  await level.selectOption('N4');
  await button(page, 'Найти').press('Enter');
  await results.getByRole('heading', { name: prohibitionTitle, exact: true }).waitFor();
  const japaneseSearch = page.url();
  await results.getByRole('link', { name: 'К практике', exact: true }).press('Enter');
  await page.waitForURL('**/#/recovery-practice/practice-n4-prohibition');
  await button(page, 'Попробовать').waitFor();
  await page.route(searchApi, route => route.fulfill({ status: 503, json: { error: 'Временный сбой поиска.' } }), { times: 1 });
  await page.goto(japaneseSearch);
  await page.getByText('Временный сбой поиска.', { exact: true }).waitFor();
  await button(page, 'Повторить загрузку').press('Enter');
  await results.getByRole('heading', { name: prohibitionTitle, exact: true }).waitFor();
  await query.fill('несуществующая конструкция');
  await button(page, 'Найти').press('Enter');
  await page.getByText('По этим условиям пояснения не найдены.', { exact: true }).waitFor();
  await button(page, 'Очистить').press('Enter');
  await results.getByRole('heading', { name: title, exact: true }).waitFor();
  assert.equal(await query.inputValue(), '');
  assert.equal(await level.inputValue(), '');

  await page.goto(url + '/#/coverage?level=N5&topic=' + topicId);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const topic = page.locator(`[data-coverage-topic="${topicId}"]`);
  const topicTitle = await topic.locator('h3').textContent();
  await topic.getByRole('link', { name: 'Открыть место', exact: true }).click();
  const fragments = page.locator('#library-fragments [data-library-fragment]');
  const first = fragments.first();
  await translationView(first).locator('summary').press('Enter');
  assert.equal(await translationBody(first).textContent(), translation.text);
  assert.equal(await translationView(fragments.nth(1)).count(), 0);
  await grammar(first).locator('summary').press('Enter');
  await grammar(first).getByText(title, { exact: true }).waitFor();
  assert.equal(await grammar(fragments.nth(1)).count(), 0);
  assert.equal(await selectionButton(fragments.nth(1)).count(), 0);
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
  assert.equal(await translationView(first).count(), 0);
  assert.equal(await selectionButton(first).count(), 0);
  await button(first, 'Сравнить версии').press('Enter');
  const original = first.locator('[data-library-edition-panel="original"]');
  const adapted = first.locator('[data-library-edition-panel="adaptation"]');
  assert.equal(await translationView(adapted).count(), 0);
  const playback = original.locator('[data-library-audio]');
  assert.equal(await adapted.locator('[data-library-audio]').count(), 0);
  await playback.getByText('Авторская озвучка для проверки', { exact: true }).waitFor();
  assert.equal(await playback.locator('audio').count(), 0);
  const recordingRequest = page.waitForRequest(request => request.url().includes('/api/library/audio?'));
  await button(playback, 'Воспроизвести').press('Enter');
  assert.ok((await recordingRequest).url().includes('reviewRevision=1'));
  await playback.locator('[data-library-audio-status]').getByText('Воспроизводится запись.', { exact: true }).waitFor();
  await button(playback, 'Пауза').press('Space');
  assert.equal(await playback.locator('audio').evaluate(audio => audio.paused), true);
  await button(playback, 'Продолжить').press('Enter');
  await playback.locator('[data-library-audio-status]').getByText('Воспроизводится запись.', { exact: true }).waitFor();
  await button(first, 'Сравнить версии').press('Enter');
  assert.equal(await first.locator('audio').count(), 0);
  await button(first, 'Сравнить версии').press('Enter');
  await translationView(original).locator('summary').press('Enter');
  assert.equal(await translationBody(original).textContent(), translation.text);
  const askButton = original.locator('[data-action="library-question-open"]');
  assert.equal(await adapted.locator('[data-action="library-question-open"]').count(), 0);
  await askButton.press('Enter');
  await original.locator('[data-library-question-status]').getByText('Сначала выделите японский текст в оригинале.',
    { exact: true }).waitFor();
  await selectText(original, 'all');
  await askButton.click();
  const questionDialog = page.getByRole('dialog', { name: 'Вопрос по выделению', exact: true });
  const questionInput = questionDialog.getByLabel('Ваш вопрос', { exact: true });
  const submittedQuestion = 'Как это читается и что означает?';
  await questionInput.fill(submittedQuestion);
  await page.route(questionPath, route => route.abort('failed'), { times: 1 });
  await button(questionDialog, 'Задать вопрос').press('Enter');
  await questionDialog.locator('#library-question-error').getByText(/Вопрос сохранён в поле/u).waitFor();
  assert.equal(await questionInput.inputValue(), submittedQuestion);
  assert.equal(await questionInput.evaluate(node => node === document.activeElement), true);
  const outgoingQuestion = page.waitForRequest(request => request.url() === questionPath && request.method() === 'POST');
  await button(questionDialog, 'Задать вопрос').press('Enter');
  assert.deepEqual((await outgoingQuestion).postDataJSON(), { ...askPayload, start: 0, end: text.length, question: submittedQuestion });
  await questionDialog.locator('[data-library-question-answer="reading"]').getByText('がっこう', { exact: true }).waitFor();
  const linkedSource = questionDialog.getByRole('link', { name: 'Открыть фрагмент', exact: true });
  assert.match(await linkedSource.getAttribute('href'), /reviewRevision=1/u);
  await page.keyboard.press('Escape');
  await questionDialog.waitFor({ state: 'detached' });
  assert.equal(await askButton.evaluate(node => node === document.activeElement), true);
  await page.evaluate(() => document.getSelection().removeAllRanges());
  await selectionButton(original).press('Enter');
  await selectionStatus(original).getByText('Сначала выделите текст в оригинале.', { exact: true }).waitFor();
  assert.equal(await selectionButton(adapted).count(), 0);
  await selectText(adapted, 'all');
  await selectionButton(original).click();
  await selectionStatus(original).getByText('Выделите текст целиком внутри этого оригинала.', { exact: true }).waitFor();
  await selectText(original, 'ending');
  await selectionButton(original).click();
  await selectionStatus(original).getByText(/Для выделения нет проверенного пояснения/u).waitFor();
  assert.equal(await grammar(original).evaluate(panel => panel.open), false);
  await selectText(original, 'all');
  await selectionButton(original).click();
  assert.equal(await grammarHeading(original).evaluate(heading => heading === document.activeElement), true);
  await preparation(original).locator('summary').press('Enter');
  await preparation(original).getByText('Базовая сложность', { exact: true }).waitFor();
  await preparation(original).getByText('2 из 4', { exact: true }).waitFor();
  await preparation(original).getByText('11', { exact: true }).waitFor();
  const recommended = scope => preparation(scope).locator('[data-library-recommendation]');
  const recommendedAction = scope => recommended(scope).locator('[data-library-recommendation-action]');
  await recommended(original).locator('[data-library-recommendation-reason="unconfirmed-readings"]').waitFor();
  await recommendedAction(original).press('Enter');
  assert.equal(await original.locator('[data-library-vocabulary] summary').evaluate(node => document.activeElement === node), true);
  assert.equal(await preparation(adapted).count(), 0);
  assert.equal(await grammarCheck(original).getAttribute('data-status'), 'unchecked');
  assert.equal(await grammarCheck(adapted).count(), 0);
  const diagnostic = grammarCheck(original).locator('[data-grammar-check-link="diagnostic"]');
  assert.equal(await diagnostic.getAttribute('href'), '#/recovery/grammar?level=N5&topic=' + topicId);
  await button(preparation(original), 'К проверенным чтениям').press('Enter');
  assert.equal(await original.locator('[data-library-vocabulary] summary').evaluate(node => document.activeElement === node), true);
  await button(preparation(original), 'К грамматике').press('Enter');
  assert.equal(await grammar(original).locator('summary').evaluate(node => document.activeElement === node), true);
  await grammar(original).getByText(title, { exact: true }).waitFor();
  assert.equal(await grammar(adapted).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

  const exerciseLink = preparation(original).getByRole('link', { name: 'Проверить понимание', exact: true });
  assert.equal(await adapted.locator('[data-preparation-exercise]').count(), 0);
  await exerciseLink.press('Enter');
  const exercisePanel = page.locator('#library-exercise-list');
  const exerciseHeading = exercisePanel.getByRole('heading', { name: understanding.question, exact: true });
  await exerciseHeading.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'library-exercise-question-0');
  const exerciseHref = page.url();
  const request = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/library/exercises'));
  await exercisePanel.getByRole('radio', { name: 'Рядом с парком', exact: true }).check();
  await button(exercisePanel, 'Ответить').press('Enter');
  const exerciseAttempt = (await request).postDataJSON();
  await exercisePanel.getByText('Неверно', { exact: true }).waitFor();
  const cardLink = exercisePanel.getByRole('link', { name: 'К кандидатам в карточки', exact: true });
  await cardLink.press('Enter');
  const candidateRow = page.locator('[data-candidate-id]').filter({
    has: page.getByText(understanding.candidate.prompt, { exact: true }),
  });
  await candidateRow.waitFor();
  assert.equal(await candidateRow.count(), 1);
  await candidateRow.locator('.candidate-answer').filter({ hasText: understanding.candidate.answer }).waitFor();
  const candidateId = await candidateRow.getAttribute('data-candidate-id');
  const cards = async () => (await (await fetch(url + '/api/cards')).json()).cards;
  assert.equal((await cards()).some(card => card.prompt === understanding.candidate.prompt), false);
  const readingAttemptLink = candidateRow.getByRole('link', { name: 'Открыть разбор', exact: true });
  assert.ok((await readingAttemptLink.getAttribute('href')).includes('exerciseAttempt=' + exerciseAttempt.requestId));
  await readingAttemptLink.press('Enter');
  await exercisePanel.locator('.library-exercise-own-answer').getByText(exerciseAttempt.answer, { exact: false }).waitFor();
  await page.goto(exerciseHref);
  const followUpLink = exercisePanel.getByRole('link', { name: 'Проверить на новом примере', exact: true });
  const expectedFollowUpHref = await followUpLink.getAttribute('href');
  await page.reload();
  assert.equal(await followUpLink.getAttribute('href'), expectedFollowUpHref);
  await page.goto(materialHref);
  await preparation(first).locator('summary').press('Enter');
  await recommended(first).locator('[data-library-recommendation-reason="retry-in-new-context"]').waitFor();
  await recommendedAction(first).press('Enter');
  const followUpHref = page.url();
  assert.match(new URL(followUpHref).hash, new RegExp('exerciseAfter=' + exerciseAttempt.requestId, 'u'));
  const followUpHeading = exercisePanel.getByRole('heading', { name: understanding.recheck.question, exact: true });
  await followUpHeading.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'library-exercise-question-0');
  await exercisePanel.locator('[data-library-exercise-passage] [lang="ja"]')
    .getByText(understanding.recheck.text, { exact: true }).waitFor();
  assert.equal(await fragments.count(), 0);
  assert.equal(await exercisePanel.getByText(understanding.recheck.explanation, { exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await page.reload();
  await page.waitForFunction(() => document.activeElement?.id === 'library-exercise-question-0');
  await exercisePanel.getByRole('radio', { name: understanding.recheck.expected, exact: true }).check();
  await button(exercisePanel, 'Ответить').press('Enter');
  await exercisePanel.getByText('Верно', { exact: true }).waitFor();
  assert.equal(await button(exercisePanel, 'Пройти ещё раз').count(), 0);
  await page.reload();
  await exercisePanel.getByText(understanding.recheck.explanation, { exact: true }).waitFor();
  assert.equal(await exercisePanel.locator('[data-library-exercise-form]').count(), 0);
  const historyHref = url + '/#/library/reading-history';
  const historyApi = '**/api/library/reading-history?*';
  await page.route(historyApi, async route => {
    const requestUrl = new URL(route.request().url());
    requestUrl.searchParams.set('limit', '1');
    await route.fulfill({ response: await route.fetch({ url: requestUrl.toString() }) });
  });
  await page.goto(url + '/#/library');
  await page.getByRole('link', { name: 'История чтения', exact: true }).press('Enter');
  const history = page.locator('#reading-history-list');
  const stageCount = (kind, stage, status) => page.locator('[data-reading-history-breakdown="' + kind +
    '"] [data-reading-history-stage-summary="' + stage + '"] [data-reading-history-count="' + status + '"]');
  const followUpRow = history.locator('[data-reading-history-attempt][data-stage="follow-up"][data-status="correct"]');
  const errorRow = history.locator('[data-reading-history-attempt][data-stage="initial"][data-status="incorrect"]');
  await followUpRow.waitFor();
  assert.equal(await history.locator('[data-reading-history-attempt]').count(), 1);
  assert.equal(await page.locator('[data-reading-history-summary="correct"] dd').textContent(), '1');
  assert.equal(await page.locator('[data-reading-history-summary="incorrect"] dd').textContent(), '1');
  await stageCount('stages', 'initial', 'incorrect').getByText('Неверно 1', { exact: true }).waitFor();
  await stageCount('stages', 'follow-up', 'correct').getByText('Верно 1', { exact: true }).waitFor();
  await button(page, 'Ещё попытки').press('Enter');
  await errorRow.waitFor();
  assert.equal(await history.locator('[data-reading-history-attempt]').count(), 2);
  await page.unroute(historyApi);
  const outcome = page.getByLabel('Результат', { exact: true });
  const stageFilter = page.getByLabel('Вид задания', { exact: true });
  const material = page.getByLabel('Материал', { exact: true });
  await stageFilter.selectOption('follow-up');
  await followUpRow.waitFor();
  await material.selectOption(sourceId);
  await stageCount('material', 'follow-up', 'correct').getByText('Верно 1', { exact: true }).waitFor();
  assert.equal(await errorRow.count(), 0);
  await stageFilter.selectOption('initial');
  await errorRow.waitFor();
  assert.equal(await followUpRow.count(), 0);
  await outcome.selectOption('incorrect');
  await page.waitForFunction(() => document.querySelectorAll('#reading-history-list > li').length === 1);
  await page.reload();
  await errorRow.waitFor();
  assert.equal(await outcome.inputValue(), 'incorrect');
  assert.equal(await stageFilter.inputValue(), 'initial');
  assert.equal(await material.inputValue(), sourceId);
  assert.equal(await history.getByText(exerciseAttempt.answer, { exact: true }).count(), 0);
  await errorRow.getByRole('link', { name: 'Открыть результат', exact: true }).press('Enter');
  await exerciseHeading.waitFor();
  await exercisePanel.getByText('Неверно', { exact: true }).waitFor();
  await exercisePanel.locator('.library-exercise-own-answer').getByText(exerciseAttempt.answer, { exact: false }).waitFor();
  assert.equal(await exercisePanel.locator('[data-library-exercise-form]').count(), 0);
  const reviewedErrorHref = page.url();
  await page.goBack();
  await stageFilter.selectOption('');
  await page.waitForFunction(() => !window.location.hash.includes('stage='));
  await outcome.selectOption('correct');
  await followUpRow.getByRole('link', { name: 'Открыть результат', exact: true }).press('Enter');
  await exercisePanel.getByText('Верно', { exact: true }).waitFor();
  await exercisePanel.locator('[data-library-exercise-passage]').getByText(understanding.recheck.text, { exact: true }).waitFor();
  await exercisePanel.locator('.library-exercise-own-answer').getByText(understanding.recheck.expected, { exact: false }).waitFor();
  assert.equal(await fragments.count(), 0);
  assert.equal(await exercisePanel.locator('[data-library-exercise-form]').count(), 0);
  const backToText = exercisePanel.getByRole('link', { name: 'Открыть источник', exact: true });
  assert.match(await backToText.getAttribute('href'), /reviewRevision=1/u);
  await backToText.press('Enter');
  await first.locator('.library-grammar').waitFor();
  await page.goto(exerciseHref);
  await exerciseHeading.waitFor();
  assert.equal(await followUpLink.count(), 0);
  const mismatched = new URLSearchParams(new URL(exerciseHref).hash.split('?')[1]);
  mismatched.set('anchorPosition', JSON.stringify({ ...position, index: 6 }));
  mismatched.set('paragraph', '6');
  await page.goto(url + '/#/library/' + sourceId + '?' + mismatched);
  await page.getByText('Задание недоступно для этого фрагмента.', { exact: true }).waitFor();
  assert.equal(await exercisePanel.count(), 0);

  const catalogues = await Promise.all(recoveryTextFiles.map(async file =>
    JSON.parse((await readFile(join(build, 'knowledge', file), 'utf8')).replace(/^\uFEFF/u, '')).questions));
  const grammarQuestions = new Map(catalogues.flat().map(question => [question.id, question]));
  const recoveryPath = url + '/api/recovery';
  const targetParams = new URLSearchParams({ skill: 'grammar', topic: topicId, level: 'N5' });
  let probe = await fetch(recoveryPath + '?' + targetParams).then(response => response.json());
  const act = async (action, data = {}) => {
    const response = await fetch(recoveryPath, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId, skillId: 'grammar', requestId: randomUUID(), version: probe.version, attemptContext: probe.attemptContext,
        revision: probe.revision, action, ...data }) });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    probe = result;
  };
  const start = () => act('start', { level: 'N5', topicId });
  const answer = async correct => {
    const authored = grammarQuestions.get(probe.question.id);
    assert.equal(probe.question.topicId, topicId);
    assert.equal(probe.question.practice, false);
    const answer = correct ? authored.answers[0] :
      authored.options?.find(option => !authored.answers.includes(option)) ?? 'れんしゅうちゅう';
    await act('answer', { exerciseId: authored.id, answer });
    assert.equal(probe.feedback.status, correct ? 'correct' : 'incorrect');
  };
  const libraryCheck = async expected => {
    const fragment = (await readSource(sourceId)).fragments[0];
    const [check] = fragment.grammarChecks;
    assert.equal(check.status, expected);
    assert.equal(check.topicId, topicId);
    return check;
  };
  await start();
  assert.equal((await libraryCheck('unchecked')).resume, true);
  await page.goto(materialHref);
  await preparation(first).locator('summary').press('Enter');
  await recommended(first).locator('[data-library-recommendation-reason="resume"]').waitFor();
  assert.equal(await recommendedAction(first).getAttribute('href'), '#/recovery/grammar?level=N5&topic=' + topicId);
  await answer(false);
  assert.equal((await libraryCheck('needs-review')).resume, true);
  await act('advance');
  await answer(true);
  await libraryCheck('partial');
  await act('advance');
  assert.equal(probe.step, 'complete');
  await start();
  await answer(true);
  await libraryCheck('confirmed');
  await act('advance');
  await act('skip', { exerciseId: probe.question.id });
  await act('advance');

  await page.reload();
  await preparation(first).locator('summary').press('Enter');
  await grammarCheck(first).waitFor();
  assert.equal(await grammarCheck(first).getAttribute('data-status'), 'confirmed');
  assert.equal(await grammarCheck(first).locator('[data-grammar-check-link="diagnostic"]').count(), 0);
  while ((await readSource(sourceId)).fragments[0].grammarChecks[0].remaining > 0) {
    await start();
    do {
      await answer(false);
      assert.equal((await libraryCheck('needs-review')).resume, true);
      await act('advance');
    } while (probe.step === 'question');
  }
  const exhausted = await libraryCheck('needs-review');
  assert.equal(exhausted.remaining, 0);
  assert.equal(exhausted.resume, undefined);
  await page.reload();
  await preparation(first).locator('summary').press('Enter');
  await grammarCheck(first).getByText('Свежих заданий для проверки темы пока нет.', { exact: true }).waitFor();
  assert.equal(await grammarCheck(first).locator('[data-grammar-check-link="diagnostic"]').count(), 0);
  await recommended(first).locator('[data-library-recommendation-reason="needs-review"]').waitFor();
  assert.equal(await recommendedAction(first).getAttribute('href'),
    await grammarCheck(first).locator('[data-grammar-check-link="practice"]').getAttribute('href'));
  const secondProfile = join(workspace, 'second-profile');
  await mkdir(secondProfile);
  {
    using knowledge = new DatabaseSync(join(profile, 'knowledge.sqlite'), { readOnly: true });
    await backup(knowledge, join(secondProfile, 'knowledge.sqlite'));
  }
  const secondServer = await launch(build, secondProfile);
  try {
    const isolated = await fetch(secondServer.url + '/api/library?' + new URLSearchParams({ sourceId })).then(response => response.json());
    assert.notEqual(isolated.profileId, profileId);
    assert.equal(isolated.fragments[0].grammarChecks[0].status, 'unchecked');
  } finally {
    await secondServer.stop();
  }

  await button(page, 'Сохранить для чтения без сети').click();
  await page.getByText('Копия сохранена для чтения без сети.', { exact: true }).waitFor();
  const copy = () => page.evaluate(async ({ profileId, sourceId }) =>
    (await import('/offline-store.js')).loadOfflineDocument(profileId, sourceId), { profileId, sourceId });
  let saved = await copy();
  assert.match(saved.version, /^[a-f0-9]{64}\.[a-f0-9]{64}\.r[a-f0-9]{64}\.g[a-f0-9]{64}\.t[a-f0-9]{64}$/u);
  assert.deepEqual(saved.fragments[0].grammar[0].readingGuide, readingGuide);
  assert.deepEqual(saved.fragments[0].grammar[0].selectionRange, selectionRange);
  assert.equal(saved.fragments[0].grammarChecks, undefined);
  assert.equal(saved.fragments[0].preparationExercises, undefined);
  await browser.setOffline(true);
  const offlineHref = url + '/#/library/offline/' + sourceId;
  await page.goto(offlineHref);
  await page.reload();
  const offlineFirst = page.locator('#offline-library-fragments [data-library-fragment]').first();
  assert.equal(await offlineFirst.locator('[data-library-audio]').count(), 0);
  assert.equal(await offlineFirst.locator('[data-action="library-question-open"]').count(), 0);
  await translationView(offlineFirst).locator('summary').press('Enter');
  assert.equal(await translationBody(offlineFirst).textContent(), translation.text);
  await selectionButton(offlineFirst).waitFor();
  await selectText(offlineFirst, 'all');
  await selectionButton(offlineFirst).press('Enter');
  await grammarHeading(offlineFirst).waitFor();
  assert.equal(await grammarHeading(offlineFirst).evaluate(heading => heading === document.activeElement), true);
  await preparation(offlineFirst).locator('summary').press('Enter');
  await preparation(offlineFirst).getByText('Базовая сложность', { exact: true }).waitFor();
  await preparation(offlineFirst).getByText('Проверка грамматических тем доступна при подключении к серверу.', { exact: true }).waitFor();
  await recommended(offlineFirst).locator('[data-library-recommendation-reason="readings-available"]').waitFor();
  assert.equal(await grammarCheck(offlineFirst).count(), 0);
  await button(preparation(offlineFirst), 'К грамматике').press('Enter');
  await grammar(offlineFirst).getByText(title, { exact: true }).waitFor();
  assert.equal(await grammar(offlineFirst).getByRole('link').count(), 0);
  assert.equal(await offlineFirst.locator('[data-preparation-exercise]').count(), 0);

  const correction = { ...translation, expectedRevision: 1, requestId: randomUUID(),
    text: 'Эта школа находится недалеко от станции.\nПриходят утром.' };
  assert.equal(store.publishTranslation(correction).revision, 2);
  await browser.setOffline(false);
  await page.getByText(/Редакция перевода изменилась/u).waitFor();
  assert.equal(await translationView(offlineFirst).count(), 0);
  const withoutOldTranslation = await copy();
  assert.equal(withoutOldTranslation.version, saved.version.split('.').slice(0, -1).join('.'));
  assert.deepEqual(withoutOldTranslation.fragments[0].grammar, saved.fragments[0].grammar);
  assert.deepEqual(withoutOldTranslation.fragments[0].readings, saved.fragments[0].readings);
  assert.deepEqual(withoutOldTranslation.fragments[0].adaptation, saved.fragments[0].adaptation);
  await page.goto(materialHref);
  await translationView(first).locator('summary').press('Enter');
  assert.equal(await translationBody(first).textContent(), correction.text);
  await button(page, 'Сохранить для чтения без сети').click();
  await page.getByText('Копия сохранена для чтения без сети.', { exact: true }).waitFor();
  saved = await copy();
  assert.equal(saved.fragments[0].translation.revision, 2);

  await server.stop();
  server = null;
  notes[0].title = 'Новая редакция пояснения';
  await writeNotes(manifest, registry);
  server = await launch(build, profile, new URL(url).port);
  await browser.setOffline(false);
  await page.goto(offlineHref);
  await page.getByText(/Пояснения грамматики изменились/u).waitFor();
  assert.equal(await grammar(offlineFirst).count(), 0);
  assert.equal(await selectionButton(offlineFirst).count(), 0);
  await preparation(offlineFirst).locator('summary').press('Enter');
  await preparation(offlineFirst).getByText('2 из 6', { exact: true }).waitFor();
  assert.equal(await preparation(offlineFirst).getByText('Базовая сложность', { exact: true }).count(), 0);
  const updated = await copy();
  assert.equal(updated.version, saved.version.split('.').filter(part => !part.startsWith('g')).join('.'));
  assert.deepEqual(updated.fragments[0].readings, saved.fragments[0].readings);
  assert.deepEqual(updated.fragments[0].adaptation, saved.fragments[0].adaptation);
  assert.deepEqual(updated.fragments[0].translation, saved.fragments[0].translation);
  await page.goto(materialHref);
  await grammar(first).locator('summary').press('Enter');
  await grammar(first).getByText(notes[0].title, { exact: true }).waitFor();
  await button(page, 'Сохранить для чтения без сети').click();
  await page.getByText('Копия сохранена для чтения без сети.', { exact: true }).waitFor();
  assert.ok((await copy()).fragments[0].grammar);
  await page.goto(url + '/#/cards/candidates');
  await candidateRow.waitFor();
  await button(candidateRow, 'Добавить в повторение').press('Enter');
  await candidateRow.waitFor({ state: 'detached' });
  const cardId = candidateId.replace(/^candidate-/u, 'approved-');
  assert.equal((await cards()).filter(card => card.id === cardId).length, 1);
  const { attemptContext: libraryContext } = await fetch(url + '/api/library/exercises?' + new URLSearchParams({ sourceId }))
    .then(response => response.json());
  assert.match(libraryContext, /^[a-f0-9]{64}$/u);
  assert.equal(store.quarantine(sourceId).status, 'quarantined');
  assert.equal((await ask(readingQuestion)).status, 404);
  assert.equal((await cards()).filter(card => card.id === cardId).length, 1);
  assert.equal((await fetch(url + '/api/library?' + new URLSearchParams({ sourceId }))).status, 404);
  assert.deepEqual((await searchResults({})).items, []);
  const denied = await fetch(url + '/api/library/exercises', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...exerciseAttempt, attemptContext: libraryContext }) });
  assert.equal(denied.status, 404);
  const revokedFilter = new URLSearchParams({ sourceId, status: 'incorrect', stage: 'initial' });
  await page.goto(historyHref + '?' + revokedFilter);
  await page.waitForFunction(() => !window.location.hash.includes('sourceId='));
  await errorRow.waitFor();
  assert.equal(await outcome.inputValue(), 'incorrect');
  assert.equal(await stageFilter.inputValue(), 'initial');
  assert.equal(await material.inputValue(), '');
  await stageCount('unavailable', 'initial', 'incorrect').getByText('Неверно 1', { exact: true }).waitFor();
  assert.equal(await material.getByText('Материал.docx', { exact: true }).count(), 0);
  await page.goto(historyHref);
  await history.locator('[data-reading-history-attempt][data-available="false"]').first().waitFor();
  assert.equal(await history.locator('[data-reading-history-attempt][data-available="false"]').count(), 2);
  assert.equal(await history.getByRole('link').count(), 0);
  assert.equal(await history.getByText(understanding.question, { exact: true }).count(), 0);
  await page.goto(reviewedErrorHref);
  await page.getByText('Источник сейчас недоступен для чтения.', { exact: true }).waitFor();
  await page.goto(followUpHref);
  await page.getByText('Источник сейчас недоступен для чтения.', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-library-exercise-passage]').count(), 0);
  await page.goto(offlineHref);
  await page.waitForFunction(async ({ profileId, sourceId }) =>
    !(await (await import('/offline-store.js')).loadOfflineDocument(profileId, sourceId)), { profileId, sourceId });
  assert.equal(await grammar(page).count(), 0);
  await page.goto(exactHref);
  await page.getByText('Источник сейчас недоступен для чтения.', { exact: true }).waitFor();
  assert.equal(await grammar(page).count(), 0);
  assert.deepEqual(errors, []);
  console.log('Библиотека: грамматика, чтение, кандидаты из ошибки, офлайн и отзыв.');
} finally {
  store?.close();
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
