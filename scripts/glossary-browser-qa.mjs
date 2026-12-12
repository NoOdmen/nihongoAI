import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadCourse } from '../lib/course.mjs';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { openProgress } from '../lib/progress.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-glossary-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const sourceName = 'Чтение для проверки.txt';
const literal = '<b data-glossary-fixture="literal">берег озера</b>';
const errors = [];
let server, browser;

async function seedProfile() {
  await mkdir(profile);
  const progress = openProgress(join(profile, 'progress.sqlite'), loadCourse(join(root, 'public/course.json')));
  try {
    assert.equal(progress.activateAnki({ sourceSha256: 'a'.repeat(64), adapterVersion: 1, cards: [
      { cardId: '51', noteId: '52', deckId: '53', guid: 'synthetic-word', reason: null, prompt: '湖畔', answer: literal },
    ] }).activatedCards, 1);
  } finally {
    progress.close();
  }
  const store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
  try {
    const bytes = Buffer.from('明日は湖畔へ行きます。\n\n昨日、友達に会いました。');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const { sourceId } = store.stage({ displayName: sourceName, format: 'txt', sha256, bytes });
    assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
    const { reviewToken } = store.inspect(sourceId);
    assert.equal(store.review({ sourceId, reviewToken, evidence: 'Авторская фикстура.' }).status, 'reviewed');
  } finally {
    store.close();
  }
}

async function selectText(locator, text) {
  return locator.evaluate((element, query) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const offset = node.textContent.indexOf(query);
      if (offset < 0) continue;
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + query.length);
      document.getSelection().removeAllRanges();
      document.getSelection().addRange(range);
      return true;
    }
    return false;
  }, text);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { cwd: root, stdio: 'inherit' });
  await seedProfile();
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
  page.on('pageerror', error => errors.push(error.message));
  const button = (parent, name) => parent.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog', { name: 'Словарь' });
  const field = dialog.getByLabel('Слово, форма или кандзи');
  const entries = dialog.locator('.glossary-entry');
  const signs = dialog.locator('[data-glossary-kanji-character]');
  const kanji = character => dialog.locator(`[data-glossary-kanji-character="${character}"]`);
  const comparison = id => dialog.locator(`[data-glossary-relation="${id}"]`);
  const related = term => dialog.locator(`[data-glossary-relation-target="${term}"]`);
  const glossaryResponse = q => page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/glossary' && url.searchParams.get('q') === q;
  });
  const pronunciationRequests = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/audio/glossary-')) pronunciationRequests.push(path);
  });

  await page.goto(server.url + '/#/lesson/introductions');
  const reading = page.locator('.reading');
  const lessonButton = button(reading, 'Словарь');
  const utterance = reading.locator('.utterance-ja').filter({ hasText: '大学生' }).first();
  assert.equal(await selectText(utterance, '大学生'), true);
  const [selected] = await Promise.all([glossaryResponse('大学生'), lessonButton.click()]);
  assert.equal(selected.status(), 200);
  await dialog.getByText('だいがくせい', { exact: true }).waitFor();
  await entries.first().getByText(/Сверено по примеру курса/u).waitFor();
  assert.ok((await entries.first().getByRole('link').getAttribute('href')).includes('introductions'));
  assert.deepEqual(pronunciationRequests, []);
  await entries.getByText('Синтез VOICEVOX Nemo', { exact: true }).waitFor();
  await button(entries, 'Прослушать слово').press('Enter');
  await page.waitForFunction(() => document.querySelector('#glossary-dialog audio')?.currentTime > 0.02);
  assert.deepEqual([...new Set(pronunciationRequests)], ['/audio/glossary-daigakusei.mp3']);
  await button(entries, 'Остановить').press('Enter');
  await dialog.locator('audio').waitFor({ state: 'detached' });
  await field.fill('あめ');
  const [ame] = await Promise.all([glossaryResponse('あめ'), field.press('Enter')]);
  assert.equal(ame.status(), 200);
  const rain = entries.filter({ has: page.getByRole('heading', { name: /雨/u }) });
  const candy = entries.filter({ has: page.getByRole('heading', { name: /飴/u }) });
  await rain.getByRole('img', { name: 'Падение после 1-й моры. あ выше, め ниже.' }).waitFor();
  await candy.getByRole('img', { name: 'Ровный тип. あ ниже, め выше.' }).waitFor();
  await rain.getByRole('link', { name: 'UniDic CWJ 2025.12', exact: true }).waitFor();
  await rain.getByRole('link', { name: /Fukujinzuke.*CC BY 4\.0/u }).waitFor();
  await button(rain, 'Прослушать слово').press('Enter');
  await page.waitForFunction(() => document.querySelector('#glossary-dialog audio[src$="ame-rain.wav"]')?.currentTime > 0.02);
  await field.fill('はし');
  const [hashi] = await Promise.all([glossaryResponse('はし'), field.press('Enter')]);
  assert.equal(hashi.status(), 200);
  const bridge = entries.filter({ has: page.getByRole('heading', { name: /橋/u }) });
  const edge = entries.filter({ has: page.getByRole('heading', { name: /端/u }) });
  await bridge.getByRole('img', { name: 'Падение после последней моры. は ниже, し выше.' }).waitFor();
  await edge.getByRole('img', { name: 'Ровный тип. は ниже, し выше.' }).waitFor();
  assert.equal(await dialog.locator('audio').count(), 0);
  assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await lessonButton.evaluate(element => document.activeElement === element), true);

  const exportedHistory = async () => (await fetch(server.url + '/api/progress/export')).json();
  const beforeDraft = await exportedHistory();
  assert.equal(await selectText(utterance, '大学生'), true);
  await lessonButton.click();
  await entries.first().getByRole('button', { name: 'В карточку', exact: true }).click();
  await page.locator('#card-editor-form').waitFor();
  assert.equal(await page.locator('#card-editor-prompt').inputValue(), '大学生');
  assert.match(await page.locator('#card-editor-answer').inputValue(), /だいがくせい[\s\S]*大学生/u);
  assert.equal(await page.locator('#card-editor-lesson').inputValue(), 'introductions');
  assert.match(await page.locator('#card-editor-source').inputValue(), /Знакомство.*реплика/u);
  assert.deepEqual((await exportedHistory()).memory, beforeDraft.memory);
  await page.goto(server.url + '/#/lesson/introductions');
  await lessonButton.waitFor();

  await page.evaluate(() => document.getSelection().removeAllRanges());
  await lessonButton.click();
  await field.fill('合成未登録語');
  const [unlisted] = await Promise.all([glossaryResponse('合成未登録語'), button(dialog, 'Найти').click()]);
  assert.deepEqual((await unlisted.json()).entries, []);
  await dialog.getByText(/не найден|не наш[её]л|нет записей/ui).waitFor();
  await field.fill('会いましょう');
  const [form] = await Promise.all([glossaryResponse('会いましょう'), field.press('Enter')]);
  assert.equal(form.status(), 200);
  await entries.getByText(/предлагает встретиться/u).waitFor();
  assert.ok((await entries.first().getByRole('link').getAttribute('href')).includes('meeting-plans'));
  await field.fill('時');
  await field.press('Enter');
  await kanji('時').getByText('じ', { exact: true }).waitFor();
  await kanji('時').getByText('なんじ', { exact: true }).waitFor();
  assert.equal(await kanji('時').locator('[data-glossary-kanji-example]').count(), 1);
  await field.fill('四時');
  await field.press('Enter');
  await kanji('四').getByText('よ', { exact: true }).waitFor();
  await kanji('四').getByText('よじ', { exact: true }).waitFor();
  assert.equal(await kanji('時').count(), 0);
  await field.fill('図書館');
  await field.press('Enter');
  await kanji('館').getByText('かん', { exact: true }).waitFor();
  assert.deepEqual(await signs.locator('h4').allTextContents(), ['図', '書', '館']);
  await entries.getByText('Библиотека', { exact: true }).waitFor();
  assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true);
  const authoredLesson = kanji('館').getByRole('link', { name: 'Время и место встречи', exact: true });
  assert.equal(await authoredLesson.getAttribute('href'), '#/lesson/meeting-plans');
  await authoredLesson.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  await button(page.locator('#lesson-route'), 'Начать урок').waitFor();
  assert.deepEqual(await exportedHistory(), beforeDraft);

  await page.getByRole('navigation').getByRole('link', { name: 'Библиотека', exact: true }).click();
  await page.getByRole('link', { name: sourceName, exact: true }).click();
  const fragment = page.locator('[data-library-fragment]').first();
  assert.equal(await selectText(fragment.locator('.library-fragment-text'), '湖畔'), true);
  const [anki] = await Promise.all([glossaryResponse('湖畔'), button(fragment, 'Словарь').click()]);
  assert.equal(anki.status(), 200);
  await entries.getByText(literal, { exact: true }).waitFor();
  await entries.getByText(/Из Anki · Совпадение текста личной карточки/u).waitFor();
  assert.equal(await entries.locator('[data-glossary-audio]').count(), 0);
  assert.equal(await entries.locator('[data-glossary-fixture]').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await page.keyboard.press('Escape');
  const pastFragment = page.locator('[data-library-fragment]').nth(1);
  assert.equal(await selectText(pastFragment.locator('.library-fragment-text'), '会いました'), true);
  const [past] = await Promise.all([glossaryResponse('会いました'), button(pastFragment, 'Словарь').press('Enter')]);
  assert.equal(past.status(), 200);
  await entries.getByRole('heading', { name: /会う/ }).waitFor();
  await entries.getByText(/会いました.*あいました/u).waitFor();
  await entries.getByText(/прошедш/iu).first().waitFor();
  const wordSource = entries.locator('.glossary-source').filter({ hasText: 'Источник словарного слова' });
  const ruleSource = entries.locator('.glossary-source').filter({ hasText: 'Правило образования' });
  await wordSource.waitFor();
  await ruleSource.waitFor();
  assert.match(await ruleSource.innerText(), /Форма построена по проверенному правилу/u);
  assert.ok((await wordSource.getByRole('link').getAttribute('href')).includes('meeting-plans'));
  assert.equal(new URL(await ruleSource.getByRole('link').getAttribute('href')).hostname, 'www.coelang.tufs.ac.jp');
  const badAudio = '**/audio/glossary-aimashita.mp3';
  await page.route(badAudio, route => route.abort());
  await button(entries, 'Прослушать форму').press('Enter');
  await entries.getByText('Не удалось воспроизвести запись. Попробуйте ещё раз.').waitFor();
  await page.unroute(badAudio);
  await button(entries, 'Прослушать форму').press('Enter');
  await page.waitForFunction(() => document.querySelector('#glossary-dialog audio')?.currentTime > 0.02);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#glossary-dialog audio').count(), 0);
  assert.equal(await button(pastFragment, 'Словарь').evaluate(element => document.activeElement === element), true);

  await page.goto(server.url + '/#/lesson/meeting-plans');
  const guided = page.locator('#lesson-route');
  await button(guided, 'Начать урок').click();
  await button(guided, 'Словарь').press('Enter');
  await field.fill('会いました');
  await field.press('Enter');
  await button(entries.first(), 'В карточку').press('Enter');
  const morphologyDraft = page.locator('#card-editor-form');
  await morphologyDraft.waitFor();
  assert.equal(await morphologyDraft.locator('#card-editor-prompt').inputValue(), '会いました');
  assert.match(await morphologyDraft.locator('#card-editor-answer').inputValue(), /^あいました[\s\S]*会いますか/u);
  assert.match(await morphologyDraft.locator('#card-editor-source').inputValue(), /^Пример к слову · /u);
  await button(morphologyDraft, 'Отмена').press('Enter');
  await morphologyDraft.waitFor({ state: 'hidden' });

  const sceneChecks = [
    { path: '/#/lesson/cafe-order?conversation=1', word: 'いらっしゃいませ', meaning: /Добро пожаловать/u, draft: '冷たい紅茶を' },
    { path: '/#/lesson/meeting-plans?conversation=meeting', word: '東口', meaning: 'ひがしぐち', draft: '東口で会いましょう' },
  ];
  for (const scene of sceneChecks) {
    await page.goto(server.url + scene.path);
    const conversation = page.locator('#sensei-conversation');
    await button(conversation, 'Начать разговор').click();
    const draft = conversation.getByLabel('Ваш ответ на японском');
    await draft.fill(scene.draft);
    await button(conversation, 'Дай подумать').press('Enter');
    const pause = conversation.getByRole('heading', { name: 'Пауза', exact: true });
    await pause.waitFor();
    const beforeGlossary = await exportedHistory();
    const glossary = button(conversation, 'Словарь');
    const line = conversation.locator('.sensei-cafe-line .utterance-ja').filter({ hasText: scene.word }).first();
    assert.equal(await selectText(line, scene.word), true);
    const [lookup] = await Promise.all([glossaryResponse(scene.word), glossary.click()]);
    assert.equal(lookup.status(), 200);
    assert.equal(await field.inputValue(), scene.word);
    await entries.getByText(scene.meaning, { exact: typeof scene.meaning === 'string' }).first().waitFor();
    await entries.first().getByText(/Сверено по примеру курса/u).waitFor();
    if (scene.word === '東口') {
      const { entries: found } = await lookup.json();
      const entry = found.find(item => item.term === scene.word);
      assert.equal(entry.reading, 'ひがしぐち');
      assert.deepEqual(entry.accent.drops, [0]);
      assert.equal(entry.source.position, '/steps/0/line/ja');
      assert.equal(entry.source.example.ja, await line.innerText());
      assert.equal(entry.source.example.audio.url, '/audio/sensei-meeting-place.mp3');
      await entries.getByText('/steps/0/line/ja', { exact: true }).waitFor();
      await entries.getByRole('img', { name: /Ровный тип. ひ ниже/u }).waitFor();
      await button(entries, 'Прослушать слово').press('Enter');
      await dialog.locator('audio[src="/audio/glossary-higashiguchi.mp3"]').waitFor({ state: 'attached' });
      await button(entries, 'Прослушать реплику').press('Enter');
      await dialog.locator('audio[src="/audio/sensei-meeting-place.mp3"]').waitFor({ state: 'attached' });
      assert.equal(await dialog.locator('audio').count(), 1);
      await field.fill('駅');
      await field.press('Enter');
      await kanji('駅').getByText('えき', { exact: true }).first().waitFor();
      await field.fill('会いましょう');
      const [manual] = await Promise.all([glossaryResponse('会いましょう'), field.press('Enter')]);
      assert.equal(manual.status(), 200);
      await entries.getByText(/предлагает встретиться/u).waitFor();
      assert.equal(await signs.count(), 0);
      await dialog.locator('audio').waitFor({ state: 'detached' });
      await comparison('meeting-and-arrangement').getByText(/означает место такой встречи/u).waitFor();
      const [arrangement] = await Promise.all([glossaryResponse('待ち合わせ'), related('待ち合わせ').press('Enter')]);
      assert.equal(arrangement.status(), 200);
      assert.equal(await field.inputValue(), '待ち合わせ');
      const wordHeading = entries.getByRole('heading', { name: /待ち合わせ/u }).first();
      await wordHeading.waitFor();
      await page.waitForFunction(() => document.activeElement?.matches('#glossary-results h3'));
      assert.equal(await wordHeading.evaluate(element => element === document.activeElement), true);
      assert.equal(await page.evaluate(() => location.hash), scene.path.slice(1));
      await related('会う').press('Enter');
      await entries.getByRole('heading', { name: /会う/u }).waitFor();
      await button(dialog, 'Закрыть').press('Enter');
    } else await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await glossary.evaluate(element => element === document.activeElement), true);
    assert.equal(await pause.isVisible(), true);
    await button(conversation, 'Ответить текстом').press('Enter');
    assert.equal(await draft.inputValue(), scene.draft);
    assert.equal(await draft.evaluate(element => element === document.activeElement), true);
    assert.deepEqual(await exportedHistory(), beforeGlossary);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

    if (scene.word === '東口') {
      assert.equal(await selectText(line, scene.word), true);
      await glossary.click();
      await button(entries.first(), 'В карточку').press('Enter');
      const cardDraft = page.locator('#card-editor-form');
      await cardDraft.waitFor();
      assert.equal(await cardDraft.locator('#card-editor-prompt').inputValue(), '東口');
      const cardAnswer = await cardDraft.locator('#card-editor-answer').inputValue();
      assert.match(cardAnswer, /^ひがしぐち\n/u);
      assert.match(cardAnswer, /待ち合わせ場所は、駅の前と東口のどちらがいいですか。/u);
      assert.equal(await cardDraft.locator('#card-editor-lesson').inputValue(), 'meeting-plans');
      assert.match(await cardDraft.locator('#card-editor-source').inputValue(), /Сцена.*\/steps\/0\/line\/ja/u);
      await button(cardDraft, 'Отмена').press('Enter');
      await cardDraft.waitFor({ state: 'hidden' });
      assert.deepEqual(await exportedHistory(), beforeGlossary);
    }
  }

  const blockId = 'practice-n4-reschedule';
  const practiceApi = server.url + '/api/recovery-practice';
  const { profileId, block, attemptContext, attemptRevision } = await (await fetch(practiceApi + '?block=' + blockId)).json();
  const submission = await fetch(practiceApi, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profileId, blockId, version: block.version, exerciseId: block.exercise.id,
      requestId: randomUUID(), answer: 'Экскурсия отменена', attemptContext, attemptRevision }),
  });
  assert.equal(submission.status, 200);
  assert.equal((await submission.json()).feedback.status, 'correct');
  const beforeRecoveryGlossary = (await exportedHistory()).recoveryPractice;
  const practiceHref = '#/recovery-practice/' + blockId;
  await page.goto(server.url + '/' + practiceHref);
  const practice = page.locator('#recovery-practice-workspace');
  await practice.getByText('Верно', { exact: true }).waitFor();

  await page.goto(server.url + '/#/lesson/introductions');
  await lessonButton.press('Enter');
  await field.fill('えんきします');
  const [sentenceForm] = await Promise.all([glossaryResponse('えんきします'), field.press('Enter')]);
  assert.equal(sentenceForm.status(), 200);
  await entries.getByText(/Найденная форма 延期します/u).waitFor();
  await entries.locator('[lang="ja"].glossary-definition-ja').filter({ hasText: /予定/u }).waitFor();
  await entries.getByText('/blocks/13/example/ja', { exact: true }).waitFor();
  await comparison('reschedule-or-cancel').getByText(/перенести событие.*отменить/u).waitFor();
  const [cancel] = await Promise.all([glossaryResponse('中止する'), related('中止する').press('Enter')]);
  assert.equal(cancel.status(), 200);
  await entries.getByText('強風のため、今日の練習を中止します。', { exact: true }).waitFor();
  assert.match(await entries.locator('.glossary-source').textContent(), /Словарь NihongoAI[\s\S]*\/articles\/0/u);
  assert.equal(await entries.getByRole('link').count(), 0);
  assert.equal(await field.inputValue(), '中止する');
  await related('延期する').press('Enter');
  const exampleLink = entries.getByRole('link', { name: 'Перенос и отмена события', exact: true });
  assert.equal(await exampleLink.getAttribute('href'), practiceHref + '?view=example');
  await exampleLink.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  const sentence = practice.locator('#recovery-practice-example');
  await sentence.waitFor();
  assert.equal(await sentence.textContent(), block.example.ja);
  assert.equal(await sentence.evaluate(element => element === document.activeElement), true);
  assert.equal(await practice.getByText('Верно', { exact: true }).count(), 0);

  const inlineWord = button(practice, 'Словарь · 延期します');
  const [inline] = await Promise.all([glossaryResponse('延期します'), inlineWord.press('Enter')]);
  assert.equal(inline.status(), 200);
  assert.equal(await field.inputValue(), '延期します');
  await exampleLink.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await inlineWord.evaluate(element => element === document.activeElement), true);
  assert.equal(await selectText(sentence, '延期します'), true);
  await Promise.all([glossaryResponse('延期します'), button(practice, 'Словарь').click()]);
  await button(entries, 'В карточку').press('Enter');
  const exampleDraft = page.locator('#card-editor-form');
  await exampleDraft.waitFor();
  assert.equal(await exampleDraft.locator('#card-editor-prompt').inputValue(), '延期します');
  assert.ok((await exampleDraft.locator('#card-editor-answer').inputValue()).includes(block.example.ja));
  assert.match(await exampleDraft.locator('#card-editor-source').inputValue(), /\/blocks\/13\/example\/ja/u);
  await button(exampleDraft, 'Отмена').press('Enter');
  await exampleDraft.waitFor({ state: 'hidden' });
  assert.deepEqual((await exportedHistory()).recoveryPractice, beforeRecoveryGlossary);
  await page.goto(server.url + '/' + practiceHref);
  await practice.getByText('Верно', { exact: true }).waitFor();

  assert.deepEqual(errors, []);
  const history = await (await fetch(server.url + '/api/progress/export')).json();
  assert.deepEqual(history.attempts, []);
  assert.deepEqual(history.memory.reviews, []);
  console.log('Словарь на 320 px: кандзи, связанные статьи, Anki, Sensei, переходы к источникам и сохранность прогресса.');
} finally {
  if (browser) await browser.close();
  if (server) await server.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
