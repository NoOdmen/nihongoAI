import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';
import { practiceTopics } from '../public/practice-topics.js';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const shared = process.argv[2] === '--shared-release';
if (shared && !process.argv[3]) throw Error('Укажите путь к общей сборке');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-lesson-sound-browser-'));
const build = shared ? resolve(process.argv[3]) : join(workspace, 'release');
const profile = join(workspace, 'profile');
const lessonId = 'meeting-plans';
const lessonUrl = `/#/lesson/${lessonId}`;
const errors = [];
let server, browser;

const lesson = page => page.locator('#lesson-route');
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const button = (page, name) => lesson(page).getByRole('button', { name, exact: true });
const cards = page => lesson(page).locator('.lesson-route-card');

async function observePlayback(page) {
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.addInitScript(() => {
    const observed = window.lessonSoundQA = { playback: [], pointer: null };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      const call = { kind: 'media', url: this.currentSrc || this.src };
      observed.playback.push(call);
      const result = play.apply(this, args);
      result.then(() => { call.duration = this.duration; }, error => { call.error = error.message; });
      return result;
    };
    if (window.speechSynthesis) {
      const speak = window.speechSynthesis.speak.bind(window.speechSynthesis);
      window.speechSynthesis.speak = utterance => {
        observed.playback.push({ kind: 'speech' });
        return speak(utterance);
      };
    }
    window.addEventListener('pointerdown', event => {
      observed.pointer = { type: event.pointerType, trusted: event.isTrusted };
    }, { capture: true });
  });
}

async function api(path) {
  const response = await fetch(`${server.url}/api/${path}`);
  assert.equal(response.status, 200, path);
  return response.json();
}

async function savedProgress(expectedStep) {
  const [route, history] = await Promise.all([api(`lesson-route?lesson=${lessonId}`), api('progress/export')]);
  assert.equal(route.step, expectedStep);
  assert.ok(Number.isInteger(route.revision));
  assert.ok(Number.isInteger(route.stateRevision));
  return { route, history };
}

async function assertTitle(card, expected) {
  const title = card.locator('h3[lang="ja"]');
  await title.waitFor();
  assert.equal(await title.evaluate(element => {
    const copy = element.cloneNode(true);
    for (const decoration of copy.querySelectorAll('rt, rp, .lesson-sound-control, .lesson-sound-popup')) {
      decoration.remove();
    }
    return copy.textContent.trim();
  }), expected);
}

async function assertPlayCount(page, count) {
  assert.equal(await page.evaluate(() => window.lessonSoundQA.playback.length), count);
}

async function assertLocalMp3(page, control, name, touch = false) {
  assert.equal(await control.getAttribute('aria-label'), name);
  const index = await page.evaluate(() => window.lessonSoundQA.playback.length);
  if (touch) await control.tap();
  else await control.click();
  await page.waitForFunction(index => {
    const call = window.lessonSoundQA.playback[index];
    return call && (call.kind !== 'media' || call.error || call.duration !== undefined);
  }, index);
  const call = await page.evaluate(index => window.lessonSoundQA.playback[index], index);
  assert.equal(call.kind, 'media', name);
  assert.equal(call.error, undefined, name);
  assert.ok(Number.isFinite(call.duration) && call.duration > 0, name);
  await assertPlayCount(page, index + 1);

  const clip = new URL(call.url);
  assert.equal(clip.origin, server.url);
  assert.match(clip.pathname, /^\/audio\/[a-z\d-]+\.mp3$/u);
  const response = await page.request.get(clip.href);
  assert.equal(response.status(), 200);
  assert.match(response.headers()['content-type'], /^audio\/mpeg\b/u);
  const bytes = await response.body();
  const hasId3 = bytes.subarray(0, 3).toString('ascii') === 'ID3';
  const hasFrame = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
  assert.ok(bytes.length > 100 && (hasId3 || hasFrame), clip.pathname);
  return clip.pathname;
}

function fourOClock(page) {
  const card = cards(page).filter({ has: page.getByText('Уже четыре часа.', { exact: true }) });
  const token = card.locator('.utterance-ja [data-lesson-token]').filter({
    has: page.locator('[data-lesson-display-reading="よじ"]'),
  });
  const trigger = token.locator('[data-lesson-reading-trigger]');
  const popup = token.locator('.lesson-sound-popup');
  return { card, trigger, popup };
}

async function contextualReading({ trigger, popup }, activate) {
  await trigger.waitFor();
  assert.match(await trigger.textContent(), /^四時/u);
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(await popup.isVisible(), false);
  await activate(trigger);
  await popup.locator('[data-lesson-display-reading="よじ"]').waitFor();
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
}

async function chooseWord(page, answer) {
  await lesson(page).getByRole('radio', { name: answer, exact: true }).check();
  await button(page, 'Проверить ответ').click();
  await lesson(page).locator('#lesson-route-feedback').getByText('Верно', { exact: true }).waitFor();
  await button(page, 'Продолжить').click();
}

async function protectedReading(page, activate) {
  await heading(page, 'Проверка чтения').waitFor();
  const area = lesson(page);
  const prompt = area.getByText('何時に会いますか。', { exact: true });
  await prompt.waitFor();
  await activate(prompt);
  assert.equal(await area.locator('ruby, rt, [data-lesson-token], [data-lesson-reading-trigger], ' +
    '[data-lesson-display-reading], [data-lesson-audio]').count(), 0);
  assert.equal(await area.getByText('なんじ', { exact: true }).count(), 0);
  assert.equal(await area.locator('#lesson-route-feedback, #lesson-route-hint').count(), 0);
}

try {
  if (!shared) execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await observePlayback(desktop);
  await desktop.goto(server.url + lessonUrl);
  await heading(desktop, 'Время и место встречи').waitFor();
  await button(desktop, 'Начать урок').click();
  await heading(desktop, 'Новые слова').waitFor();
  assert.equal(await cards(desktop).count(), 8);
  assert.equal(await cards(desktop).filter({
    has: desktop.locator('h3 button[data-lesson-audio="word"]:enabled'),
  }).count(), 8);

  const wordsBefore = await savedProgress('words');
  const desktopWord = fourOClock(desktop);
  await assertTitle(desktopWord.card, '四時');
  await desktopWord.trigger.focus();
  await desktopWord.trigger.press('Enter');
  await desktopWord.popup.locator('button').waitFor();
  await desktop.keyboard.press('Escape');
  await desktopWord.popup.waitFor({ state: 'hidden' });
  assert.equal(await desktopWord.trigger.evaluate(el => document.activeElement === el), true);
  await desktop.locator('h1').focus();
  await contextualReading(desktopWord, trigger => trigger.hover());
  await assertPlayCount(desktop, 0);
  const wordClip = await assertLocalMp3(desktop, desktopWord.popup.locator(
    '[data-lesson-audio="word"][data-lesson-text="四時"][data-lesson-reading="よじ"]'), 'Прослушать слово');

  const phone = await browser.newPage({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
  await observePlayback(phone);
  await phone.goto(server.url + lessonUrl);
  await heading(phone, 'Новые слова').waitFor();
  assert.deepEqual(await phone.evaluate(() => ({
    width: window.innerWidth,
    touch: navigator.maxTouchPoints > 0,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  })), { width: 320, touch: true, overflow: false });
  const phoneWord = fourOClock(phone);
  await contextualReading(phoneWord, trigger => trigger.tap());
  assert.deepEqual(await phone.evaluate(() => window.lessonSoundQA.pointer), { type: 'touch', trusted: true });
  await assertPlayCount(phone, 0);
  const sentenceClip = await assertLocalMp3(phone, phoneWord.card.locator(
    '[data-lesson-audio="sentence"][data-lesson-text="もう四時です。"]'), 'Прослушать предложение', true);
  assert.deepEqual(await savedProgress('words'), wordsBefore, 'Чтение и звук не меняют прогресс слов.');

  await desktop.bringToFront();
  await button(desktop, 'Проверить слова').click();
  await heading(desktop, 'Проверка слов').waitFor();
  await chooseWord(desktop, '図書館');
  await chooseWord(desktop, '四時');
  await heading(desktop, 'Кандзи из этих слов').waitFor();

  const kanjiBefore = await savedProgress('kanji');
  await phone.bringToFront();
  await phone.reload();
  await heading(phone, 'Кандзи из этих слов').waitFor();
  assert.equal(await cards(phone).count(), 11);
  assert.equal(await cards(phone).filter({
    has: phone.locator('h3 button[data-lesson-audio="kanji"]:enabled'),
  }).count(), 11);
  const kanji = '[data-lesson-audio="kanji"][data-lesson-text="四"][data-lesson-reading="よ"]';
  const kanjiCard = cards(phone).filter({ has: phone.locator(kanji) });
  await assertTitle(kanjiCard, '四');
  await assertPlayCount(phone, 0);
  const kanjiClip = await assertLocalMp3(phone, kanjiCard.locator(kanji), 'Прослушать кандзи', true);
  assert.equal(new Set([wordClip, sentenceClip, kanjiClip]).size, 3);
  assert.deepEqual(await savedProgress('kanji'), kanjiBefore, 'Звук не меняет прогресс кандзи.');

  await desktop.bringToFront();
  await button(desktop, 'Проверить чтение').click();
  await heading(desktop, 'Проверка чтения').waitFor();
  const readingBefore = await savedProgress('kanji-check');
  await protectedReading(desktop, prompt => prompt.hover());
  await assertPlayCount(desktop, 1);
  await phone.bringToFront();
  await phone.reload();
  await protectedReading(phone, prompt => prompt.tap());
  await assertPlayCount(phone, 0);
  assert.deepEqual(await savedProgress('kanji-check'), readingBefore, 'Наведение и касание не меняют прогресс проверки.');
  await phone.goto(server.url + '/#/wishes');
  const vocabulary = phone.locator('.wishes-vocabulary');
  await vocabulary.locator('summary').tap();
  assert.equal(await vocabulary.locator('h3 > .lesson-sound-control button:visible').count(), 12);
  assert.equal(await vocabulary.locator('[data-lesson-audio="kanji"]:visible').count(), 10);
  assert.equal(await vocabulary.locator('[data-lesson-audio="sentence"]:visible').count(), 12);
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
  const map = vocabulary.locator('article').first();
  const sign = map.locator('p [data-lesson-token]').filter({ hasText: '図' }).first();
  await sign.locator('[data-lesson-reading-trigger]').tap();
  await sign.locator('[data-lesson-display-reading="ず"]').waitFor();
  const plays = await phone.evaluate(() => window.lessonSoundQA.playback.length);
  await assertLocalMp3(phone, sign.locator('[data-lesson-audio="word"]'), 'Прослушать слово', true);
  await assertPlayCount(phone, plays + 1);
  await assertLocalMp3(phone, map.locator('[data-lesson-audio="sentence"]'), 'Прослушать предложение', true);
  await vocabulary.evaluate(node => { node.open = false; });
  await phone.waitForFunction(() => !document.querySelector('.wishes-vocabulary [aria-label="Остановить звук"]'));
  await phone.evaluate(() => {
    window.fallbackReadings = [];
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
      getVoices: () => [{ lang: 'ja-JP', localService: false }, { lang: 'ja-JP', localService: true }],
      speak: utterance => window.fallbackReadings.push([utterance.text, utterance.voice.localService]),
      cancel: () => {},
    } });
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  });
  await phone.route('**/audio/*.mp3', route => route.abort());
  await vocabulary.locator('summary').tap();
  await map.locator('h3 > .lesson-sound-control button').tap();
  await phone.waitForFunction(() => window.fallbackReadings.length);
  assert.deepEqual(await phone.evaluate(() => window.fallbackReadings), [['ちず', true]]);
  await vocabulary.locator('summary').tap();
  await phone.unroute('**/audio/*.mp3');
  await phone.locator('[data-wishes-action="start"]').tap();
  await phone.locator('#wishes-prompt').waitFor();
  assert.equal(await phone.locator('#wishes [data-lesson-audio], #wishes [data-lesson-reading-trigger]').count(), 0);
  const practice = phone.locator('#recovery-practice-workspace');
  const grammarBlocks = [
    ...practiceTopics.filter(topic => topic.level === 'N5' && topic.page !== 'wishes')
      .map(topic => topic.blockPrefix + '-grammar'),
    ...[14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50].map(id => 'practice-n4-minna-' + id + '-grammar'),
  ];
  for (const block of grammarBlocks) {
    await phone.goto(server.url + '/#/recovery-practice/' + block);
    await practice.locator('.wishes-vocabulary summary').tap();
    const deck = practice.locator('.wishes-vocabulary');
    assert.equal(await deck.locator('h3 > .lesson-sound-control button:visible').count(), 15, block);
    assert.ok(await deck.locator('[data-lesson-audio="kanji"]:visible').count() > 0);
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
    await assertLocalMp3(phone, deck.locator('[data-lesson-audio="sentence"]').first(), 'Прослушать предложение', true);
    await practice.locator('[data-practice-action="start"]').tap();
    await practice.locator('#recovery-practice-prompt').waitFor();
    assert.equal(await practice.locator('[data-lesson-reading-trigger], [data-lesson-audio]').count(), 0);
  }
  await phone.goto(server.url + '/#/recovery-practice/practice-n4-minna-16-listening');
  const sample = practice.locator('#recovery-practice-example');
  await sample.waitFor();
  assert.deepEqual(await sample.locator('[data-lesson-audio="sentence"]').evaluateAll(
    buttons => buttons.map(button => button.dataset.lessonText)), [
    'このシャツは袖が長いです。', '袖は白くて、やわらかいです。', '値段を聞いて、レジに行きます。', 'お金を払ってから、店を出ます。',
  ]);
  await practice.locator('[data-practice-action="start"]').tap();
  const listen = practice.locator('[data-recovery-audio-action="play"]');
  await listen.waitFor();
  assert.equal(await practice.locator('[data-lesson-audio], [data-lesson-reading-trigger]').count(), 0);
  const check = practice.getByRole('button', { name: 'Проверить ответ', exact: true });
  assert.equal(await check.isDisabled(), true);
  await listen.tap();
  await practice.getByRole('radio', { name: 'На площади много скамеек. В магазин пойдут после звонка другу' }).check();
  await check.tap();
  await practice.getByText('Верно', { exact: true }).waitFor();
  await phone.goto(server.url + '/#/recovery-practice/practice-minna-speak-16-sequences');
  await sample.waitFor();
  await assertLocalMp3(phone, sample.locator('[data-lesson-audio="sentence"]'), 'Прослушать предложение', true);
  await practice.locator('[data-practice-action="start"]').tap();
  await practice.locator('.recovery-speaking').waitFor({ state: 'attached' });
  assert.equal(await practice.locator('[data-lesson-audio], [data-lesson-reading-trigger]').count(), 0);
  console.log('Колоды на 320 px · ' + grammarBlocks.length + '. Проверены кнопки слов, кандзи, MP3 примера, скрытие подсказок и переход к говорению в уроке 16.');
  assert.deepEqual(errors, []);
  console.log('Урок 13. На 320 px проверены 12 слов, 10 контекстов кандзи, 12 предложений, чтение 図 в 地図 и закрытие карточек.');
  console.log('Урок meeting-plans. Проверены 8 слов, 11 кандзи, чтения 四時 и 四, наведение на ПК, касание на 320 px и три отдельных MP3.');
  console.log('Звук сохраняет ревизию и историю. В задании чтения звуковых подсказок нет.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
