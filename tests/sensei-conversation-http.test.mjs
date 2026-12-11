import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const path = 'sensei-conversation';
const content = JSON.parse(await readFile(join(root, 'knowledge', path + '.json'), 'utf8'));
const voices = JSON.parse(await readFile(join(root, 'knowledge', path + '-voices.json'), 'utf8'));

async function call(server, route, input) {
  const response = await fetch(server.url + '/api/' + route, input === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

async function ok(server, route, input) {
  const { status, data } = await call(server, route, input);
  assert.equal(status, 200, JSON.stringify(data));
  return data;
}

test('Свободный заказ сохраняет исправленные детали, проясняет вопросы и изолирует обычный разговор', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-free-order-http-'));
  const directory = join(workspace, 'profile');
  const route = path + '?mode=free';
  let server;
  try {
    server = await launch(root, directory);
    const baseline = await ok(server, 'progress/export');
    const guided = await ok(server, path);
    const initial = await ok(server, route);
    assert.equal(initial.scene.id, 'tea-free-order');
    assert.equal(initial.scene.version, 'sensei-conversation-free-v1');
    assert.equal(initial.scene.stepCount, 3);
    assert.deepEqual(initial.context, []);
    assert.equal(initial.session, null);
    assert.equal((await call(server, path + '?mode=other')).status, 400);

    async function start(state) {
      const { profileId, scene: { version } } = state;
      return ok(server, path, { profileId, version, action: 'start', requestId: randomUUID(),
        previousId: state.session?.id ?? null });
    }
    const guidedOpening = await start(guided);
    const opening = await start(initial);
    assert.notEqual(opening.session.id, guidedOpening.session.id);
    assert.equal(opening.step.id, 'order-tea');
    assert.equal(opening.step.line.voices.alternate.url, guidedOpening.step.line.voices.alternate.url);
    assert.deepEqual(await ok(server, path), guidedOpening);
    const envelope = { profileId: opening.profileId, version: opening.scene.version, sessionId: opening.session.id };
    const hint = stepId => new URLSearchParams({ hint: '1', sessionId: envelope.sessionId, stepId });
    assert.equal(typeof (await ok(server, route + '&' + hint('order-tea'))).hint, 'string');
    assert.equal((await call(server, path + '?' + hint('order-tea'))).status, 409);
    assert.equal((await call(server, route + '&' + hint('takeaway'))).status, 409);

    function submission(stepId, answer) {
      return { ...envelope, action: 'submit', requestId: randomUUID(), stepId, answer, assisted: false };
    }
    const asking = submission('order-tea', '何がありますか。');
    const menu = await ok(server, path, asking);
    assert.equal(menu.feedback.outcome, 'review');
    assert.match(menu.feedback.reply.ja, /アイスコーヒー/u);
    assert.match(menu.feedback.reply.ru, /кофе/u);
    assert.equal(menu.step.id, 'order-tea');
    assert.deepEqual(menu.context, []);
    assert.deepEqual(await ok(server, path, asking), menu);

    const order = submission('order-tea', '温かい紅茶を二杯お願いします。');
    const openingVoice = { ...envelope, stepId: 'order-tea', streamId: randomUUID(), action: 'start', language: 'ja' };
    assert.equal((await call(server, path + '/stream', openingVoice)).status, 503);
    assert.equal((await call(server, path + '/stream', { ...openingVoice, version: guided.scene.version })).status, 409);
    const first = await ok(server, path, { ...order, facts: { drink: 'hot-coffee' } });
    assert.equal(first.step.id, 'takeaway');
    assert.match(first.context[0].label, /Горячий чай|Горячий чёрный чай/u);
    assert.match(first.context[0].label, /2/u);
    assert.equal((await call(server, path + '/stream', openingVoice)).status, 409);
    assert.equal((await call(server, route + '&' + hint('order-tea'))).status, 409);

    const forHere = await ok(server, path, submission('takeaway', '店内でお願いします。'));
    assert.equal(forHere.step.id, 'no-sugar');
    assert.ok(forHere.context.some(entry => entry.label === 'В кафе'));
    const clarify = await ok(server, path, submission('no-sugar', '砂糖について詳しく教えていただけませんか。'));
    assert.equal(clarify.feedback.outcome, 'review');
    assert.equal(clarify.step.id, 'no-sugar');
    assert.deepEqual(clarify.context, forHere.context);

    await server.stop();
    server = await launch(root, directory);
    const restored = await ok(server, route);
    assert.equal(restored.profileId, opening.profileId);
    assert.deepEqual(restored.context, forHere.context);
    assert.deepEqual(restored.session, forHere.session);
    assert.deepEqual(await ok(server, path), guidedOpening);

    const last = submission('no-sugar', 'やっぱりアイスコーヒーにしてください。砂糖なしでお願いします。');
    const [closed, replay] = await Promise.all([ok(server, path, last), ok(server, path, last)]);
    assert.deepEqual(closed, replay);
    assert.equal(closed.session.status, 'completed');
    assert.deepEqual(closed.context.map(entry => entry.label), ['Холодный кофе × 2', 'В кафе', 'Без сахара']);
    assert.deepEqual((await ok(server, path, order)).context, closed.context);
    assert.equal((await call(server, path, { ...last, answer: '砂糖を入れてください。' })).status, 409);

    const history = await ok(server, 'progress/export');
    assert.deepEqual(history.attempts, baseline.attempts);
    assert.deepEqual(history.memory, baseline.memory);
    const [guidedSession, freeSession] = history.senseiConversation.sessions;
    assert.equal(Object.hasOwn(guidedSession, 'facts'), false);
    assert.deepEqual(freeSession.facts, { drink: 'iced-coffee', quantity: 2, service: 'here', sugar: 'without' });
    assert.equal(history.senseiConversation.attempts.length, 5);
    for (const raw of [asking.answer, order.answer, last.answer]) assert.ok(!JSON.stringify(history).includes(raw));

    const restart = await start(closed);
    assert.notEqual(restart.session.id, closed.session.id);
    assert.deepEqual(restart.context, []);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Разговор проходит три реплики, переживает перезапуск и хранит границы голосового шага', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-conversation-http-'));
  const directory = join(workspace, 'profile');
  let server, peer;
  try {
    server = await launch(root, directory);
    const baseline = await ok(server, 'progress/export');
    const initial = await ok(server, path);
    const { profileId, scene: { version } } = initial;
    assert.equal(initial.session, null);
    assert.equal(initial.step, null);
    assert.equal(initial.scene.stepCount, 3);
    assert.deepEqual(initial.context, []);
    assert.equal(initial.voice.transcription, false);
    assert.deepEqual(initial.voice.languages, ['ja', 'ru', 'mixed']);
    assert.deepEqual(initial.voice.voices.map(voice => voice.id), ['standard', 'alternate']);
    assert.deepEqual(await ok(server, 'progress/export'), baseline);

    const envelope = { profileId, version };
    const start = { ...envelope, action: 'start', requestId: randomUUID(), previousId: null };
    const [opening, startReplay] = await Promise.all([ok(server, path, start), ok(server, path, start)]);
    assert.deepEqual(opening, startReplay);
    assert.deepEqual(opening.session, { id: start.requestId, status: 'active', stepIndex: 0 });
    assert.equal(opening.step.id, 'order-tea');
    const alternate = opening.step.line.voices.alternate;
    const [openingAudio] = voices.voices[0].lines;
    assert.equal(alternate.durationMs, openingAudio.audio.durationMs);
    assert.equal(alternate.url, '/audio/' + openingAudio.audio.file);
    const alternateResponse = await fetch(server.url + alternate.url);
    assert.equal(alternateResponse.status, 200);
    assert.equal(alternateResponse.headers.get('content-type'), 'audio/mpeg');
    assert.equal(createHash('sha256').update(Buffer.from(await alternateResponse.arrayBuffer())).digest('hex'),
      openingAudio.audio.sha256);
    assert.equal(Object.hasOwn(opening.step, 'answers'), false);
    assert.equal(Object.hasOwn(opening.step, 'hint'), false);
    assert.equal((await call(server, path, { ...start, requestId: randomUUID() })).status, 409);

    const currentHint = stepId => path + '?' + new URLSearchParams({ hint: '1', sessionId: start.requestId, stepId });
    assert.equal((await call(server, currentHint('no-sugar'))).status, 409);
    assert.equal(typeof (await ok(server, currentHint('order-tea'))).hint, 'string');
    const snapshotAfterHint = await ok(server, 'progress/export');
    assert.equal(snapshotAfterHint.senseiConversation.attempts.length, 0);

    function recognize(stepId, extra = {}) {
      return fetch(server.url + '/api/' + path + '/transcribe', {
        method: 'POST', headers: {
          'Content-Type': 'audio/webm', 'X-Nihongo-Profile-Id': profileId, 'X-Nihongo-Version': version,
          'X-Nihongo-Session-Id': start.requestId, 'X-Nihongo-Step-Id': stepId, ...extra,
        }, body: 'sample',
      });
    }
    assert.equal((await recognize('order-tea', { Origin: 'https://other.invalid' })).status, 403);
    assert.equal((await recognize('order-tea', { 'X-Nihongo-Profile-Id': randomUUID() })).status, 409);
    assert.equal((await recognize('order-tea', { 'X-Nihongo-Session-Id': 'missing' })).status, 400);
    assert.equal((await recognize('order-tea', { 'X-Nihongo-Voice-Language': 'auto' })).status, 400);
    assert.equal((await recognize('order-tea', { 'X-Nihongo-Voice-Language': 'ru' })).status, 503);
    assert.equal((await recognize('no-sugar')).status, 409);
    assert.equal((await recognize('order-tea', { 'Content-Type': 'application/json' })).status, 415);
    assert.equal((await recognize('order-tea')).status, 503);
    assert.deepEqual(await ok(server, 'progress/export'), snapshotAfterHint);

    function submit(stepId, answer, assisted = false) {
      return { ...envelope, action: 'submit', requestId: randomUUID(), sessionId: start.requestId,
        stepId, answer, assisted };
    }
    assert.equal((await call(server, path, submit('takeaway', '持ち帰りでお願いします。'))).status, 409);
    const unrecognized = '紅茶の葉についてもう少し教えていただけませんか。';
    const needsReview = await ok(server, path, submit('order-tea', unrecognized));
    assert.equal(needsReview.feedback.outcome, 'review');
    assert.equal(needsReview.step.id, 'order-tea');
    assert.equal(needsReview.context.length, 0);
    const order = submit('order-tea', 'アイスティーをください。', true);
    const [taken, retry] = await Promise.all([ok(server, path, order), ok(server, path, order)]);
    assert.deepEqual(taken, retry);
    assert.equal(taken.feedback.assisted, true);
    assert.equal(taken.feedback.outcome, 'accepted');
    assert.equal(taken.step.id, 'takeaway');
    assert.deepEqual(taken.context.map(step => step.stepId), ['order-tea']);
    assert.equal((await call(server, path, { ...order, assisted: false })).status, 409);
    assert.equal((await recognize('order-tea')).status, 409);
    assert.equal((await call(server, currentHint('order-tea'))).status, 409);

    await server.stop();
    server = await launch(root, directory);
    const restored = await ok(server, path);
    assert.deepEqual(restored.step, taken.step);
    assert.deepEqual(restored.session, taken.session);
    assert.deepEqual(restored.context, taken.context);
    const audio = await fetch(server.url + restored.step.line.audio.url);
    assert.equal(audio.status, 200);
    assert.equal(audio.headers.get('content-type'), 'audio/mpeg');
    assert.equal(createHash('sha256').update(Buffer.from(await audio.arrayBuffer())).digest('hex'),
      createHash('sha256').update(await readFile(join(root, 'public', restored.step.line.audio.url.slice(1)))).digest('hex'));
    const takeaway = await ok(server, path, submit('takeaway', '持ち帰りでお願いします。'));
    assert.equal(takeaway.step.id, 'no-sugar');
    const completed = await ok(server, path, submit('no-sugar', '砂糖はいりません。'));
    assert.equal(completed.session.status, 'completed');
    assert.equal(completed.session.stepIndex, completed.scene.stepCount);
    assert.equal(completed.step, null);
    assert.deepEqual(completed.context.map(step => step.stepId), content.steps.map(step => step.id));
    assert.deepEqual((await ok(server, path, start)).session, completed.session);
    const history = await ok(server, 'progress/export');
    assert.deepEqual(history.attempts, baseline.attempts);
    assert.deepEqual(history.memory, baseline.memory);
    assert.equal(history.senseiCafe, baseline.senseiCafe);
    assert.equal(history.senseiConversation.sessions.length, 1);
    assert.equal(history.senseiConversation.attempts.length, 4);
    assert.equal(JSON.stringify(history).includes(unrecognized), false);
    assert.equal(JSON.stringify(history).includes(order.answer), false);

    const restart = { ...start, requestId: randomUUID(), previousId: completed.session.id };
    const again = await ok(server, path, restart);
    assert.equal(again.step.id, 'order-tea');
    assert.deepEqual(again.context, []);
    assert.equal((await call(server, path, order)).status, 409);
    assert.equal((await ok(server, 'progress/export')).senseiConversation.sessions.length, 2);
    peer = await launch(root, join(workspace, 'peer'));
    assert.equal((await call(peer, path, restart)).status, 409);
    assert.equal((await ok(peer, path)).session, null);
  } finally {
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
