import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { studyStep } from '../public/sensei-session.js';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const playwright = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(playwright
  ? pathToFileURL(resolve(playwright, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-course-cycle-'));
const build = join(workspace, 'release');
const topicId = 'n5-nominal-identity';
const profile = join(workspace, 'profile');
const restored = join(workspace, 'restored');
const errors = [];
let server, browser;

async function device(width) {
  const phone = width === 320;
  const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: phone, hasTouch: phone });
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  return page;
}

async function api(path, body, method = 'POST') {
  const response = await fetch(server.url + '/api/' + path, body && {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, path);
  return response.json();
}

async function startWithKana({ foundationsRoute }) {
  const { profileId, attemptContext, learningEntry: previousEntry } = await api('session');
  await api('learning-entry', { profileId, attemptContext, previousEntry, path: 'beginner', previousLevel: null }, 'PUT');
  const path = 'foundations?route=kana';
  const kana = await api(path);
  for (const { probeId, exercises } of foundationsRoute.units) {
    for (const { id } of probeId ? exercises.filter(item => item.id === probeId) : exercises) {
      const { exercise } = foundationsRoute.questions.get(id);
      await api(path, { profileId, version: kana.version, attemptContext: kana.attemptContext,
        attemptRevision: 0, exerciseId: id, requestId: randomUUID(), answer: exercise.answers[0] });
    }
  }
}

async function first() {
  const { steps: [step] } = await api('study-plan?mode=today&home=1');
  assert.ok(step);
  return step;
}

async function openNext(page, expected) {
  const next = await first();
  assert.equal(next.topicId, topicId);
  const { href } = studyStep(next);
  assert.ok(href.startsWith(expected), href + ' вместо ' + expected);
  await page.goto(server.url + '/#/');
  const action = page.locator('#home-next-step a.button.primary[href="' + href + '"]');
  await action.waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  if (page.viewportSize().width === 320) await action.tap();
  else await action.click();
}

async function submit(page, endpoint, button) {
  const response = page.waitForResponse(r => r.url() === server.url + '/api/' + endpoint &&
    r.request().method() === 'POST');
  await button.click();
  const saved = await response;
  assert.equal(saved.status(), 200, endpoint);
  const responseBody = await saved.json();
  if (endpoint === 'lesson-preparation' || endpoint === 'identity') {
    const id = endpoint === 'identity' ? 'wishes' : endpoint;
    await page.locator('#' + id + '[aria-busy="false"]').waitFor();
  }
  return responseBody;
}

const prepAction = (page, action) => page.locator('#lesson-preparation [data-preparation-action="' + action + '"]');
const deepAction = (page, action) => page.locator('#wishes [data-wishes-action="' + action + '"]');
const preparation = () => api('lesson-preparation?topic=' + topicId);

// Сверяем каждое задание с карточками, не передавая словарь ответов клиенту.
function flashcardAnswer(view, cards) {
  const { position, phase, question } = view;
  const cue = text => text.replace(/\s*\([^()]*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}][^()]*\)/gu, '').trim();
  if (phase === 'words') {
    if (question.audio) return cue(cards.find(card => card.audio === question.audio).meaning);
    return cards.find(card => question.prompt.includes('«' + cue(card.meaning) + '»')).term;
  }
  const signs = cards.flatMap(card => card.kanji);
  const sign = signs[(position - 1) % signs.length];
  return [cue(sign.meaning), sign.character, sign.reading][Math.floor((position - 1) / signs.length)];
}

async function prepare(page, cards, phase) {
  await openNext(page, '#/lesson-preparation/' + topicId);
  let view = await preparation();
  assert.equal(view.phase, phase);
  let count = 0;
  while (view.phase === phase) {
    assert.ok(++count < 500);
    if (view.step === 'question') {
      const area = page.locator('#lesson-preparation');
      const answer = flashcardAnswer(view, cards);
      if (view.question.audio) await prepAction(page, 'play').click();
      if (view.question.kind === 'choice') {
        await area.getByRole('radio', { name: answer, exact: true }).check();
      } else {
        await area.locator('input[type="text"]').fill(answer);
      }
      view = await submit(page, 'lesson-preparation', prepAction(page, 'answer'));
      assert.equal(view.feedback.status, 'correct');
    }
    assert.ok(['feedback', 'study'].includes(view.step));
    view = await submit(page, 'lesson-preparation', prepAction(page, 'next'));
  }
  assert.equal(view.stats.skipped + view.stats.review, 0);
  assert.ok(view.stats.correct > 0);
  console.log(phase, view.stats);
  return view;
}
async function blockAnswer(page, block, fromHome = true) {
  const panel = page.locator('#recovery-practice-workspace');
  if (fromHome) await openNext(page, '#/recovery-practice/' + block.id);
  await panel.locator('[data-practice-action="start"]').click();
  const question = block.exercise;
  await panel.locator('#recovery-practice-prompt').waitFor();
  if (block.skillId === 'listening') await panel.locator('[data-recovery-audio-action="play"]').click();
  if (question.kind === 'choice') {
    await panel.getByRole('radio', { name: question.answers[0], exact: true }).check();
  } else {
    await panel.locator('[name="answer"]').fill(question.answers[0]);
  }
  const response = await submit(page, 'recovery-practice?block=' + block.id,
    panel.locator('[data-recovery-practice-answer] button[type="submit"]'));
  assert.equal(response.feedback.status, 'correct');
  await panel.locator('.feedback-title').waitFor();
}

// Сервер записал ответ, но соединение оборвалось до получения подтверждения.
async function retryFirstAnswer(page, endpoint, prior) {
  const url = server.url + '/api/' + endpoint;
  let sent;
  let accepted;
  const dropConfirmation = async route => {
    if (route.request().method() !== 'POST') return route.continue();
    sent = route.request().postDataJSON();
    const response = await route.fetch();
    accepted = { status: response.status(), body: await response.json() };
    await route.abort('internetdisconnected');
  };
  await page.route(url, dropConfirmation);
  try {
    await deepAction(page, 'answer').click();
    await deepAction(page, 'retry').waitFor();
  } finally {
    await page.unroute(url, dropConfirmation);
  }
  assert.equal(accepted.status, 200);
  assert.equal(sent.questionId, prior.question.id);
  assert.ok(sent.requestId);
  assert.equal(accepted.body.revision, prior.revision + 1);
  const retryRequest = page.waitForRequest(request => request.url() === url && request.method() === 'POST');
  const repeated = await submit(page, endpoint, deepAction(page, 'retry'));
  assert.deepEqual((await retryRequest).postDataJSON(), sent);
  assert.equal(repeated.revision, accepted.body.revision);
  assert.deepEqual(repeated.question, accepted.body.question);
  assert.deepEqual(repeated.stats, accepted.body.stats);
  assert.equal((await api(endpoint)).revision, repeated.revision);
  return repeated;
}

async function practice(page, engine, view, seen, final, pauseAfterAnswer = false) {
  const score = data => [data.stats.correct, data.stats.independent];
  const initialScore = score(view);
  const press = action => submit(page, engine.page, deepAction(page, action));
  while (view.step !== 'summary') {
    if (view.step === 'feedback') {
      assert.equal(final, false);
      view = await press('next');
      continue;
    }
    assert.equal(view.step, 'question');
    await page.locator('#wishes[aria-busy="false"] #wishes-prompt').filter({ hasText: view.question.prompt }).waitFor();
    const item = engine.bank.get(view.question.id);
    assert.ok(item && !seen.has(item.id), view.question.id);
    seen.add(item.id);
    if (final) {
      assert.equal(item.section, 'final');
      assert.equal(view.help, undefined);
      for (const key of ['answers', 'expected', 'explanation', 'transcript']) assert.ok(!(key in view.question));
      assert.equal(await page.locator('#wishes .wishes-help, #wishes [data-lesson-reading-trigger], #wishes [data-lesson-audio]').count(), 0);
      assert.deepEqual(score(view), initialScore);
      assert.equal(await deepAction(page, 'help').count(), 0);
    }
    if (item.audio) {
      const player = page.locator('#wishes audio');
      await player.evaluate(element => element.play());
      await page.waitForFunction(() => document.querySelector('#wishes audio')?.ended);
    }
    if (item.kind === 'choice') {
      const index = view.question.options.indexOf(item.answers[0]);
      assert.ok(index >= 0);
      await page.locator('#wishes input[name=answer]').nth(index).check();
    } else if (item.kind === 'input') {
      await page.locator('#wishes textarea[name="answer"]').fill(item.answers[0]);
    }
    view = pauseAfterAnswer ? await retryFirstAnswer(page, engine.page, view) :
      await press(item.kind === 'speak' ? 'reveal' : 'answer');
    if (final) assert.ok(!view.feedback);
    if (pauseAfterAnswer) {
      assert.equal(view.step, 'question');
      assert.deepEqual(score(view), initialScore);
      return view;
    }
  }
  assert.equal(view.stats.passed, true);
  assert.equal(view.stats.finalPassed, final);
  assert.equal(view.stats.mastered, false);
  return view;
}

// Проверяем срок на копии восстановленного состояния без перевода часов компьютера.
function verifyDelay(engine, dueAt, seen) {
  using db = new DatabaseSync(join(restored, progressFilename), { readOnly: true });
  const row = db.prepare('SELECT state_json FROM wishes_state WHERE lesson_key = ?').get(topicId);
  let snapshot = JSON.parse(row.state_json);
  const due = new Date(dueAt);
  assert.equal(snapshot.dueAt, dueAt);
  assert.equal(+due - Date.parse(snapshot.lastAt), 72 * 60 * 60 * 1000);
  assert.equal(engine.advance(engine.bank, snapshot, { action: 'delayed' }, new Date(+due - 1)), null);
  const current = time => engine.view(engine.bank, snapshot, time);
  assert.ok(!current(new Date(+due - 1)).actions.includes('delayed'));
  assert.ok(current(due).actions.includes('delayed'));
  const advance = action => { snapshot = engine.advance(engine.bank, snapshot, action, due); };
  advance({ action: 'delayed' });
  for (let i = 0; i < 6; i++) {
    const view = current(due);
    assert.equal(view.step, 'question');
    assert.ok(!view.help && !view.feedback && !view.question.answers && !view.question.explanation);
    const item = engine.bank.get(view.question.id);
    assert.ok(!seen.has(item.id) && item.section === 'delayed');
    seen.add(item.id);
    advance({ action: 'answer', questionId: item.id, answer: item.answers[0] });
  }
  assert.equal(current(due).stats.mastered, true);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const content = loadLearningContent(build);
  const cards = content.lessonSound.decks.get(topicId);
  const block = skill => content.recoveryPractice.byTopicSkill.get(topicId + ':' + skill);
  const engine = content.practices.get(topicId);
  const seen = new Set();
  server = await launch(build, profile);
  await startWithKana(content);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const desktop = await device(1440);
  const phone = await device(320);
  const boundary = await prepare(desktop, cards, 'words');
  assert.equal(boundary.phase, 'kanji');
  assert.deepEqual(await preparation(), boundary);
  const summary = await prepare(phone, cards, 'kanji');
  assert.equal(summary.step, 'summary');
  assert.ok(summary.stats.correct > boundary.stats.correct);
  await blockAnswer(desktop, block('grammar'));
  await openNext(phone, '#/' + engine.page + '?');
  const begin = await submit(phone, engine.page, deepAction(phone, 'start'));
  const trained = await practice(phone, engine, begin, seen, false);
  assert.ok(trained.actions.includes('test'));
  assert.ok(seen.size >= 24);
  const trainingCount = seen.size;
  const reading = block('reading');
  const next = await first();
  assert.equal(next.blockId, reading.id);
  assert.equal(next.practice, undefined);
  const proceed = phone.locator('[data-course-practice-continue].primary[href="' + studyStep(next).href + '"]');
  await proceed.waitFor();
  assert.equal(await deepAction(phone, 'test').count(), 0);
  await proceed.tap();
  await blockAnswer(phone, reading, false);
  await blockAnswer(desktop, block('writing'));
  await blockAnswer(phone, block('listening'));
  assert.equal((await api('recovery-practice?block=' + block('speaking').id)).feedback, null);
  const final = await first();
  assert.equal(final.kind, 'course-final');
  assert.equal(final.practice.action, 'test');
  await openNext(desktop, '#/' + engine.page + '?course=final');
  const firstQuestion = await submit(desktop, engine.page, deepAction(desktop, 'test'));
  const pending = await practice(desktop, engine, firstQuestion, seen, true, true);
  assert.notEqual(pending.question.id, firstQuestion.question.id);
  await server.stop();
  server = undefined;
  const backup = join(workspace, 'backup');
  await backupProfile(profile, backup);
  await restoreProfile(backup, restored);
  server = await launch(build, restored);
  const resume = await first();
  assert.equal(resume.kind, 'course-final');
  assert.equal(resume.practice.action, 'resume');
  const active = await api(engine.page + '?course=final');
  assert.deepEqual(active.question, pending.question);
  assert.equal(active.revision, pending.revision);
  assert.equal(active.version, pending.version);
  assert.deepEqual(active.stats, pending.stats);
  await openNext(phone, '#/' + engine.page + '?course=final');
  const result = await practice(phone, engine, active, seen, true);
  assert.equal(seen.size, trainingCount + 9);
  assert.ok(result.dueAt);
  assert.deepEqual(result.corrections, []);
  assert.equal((await first()).topicId, 'n5-reference-and-possession');
  await server.stop();
  server = undefined;
  verifyDelay(engine, result.dueAt, seen);
  assert.deepEqual(errors, []);
  console.log('Minna 1 · Chrome ' + browser.version() + ' · ПК ↔ 320 px · ' + trainingCount +
    ' тренировочных, слух, без зачёта речи, повтор после обрыва, резерв и восстановление, 9 итоговых. На копии состояния 6 новых через 72 часа.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
