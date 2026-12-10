import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';

const root = resolve(import.meta.dirname, '..');

async function get(server, path) {
  const response = await fetch(`${server.url}/api/${path}`);
  return { status: response.status, body: await response.json() };
}
async function post(server, path, body) {
  const response = await fetch(`${server.url}/api/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}
function proof(card) {
  return { cardId: card.id, revision: card.revision, contentVersion: card.contentVersion };
}
async function mutate(server, action, fields = {}) {
  return post(server, 'cards/editor', { action, requestId: randomUUID(), ...fields });
}

test('редактор изолирует профили, сохраняет историю, повторные запросы и расписание', async () => {
  const firstDir = await mkdtemp(join(tmpdir(), 'nihongo-editor-a-'));
  const secondDir = await mkdtemp(join(tmpdir(), 'nihongo-editor-b-'));
  let first, second, recovered;
  try {
    first = await launch(root, firstDir);
    second = await launch(root, secondDir);
    const requestId = randomUUID();
    const create = { action: 'create', requestId, prompt: '日本語 Ｔｅｓｔ', answer: 'Привет, мир',
      linkedLessonId: 'introductions', sourceLabel: 'Мой источник' };
    const created = await post(first, 'cards/editor', create);
    assert.equal(created.status, 200);
    let card = created.body.card;
    assert.equal(card.origin, 'manual');
    assert.equal(card.revision, 0);
    assert.equal(card.prompt, create.prompt);
    assert.equal(card.linkedLessonId, 'introductions');
    assert.equal((await get(second, `cards/editor?cardId=${card.id}`)).status, 404);
    assert.deepEqual((await get(second, 'cards/editor')).body, { cards: [], hasMore: false });
    assert.deepEqual(await post(first, 'cards/editor', create), created);
    assert.equal((await post(first, 'cards/editor', { ...create, answer: 'другое' })).status, 409);
    assert.equal((await get(first, 'cards/editor?q=test')).body.cards[0].id, card.id);
    assert.equal((await get(first, 'cards/editor?q=%D0%9F%D0%A0%D0%98%D0%92%D0%95%D0%A2')).body.cards[0].id, card.id);
    const next = await mutate(first, 'create', { prompt: '二枚目', answer: 'вторая', sourceLabel: 'источник' });
    assert.equal(next.status, 200);
    const page1 = (await get(first, 'cards/editor?limit=1&offset=0')).body;
    const page2 = (await get(first, 'cards/editor?limit=1&offset=1')).body;
    assert.equal(page1.cards.length, 1);
    assert.equal(page1.hasMore, true);
    assert.equal(page2.cards.length, 1);
    assert.equal(page2.hasMore, false);
    assert.notEqual(page1.cards[0].id, page2.cards[0].id);

    const reviewId = randomUUID();
    const rating = { requestId: reviewId, ...proof(card), rating: 'good' };
    const rated = await post(first, 'cards/review', rating);
    assert.equal(rated.status, 200);
    assert.ok(rated.body.card.dueAt > rated.body.reviewedAt);
    assert.equal((await post(first, 'cards/editor', { ...create, requestId: reviewId })).status, 409);
    card = (await get(first, `cards/editor?cardId=${card.id}`)).body.card;
    const oldVersion = card.contentVersion;
    const originalDue = card.dueAt;
    const sameText = await mutate(first, 'edit', { ...proof(card), prompt: card.prompt, answer: card.answer,
      linkedLessonId: card.linkedLessonId, sourceLabel: card.sourceLabel });
    assert.deepEqual(sameText, { status: 200, body: { card } });
    const edit = { action: 'edit', requestId: randomUUID(), ...proof(card), prompt: '新しい質問',
      answer: 'новый ответ', linkedLessonId: null, sourceLabel: 'редакция' };
    const edited = await post(first, 'cards/editor', edit);
    assert.equal(edited.status, 200);
    assert.equal(edited.body.card.dueAt, originalDue);
    assert.equal(edited.body.card.revision, card.revision + 1);
    assert.notEqual(edited.body.card.contentVersion, oldVersion);
    assert.equal((await post(first, 'cards/editor', { ...edit, requestId: randomUUID() })).status, 409);
    card = edited.body.card;
    let detail = (await get(first, `cards/editor?cardId=${card.id}`)).body;
    assert.ok(detail.versions.some(v => v.contentVersion === oldVersion && v.prompt === create.prompt && v.answer === create.answer));
    assert.ok(detail.versions.some(v => v.contentVersion === card.contentVersion && v.prompt === edit.prompt));
    const trainingBeforePause = (await get(first, 'cards')).body.summary;
    assert.equal(trainingBeforePause.future, 1);
    const pause = await mutate(first, 'pause', proof(card));
    assert.equal(pause.status, 200);
    card = pause.body.card;
    assert.equal(card.paused, true);
    assert.equal(card.dueAt, originalDue);
    assert.deepEqual(await post(first, 'cards/review', rating), rated);
    const pausedTraining = (await get(first, 'cards')).body;
    assert.ok(!pausedTraining.cards.some(item => item.id === card.id));
    assert.equal(pausedTraining.summary.future, trainingBeforePause.future - 1);
    assert.equal(pausedTraining.summary.new, trainingBeforePause.new);
    assert.equal((await post(first, 'cards/reveal', { cardId: card.id })).status, 409);
    assert.equal((await post(first, 'cards/reveal', { ...proof(card), early: true })).status, 409);
    assert.equal((await post(first, 'cards/review', { ...proof(card), requestId: randomUUID(), rating: 'good', early: true })).status, 409);
    const resume = await mutate(first, 'resume', proof(card));
    assert.equal(resume.status, 200);
    card = resume.body.card;
    assert.equal(card.dueAt, originalDue);
    assert.equal(card.paused, false);
    assert.equal((await post(first, 'cards/reveal', { cardId: card.id })).status, 409);
    assert.equal((await post(first, 'cards/reveal', { ...proof(card), revision: card.revision - 1, early: true })).status, 409);
    assert.equal((await post(first, 'cards/reveal', { ...proof(card), early: true })).body.answer, edit.answer);
    assert.equal((await post(first, 'cards/review', { ...proof(card), requestId: randomUUID(), rating: 'good' })).status, 409);
    assert.equal((await post(first, 'cards/review', { ...proof(card), requestId: create.requestId, rating: 'good', early: true })).status, 409);
    const earlyId = randomUUID();
    const early = await post(first, 'cards/review', { ...proof(card), requestId: earlyId, rating: 'good', early: true });
    assert.equal(early.status, 200);
    card = (await get(first, `cards/editor?cardId=${card.id}`)).body.card;
    assert.equal((await post(first, 'cards/correct', { ...proof(card), requestId: create.requestId, reviewRequestId: earlyId, rating: 'again' })).status, 409);
    const correctionId = randomUUID();
    const correction = await post(first, 'cards/correct', { ...proof(card), requestId: correctionId, reviewRequestId: earlyId, rating: 'again' });
    assert.equal(correction.status, 200);
    assert.equal((await post(first, 'cards/editor', { ...create, requestId: correctionId })).status, 409);
    card = (await get(first, `cards/editor?cardId=${card.id}`)).body.card;
    const restore = await mutate(first, 'restore-version', { ...proof(card), restoreVersion: oldVersion });
    assert.equal(restore.status, 200);
    assert.equal(restore.body.card.prompt, create.prompt);
    assert.equal(restore.body.card.answer, create.answer);
    assert.equal(restore.body.card.dueAt, card.dueAt);
    detail = (await get(first, `cards/editor?cardId=${card.id}`)).body;
    assert.ok(detail.versions.some(v => v.prompt === edit.prompt));
    assert.ok(detail.versions.some(v => v.prompt === create.prompt));
    const history = (await get(first, 'progress/export')).body;
    assert.equal(history.attempts.length, 0);
    assert.equal(history.memory.reviews.length, 2);
    assert.equal(history.memory.reviews.find(r => r.request_id === earlyId).early, true);
    assert.equal(history.memory.corrections.length, 1);
    assert.ok(history.memory.editor.versions.some(v => v.cardId === card.id && v.prompt === edit.prompt));
    await first.stop();
    first = await launch(root, firstDir);
    assert.deepEqual(await post(first, 'cards/editor', create), created);
    assert.deepEqual(await post(first, 'cards/editor', edit), edited);
    assert.equal((await post(first, 'cards/editor', { ...edit, answer: 'изменено повторно' })).status, 409);
    assert.deepEqual((await get(first, 'progress/export')).body, history);
    assert.deepEqual((await get(second, 'cards/editor')).body, { cards: [], hasMore: false });

    const backup = join(firstDir, 'backup');
    const restoredProfile = join(firstDir, 'restored');
    await backupProfile(firstDir, backup);
    await restoreProfile(backup, restoredProfile);
    recovered = await launch(root, restoredProfile);
    assert.deepEqual((await get(recovered, 'progress/export')).body, history);
    assert.deepEqual(await post(recovered, 'cards/editor', edit), edited);
  } finally {
    if (recovered) await recovered.stop();
    if (first) await first.stop();
    if (second) await second.stop();
    await Promise.all([rm(firstDir, { recursive: true, force: true, maxRetries: 3 }),
      rm(secondDir, { recursive: true, force: true, maxRetries: 3 })]);
  }
});

test('конкурирующие изменения одной версии допускают ровно одного победителя', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-editor-race-'));
  let server;
  try {
    server = await launch(root, data);
    const created = await mutate(server, 'create', { prompt: '質問', answer: 'ответ' });
    assert.equal(created.status, 200);
    const card = created.body.card;
    const edits = ['первый', 'второй'].map(answer => ({ action: 'edit', requestId: randomUUID(),
      ...proof(card), prompt: '質問', answer }));
    const results = await Promise.all(edits.map(body => post(server, 'cards/editor', body)));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const detail = (await get(server, `cards/editor?cardId=${card.id}`)).body;
    assert.equal(detail.versions.length, 2);
    assert.equal(detail.card.answer, edits[results.findIndex(r => r.status === 200)].answer);
    const pending = proof(detail.card);
    const edit = { action: 'edit', requestId: randomUUID(), ...pending, prompt: '更新', answer: 'поздняя правка' };
    const rating = { requestId: randomUUID(), ...pending, rating: 'good', early: true };
    const race = await Promise.all([post(server, 'cards/editor', edit), post(server, 'cards/review', rating)]);
    assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
    const history = (await get(server, 'progress/export')).body.memory;
    assert.equal(history.reviews.length, Number(race[1].status === 200));
  } finally {
    if (server) await server.stop();
    await rm(data, { recursive: true, force: true, maxRetries: 3 });
  }
});
