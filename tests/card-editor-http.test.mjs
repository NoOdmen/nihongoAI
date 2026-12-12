import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { cardTypes } from '../public/card-format.js';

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
function context({ profileId, attemptContext }) {
  return { profileId, attemptContext };
}
async function mutate(server, action, fields = {}) {
  const { body } = await get(server, fields.cardId ? `cards/editor?cardId=${fields.cardId}` : 'cards/editor');
  return post(server, 'cards/editor', { ...context(body), action, requestId: randomUUID(), ...fields });
}

test('редактор изолирует профили, сохраняет историю, повторные запросы и расписание', async () => {
  const firstDir = await mkdtemp(join(tmpdir(), 'nihongo-editor-a-'));
  const secondDir = await mkdtemp(join(tmpdir(), 'nihongo-editor-b-'));
  let first, second, recovered;
  try {
    first = await launch(root, firstDir);
    second = await launch(root, secondDir);
    const requestId = randomUUID();
    const initial = context((await get(first, 'cards/editor')).body);
    const create = { ...initial, action: 'create', requestId, prompt: '日本語 Ｔｅｓｔ', answer: 'Привет, мир',
      linkedLessonId: 'introductions', sourceLabel: 'Мой источник' };
    const created = await post(first, 'cards/editor', create);
    assert.equal(created.status, 200);
    let card = created.body.card;
    assert.equal(card.origin, 'manual');
    assert.equal(card.revision, 0);
    assert.equal(card.prompt, create.prompt);
    assert.equal(card.linkedLessonId, 'introductions');
    assert.equal((await get(second, `cards/editor?cardId=${card.id}`)).status, 404);
    const empty = (await get(second, 'cards/editor')).body;
    assert.deepEqual(empty.cards, []);
    assert.equal(empty.hasMore, false);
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
    const binding = context(page1);
    assert.notEqual(binding.profileId, empty.profileId);
    assert.deepEqual(context(page2), binding);

    const reviewId = randomUUID();
    const rating = { ...binding, requestId: reviewId, ...proof(card), rating: 'good' };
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
    const edit = { ...binding, action: 'edit', requestId: randomUUID(), ...proof(card), prompt: '新しい質問',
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
    assert.equal((await post(first, 'cards/reveal', { ...binding, ...proof(card) })).status, 409);
    assert.equal((await post(first, 'cards/reveal', { ...binding, ...proof(card), early: true })).status, 409);
    assert.equal((await post(first, 'cards/review', { ...binding, ...proof(card), requestId: randomUUID(), rating: 'good', early: true })).status, 409);
    const resume = await mutate(first, 'resume', proof(card));
    assert.equal(resume.status, 200);
    card = resume.body.card;
    assert.equal(card.dueAt, originalDue);
    assert.equal(card.paused, false);
    const resumedProof = { ...binding, ...proof(card) };
    assert.equal((await post(first, 'cards/reveal', resumedProof)).status, 409);
    assert.equal((await post(first, 'cards/reveal', { ...resumedProof, revision: card.revision - 1, early: true })).status, 409);
    assert.equal((await post(first, 'cards/reveal', { ...resumedProof, early: true })).body.answer, edit.answer);
    assert.equal((await post(first, 'cards/review', { ...resumedProof, requestId: randomUUID(), rating: 'good' })).status, 409);
    assert.equal((await post(first, 'cards/review', { ...resumedProof, requestId: create.requestId, rating: 'good', early: true })).status, 409);
    const earlyId = randomUUID();
    const early = await post(first, 'cards/review', { ...resumedProof, requestId: earlyId, rating: 'good', early: true });
    assert.equal(early.status, 200);
    card = (await get(first, `cards/editor?cardId=${card.id}`)).body.card;
    const correctionProof = { ...binding, ...proof(card), reviewRequestId: earlyId, rating: 'again' };
    assert.equal((await post(first, 'cards/correct', { ...correctionProof, requestId: create.requestId })).status, 409);
    const correctionId = randomUUID();
    const correction = await post(first, 'cards/correct', { ...correctionProof, requestId: correctionId });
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
    const current = context((await get(first, 'cards/editor')).body);
    assert.equal(current.profileId, binding.profileId);
    const receipt = { ...current, receiptOnly: true };
    assert.equal((await post(first, 'cards/editor', create)).body.code, 'stale_session');
    assert.equal((await post(first, 'cards/editor', edit)).body.code, 'stale_session');
    assert.deepEqual(await post(first, 'cards/editor', { ...create, ...receipt }), created);
    assert.deepEqual(await post(first, 'cards/editor', { ...edit, ...receipt }), edited);
    assert.equal((await post(first, 'cards/editor', { ...edit, ...receipt, answer: 'изменено повторно' })).status, 409);
    assert.deepEqual((await get(first, 'progress/export')).body, history);
    assert.deepEqual((await get(second, 'cards/editor')).body, empty);

    const backup = join(firstDir, 'backup');
    const restoredProfile = join(firstDir, 'restored');
    await backupProfile(firstDir, backup);
    await restoreProfile(backup, restoredProfile);
    recovered = await launch(root, restoredProfile);
    assert.deepEqual((await get(recovered, 'progress/export')).body, history);
    const restoredContext = context((await get(recovered, 'cards/editor')).body);
    assert.equal(restoredContext.profileId, initial.profileId);
    assert.equal((await post(recovered, 'cards/editor', edit)).body.code, 'stale_session');
    assert.deepEqual(await post(recovered, 'cards/editor', { ...edit, ...restoredContext, receiptOnly: true }), edited);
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
    const opened = (await get(server, `cards/editor?cardId=${created.body.card.id}`)).body;
    const card = opened.card;
    const edits = ['первый', 'второй'].map(answer => ({ action: 'edit', requestId: randomUUID(),
      ...context(opened), ...proof(card), prompt: '質問', answer }));
    const results = await Promise.all(edits.map(body => post(server, 'cards/editor', body)));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const detail = (await get(server, `cards/editor?cardId=${card.id}`)).body;
    assert.equal(detail.versions.length, 2);
    assert.equal(detail.card.answer, edits[results.findIndex(r => r.status === 200)].answer);
    const pending = proof(detail.card);
    const edit = { ...context(detail), action: 'edit', requestId: randomUUID(), ...pending, prompt: '更新', answer: 'поздняя правка' };
    const binding = context((await get(server, 'cards/editor')).body);
    const rating = { ...binding, requestId: randomUUID(), ...pending, rating: 'good', early: true };
    const race = await Promise.all([post(server, 'cards/editor', edit), post(server, 'cards/review', rating)]);
    assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
    const history = (await get(server, 'progress/export')).body.memory;
    assert.equal(history.reviews.length, Number(race[1].status === 200));
  } finally {
    if (server) await server.stop();
    await rm(data, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('записи редактора и подборок отклоняются при А → Б → восстановленный А даже с той же версией', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-editor-scope-'));
  const original = join(directory, 'a');
  const backup = join(directory, 'backup');
  const restored = join(directory, 'restored');
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  server = await launch(root, original);
  const origin = server.url;
  const port = new URL(origin).port;
  const switchTo = async profile => {
    await server.stop();
    server = undefined;
    server = await launch(root, profile, port);
    assert.equal(server.url, origin);
  };
  const editor = 'cards/editor';
  const collections = 'cards/collections';
  const read = async path => {
    const result = await get(server, path);
    assert.equal(result.status, 200);
    return result.body;
  };
  const createId = randomUUID();
  const createPausedId = randomUUID();
  const editId = randomUUID();
  const pauseId = randomUUID();
  const updateId = randomUUID();
  const deleteId = randomUUID();
  const seed = async () => {
    const binding = context(await read(editor));
    const add = async (id, prompt) => {
      const saved = await post(server, editor, { ...binding, action: 'create', requestId: id, prompt, answer: '答え' });
      assert.equal(saved.status, 200);
      return saved.body.card;
    };
    const card = await add(createId, '原文');
    const paused = await add(createPausedId, '休憩');
    const edited = await post(server, editor, { ...binding, ...proof(card), action: 'edit', requestId: editId,
      prompt: '現在', answer: '答え' });
    assert.equal(edited.status, 200);
    const pausedCard = await post(server, editor, { ...binding, ...proof(paused), action: 'pause', requestId: pauseId });
    assert.equal(pausedCard.status, 200);
    const selection = await read(collections);
    assert.deepEqual(context(selection), binding);
    for (const [id, name] of [[updateId, 'Текущая подборка'], [deleteId, 'Резервная подборка']]) {
      const result = await post(server, collections, { ...context(selection), action: 'save', id, name, filter: { q: '答え' } });
      assert.equal(result.status, 200);
    }
    return { card: edited.body.card, paused: pausedCard.body.card, oldVersion: card.contentVersion };
  };
  const currentA = await seed();
  const opened = await read(editor + '?cardId=' + currentA.card.id);
  const savedCollections = await read(collections);
  const binding = context(opened);
  assert.deepEqual(context(savedCollections), binding);
  const selected = id => savedCollections.collections.find(collection => collection.id === id);
  const create = { ...binding, action: 'create', requestId: randomUUID(), prompt: '下書き', answer: 'Черновик профиля А' };
  const update = { ...context(savedCollections), action: 'save', id: updateId, revision: selected(updateId).revision,
    name: 'Черновик подборки А', filter: { q: '下書き' } };
  const outgoing = [
    [editor, create],
    [editor, { ...binding, ...proof(opened.card), action: 'edit', requestId: randomUUID(), prompt: '遅い', answer: 'Поздняя правка' }],
    [editor, { ...binding, ...proof(opened.card), action: 'restore-version', requestId: randomUUID(), restoreVersion: currentA.oldVersion }],
    [editor, { ...binding, ...proof(opened.card), action: 'pause', requestId: randomUUID() }],
    [editor, { ...binding, ...proof(currentA.paused), action: 'resume', requestId: randomUUID() }],
    [collections, update],
    [collections, { ...binding, action: 'save', id: randomUUID(), name: 'Несохранённая подборка', filter: {} }],
    [collections, { ...binding, action: 'remove', id: deleteId, revision: selected(deleteId).revision }],
  ];
  const durable = async () => ({
    memory: (await read('progress/export')).memory,
    cards: (await read(editor)).cards,
    collections: (await read(collections)).collections,
  });
  const checkStale = async () => {
    const before = await durable();
    for (const [path, input] of outgoing) {
      const result = await post(server, path, input);
      assert.equal(result.status, 409);
      assert.equal(result.body.code, 'stale_session');
    }
    assert.deepEqual(await durable(), before);
  };
  const beforeBackup = await durable();
  await backupProfile(original, backup);
  assert.equal((await post(server, editor, create)).status, 200);
  assert.equal((await post(server, collections, update)).status, 200);
  assert.equal((await read(editor)).cards.length, beforeBackup.cards.length + 1);
  assert.equal((await read(collections)).collections.find(item => item.id === updateId).revision, 2);

  await switchTo(join(directory, 'b'));
  const currentB = await seed();
  assert.deepEqual(proof(currentB.card), proof(currentA.card));
  assert.deepEqual(proof(currentB.paused), proof(currentA.paused));
  const collectionsB = await read(collections);
  assert.notEqual(collectionsB.profileId, binding.profileId);
  assert.equal(collectionsB.collections.find(item => item.id === updateId).revision, update.revision);
  await checkStale();
  assert.ok((await read(editor)).cards.every(card => card.prompt !== create.prompt));

  await restoreProfile(backup, restored);
  await switchTo(restored);
  const current = context(await read(editor + '?cardId=' + opened.card.id));
  assert.equal(current.profileId, binding.profileId);
  assert.notEqual(current.attemptContext, binding.attemptContext);
  assert.deepEqual(await durable(), beforeBackup);
  await checkStale();
  const missing = await post(server, editor, { ...create, ...current, receiptOnly: true });
  assert.equal(missing.status, 409);
  const { profileId, attemptContext, ...unbound } = create;
  assert.equal((await post(server, editor, unbound)).body.code, 'stale_session');
  assert.equal((await post(server, collections, { action: 'save', id: randomUUID(), name: 'Без профиля', filter: {} })).body.code, 'stale_session');
  assert.deepEqual(await durable(), beforeBackup);

  const fresh = { ...create, ...current, requestId: randomUUID() };
  const added = await post(server, editor, fresh);
  assert.equal(added.status, 200);
  assert.deepEqual(await post(server, editor, fresh), added);
  const edits = ['Первая правка', 'Вторая правка'].map(answer => ({
    ...proof(opened.card), ...current, action: 'edit', requestId: randomUUID(), prompt: '改訂', answer,
  }));
  const changes = await Promise.all(edits.map(input => post(server, editor, input)));
  assert.deepEqual(changes.map(item => item.status).sort(), [200, 409]);
  const winningEdit = changes.findIndex(item => item.status === 200);
  assert.deepEqual(await post(server, editor, edits[winningEdit]), changes[winningEdit]);
  assert.equal((await post(server, editor, { ...edits[winningEdit], requestId: randomUUID() })).status, 409);

  const updates = ['Первая подборка', 'Вторая подборка'].map(name => ({ ...update, ...current, name }));
  const saved = await Promise.all(updates.map(input => post(server, collections, input)));
  assert.deepEqual(saved.map(item => item.status).sort(), [200, 409]);
  const winningUpdate = saved.findIndex(item => item.status === 200);
  assert.deepEqual(await post(server, collections, updates[winningUpdate]), saved[winningUpdate]);
  const remove = { ...outgoing.at(-1)[1], ...current };
  const removed = await post(server, collections, remove);
  assert.equal(removed.status, 200);
  assert.deepEqual(await post(server, collections, remove), removed);
  assert.equal((await read(collections)).collections.length, 1);
});

test('типы, направления и подборки используют общий профиль и независимые расписания', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-typed-cards-'));
  const profile = join(directory, 'profile');
  let server, peer;
  try {
    server = await launch(root, profile);
    peer = await launch(root, join(directory, 'peer'));
    const name = 'Встреча и время';
    const details = { reading: 'あう', chapter: 'Урок 4', level: 'N5', example: ' 金曜に会います。 ' };
    const fixture = { prompt: '会う', answer: 'встретиться', details, linkedLessonId: 'meeting-plans' };
    for (const fields of [{ details: { accidental: 'значение' } }, { details: { level: 'A1' } },
      { cardType: 'audio' }, { cardType: 'kanji-reading', direction: 'ru-ja' }]) {
      assert.equal((await mutate(server, 'create', { ...fixture, ...fields })).status, 400);
    }

    const cards = [];
    for (const { key } of cardTypes) {
      const direction = key === 'text' ? 'ja-ru' : 'custom';
      const result = await mutate(server, 'create', { ...fixture, cardType: key, direction });
      assert.equal(result.status, 200);
      assert.equal(result.body.card.cardType ?? 'text', key);
      assert.equal(result.body.card.direction ?? 'custom', direction);
      cards.push(result.body.card);
    }
    const forward = cards[0];
    const reverse = (await mutate(server, 'create', { ...fixture, prompt: fixture.answer, answer: fixture.prompt,
      direction: 'ru-ja' })).body.card;
    assert.notEqual(forward.id, reverse.id);
    assert.equal((await mutate(server, 'edit', { ...fixture, ...proof(forward), direction: 'ru-ja' })).status, 409);

    const chapter = new URLSearchParams({ q: 'ＡＵ', chapter: 'урок' });
    assert.deepEqual((await get(server, 'cards/editor?' + chapter)).body.cards, []);
    chapter.set('q', 'あう 会う');
    chapter.set('limit', '1');
    const page = (await get(server, 'cards/editor?' + chapter)).body;
    assert.equal(page.cards.length, 1);
    assert.equal(page.hasMore, true);
    chapter.set('offset', '1');
    assert.notEqual((await get(server, 'cards/editor?' + chapter)).body.cards[0].id, page.cards[0].id);

    const selected = { q: '会う', cardType: 'text', direction: 'ru-ja', origin: 'manual',
      lessonId: 'meeting-plans', level: 'N5', chapter: 'урок 4' };
    const id = randomUUID();
    const collections = context((await get(server, 'cards/collections')).body);
    const save = { ...collections, action: 'save', id, name, filter: selected };
    const saved = await post(server, 'cards/collections', save);
    assert.deepEqual(saved, { status: 200, body: { collection: { id, name, filter: selected, revision: 1 } } });
    assert.deepEqual(await post(server, 'cards/collections', save), saved);
    assert.equal((await post(server, 'cards/collections', { ...save, name: 'Чужая правка' })).status, 409);
    assert.equal((await post(server, 'cards/collections', { ...save, filter: { level: 'N6' } })).status, 400);
    assert.equal((await get(peer, 'cards?collectionId=' + id)).status, 404);
    assert.deepEqual((await get(peer, 'cards/collections')).body.collections, []);

    const queue = (await get(server, 'cards?collectionId=' + id)).body;
    assert.deepEqual(queue.cards.map(card => card.id), [reverse.id]);
    assert.equal(queue.cards[0].prompt, fixture.answer);
    assert.equal(queue.cards[0].direction, 'ru-ja');
    assert.equal('answer' in queue.cards[0] || 'details' in queue.cards[0], false);
    const revealed = (await post(server, 'cards/reveal', { ...context(queue), ...proof(queue.cards[0]) })).body;
    assert.equal(revealed.answer, fixture.prompt);
    assert.deepEqual(revealed.details, { ...details, example: details.example.trim() });
    const preparation = (await get(server, 'cards/offline/prepare')).body;
    const offline = (await post(server, 'cards/offline/prepare', { ...preparation, requestId: randomUUID(), limit: 30 })).body.cards;
    assert.deepEqual(offline.find(item => item.id === reverse.id).details, revealed.details);
    for (const card of [...cards, reverse]) {
      const rated = await post(server, 'cards/review', { ...context(queue), ...proof(card), requestId: randomUUID(), rating: 'good' });
      assert.equal(rated.status, 200, card.cardType);
      if (card.id === forward.id) {
        assert.equal((await get(server, 'cards?collectionId=' + id)).body.cards[0].revision, 0);
      }
      const current = rated.body.card;
      const edit = (await mutate(server, 'edit', { ...proof(current), prompt: card.prompt, answer: card.answer,
        linkedLessonId: 'meeting-plans', details: { ...details, reading: 'さがす' } })).body.card;
      assert.equal(edit.dueAt, current.dueAt);
      assert.equal(edit.cardType, card.cardType);
      const restored = (await mutate(server, 'restore-version', { ...proof(edit), restoreVersion: card.contentVersion })).body.card;
      assert.deepEqual(restored.details, revealed.details);
      assert.equal(restored.dueAt, current.dueAt);
    }
    assert.equal((await get(server, 'cards?collectionId=' + id)).body.cards[0].available, false);

    const revision = saved.body.collection.revision;
    const changedName = 'Повтор встречи';
    const updates = await Promise.all([changedName, 'Старая вкладка'].map(name =>
      post(server, 'cards/collections', { ...save, revision, name })));
    assert.deepEqual(updates.map(item => item.status).sort(), [200, 409]);
    const updated = updates.find(item => item.status === 200).body.collection;
    assert.equal(updated.revision, 2);
    assert.equal((await post(server, 'cards/collections', { ...collections, action: 'remove', id, revision })).status, 409);
    await server.stop();
    server = await launch(root, profile);
    assert.deepEqual((await get(server, 'cards/collections')).body.collections, [updated]);
    const history = (await get(server, 'progress/export')).body.memory;
    assert.deepEqual(history.collections, [updated]);
    assert.equal(history.reviews.length, cardTypes.length + 1);
    const backup = join(directory, 'backup');
    const restored = join(directory, 'restored');
    await backupProfile(profile, backup);
    await restoreProfile(backup, restored);
    await server.stop();
    server = await launch(root, restored);
    assert.deepEqual((await get(server, 'progress/export')).body.memory, history);
    const restoredBinding = context((await get(server, 'cards/collections')).body);
    const remove = { ...restoredBinding, action: 'remove', id, revision: updated.revision };
    assert.equal((await post(server, 'cards/collections', remove)).status, 200);
    assert.equal((await post(server, 'cards/collections', remove)).status, 200);
    assert.equal((await post(server, 'cards/collections', { ...save, ...restoredBinding })).status, 409);
    assert.equal((await get(server, 'cards?collectionId=' + id)).status, 404);
    assert.equal((await get(server, 'cards')).body.cards.length, cardTypes.length + 1);
  } finally {
    if (server) await server.stop();
    if (peer) await peer.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
