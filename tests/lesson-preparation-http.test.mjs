import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { DatabaseSync } from 'node:sqlite';
import { progressFilename } from '../lib/profile.mjs';

const root = resolve(import.meta.dirname, '..');
const lesson13 = 'n5-wishes-and-purpose';
const lesson14 = 'n4-requests-help-and-actions';
const preparation = '/api/lesson-preparation';
const wishes = '/api/wishes';
const forbiddenKeys = /"(?:answers|acceptedAnswers|answerKey|correctOption|correctIndex|transcript)"\s*:/u;
const counterNames = ['answered', 'correct', 'skipped', 'review'];

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-lesson-preparation-http-'));
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  async function start() {
    await server?.stop();
    server = undefined;
    server = await launch(root, directory);
  }

  async function request(path, body) {
    const response = await fetch(server.url + path, {
      signal: AbortSignal.timeout(8000),
      ...(body === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }

  async function ok(path, body) {
    const { status, data } = await request(path, body);
    assert.equal(status, 200, JSON.stringify(data));
    return data;
  }

  async function view(topicId, body) {
    const path = body === undefined ? preparation + '?' + new URLSearchParams({ topic: topicId }) : preparation;
    const data = await ok(path, body);
    verifyView(data, topicId);
    return data;
  }

  await start();
  return { start, request, ok, view, directory };
}

function verifyView(data, topicId) {
  assert.equal(data.topicId, topicId);
  for (const field of ['profileId', 'attemptContext', 'version', 'itemId']) {
    assert.ok(typeof data[field] === 'string' && data[field].trim(), field);
  }
  for (const field of ['revision', 'position', 'total']) {
    assert.ok(Number.isSafeInteger(data[field]) && data[field] >= 0, field);
  }
  assert.ok(['words', 'kanji', 'complete'].includes(data.phase), data.phase);
  assert.ok(['study', 'question', 'feedback', 'summary'].includes(data.step), data.step);
  assert.ok(Array.isArray(data.actions) && data.actions.every(action => typeof action === 'string'));
  for (const field of counterNames) {
    assert.ok(Number.isSafeInteger(data.stats[field]) && data.stats[field] >= 0, field);
  }
  assert.doesNotMatch(JSON.stringify(data), forbiddenKeys);

  if (data.step === 'study') {
    assert.ok(data.actions.includes('next'));
    for (const field of ['term', 'reading', 'meaning', 'example', 'translation']) {
      assert.ok(typeof data.card[field] === 'string' && data.card[field].trim(), field);
    }
    assert.ok(Array.isArray(data.card.kanji));
    for (const sign of data.card.kanji) {
      for (const field of ['character', 'reading', 'meaning']) {
        assert.ok(typeof sign[field] === 'string' && sign[field].trim(), field);
      }
    }
  }
  if (data.step === 'question') {
    assert.ok(data.actions.includes('answer') && data.actions.includes('skip'));
    assert.equal(data.card, undefined);
    assert.equal(data.feedback, undefined);
    assert.doesNotMatch(JSON.stringify(data), /"(?:expected|explanation|solution)"\s*:/u);
    const question = data.question;
    assert.ok(Object.keys(question).every(key => ['kind', 'prompt', 'ja', 'options', 'audio'].includes(key)));
    assert.ok(typeof question.prompt === 'string' && question.prompt.trim());
    assert.ok(['choice', 'input'].includes(question.kind), question.kind);
    if (question.kind === 'choice') {
      assert.ok(Array.isArray(question.options) && question.options.length >= 2);
      assert.ok(question.options.every(option => typeof option === 'string' && option.trim()));
      assert.equal(new Set(question.options).size, question.options.length);
    } else {
      assert.equal(question.options, undefined);
    }
    if (question.ja !== undefined) assert.equal(typeof question.ja, 'string');
    if (question.audio !== undefined) {
      assert.equal(typeof question.audio, 'string');
      assert.match(question.audio, /^\/(?!\/)[^\s]+$/u);
      assert.ok(question.ja === undefined || question.ja === '');
    }
  }
  if (data.step === 'feedback') {
    assert.ok(data.actions.includes('next'));
    assert.ok(['correct', 'review', 'skipped'].includes(data.feedback.status));
    for (const field of ['expected', 'explanation']) {
      if (data.feedback[field] !== undefined) assert.equal(typeof data.feedback[field], 'string', field);
    }
  }
  if (data.step === 'summary') {
    assert.equal(data.phase, 'complete');
    assert.ok(data.actions.includes('repeat'));
  }
}

function command(view, action, fields = {}) {
  const { topicId, profileId, attemptContext, version, revision, itemId } = view;
  return { topicId, profileId, attemptContext, version, revision, requestId: randomUUID(), itemId, action, ...fields };
}

function wishesCommand(view, action, fields = {}) {
  const { profileId, attemptContext, version, revision } = view;
  return { profileId, attemptContext, version, revision, requestId: randomUUID(), action, ...fields };
}

async function take(server, view, action, fields) {
  assert.ok(view.actions.includes(action), view.phase + '/' + view.step + ': ' + action);
  const result = await server.view(view.topicId, command(view, action, fields));
  assert.equal(result.revision, view.revision + 1);
  assert.equal(result.profileId, view.profileId);
  return result;
}

async function firstQuestion(server, view) {
  for (let transitions = 0; view.step !== 'question'; transitions++) {
    assert.ok(transitions < 100, 'Учебные карточки не сменились вопросом');
    assert.equal(view.step, 'study');
    const before = view;
    view = await take(server, view, 'next');
    assert.deepEqual(view.stats, before.stats);
  }
  return view;
}

async function answerQuestion(server, view) {
  const { question } = view;
  const answer = question.kind === 'choice' ? question.options[0] : 'これは試験用の回答です';
  if (question.audio) {
    assert.equal((await server.request(preparation, command(view, 'answer', { answer }))).status, 409);
  }
  const feedback = await take(server, view, 'answer', { answer, ...(question.audio ? { heard: true } : {}) });
  assert.equal(feedback.step, 'feedback');
  assert.ok(['correct', 'review'].includes(feedback.feedback.status));
  assert.equal(feedback.stats.answered, view.stats.answered + 1);
  const correct = Number(feedback.feedback.status === 'correct');
  assert.equal(feedback.stats.correct, view.stats.correct + correct);
  assert.equal(feedback.stats.review, view.stats.review + 1 - correct);
  return feedback;
}

async function finishPreparation(server, view) {
  const exercised = new Set();
  const studied = new Set();
  let listeningQuestions = 0;
  for (let transitions = 0; view.step !== 'summary'; transitions++) {
    assert.ok(transitions < 300, 'Тренировка не дошла до итогов');
    if (view.step === 'study') studied.add(view.phase);
    if (view.step === 'study' || view.step === 'feedback') {
      view = await take(server, view, 'next');
      continue;
    }
    assert.equal(view.step, 'question');
    if (view.question.audio !== undefined) listeningQuestions++;
    const before = view;
    if (exercised.has(view.phase)) {
      view = await take(server, view, 'skip');
      assert.equal(view.step, 'feedback');
      assert.equal(view.feedback.status, 'skipped');
      assert.equal(view.stats.correct, before.stats.correct);
    } else {
      exercised.add(view.phase);
      view = await answerQuestion(server, view);
    }
  }
  assert.deepEqual(studied, new Set(['words', 'kanji']));
  assert.deepEqual(exercised, studied);
  assert.ok(listeningQuestions > 0, 'Урок не выдал ни одной слуховой пробы');
  return view;
}

function sameContent(actual, previous) {
  assert.deepEqual(actual, { ...previous, revision: actual.revision });
}

test('Переиздание сохраняет прежний снимок, а ссылка возврата ограничена текущей темой', async t => {
  const server = await fixture(t);
  const first = await server.view(lesson14);
  for (const origin of ['https://example.invalid/', '#/recovery-practice/practice-n4-minna-16-listening',
    '#/recovery-practice/practice-n4-minna-14-writing?key=x']) {
    assert.equal((await server.request(preparation, command(first, 'next', { origin }))).status, 400);
  }
  const origin = '#/recovery-practice/practice-n4-minna-14-writing?from=course&session=10&remaining=7';
  const second = await take(server, first, 'next', { origin });
  const dashboard = await server.ok('/api/study-plan?mode=today&home=1');
  assert.equal(dashboard.preparations.find(item => item.topicId === lesson14).origin, origin);
  const db = new DatabaseSync(join(server.directory, progressFilename));
  try {
    const snapshot = () => JSON.parse(db.prepare('SELECT state_json FROM wishes_state WHERE lesson_key = ?').get(lesson14).state_json);
    const prior = snapshot();
    prior.preparation.version = 'earlier-edition';
    db.prepare('UPDATE wishes_state SET state_json = ? WHERE lesson_key = ?').run(JSON.stringify(prior), lesson14);
    const newEdition = await server.view(lesson14);
    assert.ok(newEdition.editionNotice);
    assert.equal(newEdition.revision, second.revision);
    assert.deepEqual(snapshot(), prior);
    await take(server, newEdition, 'next');
    assert.deepEqual(snapshot().preparationArchive, [prior.preparation]);
    assert.equal(snapshot().preparation.version, second.version);
  } finally { db.close(); }
});

test('Подготовка отклоняет устаревшие и конкурирующие запросы, разбор переживает перезапуск', async t => {
  const server = await fixture(t);
  assert.equal((await server.request(preparation + '?topic=missing-lesson')).status, 404);
  const initial = await server.view(lesson13);
  assert.equal(initial.phase, 'words');
  assert.equal(initial.step, 'study');
  for (const field of counterNames) assert.equal(initial.stats[field], 0, field);
  assert.deepEqual(await server.view(lesson13), initial);
  assert.equal(initial.profileId, (await server.ok('/api/session')).profileId);
  assert.equal((await server.request(preparation, command(initial, 'answer', { answer: initial.card.term }))).status, 409);
  assert.deepEqual(await server.view(lesson13), initial);

  const question = await firstQuestion(server, initial);
  assert.deepEqual(await server.view(lesson13), question);
  for (const changes of [
    { revision: question.revision + 1 },
    { version: question.version + '-old' },
    { attemptContext: question.attemptContext.slice(0, -1) + (question.attemptContext.endsWith('a') ? 'b' : 'a') },
    { itemId: 'stale-preparation-question' },
  ]) {
    assert.equal((await server.request(preparation, command(question, 'skip', changes))).status, 409);
  }
  assert.equal((await server.request(preparation, command(question, 'skip', { extra: true }))).status, 400);
  assert.deepEqual(await server.view(lesson13), question);

  const clients = [command(question, 'skip'), command(question, 'skip')];
  const replies = await Promise.all(clients.map(input => server.request(preparation, input)));
  assert.deepEqual(replies.map(reply => reply.status).sort(), [200, 409]);
  const acceptedIndex = replies.findIndex(reply => reply.status === 200);
  const accepted = replies[acceptedIndex].data;
  verifyView(accepted, lesson13);
  assert.equal(accepted.revision, question.revision + 1);
  assert.equal(accepted.step, 'feedback');
  assert.equal(accepted.feedback.status, 'skipped');
  assert.equal(accepted.stats.skipped, question.stats.skipped + 1);
  assert.equal(accepted.stats.correct, question.stats.correct);
  assert.deepEqual(await server.view(lesson13, clients[acceptedIndex]), accepted);

  await server.start();
  const resumed = await server.view(lesson13);
  assert.notEqual(resumed.attemptContext, accepted.attemptContext);
  assert.deepEqual(resumed, { ...accepted, attemptContext: resumed.attemptContext });
  assert.equal((await server.request(preparation, command(accepted, 'next'))).status, 409);
  assert.deepEqual(await server.view(lesson13), resumed);
  await take(server, resumed, 'next');
});

test('Подготовка уроков 13 и 14 хранится раздельно, попытки wishes сохраняются', async t => {
  const server = await fixture(t);
  const intro = await server.ok(wishes);
  const first = await server.ok(wishes, wishesCommand(intro, 'start'));
  assert.equal(first.step, 'question');
  const bank = JSON.parse(await readFile(join(root, 'knowledge', 'wishes-start.json'), 'utf8'));
  const item = bank.items.find(row => row.id === first.question.id);
  assert.ok(item, first.question.id);
  const oldAttempt = wishesCommand(first, 'answer', { questionId: item.id, answer: item.answers[0] });
  const wishesFeedback = await server.ok(wishes, oldAttempt);
  assert.equal(wishesFeedback.version, 'wishes-v1');
  assert.equal(wishesFeedback.step, 'feedback');
  assert.equal(wishesFeedback.feedback.status, 'correct');

  const initial13 = await server.view(lesson13);
  assert.equal(initial13.revision, wishesFeedback.revision);
  const initial14 = await server.view(lesson14);
  assert.equal(initial14.phase, 'words');
  assert.equal(initial14.step, 'study');
  assert.notEqual(initial14.revision, initial13.revision);
  assert.equal(initial14.profileId, initial13.profileId);

  const skipped14 = await take(server, initial14, 'skip-phase');
  assert.equal(skipped14.phase, 'kanji');
  assert.equal(skipped14.stats.correct, initial14.stats.correct);
  const question14 = await firstQuestion(server, skipped14);
  const feedback14 = await answerQuestion(server, question14);
  assert.deepEqual(await server.view(lesson13), initial13);
  assert.deepEqual(await server.ok(wishes), wishesFeedback);

  const summary13 = await finishPreparation(server, initial13);
  assert.deepEqual(await server.view(lesson14), feedback14);
  const afterPreparation = await server.ok(wishes);
  assert.equal(afterPreparation.revision, summary13.revision);
  sameContent(afterPreparation, wishesFeedback);
  assert.deepEqual(await server.ok(wishes, oldAttempt), afterPreparation);

  const continued = await server.ok(wishes, wishesCommand(afterPreparation, 'next'));
  assert.equal(continued.revision, summary13.revision + 1);
  assert.equal(continued.step, 'question');
  assert.equal(continued.stats.answered, wishesFeedback.stats.answered);
  assert.equal(continued.stats.correct, wishesFeedback.stats.correct);
  assert.equal((await server.request(preparation, command(summary13, 'repeat'))).status, 409);
  const saved = await server.view(lesson13);
  assert.equal(saved.revision, continued.revision);
  sameContent(saved, summary13);
  assert.deepEqual(await server.view(lesson14), feedback14);

  const repeated = await take(server, saved, 'repeat');
  assert.equal(repeated.phase, 'words');
  assert.equal(repeated.step, 'study');
  sameContent(await server.ok(wishes), continued);
});

test('Практика урока 14 хранит подготовку старой версии и исключает команды урока 13', async t => {
  const server = await fixture(t);
  const path = '/api/requests';
  const intro13 = await server.ok(wishes);
  const intro14 = await server.ok(path);
  assert.equal(intro14.version, 'requests-v1');
  assert.equal(intro14.stats.total, 117);
  assert.notEqual(intro13.attemptContext, intro14.attemptContext);
  const begin = wishesCommand(intro14, 'start');
  const obligations = '/api/obligations';
  const intro17 = await server.ok(obligations);
  assert.equal(intro17.profileId, intro14.profileId);
  assert.equal(intro17.revision, intro14.revision);
  for (const version of [intro14.version, intro17.version]) {
    const rejected = await server.request(obligations, { ...begin, version });
    assert.equal(rejected.status, 409);
    assert.equal(rejected.data.code, 'stale_session');
  }
  assert.deepEqual(await server.ok(path), intro14);
  assert.deepEqual(await server.ok(obligations), intro17);
  assert.equal((await server.request(wishes, begin)).status, 409);
  assert.equal((await server.request(path, { ...begin, attemptContext: intro13.attemptContext })).status, 409);
  const preparation14 = await take(server, await server.view(lesson14), 'next');
  assert.equal((await server.request(path, begin)).status, 409);
  const database = new DatabaseSync(join(server.directory, progressFilename));
  try {
    // v47 before this practice shipped only persisted the two preparation phases here.
    const row = database.prepare('SELECT state_json FROM wishes_state WHERE lesson_key = ?').get(lesson14);
    const { preparation, preparationOrigin } = JSON.parse(row.state_json);
    database.prepare('UPDATE wishes_state SET state_json = ? WHERE lesson_key = ?')
      .run(JSON.stringify({ preparation, preparationOrigin }), lesson14);
  } finally { database.close(); }
  await server.start();
  const after = await server.ok(path);
  assert.equal(after.step, 'intro');
  assert.equal(after.revision, preparation14.revision);
  const start = wishesCommand(after, 'start');
  const first = await server.ok(path, start);
  assert.deepEqual(await server.ok(path, start), first);
  assert.equal(first.step, 'question');
  assert.match(first.question.id, /^requests-intro-/u);
  assert.doesNotMatch(JSON.stringify(first), forbiddenKeys);
  const other = await server.ok(wishes);
  const second = await server.ok(wishes, wishesCommand(other, 'start', { requestId: start.requestId }));
  assert.match(second.question.id, /^wishes-intro-/u);
  assert.deepEqual(await server.ok(path), first);
  const again = await server.view(lesson14);
  sameContent(again, { ...preparation14, attemptContext: again.attemptContext });
  assert.equal(again.revision, first.revision);
  const helped = await server.ok(path, wishesCommand(first, 'help'));
  assert.ok(helped.help?.example);
  assert.equal((await server.request(preparation, command(again, 'skip-phase'))).status, 409);
  await take(server, await server.view(lesson14), 'skip-phase');
  sameContent(await server.ok(path), helped);
  assert.deepEqual(await server.ok(wishes), second);
});
