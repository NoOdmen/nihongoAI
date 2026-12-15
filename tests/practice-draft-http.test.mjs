import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openAnswerDrafts } from '../lib/answer-drafts.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { migrateProgress } from '../lib/schema.mjs';
import { openWishesProgress } from '../lib/wishes-progress.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const wishes = { page: 'wishes', topicId: 'n5-wishes-and-purpose' };
const obligations = { page: 'obligations', topicId: 'n4-negative-requests-and-obligations' };
const emptyDraft = { revision: 0, generation: 0, text: null, previousText: null };
const unavailableDraft = { draft: emptyDraft, available: false };

async function fixture(t, { page, topicId }) {
  const temporary = await realpath(tmpdir());
  const directory = await mkdtemp(join(temporary, 'nihongo-practice-draft-'));
  assert.equal(dirname(directory), temporary);
  const original = join(directory, 'original');
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  async function restart(profile = original) {
    await server?.stop();
    server = undefined;
    server = await launch(root, profile);
  }
  async function request(path, method = 'GET', body) {
    const response = await fetch(server.url + '/api/' + path, {
      signal: AbortSignal.timeout(8000), method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  async function view(body) {
    const result = await request(page, body === undefined ? 'GET' : 'POST', body);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data;
  }
  const readDraft = fields => request('answer-draft?' + new URLSearchParams(fields));
  const writeDraft = fields => request('answer-draft', 'PUT', fields);
  const binding = ({ profileId, version, attemptContext, question, questionRound }) =>
    ({ profileId, version, attemptContext, exerciseId: question.id, lessonId: topicId, mode: 'practice', questionRound });
  const catalogs = await Promise.all(['start', 'core', 'application', 'assessment'].map(async section =>
    JSON.parse(await readFile(join(root, 'knowledge', page + '-' + section + '.json'), 'utf8'))));
  const answers = new Map(catalogs.flatMap(catalog => catalog.items.map(item => [item.id, item.answers[0]])));
  const answer = (head, extra) => command(head, 'answer', {
    questionId: head.question.id, answer: answers.get(head.question.id), ...extra,
  });
  async function advance(head) {
    if (head.step === 'feedback') return view(command(head, 'next'));
    if (head.question?.kind === 'speak') return view(command(head, 'reveal'));
    assert.equal(head.step, 'question');
    return view(answer(head));
  }
  await restart();
  return { directory, original, restart, request, view, readDraft, writeDraft, binding, answer, advance };
}

function command({ profileId, attemptContext, version, revision }, action, fields = {}) {
  return { profileId, attemptContext, version, revision, requestId: randomUUID(), action, ...fields };
}

function receipt({ profileId, writer, questionRound }, { revision, generation }) {
  return { profileId, writer, revision, generation, ...(questionRound === undefined ? {} : { questionRound }) };
}

async function until(api, head, matches) {
  for (let index = 0; index < 70; index++) {
    if (matches(head)) return head;
    head = await api.advance(head);
  }
  assert.fail('Ожидаемый шаг практики недоступен.');
}

test('Minna 13. Два окна, точный повтор ответа, новый визит и устаревшее поколение черновика', async t => {
  const api = await fixture(t, wishes);
  const choice = await api.view(command(await api.view(), 'start'));
  assert.equal(choice.question.kind, 'choice');
  const choiceBinding = api.binding(choice);
  const writer = randomUUID();
  assert.deepEqual(await api.readDraft(choiceBinding), { status: 200, data: unavailableDraft });
  assert.equal((await api.writeDraft({ ...choiceBinding, writer, revision: 0, text: '入力' })).data.code, 'stale_question');
  const choiceReceipt = receipt({ ...choiceBinding, writer }, emptyDraft);
  const wrongKind = await api.request(wishes.page, 'POST', api.answer(choice, { draft: choiceReceipt }));
  assert.equal(wrongKind.status, 409);
  assert.deepEqual(await api.view(), choice);

  const input = await until(api, choice, head => head.step === 'question' && head.question.kind === 'input');
  const fields = api.binding(input);
  assert.deepEqual(await api.readDraft(fields), { status: 200, data: { draft: emptyDraft, available: true } });
  const first = { ...fields, writer, revision: 0, text: '一番目の下書き' };
  const saved = await api.writeDraft(first);
  assert.equal(saved.status, 200);
  assert.deepEqual(await api.writeDraft(first), saved);
  const second = { ...first, writer: randomUUID(), text: '二番目の下書き' };
  const conflict = await api.writeDraft(second);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.conflict, true);
  assert.deepEqual(conflict.data.draft, saved.data.draft);
  const newer = await api.writeDraft({ ...second, revision: saved.data.draft.revision });
  assert.equal(newer.status, 200);
  assert.equal(newer.data.draft.text, second.text);

  const answer = api.answer(input, { draft: receipt(first, saved.data.draft) });
  const [submitted, replayed] = await Promise.all([api.view(answer), api.view(answer)]);
  assert.deepEqual(replayed, submitted);
  assert.equal(submitted.revision, input.revision + 1);
  assert.equal(submitted.feedback.status, 'correct');
  assert.deepEqual(await api.readDraft(fields), { status: 200, data: unavailableDraft });
  const lateWrite = await api.writeDraft({ ...second, revision: newer.data.draft.revision });
  assert.equal(lateWrite.status, 409);
  assert.deepEqual(Object.keys(lateWrite.data).sort(), ['code', 'error']);
  assert.equal(lateWrite.data.code, 'stale_question');
  const alteredReplay = await api.request(wishes.page, 'POST', { ...answer, draft: receipt(second, newer.data.draft) });
  assert.equal(alteredReplay.status, 409);
  assert.equal(alteredReplay.data.code, 'wishes_changed');

  const summary = await until(api, submitted, head => head.step === 'summary');
  let review = await api.view(command(summary, 'review'));
  review = await until(api, review, head => head.step === 'question' && head.question.id === fields.exerciseId);
  const reviewFields = api.binding(review);
  const cleared = { revision: 3, generation: 1, text: null, previousText: second.text };
  assert.deepEqual((await api.readDraft(reviewFields)).data, { draft: cleared, available: true });
  const stale = await api.request(wishes.page, 'POST', api.answer(review,
    { draft: { ...answer.draft, questionRound: review.questionRound } }));
  assert.equal(stale.status, 409);
  assert.equal(stale.data.code, 'stale_draft');
  assert.deepEqual(await api.view(), review);

  const fresh = { ...second, ...reviewFields, revision: cleared.revision, text: 'もう一度書きます' };
  const savedReview = await api.writeDraft(fresh);
  assert.equal(savedReview.status, 200);
  assert.deepEqual(await api.view(answer), review);
  assert.deepEqual((await api.readDraft(reviewFields)).data.draft, savedReview.data.draft);
  const skipped = await api.view(command(review, 'skip'));
  assert.equal(skipped.feedback.status, 'skipped');
  assert.deepEqual(await api.readDraft(reviewFields), { status: 200, data: unavailableDraft });
  using database = new DatabaseSync(join(api.original, progressFilename), { readOnly: true });
  assert.deepEqual(openAnswerDrafts(database).get({ mode: 'guided', version: fields.version,
    exerciseId: `practice:${fields.lessonId}:${fields.exerciseId}` }), savedReview.data.draft);
});

test('Поздний PUT первого тура отклоняется после повторной выдачи того же вопроса', async t => {
  const api = await fixture(t, wishes);
  const start = await api.view(command(await api.view(), 'start'));
  const first = await until(api, start, head => head.step === 'question' && head.question.kind === 'input');
  const binding = api.binding(first);
  const writer = randomUUID();
  const expedited = await api.view(command(first, 'easy'));
  assert.equal(expedited.questionRound, first.questionRound);
  const helped = await api.view(command(expedited, 'help'));
  assert.equal(helped.questionRound, first.questionRound);
  assert.ok(helped.revision > first.revision);
  const initial = await api.writeDraft({ ...binding, writer, revision: 0, text: '保存した下書き' });
  assert.equal(initial.status, 200);
  const late = { ...binding, writer, revision: initial.data.draft.revision, text: '遅れて届いた下書き' };
  const skipped = await api.view(command(helped, 'skip'));
  const summary = await until(api, skipped, head => head.step === 'summary');
  const review = await api.view(command(summary, 'review'));
  const again = await until(api, review, head => head.step === 'question' && head.question.id === first.question.id);
  assert.equal(again.attemptContext, first.attemptContext);
  const current = api.binding(again);
  assert.ok(current.questionRound > binding.questionRound);
  assert.deepEqual((await api.readDraft(current)).data.draft, initial.data.draft);
  assert.deepEqual(await api.readDraft(binding), { status: 200, data: unavailableDraft });
  const rejected = await api.writeDraft(late);
  assert.equal(rejected.status, 409);
  assert.equal(rejected.data.code, 'stale_question');
  assert.equal((await api.writeDraft({ ...late, questionRound: undefined })).data.code, 'stale_question');
  const oldReceipt = receipt({ ...binding, writer }, initial.data.draft);
  for (const draft of [oldReceipt, { ...oldReceipt, questionRound: undefined }]) {
    const stale = await api.request(wishes.page, 'POST', api.answer(again, { draft }));
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'wishes_changed');
  }
  assert.deepEqual((await api.readDraft(current)).data.draft, initial.data.draft);
  const fresh = await api.writeDraft({ ...late, ...current });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.data.draft.text, late.text);
});

test('Minna 17. Черновик привязан к профилю и контексту после перезапуска и восстановления копии', async t => {
  const api = await fixture(t, obligations);
  const start = await api.view(command(await api.view(), 'start'));
  const input = await until(api, start, head => head.step === 'question' && head.question.kind === 'input');
  const fields = api.binding(input);
  const save = { ...fields, writer: randomUUID(), revision: 0, text: 'まだ片付けません' };
  const saved = await api.writeDraft(save);
  assert.equal(saved.status, 200);
  const wrongScope = [
    [{ ...fields, profileId: randomUUID() }, 'profile_changed'],
    [{ ...fields, version: 'old-version' }, 'stale_session'],
    [{ ...fields, attemptContext: 'old-context' }, 'stale_session'],
    [{ ...fields, lessonId: wishes.topicId }, 'stale_session'],
  ];
  for (const [invalid, code] of wrongScope) {
    for (const result of [await api.readDraft(invalid), await api.writeDraft({ ...save, ...invalid })]) {
      assert.equal(result.status, 409);
      assert.equal(result.data.code, code);
      assert.deepEqual(Object.keys(result.data).sort(), ['code', 'error']);
    }
  }
  const guided = await api.readDraft({ ...fields, mode: 'guided', exerciseId: `practice:${fields.lessonId}:${fields.exerciseId}` });
  assert.equal(guided.status, 404);

  await api.restart();
  const afterRestart = await api.view();
  assert.equal(afterRestart.revision, input.revision);
  assert.equal(afterRestart.question.id, input.question.id);
  assert.notEqual(afterRestart.attemptContext, input.attemptContext);
  assert.equal((await api.readDraft(fields)).data.code, 'stale_session');
  const restartedBinding = api.binding(afterRestart);
  assert.deepEqual((await api.readDraft(restartedBinding)).data.draft, saved.data.draft);

  const backup = join(api.directory, 'backup');
  const restored = join(api.directory, 'restored');
  await backupProfile(api.original, backup);
  const answer = api.answer(afterRestart);
  assert.equal((await api.view(answer)).feedback.status, 'correct');
  assert.deepEqual(await api.readDraft(restartedBinding), { status: 200, data: unavailableDraft });
  await api.restart(join(api.directory, 'other'));
  assert.equal((await api.readDraft(restartedBinding)).data.code, 'profile_changed');
  assert.equal((await api.request(obligations.page, 'POST', answer)).data.code, 'profile_changed');

  await restoreProfile(backup, restored);
  await api.restart(restored);
  const afterRestore = await api.view();
  assert.equal(afterRestore.revision, input.revision);
  assert.equal(afterRestore.profileId, input.profileId);
  assert.equal(afterRestore.question.id, input.question.id);
  assert.equal((await api.readDraft(restartedBinding)).data.code, 'stale_session');
  assert.equal((await api.request(obligations.page, 'POST', answer)).data.code, 'stale_session');
  assert.deepEqual((await api.readDraft(api.binding(afterRestore))).data.draft, saved.data.draft);
});

test('Сбой квитанции откатывает и шаг, и удаление черновика', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const drafts = openAnswerDrafts(database);
  const progress = openWishesProgress(database, drafts);
  const profileId = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1').get().id;
  const binding = { mode: 'guided', exerciseId: `practice:${wishes.topicId}:wishes-grammar-01`, version: 'wishes-v1' };
  const writer = randomUUID();
  const saved = drafts.save({ ...binding, writer, revision: 0, text: 'テスト文です' }, () => true).draft;
  const input = { action: 'answer', profileId, revision: 0, requestId: randomUUID(), answer: saved.text,
    draft: receipt({ profileId, writer }, saved) };
  const record = () => progress.record(input, () => ({ step: 'feedback' }), wishes.topicId, () => binding);
  database.exec("CREATE TRIGGER reject_draft_receipt BEFORE INSERT ON wishes_receipts BEGIN SELECT raise(ABORT, 'Сбой квитанции'); END");
  assert.throws(record, /Сбой квитанции/u);
  assert.deepEqual(progress.get(wishes.topicId), { revision: 0, state: null });
  assert.deepEqual(drafts.get(binding), saved);
  database.exec('DROP TRIGGER reject_draft_receipt');
  assert.deepEqual(record(), { revision: 1, state: { step: 'feedback' } });
  assert.deepEqual(drafts.get(binding), { revision: 2, generation: 1, text: null, previousText: null });
});
