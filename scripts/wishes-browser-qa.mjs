import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { launch } from './qa-server.mjs';
import { practiceTopics } from '../public/practice-topics.js';

const root = resolve(import.meta.dirname, '..');
const playwright = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(playwright
  ? pathToFileURL(resolve(playwright, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-wishes-chrome-'));
const build = join(workspace, 'release');
const errors = [];
let server, browser, pageId;
const button = (page, action) => page.locator('[data-wishes-action="' + action + '"]');
async function open(width, hash) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  page.setDefaultTimeout(7500);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url + '/' + hash);
  return page;
}

async function current() {
  const response = await fetch(server.url + '/api/' + pageId);
  assert.equal(response.status, 200);
  return response.json();
}

async function layout(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
}
async function press(page, action, expected = 200) {
  const target = button(page, action);
  await target.waitFor();
  await layout(page);
  const saving = page.waitForResponse(response => response.url().endsWith('/api/' + pageId) &&
    response.request().method() === 'POST');
  await target.click();
  const response = await saving;
  assert.equal(response.status(), expected);
  if (expected !== 200) return;
  const data = await response.json();
  await button(page, data.actions[0]).waitFor();
  if (data.step === 'question') await page.locator('#wishes-prompt').getByText(data.question.prompt, { exact: false })
    .or(page.locator('#wishes-prompt').filter({ hasText: data.question.prompt })).first().waitFor();
  return data;
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const content = loadLearningContent(build);
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  for (const topic of practiceTopics) {
    pageId = topic.page;
    const { bank } = [...content.practices.values()].find(engine => engine.page === pageId);
    const other = pageId === 'requests' ? 'wishes' : 'requests';
    const before = await (await fetch(server.url + '/api/' + other)).json();
    const desktop = await open(1440, '#/recovery');
    await desktop.locator('.wishes-recovery-entry a[href="#/' + pageId + '"]').click();
    const first = await press(desktop, 'start');
    const mobile = await open(320, '#/today');
    await mobile.locator('a[href="#/' + pageId + '"]').first().click();
    await button(mobile, 'easy').waitFor();
    await layout(mobile);
    assert.equal((await current()).question.id, first.question.id);
    let state = await press(mobile, 'easy');
    await press(desktop, 'help', 409);
    assert.equal((await current()).revision, state.revision);
    let audioPlayed = false;
    const seen = new Set();
    for (const stage of ['start', 'test']) {
      if (stage === 'test') state = await press(mobile, 'test');
      while (state.step === 'question') {
        assert.equal(await mobile.locator('#wishes [data-lesson-audio], #wishes [data-lesson-reading-trigger]').count(), 0);
        const item = bank.get(state.question.id);
        if (stage === 'test' && item.kind === 'input' && ['assignments', 'respect', 'humility'].includes(pageId)) {
          // Проверяем один и тот же вопрос без повторного получения или отправки ответа.
          const prompt = mobile.locator('#wishes-prompt');
          const source = prompt.locator(':scope > span[lang="ja"]');
          for (const width of [320, 1440]) {
            if (width !== 320) await mobile.setViewportSize({ width, height: 844 });
            await layout(mobile);
            assert.equal(await prompt.textContent(), item.prompt, item.id);
            assert.ok(await source.count() > 0, item.id);
            for (const quote of await source.all()) {
              assert.ok(await quote.isVisible(), item.id);
              assert.ok(await quote.evaluate(element => [...element.getClientRects()].every(rect =>
                rect.left >= 0 && rect.right <= document.documentElement.clientWidth + 1)), item.id);
            }
            assert.equal(await prompt.locator('audio, button, [data-lesson-audio], [data-lesson-reading-trigger]').count(), 0);
          }
          await mobile.setViewportSize({ width: 320, height: 844 });
        }
        assert.ok(!seen.has(item.id));
        seen.add(item.id);
        if (item.audio) {
          const audio = mobile.locator('#wishes audio');
          assert.equal(await button(mobile, 'answer').isEnabled(), false);
          assert.match(await mobile.locator('#wishes').innerText(), /VOICEVOX Nemo/u);
          await audio.evaluate(async player => { player.playbackRate = 2; await player.play(); });
          await mobile.waitForFunction(() => document.querySelector('#wishes audio')?.ended);
          audioPlayed = true;
        }
        if (item.kind === 'choice') {
          const index = state.question.options.indexOf(item.answers[0]);
          await mobile.locator('#wishes input[name=answer]').nth(index).check();
        } else if (item.kind === 'input') {
          await mobile.locator('#wishes textarea[name="answer"]').fill(item.answers[0]);
        }
        state = await press(mobile, item.kind === 'speak' ? 'reveal' : 'answer');
        if (stage === 'test') assert.ok(!state.feedback && !state.help);
        if (state.step === 'feedback') state = await press(mobile, 'next');
      }
      assert.equal(state.step, 'summary');
      assert.equal(state.stats.passed, true);
      assert.equal(state.stats.finalPassed, stage === 'test');
      assert.equal(state.stats.mastered, false);
    }
    assert.equal(audioPlayed, true);
    assert.equal(seen.size, 15);
    await desktop.reload();
    await button(desktop, 'more').waitFor();
    assert.equal((await current()).revision, state.revision);
    const extra = await press(desktop, 'more');
    assert.ok(!seen.has(extra.question.id));
    const help = await press(desktop, 'help');
    assert.ok(help.help?.example);
    await mobile.reload();
    await mobile.locator('.wishes-help').waitFor();
    const recordings = mobile.locator('.wishes-help .prompt-ja [data-lesson-audio="sentence"]');
    await recordings.first().waitFor();
    for (const recording of await recordings.all()) {
      assert.ok(await recording.isVisible());
      assert.ok(await recording.getAttribute('data-lesson-text'));
    }
    assert.equal(await mobile.locator('#wishes form [data-lesson-audio]').count(), 0);
    await layout(mobile);
    assert.equal((await current()).question.id, extra.question.id);
    assert.deepEqual(errors, []);
    console.log(pageId + ' · Chrome ' + browser.version() + ' · 1440 → 320 → 1440 → 320. Ускоренная практика 6, проверка 9, MP3, 409, новая ситуация и подсказка.');
    const resume = await open(390, '#/sensei/session?minutes=20&remaining=7');
    await resume.locator('.wishes-plan a[href^="#/' + pageId + '?"]').click();
    await resume.locator('.wishes-help').waitFor();
    const params = new URLSearchParams(new URL(resume.url()).hash.split('?')[1]);
    assert.ok(params.get('run'));
    assert.equal(params.get('remaining'), '7');
    assert.equal(params.get('session'), '20');
    const exit = resume.locator('.wishes-exit a[href^="#/sensei/session?"]');
    assert.equal(await exit.getAttribute('href'), await resume.locator('[data-sensei-session-back]').getAttribute('href'));
    await exit.click();
    await resume.locator('.wishes-plan a[href^="#/' + pageId + '?"]').waitFor();
    const returned = new URLSearchParams(new URL(resume.url()).hash.split('?')[1]);
    assert.deepEqual(['minutes', 'remaining', 'run'].map(key => returned.get(key)), ['20', '7', params.get('run')]);
    assert.equal((await current()).question.id, extra.question.id);
    assert.deepEqual(await (await fetch(server.url + '/api/' + other)).json(), before);
    await Promise.all([desktop.close(), mobile.close(), resume.close()]);
    assert.deepEqual(errors, []);
  }
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
