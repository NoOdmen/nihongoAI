import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const digest = value => createHash('sha256').update(value).digest('hex');

test('Письменный ответ не штрафуется за незнакомый вариант, сохраняет историю и скрывает отозванный источник', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-writing-http-'));
  const profile = join(workspace, 'profile');
  let server, isolated, store;
  async function get(path, query = {}, instance = server) {
    const response = await fetch(instance.url + '/api/library/' + path + '?' + new URLSearchParams(query));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  async function answer(body, instance = server) {
    const response = await fetch(instance.url + '/api/library/exercises', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  try {
    server = await launch(root, profile);
    const { profileId } = await fetch(server.url + '/api/session').then(response => response.json());
    store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
    const text = '駅の近くで待ちます。';
    const bytes = Buffer.from(`${text}\n\n${text}`);
    const { sourceId } = store.stage({ format: 'txt', displayName: 'Авторский текст.txt', bytes, sha256: digest(bytes) });
    assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
    const inspected = store.inspect(sourceId);
    assert.equal(store.review({ sourceId, reviewToken: inspected.reviewToken, evidence: 'Авторская синтетика.' }).status, 'reviewed');
    const fragment = inspected.fragments[1];
    const anchor = { sourceId, fragmentSha256: fragment.sha256, position: fragment.position };
    const definition = { ...anchor, kind: 'input', question: 'Предложите встретиться у станции.',
      answers: ['駅の前で会いましょう。', '駅で会いましょう。'], explanation: 'Указано место встречи.' };
    const imported = store.importPracticeExercise(definition);
    assert.equal(imported.status, 'imported');
    assert.equal(store.importPracticeExercise({ ...anchor, question: 'Где встретиться?', options: ['У станции', 'Дома'],
      expected: 'У станции', explanation: 'Станция.' }).status, 'imported');
    const listing = await get('exercises', { sourceId });
    assert.equal(listing.status, 200);
    assert.equal(listing.data.voice, undefined);
    const input = listing.data.exercises.find(exercise => exercise.id === imported.exerciseId);
    const choice = listing.data.exercises.find(exercise => exercise.id !== imported.exerciseId);
    assert.equal(input.kind, 'input');
    assert.equal(input.anchor.offset, 1);
    assert.equal(Object.hasOwn(input, 'answers'), false);
    assert.equal(Object.hasOwn(input, 'example'), false);
    assert.equal(Object.hasOwn(input, 'explanation'), false);
    assert.ok(Array.isArray(choice.options));
    const voice = (extra = {}) => fetch(server.url + '/api/library/exercises/voice', {
      method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-Nihongo-Profile-Id': profileId,
        'X-Nihongo-Source-Id': sourceId, 'X-Nihongo-Exercise-Id': input.id, 'X-Nihongo-Version': input.version, ...extra },
      body: Buffer.alloc(60),
    });
    assert.equal((await voice({ 'X-Nihongo-Profile-Id': randomUUID() })).status, 409);
    assert.equal((await voice({ 'Content-Type': 'application/json' })).status, 415);
    assert.equal((await voice({ 'X-Nihongo-Exercise-Id': choice.id, 'X-Nihongo-Version': choice.version })).status, 404);
    assert.equal((await voice({ 'X-Nihongo-Version': '0'.repeat(64) })).status, 404);
    assert.equal((await voice()).status, 503);
    const check = { profileId, exerciseId: input.id, version: input.version, requestId: randomUUID(), answer: '駅の前で会いましょう。' };
    assert.equal((await answer({ ...check, answer: 'English only', requestId: randomUUID() })).status, 400);
    const correct = await answer(check);
    assert.equal(correct.status, 200);
    assert.equal(correct.data.result.kind, 'input');
    assert.equal(correct.data.result.status, 'correct');
    assert.deepEqual(await answer(check), correct);
    assert.equal((await answer({ ...check, answer: '駅で会いましょう。' })).status, 409);
    const alternate = await answer({ ...check, answer: '駅で会いましょう。', requestId: randomUUID() });
    assert.equal(alternate.status, 200);
    assert.equal(alternate.data.result.status, 'correct');
    const unknown = { ...check, requestId: randomUUID(), answer: '駅のそばでお会いしましょう。' };
    const review = await answer(unknown);
    assert.equal(review.status, 200);
    assert.equal(review.data.result.status, 'review');
    assert.equal(review.data.result.example, definition.answers[0]);
    assert.deepEqual(await answer(unknown), review);
    using reader = new DatabaseSync(join(profile, 'knowledge.sqlite'), { readOnly: true });
    assert.equal(reader.prepare('SELECT count(*) AS count FROM knowledge_practice_attempts').get().count, 3);
    const choiceResult = await answer({ profileId, exerciseId: choice.id, version: choice.version,
      requestId: randomUUID(), answer: 'У станции' });
    assert.equal(choiceResult.status, 200);
    assert.equal(choiceResult.data.result.correct, true);
    const history = await get('written-reviews');
    assert.equal(history.status, 200);
    const entry = history.data.answers.find(item => item.requestId === unknown.requestId);
    assert.equal(entry.answer, unknown.answer);
    assert.equal(entry.available, true);
    assert.equal(entry.question, definition.question);
    assert.equal(entry.example, definition.answers[0]);
    assert.equal(entry.source.offset, 1);
    const readingHistory = await get('reading-history', { status: 'review', stage: 'written', sourceId, limit: 1 });
    assert.equal(readingHistory.status, 200);
    assert.equal(readingHistory.data.profileId, profileId);
    assert.deepEqual(readingHistory.data.summary, { correct: 3, incorrect: 0, review: 1 });
    const stages = [{ stage: 'initial', correct: 1, incorrect: 0, review: 0 },
      { stage: 'written', correct: 2, incorrect: 0, review: 1 }];
    assert.deepEqual(readingHistory.data.breakdown, { stages, unavailable: [],
      materials: [{ source: { id: sourceId, displayName: 'Авторский текст.txt' }, stages }] });
    assert.equal(readingHistory.data.hasMore, false);
    const [readingReview] = readingHistory.data.attempts;
    assert.equal(readingReview.requestId, unknown.requestId);
    assert.equal(readingReview.stage, 'written');
    assert.equal(readingReview.available, true);
    for (const key of ['answer', 'savedAnswer', 'savedResult', 'example', 'explanation']) {
      assert.equal(Object.hasOwn(readingReview, key), false);
    }
    const detailsQuery = { sourceId, exerciseId: input.id, version: input.version, attempt: unknown.requestId };
    const details = await get('exercises', detailsQuery);
    assert.equal(details.status, 200);
    assert.equal(details.data.exercises[0].savedAnswer, unknown.answer);
    assert.equal(details.data.exercises[0].savedResult.status, 'review');
    assert.equal((await get('exercises', { ...detailsQuery, exerciseId: choice.id, version: choice.version })).status, 404);
    assert.equal((await get('reading-history', { status: 'pending' })).status, 400);
    assert.equal((await get('reading-history', { stage: 'pending' })).status, 400);
    assert.equal((await get('reading-history', { sourceId: 'посторонний' })).status, 400);
    assert.deepEqual((await get('reading-history', { sourceId, stage: 'follow-up' })).data.attempts, []);
    isolated = await launch(root, join(workspace, 'other'));
    assert.deepEqual((await get('written-reviews', {}, isolated)).data.answers, []);
    const empty = (await get('reading-history', {}, isolated)).data;
    assert.deepEqual(empty.attempts, []);
    assert.deepEqual(empty.breakdown, { stages: [], materials: [], unavailable: [] });
    assert.equal((await get('exercises', detailsQuery, isolated)).status, 404);
    assert.equal((await answer(unknown, isolated)).status, 409);
    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    assert.equal((await voice()).status, 404);
    const hidden = (await get('written-reviews')).data.answers.find(item => item.requestId === unknown.requestId);
    assert.equal(hidden.answer, unknown.answer);
    assert.equal(hidden.available, false);
    for (const key of ['source', 'question', 'example', 'explanation']) assert.equal(Object.hasOwn(hidden, key), false);
    const anonymous = (await get('reading-history', { status: 'review', stage: 'written' })).data;
    const [hiddenHistory] = anonymous.attempts;
    assert.deepEqual(hiddenHistory, { requestId: unknown.requestId, exerciseId: input.id, version: input.version,
      answeredAt: readingReview.answeredAt, status: 'review', stage: 'written', available: false });
    assert.deepEqual(anonymous.breakdown, { stages, unavailable: stages, materials: [] });
    assert.deepEqual((await get('reading-history', { sourceId })).data.attempts, []);
    assert.equal((await get('exercises', detailsQuery)).status, 404);
    assert.equal(store.review({ sourceId, reviewToken: store.inspect(sourceId).reviewToken, evidence: 'Авторская синтетика.' }).status, 'reviewed');
    const restored = (await get('written-reviews')).data.answers.find(item => item.requestId === unknown.requestId);
    assert.equal(restored.answer, unknown.answer);
    assert.equal(restored.available, false);
  } finally {
    store?.close();
    await Promise.all([server?.stop(), isolated?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
