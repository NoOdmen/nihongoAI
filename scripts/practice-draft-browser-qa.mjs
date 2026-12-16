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
const shared = process.argv[2] === '--shared-release';
if (shared && !process.argv[3]) throw new Error('Укажите путь к общей сборке.');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-practice-draft-'));
const build = shared ? resolve(process.argv[3]) : join(workspace, 'release');
const draftPath = '/api/answer-draft';
const fieldSelector = '#wishes form[data-wishes-answer] textarea[name="answer"]';
const saved = 'Черновик сохранён в общем профиле.';
const changed = 'Черновик изменился в другом окне или задании.';
const errors = [];
let server, browser;

const panel = page => page.locator('#wishes');
const field = page => page.locator(fieldSelector);
const action = (page, name) => panel(page).locator('[data-wishes-action="' + name + '"]');
const responseFor = (page, path, method) => page.waitForResponse(response => matches(response.request(), path, method));
const matches = (request, path, method) => new URL(request.url()).pathname === path && request.method() === method;
const checkValue = (page, value) => page.waitForFunction(
  ({ selector, expected }) => document.querySelector(selector)?.value === expected, { selector: fieldSelector, expected: value });

async function read(path, query, status = 200) {
  const url = new URL(path, server.url);
  if (query) url.search = new URLSearchParams(query);
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, status, url.pathname);
  return response.json();
}

function draftBinding(engine, state, question = state.question) {
  return { profileId: state.profileId, attemptContext: state.attemptContext, mode: 'practice',
    lessonId: engine.topicId, exerciseId: question.id, version: state.version, questionRound: state.questionRound };
}

async function advance(endpoint, state, nextAction, answer) {
  const { profileId, attemptContext, version, revision } = state;
  const response = await fetch(new URL(endpoint, server.url), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ profileId, attemptContext, version, revision, requestId: crypto.randomUUID(), action: nextAction,
      ...(nextAction === 'answer' ? { questionId: state.question.id, answer } : {}) }),
  });
  assert.equal(response.status, 200, endpoint + ' ' + nextAction + ' ' + state.question?.id);
  return response.json();
}

async function answerViaApi(engine, endpoint, state) {
  if (state.step === 'feedback') return advance(endpoint, state, 'next');
  assert.equal(state.step, 'question');
  const item = engine.bank.get(state.question.id);
  assert.ok(item, state.question.id);
  return item.kind === 'speak' ? advance(endpoint, state, 'reveal') : advance(endpoint, state, 'answer', item.answers[0]);
}

async function finishRun(engine, endpoint, state) {
  for (let count = 0; count <= engine.bank.size && state.step !== 'summary'; count++) {
    state = await answerViaApi(engine, endpoint, state);
  }
  assert.equal(state.step, 'summary');
  return state;
}

async function prepareFinal(engine, endpoint) {
  // Seed the real lesson through its normal API to reach the independent input without replaying audio in Chrome.
  let state = await advance(endpoint, await read(endpoint), 'start');
  state = await advance(endpoint, state, 'easy');
  state = await finishRun(engine, endpoint, state);
  assert.equal(state.stats.passed, true);
  assert.ok(state.actions.includes('test'));
  state = await advance(endpoint, state, 'test');
  assert.equal(state.question.kind, 'input');
  assert.equal(state.question.section, 'final');
  return state;
}

async function openPage(slug, mobile, context) {
  const width = mobile ? 320 : 1440;
  context ??= await browser.newContext({
    viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url + (mobile ? '/#/today' : '/#/recovery'));
  const entry = mobile ? page.locator('.wishes-plan a[href="#/' + slug + '"]')
    : page.locator('.wishes-recovery-entry a[href="#/' + slug + '"]');
  const reading = responseFor(page, draftPath, 'GET');
  await entry.first().click();
  await field(page).waitFor();
  const response = await reading;
  assert.equal(response.status(), 200);
  assert.equal(await response.finished(), null);
  const layout = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth, touchPoints: navigator.maxTouchPoints }));
  assert.equal(layout.viewport, width);
  assert.ok(layout.content <= width);
  if (mobile) assert.ok(layout.touchPoints > 0);
  return page;
}

async function assertFinal(page, state) {
  assert.equal(state.step, 'question');
  assert.equal(state.question.section, 'final');
  for (const key of ['answers', 'expected', 'explanation', 'transcript', 'help', 'feedback']) {
    assert.ok(!Object.hasOwn(state, key) && !Object.hasOwn(state.question, key), key);
  }
  assert.deepEqual(state.actions, ['answer', 'skip']);
  await panel(page).locator('#wishes-prompt').filter({ hasText: state.question.prompt }).waitFor();
  assert.equal(await panel(page).locator(
    '.wishes-help, .feedback, [data-wishes-action="help"], [data-lesson-audio], [data-lesson-reading-trigger]').count(), 0);
}

async function assertSaved(page, engine, state, text) {
  await checkValue(page, text);
  await panel(page).locator('[data-draft-status]').filter({ hasText: saved }).waitFor();
  const response = await read(draftPath, draftBinding(engine, state));
  assert.equal(response.available, true);
  assert.equal(response.draft.text, text);
}

async function assertEmptyDraft(engine, state) {
  const response = await read(draftPath, draftBinding(engine, state));
  assert.deepEqual(response, { available: true, draft: { revision: 0, generation: 0, text: null, previousText: null } });
}

async function focusRefresh(page, engine, state) {
  const reading = responseFor(page, draftPath, 'GET');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const response = await reading;
  assert.equal(response.status(), 200);
  const query = new URL(response.url()).searchParams;
  for (const [key, value] of Object.entries(draftBinding(engine, state))) {
    assert.equal(query.get(key), String(value), key);
  }
}

async function conflictingDraft(desktop, mobile, engine, state) {
  const hold = Promise.withResolvers();
  const interception = url => url.pathname === draftPath;
  const keep = async route => {
    if (route.request().method() === 'PUT') await hold.promise;
    await route.continue();
  };
  await mobile.route(interception, keep);
  try {
    const own = '携帯に残す途中の文';
    const other = '机で書いた途中の文';
    const pending = mobile.waitForRequest(request => matches(request, draftPath, 'PUT'));
    const conflict = responseFor(mobile, draftPath, 'PUT');
    await field(mobile).fill(own);
    const outgoing = (await pending).postDataJSON();
    assert.equal(outgoing.exerciseId, state.question.id);
    assert.equal(outgoing.mode, 'practice');
    assert.equal(outgoing.lessonId, engine.topicId);
    assert.equal(outgoing.questionRound, state.questionRound);
    assert.equal(outgoing.text, own);
    await field(desktop).fill(other);
    await assertSaved(desktop, engine, state, other);
    hold.resolve();
    assert.equal((await conflict).status(), 409);
    const previous = panel(mobile).locator('[data-draft-conflict]');
    await panel(mobile).locator('[data-draft-status]').filter({ hasText: changed }).waitFor();
    const alternate = previous.getByRole('textbox');
    assert.equal(await alternate.inputValue(), other);
    assert.equal(await field(mobile).inputValue(), own);
    await previous.locator('[data-draft-copy]').click();
    assert.ok(await alternate.evaluate(input => input.selectionStart === 0 && input.selectionEnd === input.value.length));
    await previous.locator('[data-draft-keep]').waitFor();
    await previous.locator('[data-draft-use]').click();
    await assertSaved(mobile, engine, state, other);
  } finally {
    hold.resolve();
    await mobile.unroute(interception, keep);
  }
}

async function raceAnswer(desktop, mobile, engine, endpoint, state) {
  const correct = engine.bank.get(state.question.id).answers[0];
  const losingText = 'まだ送っていない携帯の文';
  await field(desktop).fill(correct);
  await assertSaved(desktop, engine, state, correct);
  await focusRefresh(mobile, engine, state);
  await assertSaved(mobile, engine, state, correct);

  const answerRoute = url => url.pathname === endpoint;
  const draftRoute = url => url.pathname === draftPath;
  const hold = Promise.withResolvers();
  const keepAnswer = async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'answer') await hold.promise;
    await route.continue();
  };
  const keepDraftLocal = async route => {
    if (route.request().method() === 'PUT') {
      await route.abort('internetdisconnected');
    } else await route.continue();
  };
  await mobile.route(draftRoute, keepDraftLocal);
  await mobile.route(answerRoute, keepAnswer);
  try {
    await field(mobile).fill(losingText);
    const started = mobile.waitForRequest(request => matches(request, endpoint, 'POST'));
    const rejected = responseFor(mobile, endpoint, 'POST');
    await action(mobile, 'answer').click();
    const losing = (await started).postDataJSON();
    assert.equal(losing.questionId, state.question.id);
    assert.equal(losing.revision, state.revision);
    assert.equal(losing.answer, losingText);

    const accepted = responseFor(desktop, endpoint, 'POST');
    await action(desktop, 'answer').click();
    const winner = await accepted;
    assert.equal(winner.status(), 200);
    const winning = winner.request().postDataJSON();
    assert.equal(winning.questionId, losing.questionId);
    assert.equal(winning.revision, losing.revision);
    assert.notEqual(winning.requestId, losing.requestId);
    assert.equal(winning.answer, correct);
    for (const receipt of [winning.draft, losing.draft]) {
      assert.equal(receipt?.profileId, state.profileId);
      assert.equal(receipt.questionRound, state.questionRound);
      assert.ok(Number.isSafeInteger(receipt.revision) && Number.isSafeInteger(receipt.generation));
      assert.ok(typeof receipt.writer === 'string' && receipt.writer);
    }
    const next = await winner.json();
    assert.equal(next.revision, state.revision + 1);
    assert.equal(next.stats.answered, state.stats.answered + 1);
    assert.equal(next.stats.correct, state.stats.correct);
    assert.equal(next.stats.independent, state.stats.independent);
    assert.notEqual(next.question.id, state.question.id);
    hold.resolve();
    const failure = await rejected;
    assert.equal(failure.status(), 409);
    assert.ok(!(await failure.text()).includes(losingText));
    assert.deepEqual(await read(endpoint), next);
    const cleared = await read(draftPath, draftBinding(engine, state));
    assert.deepEqual(cleared, { available: false, draft: { revision: 0, generation: 0, text: null, previousText: null } });

    await assertFinal(desktop, next);
    await assertFinal(mobile, next);
    const archive = panel(mobile).locator('[data-wishes-previous-draft]');
    await archive.waitFor();
    if (!await archive.evaluate(details => details.open)) await archive.locator('summary').click();
    const oldText = archive.getByRole('textbox', { name: 'Текст из прежнего задания', exact: true });
    assert.equal(await oldText.inputValue(), losingText);
    assert.equal(await oldText.evaluate(input => input.readOnly), true);
    await archive.locator('[data-wishes-copy-draft]').click();
    assert.ok(await oldText.evaluate(input => input.selectionStart === 0 && input.selectionEnd === input.value.length));
    const activeAnswers = await panel(mobile).locator('form[data-wishes-answer] :is(textarea, input)').evaluateAll(
      controls => controls.filter(control => control.tagName === 'TEXTAREA' || control.checked).map(control => control.value));
    assert.deepEqual(activeAnswers, next.question.kind === 'input' ? [''] : []);
    const newDraft = await read(draftPath, draftBinding(engine, next));
    assert.equal(newDraft.available, next.question.kind === 'input');
    assert.equal(newDraft.draft.text, null);
    assert.equal(newDraft.draft.previousText, null);
    assert.ok(!JSON.stringify(await read('/api/progress/export')).includes(losingText));
    return next;
  } finally {
    hold.resolve();
    await mobile.unroute(answerRoute, keepAnswer);
    await mobile.unroute(draftRoute, keepDraftLocal);
  }
}

function practiceEngine(content, slug) {
  const match = [...content.practices].find(([, practice]) => practice.page === slug);
  assert.ok(match, slug);
  const [topicId, engine] = match;
  return { ...engine, topicId };
}

function isTrainingInput(state) {
  return state.step === 'question' && state.question.kind === 'input' &&
    !['final', 'delayed'].includes(state.question.section);
}

async function prepareTrainingInput(engine, endpoint) {
  let state = await advance(endpoint, await read(endpoint), 'start');
  for (let count = 0; count <= engine.bank.size && state.step !== 'summary'; count++) {
    if (isTrainingInput(state)) return state;
    state = await answerViaApi(engine, endpoint, state);
  }
  assert.fail('Учебный вопрос с вводом не выдан: ' + endpoint);
}

async function beginComposition(page) {
  await field(page).evaluate(input => {
    input.focus();
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    input.value = 'にほんごのしたがき';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
  });
}

async function endComposition(page, text) {
  await field(page).evaluate((input, value) => {
    input.value = value;
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: value }));
  }, text);
}

async function assertTraining(page, state) {
  assert.ok(isTrainingInput(state), state.question?.id);
  await panel(page).locator('#wishes-prompt').filter({ hasText: state.question.prompt }).waitFor();
}

async function runReopenedTraining(content, slug, other) {
  const engine = practiceEngine(content, slug);
  const endpoint = '/api/' + slug;
  const otherEndpoint = '/api/' + other;
  const otherState = await prepareTrainingInput(practiceEngine(content, other), otherEndpoint);
  const state = await prepareTrainingInput(engine, endpoint);
  const originalProgress = await read('/api/progress/export');
  const mobile = await openPage(slug, true);
  const mobileContext = mobile.context();
  const desktop = await openPage(slug, false);
  try {
    await assertTraining(mobile, state);
    await assertTraining(desktop, state);
    const submissions = [];
    mobileContext.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method()) &&
          (path === endpoint || path === otherEndpoint || /^\/api\/progress(?:\/|$)/u.test(path))) {
        submissions.push(path);
      }
    });
    const text = '再開まで端末に残す下書き';
    const { profileId, lessonId, exerciseId, version, attemptContext, questionRound } = draftBinding(engine, state);
    const key = JSON.stringify(['nihongo-answer-draft', profileId, 'practice', lessonId, exerciseId,
      version, attemptContext, questionRound]);
    await mobileContext.setOffline(true);
    await mobile.waitForFunction(() => !navigator.onLine);
    await beginComposition(mobile);
    assert.equal(await mobile.evaluate(storageKey => localStorage.getItem(storageKey), key), null);
    const failedWrite = () => mobile.waitForEvent('requestfailed', request => matches(request, draftPath, 'PUT'));
    const failed = failedWrite();
    await endComposition(mobile, text);
    await mobile.waitForFunction(({ storageKey, expected }) => {
      const draft = JSON.parse(localStorage.getItem(storageKey));
      return draft?.dirty === true && draft.text === expected;
    }, { storageKey: key, expected: text });
    assert.equal((await failed).postDataJSON().text, text);
    await panel(mobile).locator('[data-draft-status]').filter({ hasText: 'сохранён в этом браузере' }).waitFor();
    // Close the exercise while the tab still has offline emulation. A keepalive
    // sent only on pagehide could otherwise reach the server after CDP detached.
    const closing = failedWrite();
    await mobile.evaluate(() => { location.hash = '#/today'; });
    assert.equal((await closing).postDataJSON().text, text);
    await mobile.close();
    await assertEmptyDraft(engine, state);
    assert.deepEqual(await read(endpoint), state);
    assert.deepEqual(await read('/api/progress/export'), originalProgress);

    const answer = engine.bank.get(state.question.id).answers[0];
    await field(desktop).fill(answer);
    await assertSaved(desktop, engine, state, answer);
    const answering = responseFor(desktop, endpoint, 'POST');
    await action(desktop, 'answer').click();
    const accepted = await answering;
    assert.equal(accepted.status(), 200);
    const command = accepted.request().postDataJSON();
    assert.equal(command.questionId, state.question.id);
    assert.equal(command.answer, answer);
    const feedback = await accepted.json();
    assert.equal(feedback.step, 'feedback');
    assert.equal(feedback.stats.answered, state.stats.answered + 1);
    assert.equal(feedback.stats.correct, state.stats.correct + 1);

    const continuing = responseFor(desktop, endpoint, 'POST');
    await action(desktop, 'next').click();
    const continued = await continuing;
    assert.equal(continued.status(), 200);
    assert.equal(continued.request().postDataJSON().action, 'next');
    const next = await continued.json();
    await assertTraining(desktop, next);
    assert.notEqual(next.question.id, state.question.id);
    assert.equal(next.stats.answered, feedback.stats.answered);
    const afterDesktop = await read('/api/progress/export');

    const writesAfterReopen = [];
    mobileContext.on('request', request => {
      if (matches(request, draftPath, 'PUT')) writesAfterReopen.push(request.postDataJSON());
    });
    await mobileContext.setOffline(false);
    await mobileContext.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(server.url).origin });
    const reopened = await openPage(slug, true, mobileContext);
    await assertTraining(reopened, next);
    const archive = panel(reopened).locator('[data-wishes-previous-draft]');
    await archive.waitFor();
    const oldText = archive.getByRole('textbox', { name: 'Текст из прежнего задания', exact: true });
    assert.equal(await oldText.inputValue(), text);
    assert.ok(await oldText.evaluate(input => input.readOnly && !input.closest('form')));
    assert.equal(await field(reopened).inputValue(), '');

    await reopened.bringToFront();
    await archive.locator('[data-wishes-copy-draft]').click();
    await archive.locator('[data-wishes-copy-status]').filter({ hasText: 'Текст скопирован.' }).waitFor();
    assert.equal(await reopened.evaluate(() => navigator.clipboard.readText()), text);
    // Leave the new question open past the draft debounce after copying.
    await reopened.waitForTimeout(500);
    assert.deepEqual(submissions, []);
    assert.deepEqual(writesAfterReopen, []);
    assert.equal(await field(reopened).inputValue(), '');
    await assertEmptyDraft(engine, next);

    await reopened.goto(server.url + '/#/' + other);
    await assertTraining(reopened, otherState);
    await field(reopened).waitFor();
    assert.equal(await panel(reopened).locator('[data-wishes-previous-draft]').count(), 0);
    assert.equal(await field(reopened).inputValue(), '');
    assert.deepEqual(submissions, []);
    assert.deepEqual(writesAfterReopen, []);
    assert.deepEqual(await read(endpoint), next);
    assert.deepEqual(await read(otherEndpoint), otherState);
    const afterCopy = await read('/api/progress/export');
    assert.deepEqual(afterCopy, afterDesktop);
    assert.ok(!JSON.stringify(afterCopy).includes(text));
    assert.deepEqual(errors, []);
    console.log(slug + ' · офлайн IME, закрытие вкладки, ответ на ПК и явное копирование при возврате.');
  } finally {
    await Promise.all([mobileContext.close(), desktop.context().close()]);
  }
}

async function runLesson(content, slug, other) {
  const target = practiceEngine(content, slug);
  const endpoint = '/api/' + slug;
  const outside = await read('/api/' + other);
  const state = await prepareFinal(target, endpoint);
  const history = await read('/api/progress/export');
  const desktop = await openPage(slug, false);
  await assertFinal(desktop, state);
  const writes = [];
  const submissions = [];
  desktop.on('request', request => {
    if (matches(request, draftPath, 'PUT')) writes.push(request.postDataJSON().text);
    if (matches(request, endpoint, 'POST')) submissions.push(request.postDataJSON());
  });
  const composed = '日本語の下書き';
  await beginComposition(desktop);
  await action(desktop, 'answer').click();
  // Cross the draft debounce interval to detect any premature write, even without an answer POST.
  await desktop.waitForTimeout(500);
  assert.deepEqual(writes, []);
  assert.deepEqual(submissions, []);
  assert.deepEqual(await read(endpoint), state);
  await endComposition(desktop, composed);
  await assertSaved(desktop, target, state, composed);
  assert.deepEqual(writes, [composed]);

  await panel(desktop).locator('.wishes-exit a[href="#/today"]').click();
  await desktop.locator('.wishes-plan a[href="#/' + slug + '"]').first().click();
  await assertSaved(desktop, target, state, composed);
  await desktop.reload();
  await assertSaved(desktop, target, state, composed);

  const mobile = await openPage(slug, true);
  await assertFinal(mobile, state);
  await assertSaved(mobile, target, state, composed);
  const mobileText = '携帯から続けた文';
  await field(mobile).tap();
  await field(mobile).fill(mobileText);
  await assertSaved(mobile, target, state, mobileText);
  await focusRefresh(desktop, target, state);
  await assertSaved(desktop, target, state, mobileText);

  await conflictingDraft(desktop, mobile, target, state);
  assert.deepEqual(await read(endpoint), state);
  assert.deepEqual(await read('/api/progress/export'), history);
  assert.deepEqual(submissions, []);

  const next = await raceAnswer(desktop, mobile, target, endpoint, state);
  assert.equal(submissions.length, 1);
  // Complete the assessment and verify exactly one counted response for every issued question.
  const final = await finishRun(target, endpoint, next);
  assert.equal(final.stats.answered - state.stats.answered, final.stats.unique - state.stats.unique + 1);
  assert.equal(final.stats.correct - state.stats.correct, final.stats.answered - state.stats.answered);
  assert.equal(final.stats.finalPassed, true);
  assert.deepEqual(await read('/api/' + other), outside);
  assert.deepEqual(errors, []);
  await Promise.all([desktop.context().close(), mobile.context().close()]);
  console.log(slug + ' · ПК → 320 px → ПК · IME, Today, перезагрузка, focus, 409 и один зачёт.');
}

try {
  if (!shared) execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const content = loadLearningContent(build);
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  await runLesson(content, 'wishes', 'obligations');
  await runLesson(content, 'obligations', 'wishes');
  await runReopenedTraining(content, 'requests', 'permission');
  console.log('Chrome ' + browser.version() + ' · проверены черновики Minna I/2 13, 14 и 17.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
