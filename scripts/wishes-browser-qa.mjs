import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const playwright = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(playwright
  ? pathToFileURL(resolve(playwright, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-wishes-chrome-'));
const build = join(workspace, 'release');
const errors = [];
let server, browser;
const button = (page, action) => page.locator('[data-wishes-action="' + action + '"]');
async function open(width, hash) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  page.setDefaultTimeout(7500);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url + '/' + hash);
  return page;
}

async function current() {
  const response = await fetch(server.url + '/api/wishes');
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
  const saving = page.waitForResponse(response => response.url().endsWith('/api/wishes') &&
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
  const { wishes: { bank } } = loadLearningContent(build);
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const desktop = await open(1440, '#/recovery');
  await desktop.locator('.wishes-recovery-entry a[href="#/wishes"]').click();
  const first = await press(desktop, 'start');
  const mobile = await open(320, '#/today');
  await mobile.locator('a[href="#/wishes"]').first().click();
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
        await mobile.locator('#wishes textarea').fill(item.answers[0]);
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
  await mobile.locator('.wishes-help .prompt-ja [data-lesson-audio="sentence"]').waitFor();
  assert.equal(await mobile.locator('#wishes form [data-lesson-audio]').count(), 0);
  await layout(mobile);
  assert.equal((await current()).question.id, extra.question.id);
  assert.deepEqual(errors, []);
  console.log('Chrome ' + browser.version() + ' · 1440 → 320 → 1440 → 320. Ускоренная практика 6, проверка 9, MP3, 409, новая ситуация и подсказка.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
