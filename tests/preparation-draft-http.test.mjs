import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openAnswerDrafts } from '../lib/answer-drafts.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { createLessonPreparation } from '../lib/lesson-preparation.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { migrateProgress } from '../lib/schema.mjs';
import { openWishesProgress } from '../lib/wishes-progress.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const lesson13 = 'n5-wishes-and-purpose';
const lesson14 = 'n4-requests-help-and-actions';
const empty = { revision: 0, generation: 0, text: null, previousText: null };
const unavailable = { status: 200, data: { draft: empty, available: false } };
const binding = ({ profileId, version, attemptContext, itemId, topicId }) =>
  ({ profileId, version, attemptContext, exerciseId: itemId, lessonId: topicId, mode: 'preparation' });
const stored = ({ version, itemId, topicId }) => ({ mode: 'guided', version, exerciseId: 'preparation:' + topicId + ':' + itemId });
const receipt = ({ profileId, itemId, attemptContext }, writer, { revision, generation }) =>
  ({ profileId, itemId, attemptContext, writer, revision, generation });

function command({ profileId, version, attemptContext, topicId, itemId, revision }, action, fields = {}) {
  return { profileId, version, attemptContext, topicId, itemId, revision, requestId: randomUUID(), action, ...fields };
}

async function fixture(t) {
  const temp = await realpath(tmpdir());
  const directory = await mkdtemp(join(temp, 'nihongo-preparation-draft-'));
  assert.equal(dirname(directory), temp);
  const original = join(directory, 'original');
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  async function restart(profile = original) {
    await server?.stop();
    server = undefined;
    server = await launch(root, profile);
  }
  async function call(path, body, method = body === undefined ? 'GET' : 'POST') {
    const response = await fetch(server.url + '/api/' + path, {
      method, signal: AbortSignal.timeout(8000),
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  const prep = body => call('lesson-preparation', body);
  async function ok(path, body) {
    const result = await call(path, body);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data;
  }
  const view = (topicId = lesson13) => ok('lesson-preparation?' + new URLSearchParams({ topic: topicId }));
  const act = (head, action, fields) => ok('lesson-preparation', command(head, action, fields));
  const read = fields => call('answer-draft?' + new URLSearchParams(fields));
  const write = fields => call('answer-draft', fields, 'PUT');
  await restart();
  return { directory, original, restart, prep, view, act, read, write, ok };
}

async function until(api, first, matches) {
  let head = first;
  for (let count = 0; count < 90; count++) {
    if (matches(head)) return head;
    assert.notEqual(head.step, 'summary');
    head = await api.act(head, head.step === 'question' ? 'skip' : 'next');
  }
  assert.fail('Ожидаемый шаг подготовки недоступен.');
}

const isTextQuestion = head => head.step === 'question' && head.question?.kind === 'input' && !head.question.audio;

test('Письменный черновик подготовки имеет свою ревизию и потребляется один раз', async t => {
  const api = await fixture(t);
  const study = await api.view();
  const writer = randomUUID();
  const save = (head, text, revision = 0, by = writer) =>
    api.write({ ...binding(head), text, revision, writer: by });
  assert.equal(study.step, 'study');
  assert.deepEqual(await api.read(binding(study)), unavailable);
  assert.equal((await save(study, '下書き')).data.code, 'stale_question');

  const choice = await until(api, study, head => head.step === 'question');
  assert.equal(choice.question.kind, 'choice');
  assert.ok(choice.question.audio);
  assert.deepEqual(await api.read(binding(choice)), unavailable);
  assert.equal((await save(choice, '下書き')).data.code, 'stale_question');
  const choiceAttempt = command(choice, 'answer', { answer: choice.question.options[0], heard: true,
    draft: receipt(choice, writer, empty) });
  assert.equal((await api.prep(choiceAttempt)).data.code, 'preparation_changed');
  assert.deepEqual(await api.view(), choice);

  const first = await until(api, choice, isTextQuestion);
  assert.equal(first.phase, 'words');
  assert.ok(first.revision > 0);
  assert.deepEqual(await api.read(binding(first)), { status: 200, data: { draft: empty, available: true } });
  const unrelated = await api.view(lesson14);
  const before = await api.ok('progress/export');
  const choices = [
    { text: '第一の下書き', writer },
    { text: '第二の下書き', writer: randomUUID() },
  ];
  const concurrent = await Promise.all(choices.map(change => save(first, change.text, 0, change.writer)));
  assert.deepEqual(concurrent.map(({ status }) => status).sort(), [200, 409]);
  const wonAt = concurrent.findIndex(({ status }) => status === 200);
  const winner = choices[wonAt];
  const winnerResult = concurrent[wonAt];
  const other = choices[1 - wonAt];
  assert.equal(winnerResult.data.draft.revision, 1);
  assert.deepEqual(concurrent[1 - wonAt].data.draft, winnerResult.data.draft);
  assert.deepEqual(await save(first, winner.text, 0, winner.writer), winnerResult);
  const newer = await save(first, other.text, 1, other.writer);
  assert.equal(newer.status, 200);
  assert.equal(newer.data.draft.revision, 2);
  assert.deepEqual(await api.view(), first);
  assert.deepEqual(await api.view(lesson14), unrelated);
  assert.deepEqual(await api.ok('progress/export'), before);

  const badProfile = await api.read({ ...binding(first), profileId: randomUUID() });
  assert.equal(badProfile.status, 409);
  assert.equal(badProfile.data.code, 'profile_changed');
  const badVersion = await api.read({ ...binding(first), version: 'obsolete-v1' });
  assert.equal(badVersion.status, 409);
  assert.equal(badVersion.data.code, 'stale_session');
  assert.deepEqual(await api.read({ ...binding(unrelated), exerciseId: first.itemId }), unavailable);
  assert.equal((await api.read({ ...binding(first), mode: 'practice' })).data.code, 'stale_session');

  const draft = receipt(first, winner.writer, winnerResult.data.draft);
  const answer = command(first, 'answer', { answer: winner.text, draft });
  for (const changes of [{ generation: 1 }, { itemId: choice.itemId }, { attemptContext: unrelated.attemptContext }]) {
    const rejected = await api.prep({ ...answer, draft: { ...draft, ...changes } });
    assert.equal(rejected.status, 409);
    assert.equal(rejected.data.code, 'stale_draft');
  }
  assert.equal((await api.prep({ ...command(first, 'skip'), draft })).status, 400);
  assert.deepEqual(await api.view(), first);
  const [submitted, replayed] = await Promise.all([api.prep(answer), api.prep(answer)]);
  assert.deepEqual(replayed, submitted);
  assert.equal(submitted.status, 200);
  assert.equal(submitted.data.revision, first.revision + 1);
  assert.equal(submitted.data.stats.answered, first.stats.answered + 1);
  assert.deepEqual(await api.read(binding(first)), unavailable);
  assert.equal((await api.prep({ ...answer, requestId: randomUUID() })).data.code, 'preparation_changed');
  assert.equal((await save(first, other.text, 2, other.writer)).data.code, 'stale_question');
  {
    using database = new DatabaseSync(join(api.original, progressFilename), { readOnly: true });
    assert.deepEqual(openAnswerDrafts(database).get(stored(first)), {
      revision: 3, generation: 1, text: null, previousText: other.text,
    });
  }

  const next = await api.act(submitted.data, 'next');
  assert.ok(isTextQuestion(next));
  assert.notEqual(next.itemId, first.itemId);
  assert.deepEqual((await api.read(binding(next))).data.draft, empty);
  assert.equal((await save(next, '提出しない文')).status, 200);
  const skipped = await api.act(next, 'skip');
  assert.equal(skipped.feedback.status, 'skipped');
  assert.deepEqual(await api.read(binding(next)), unavailable);
  assert.equal((await save(next, '遅い変更', 1)).data.code, 'stale_question');

  const words = await api.act(skipped, 'next');
  const kanji = await until(api, await api.act(words, 'skip-phase'), isTextQuestion);
  assert.equal(kanji.phase, 'kanji');
  assert.deepEqual((await api.read(binding(kanji))).data.draft, empty);
  assert.equal((await save(kanji, 'かんじ')).status, 200);
  const oldClient = await api.act(kanji, 'answer', { answer: 'かんじ' });
  assert.equal(oldClient.step, 'feedback');
  assert.equal(oldClient.stats.answered, kanji.stats.answered + 1);
  {
    using database = new DatabaseSync(join(api.original, progressFilename), { readOnly: true });
    assert.deepEqual(openAnswerDrafts(database).get(stored(kanji)), { ...empty, revision: 2, generation: 1 });
  }
  const last = await api.act(oldClient, 'next');
  const summary = await api.act(last, 'skip-phase');
  const round = await until(api, await api.act(summary, 'repeat'), isTextQuestion);
  assert.equal(round.phase, first.phase);
  assert.equal(round.position, first.position);
  assert.notEqual(round.itemId, first.itemId);
  assert.deepEqual((await api.read(binding(round))).data.draft, empty);
  assert.equal((await save(first, '古いツアー', 3)).data.code, 'stale_question');
});

test('Резерв возвращает прежний черновик подготовки, а старые GET, PUT и квитанция закрыты', async t => {
  const api = await fixture(t);
  const head = await until(api, await api.view(lesson14), isTextQuestion);
  const writer = randomUUID();
  const fields = { ...binding(head), writer, revision: 0, text: '復元する下書き' };
  const saved = await api.write(fields);
  assert.equal(saved.status, 200);
  const backup = join(api.directory, 'backup');
  const restored = join(api.directory, 'restored');
  await backupProfile(api.original, backup);
  const replaced = await api.write({ ...fields, revision: 1, text: '保存後の変更' });
  assert.equal(replaced.status, 200);
  await restoreProfile(backup, restored);
  await api.restart(restored);

  const fresh = await api.view(lesson14);
  assert.equal(fresh.itemId, head.itemId);
  assert.equal(fresh.revision, head.revision);
  assert.equal(fresh.profileId, head.profileId);
  assert.notEqual(fresh.attemptContext, head.attemptContext);
  const read = await api.read(binding(fresh));
  assert.equal(read.status, 200);
  assert.deepEqual(read.data, { draft: saved.data.draft, available: true });
  assert.equal((await api.read(binding(head))).data.code, 'stale_session');
  assert.equal((await api.write({ ...fields, revision: 1 })).data.code, 'stale_session');

  const draft = receipt(head, writer, saved.data.draft);
  const grade = command(fresh, 'answer', { answer: fields.text, draft });
  assert.equal((await api.prep(grade)).data.code, 'stale_draft');
  assert.deepEqual(await api.view(lesson14), fresh);
  const submitted = await api.prep({ ...grade, draft: receipt(fresh, writer, read.data.draft) });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.data.stats.answered, fresh.stats.answered + 1);
  assert.deepEqual(await api.read(binding(fresh)), unavailable);
  using database = new DatabaseSync(join(restored, progressFilename), { readOnly: true });
  assert.deepEqual(openAnswerDrafts(database).get(stored(fresh)), { ...empty, revision: 2, generation: 1 });
});

test('Транзакция SQLite в памяти сохраняет снимок и потребляет только действительный черновик', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const answerDrafts = openAnswerDrafts(database);
  const progress = openWishesProgress(database, answerDrafts);
  const profileId = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1').get().id;
  const lesson = createLessonPreparation(lesson13, [{
    term: '野菜', reading: 'やさい', meaning: 'овощи', example: '野菜です。', translation: 'Овощи.',
    kanji: [],
  }]);
  const initial = lesson.view(null);
  const prepare = { ...initial, profileId, revision: 0, attemptContext: 'mem' };
  const next = command(prepare, 'next');
  const safe = progress.record(next, state => ({ preparation: lesson.advance(state?.preparation ?? null, next) }), lesson13);
  const question = { ...lesson.view(safe.state.preparation), profileId, revision: safe.revision, attemptContext: 'mem' };
  assert.ok(isTextQuestion(question));
  const key = stored(question);
  const writer = randomUUID();
  assert.equal(answerDrafts.save({ ...key, revision: 0, text: 'やさい', writer }, () => true).draft.revision, 1);
  const input = command(question, 'answer', { answer: 'やさい', draft: receipt(question, writer,
    { revision: 1, generation: 0 }) });
  const transition = state => ({ preparation: lesson.advance(state.preparation, input) });
  const wrongGeneration = { ...input, draft: { ...input.draft, generation: 1 } };
  assert.deepEqual(progress.record(wrongGeneration, transition, lesson13, () => key), { staleDraft: true });
  assert.deepEqual(progress.get(lesson13), safe);
  assert.equal(answerDrafts.get(key).text, 'やさい');
  const result = progress.record(input, transition, lesson13, () => key);
  assert.equal(lesson.view(result.state.preparation).stats.answered, 1);
  assert.deepEqual(progress.record(input, transition, lesson13, () => key), result);
  assert.deepEqual(answerDrafts.get(key), { ...empty, revision: 2, generation: 1 });
});
