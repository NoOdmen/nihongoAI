import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-assessment-'));
const build = join(workspace, 'release');
const endpoint = 'sensei-conversation';
const assessmentLabel = 'Проверка без подсказок';
const scenes = [
  {
    lesson: 'cafe-order', mode: 'check-cafe', version: 'sensei-assessment-cafe-v1',
    practiceMode: 'free', practiceHeading: 'Свободный заказ', practiceDraft: 'ホットコーヒーを',
    draft: '温かいコーヒーを',
    steps: [
      { id: 'order-tea', answer: 'ホットコーヒーを二杯お願いします。', outcome: 'accepted', label: 'Подтверждено' },
      { id: 'takeaway', answer: '持ち帰りでお願いします。', outcome: 'retry', label: 'Ответ не подошёл' },
      { id: 'no-sugar', answer: 'まだ決めていません。', outcome: 'review', label: 'Требует разбора' },
    ],
  },
  {
    lesson: 'meeting-plans', mode: 'check-meeting', version: 'sensei-assessment-meeting-v1',
    practiceMode: 'meeting', practiceHeading: 'Встреча с Sensei', practiceDraft: '駅の前で',
    draft: '東口で',
    steps: [
      { id: 'meeting-place', answer: '東口で会いましょう。', outcome: 'accepted', label: 'Подтверждено' },
      { id: 'meeting-time', answer: '午後五時にしましょう。', outcome: 'accepted', label: 'Подтверждено' },
      { id: 'meeting-confirmation', answer: 'やっぱり午後四時にしましょう。それで大丈夫です。',
        outcome: 'retry', label: 'Ответ не подошёл' },
    ],
  },
];
let server, browser, page;
let dropNextSubmit = false;
let droppedResponse;
const requests = [];
const errors = [];
const button = name => page.getByRole('button', { name, exact: true });
const heading = (name, level) => page.getByRole('heading', { name, level, exact: true });
const textbox = () => page.locator('#sensei-conversation-answer');
const report = () => page.locator('[data-assessment-report]');
const position = index => page.getByText('Шаг ' + (index + 1) + ' из 3', { exact: true });

async function api(segment) {
  const response = await fetch(server.url + '/api/' + segment);
  assert.equal(response.status, 200, segment);
  return response.json();
}

async function progress() {
  return (await api('progress/export')).senseiConversation;
}

const sceneApi = mode => api(endpoint + '?mode=' + mode);

async function use(control) {
  await control.waitFor();
  await control.focus();
  await page.keyboard.press('Enter');
}

function assertHiddenOutcome(data) {
  for (const field of ['assessmentReport', 'feedback', 'outcome', 'hint']) {
    assert.equal(Object.hasOwn(data, field), false, field);
  }
  assert.deepEqual(data.context, []);
  assert.equal(data.report, null);
}

async function assertActive(scene, index) {
  await position(index).waitFor();
  assert.equal(await report().count(), 0);
  assert.equal(await page.locator('.sensei-cafe-feedback').count(), 0);
  assert.equal(await page.getByRole('region', { name: 'Что уже обсудили' }).count(), 0);
  const line = page.getByRole('article', { name: 'Реплика Sensei' });
  assert.equal(await line.locator('[lang="ja"], .translation').count(), 0);
  assert.doesNotMatch(await line.innerText(), /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
  assert.equal(await line.getByRole('group', { name: 'По частям' }).count(), 0);
  const state = await sceneApi(scene.mode);
  assert.equal(state.scene.version, scene.version);
  assert.equal(state.scene.assessment, true);
  assert.equal(state.scene.closing, null);
  assert.equal(state.session.stepIndex, index);
  assert.equal(state.step.id, scene.steps[index].id);
  assert.deepEqual(Object.keys(state.step).sort(), ['id', 'instruction', 'line']);
  assert.deepEqual(Object.keys(state.step.line).sort(), ['audio', 'voices']);
  assert.deepEqual(Object.keys(state.step.line.audio).sort(), ['durationMs', 'label', 'url']);
  assertHiddenOutcome(state);
  return state;
}

async function playAndRepeat(url) {
  const playedBefore = await page.evaluate(() => globalThis.assessmentAudio.length);
  const play = button('Прослушать Sensei');
  const path = new URL(url, server.url).pathname;
  const loaded = page.waitForResponse(response => new URL(response.url()).pathname === path &&
    [200, 206].includes(response.status()));
  await use(play);
  assert.match((await loaded).headers()['content-type'], /^audio\/mpeg/u);
  await page.waitForFunction(count => globalThis.assessmentAudio.length === count + 1, playedBefore);
  await play.waitFor();
  await use(play);
  await page.waitForFunction(count => globalThis.assessmentAudio.length === count + 2, playedBefore);
  const played = await page.evaluate(count => globalThis.assessmentAudio.slice(count), playedBefore);
  assert.deepEqual(played.map(source => new URL(source).pathname), [path, path]);
}

async function assertStored(sessionId, count, { closed = false } = {}) {
  const history = await progress();
  const attempts = history.attempts.filter(attempt => attempt.sessionId === sessionId);
  assert.equal(attempts.length, count);
  assert.ok(attempts.every(attempt => attempt.assisted === false));
  assert.ok(attempts.every(attempt => Object.hasOwn(attempt, 'outcome') === closed));
  assert.equal((history.hints ?? []).filter(hint => hint.sessionId === sessionId).length, 0);
  assert.equal(Object.hasOwn(history.sessions.find(session => session.id === sessionId), 'facts'), false);
  return attempts;
}

async function assertNoServerHelp(state) {
  const base = { profileId: state.profileId, attemptContext: state.attemptContext, version: state.scene.version, sessionId: state.session.id };
  for (const input of [
    { ...base, action: 'hint', stepId: state.step.id, level: 1 },
    { ...base, action: 'practice', requestId: crypto.randomUUID(), itemId: 'cafe-review-drink', optionId: 'option-2' },
    { ...base, action: 'submit', requestId: crypto.randomUUID(), stepId: state.step.id,
      answer: 'ホットコーヒーを二杯お願いします。', assisted: true },
  ]) {
    const response = await fetch(server.url + '/api/' + endpoint, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    assert.equal(response.status, input.action === 'submit' ? 400 : 403, input.action);
  }
}

async function checkVoiceCommand() {
  const scene = scenes[0];
  const spoken = ['Дайте подсказку.', scene.steps[0].answer];
  let captures = 0;
  await page.route(/\/api\/sensei-conversation\?mode=check-cafe$/u, async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, json: { ...data, voice: { ...data.voice, transcription: true, streaming: true } } });
  });
  await page.route('**/api/sensei-conversation/transcribe', async route => {
    const request = route.request();
    const headers = request.headers();
    const expectedLanguage = captures === 0 ? 'ru' : 'ja';
    const text = spoken[captures++];
    assert.ok(text);
    assert.ok(request.postDataBuffer()?.length);
    assert.match(headers['content-type'], /^audio\/(ogg|webm|mp4)(?:;|$)/u);
    assert.equal(headers['x-nihongo-voice-language'], expectedLanguage);
    assert.equal(headers['x-nihongo-step-id'], scene.steps[0].id);
    await route.fulfill({ json: {
      profileId: headers['x-nihongo-profile-id'],
      sessionId: headers['x-nihongo-session-id'],
      stepId: headers['x-nihongo-step-id'],
      language: expectedLanguage,
      text,
    } });
  });
  await page.goto(server.url + '/#/lesson/' + scene.lesson + '?conversation=' + scene.mode);
  const state = await assertActive(scene, 0);
  const language = page.getByLabel('Язык распознавания', { exact: true });
  const voice = page.locator('.sensei-conversation-voice');
  await button('Говорить в потоке').waitFor();
  await textbox().fill(scene.draft);
  for (const [index, choice] of ['ru', 'ja'].entries()) {
    await language.selectOption(choice);
    await use(button('Начать запись'));
    await button('Остановить запись').waitFor();
    // Let the browser accumulate a nonempty clip from its emulated microphone.
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
    await use(button('Остановить запись'));
    await use(button('Распознать на этом устройстве'));
    const insert = voice.getByRole('button', { name: 'Вставить текст', exact: true });
    await insert.waitFor();
    assert.equal(await voice.locator('.sensei-voice-transcript').innerText(), spoken[index]);
    await use(insert);
    assert.equal(await textbox().inputValue(), index === 0 ? scene.draft : spoken[index]);
    assert.equal(await heading('Распознана голосовая команда', 3).isVisible(), false);
    assert.equal(await button('Подсказка').count(), 0);
    assert.equal(await report().count(), 0);
  }
  assert.equal(captures, 2);
  await assertStored(state.session.id, 0);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    globalThis.assessmentAudio = [];
    document.addEventListener('playing', event => {
      if (event.target.currentSrc) globalThis.assessmentAudio.push(event.target.currentSrc);
    }, true);
  });
  await page.route(/\/api\/sensei-conversation(?:\?|$)/u, async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.continue();
    const input = request.postDataJSON();
    requests.push(input);
    if (input.action !== 'submit' || !dropNextSubmit) return route.continue();
    dropNextSubmit = false;
    const committed = await route.fetch();
    assert.equal(committed.status(), 200);
    droppedResponse = await committed.json();
    await route.abort('failed');
  });
  const baseline = await api('progress/export');

  for (const scene of scenes) {
    const lessonPath = '/#/lesson/' + scene.lesson;
    const practicePath = lessonPath + '?conversation=' + scene.practiceMode;
    await page.goto(server.url + practicePath);
    await heading(scene.practiceHeading, 1).waitFor();
    await use(button('Начать разговор'));
    await textbox().fill(scene.practiceDraft);
    const practice = await sceneApi(scene.practiceMode);

    await page.goto(server.url + lessonPath);
    const enter = page.getByRole('link', { name: assessmentLabel, exact: true });
    await enter.waitFor();
    const checkHash = lessonPath.slice(1) + '?conversation=' + scene.mode;
    assert.equal(await enter.getAttribute('href'), checkHash);
    await use(enter);
    await heading(assessmentLabel, 1).waitFor();
    assert.equal(new URL(page.url()).hash, checkHash);
    await use(button('Начать проверку'));
    const first = await assertActive(scene, 0);
    assert.equal(await button('Словарь').count(), 0);
    assert.notEqual(first.session.id, practice.session.id);
    const sessionId = first.session.id;
    await assertNoServerHelp(first);
    assert.equal(await textbox().inputValue(), '');
    await playAndRepeat(first.step.line.audio.url);

    await textbox().fill(scene.draft);
    await use(button('Дай подумать'));
    await heading('Пауза', 3).waitFor();
    assert.equal(await heading('Пауза', 3).evaluate(node => document.activeElement === node), true);
    assert.equal(await button('Подсказка').count(), 0);
    assert.equal(await button('Ещё подсказка').count(), 0);
    assert.equal(await button('Словарь').count(), 0);
    assert.equal(await textbox().inputValue(), scene.draft);
    await use(button('Ответить текстом'));
    assert.equal(await textbox().evaluate(node => document.activeElement === node), true);
    assert.equal(await textbox().inputValue(), scene.draft);
    await page.reload();
    assert.equal((await assertActive(scene, 0)).session.id, sessionId);
    assert.equal(await textbox().inputValue(), scene.draft);
    assert.equal(await heading('Пауза', 3).isVisible(), false);
    await assertStored(sessionId, 0);

    for (const [index, step] of scene.steps.entries()) {
      const drop = scene.mode === 'check-cafe' && index === 0;
      dropNextSubmit = drop;
      await textbox().fill(step.answer);
      await use(button('Отправить ответ'));
      if (drop) {
        await button('Повторить отправку').waitFor();
        await page.getByText('Подтверждение потеряно. Можно повторить отправку.', { exact: true }).waitFor();
        assert.equal(await textbox().inputValue(), step.answer);
        assert.equal(droppedResponse.session.stepIndex, 1);
        assertHiddenOutcome(droppedResponse);
        const original = requests.at(-1);
        await assertStored(sessionId, 1);
        await use(button('Повторить отправку'));
        await position(1).waitFor();
        assert.deepEqual(requests.at(-1), original);
      }
      if (index + 1 < scene.steps.length) {
        const next = await assertActive(scene, index + 1);
        assert.equal(next.session.id, sessionId);
        assert.equal(await textbox().inputValue(), '');
        await assertStored(sessionId, index + 1);
      }
    }

    await heading('Проверка завершена', 3).waitFor();
    await report().waitFor();
    assert.equal(await report().locator('[data-assessment-step]').count(), 3);
    for (const step of scene.steps) {
      const result = report().locator('[data-assessment-step="' + step.id + '"]');
      assert.equal(await result.getByText(step.label, { exact: true }).isVisible(), true);
    }
    const attempts = await assertStored(sessionId, 3, { closed: true });
    assert.deepEqual(attempts.map(({ stepId, outcome }) => [stepId, outcome]),
      scene.steps.map(step => [step.id, step.outcome]));
    await page.reload();
    await report().waitFor();

    await use(button('Начать заново'));
    const restarted = await assertActive(scene, 0);
    assert.notEqual(restarted.session.id, sessionId);
    assert.equal(await textbox().inputValue(), '');
    await assertStored(restarted.session.id, 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

    await page.goto(server.url + practicePath);
    await position(0).waitFor();
    assert.equal((await sceneApi(scene.practiceMode)).session.id, practice.session.id);
    assert.equal(await textbox().inputValue(), scene.practiceDraft);
    assert.equal(await report().count(), 0);
    await use(button('Дай подумать'));
    await heading('Пауза', 3).waitFor();
    assert.equal(await button('Подсказка').isEnabled(), true);
  }

  await checkVoiceCommand();
  const final = await api('progress/export');
  assert.deepEqual(final.attempts, baseline.attempts);
  assert.deepEqual(final.memory, baseline.memory);
  assert.deepEqual(final.senseiCafe, baseline.senseiCafe);
  assert.equal(final.senseiConversation.attempts.length, 6);
  assert.equal(requests.filter(request => request.action === 'submit').length, 7);
  assert.equal(requests.some(request => request.action === 'hint'), false);
  assert.deepEqual(errors, []);
  console.log('В Chromium на 320 px проверены обе сцены, аудио, клавиатура, пауза, черновик, повтор HTTP и раздельный прогресс.');
  console.log('Видна кнопка потокового ввода. Эмулированный микрофон и контролируемый ответ распознавания подтвердили запрет голосовой подсказки и ручную вставку ответа.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
