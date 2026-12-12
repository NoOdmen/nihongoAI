import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

const root = resolve(import.meta.dirname, '..');
const endpoint = 'tutor/hybrid';
const syntheticKey = 'invalid-synthetic-test-key';
const syntheticInput = 'Помогите разобрать вымышленную фразу あしたは休日です。';
// Stop the fixture before an unexpected provider request can leave loopback.
const transportGuard = `
  const fetchLoopback = globalThis.fetch;
  globalThis.fetch = (input, ...options) => {
    const { hostname } = new URL(input instanceof Request ? input.url : input);
    if (!['127.0.0.1', '[::1]', 'localhost'].includes(hostname)) process.exit(77);
    return fetchLoopback(input, ...options);
  };
`;
const loopback = { NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(transportGuard) };

async function call(server, path, body) {
  const response = await fetch(server.url + '/api/' + path, {
    signal: AbortSignal.timeout(8000),
    ...(body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  return { status: response.status, data: await response.json() };
}

async function ok(server, path, body) {
  const { status, data } = await call(server, path, body);
  assert.equal(status, 200, JSON.stringify(data));
  return data;
}

async function closedStatus(server) {
  const session = await ok(server, 'session');
  const status = await ok(server, endpoint);
  assert.equal(status.profileId, session.profileId);
  assert.ok(status.profileId);
  assert.match(status.attemptContext, /^[a-f0-9]{64}$/u);
  assert.notEqual(status.attemptContext, session.attemptContext);
  assert.deepEqual(status, {
    profileId: session.profileId,
    attemptContext: status.attemptContext,
    enabled: false,
    budget: null,
    exerciseAvailable: false,
    exerciseLevels: [],
  });
  return { status, session };
}

function requestFor(status, fields = {}) {
  return {
    requestId: randomUUID(),
    profileId: status.profileId,
    attemptContext: status.attemptContext,
    role: 'dialogue',
    level: 'N5',
    text: syntheticInput,
    consent: false,
    action: 'ask',
    ...fields,
  };
}

function assertLocal(data) {
  assert.ok(['local', 'cache'].includes(data.source));
  assert.equal(typeof data.text, 'string');
  assert.ok(data.text.trim());
  assert.equal(data.enabled, false);
  assert.equal(data.budget, null);
  assert.equal(data.exerciseAvailable, false);
  assert.deepEqual(data.exerciseLevels, []);
  assert.ok(!JSON.stringify(data).includes(syntheticKey));
}

test('Гибридный Sensei по умолчанию закрыт и обрабатывает запросы локально', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-tutor-hybrid-default-'));
  let server;
  try {
    server = await launch(root, profile, '0', undefined, { ...loopback, DEEPSEEK_API_KEY: syntheticKey });
    const { status, session } = await closedStatus(server);
    const before = await ok(server, 'progress/export');

    for (const [role, level] of [
      ['dialogue', 'N5'], ['explain', 'N4'], ['feedback', 'N5'], ['exercise', 'N4'], ['deep', 'N5'],
    ]) {
      const request = requestFor(status, { role, level, consent: !['dialogue', 'deep'].includes(role) });
      assertLocal(await ok(server, endpoint, request));
    }
    const quote = await ok(server, endpoint, requestFor(status, { role: 'deep', action: 'quote' }));
    assertLocal(quote);
    assert.equal(Object.hasOwn(quote, 'quoteId'), false);
    assertLocal(await ok(server, endpoint, requestFor(status, { role: 'deep', consent: true, quoteId: randomUUID() })));

    const request = requestFor(status);
    assert.equal((await call(server, endpoint, { ...request, model: 'deepseek-v4-pro' })).status, 400);
    const wrongContext = await call(server, endpoint, { ...request, attemptContext: session.attemptContext });
    assert.equal(wrongContext.status, 409);
    assert.equal(wrongContext.data.code, 'stale_session');
    const wrongProfile = await call(server, endpoint, { ...request, profileId: randomUUID() });
    assert.equal(wrongProfile.status, 409);
    assert.equal(wrongProfile.data.code, 'stale_session');
    assert.deepEqual(await ok(server, endpoint), status);
    assert.deepEqual(await ok(server, 'progress/export'), before);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Гибридный режим без бюджета и ключа закрыт и после восстановления отклоняет старую форму', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-tutor-hybrid-restore-'));
  const profile = join(workspace, 'profile');
  const backup = join(workspace, 'backup');
  const restored = join(workspace, 'restored');
  const enabledWithoutCredentials = { ...loopback, NIHONGO_DEEPSEEK_ENABLED: '1' };
  let server;
  try {
    server = await launch(root, profile, '0', 'hybrid', enabledWithoutCredentials);
    const { status } = await closedStatus(server);
    const seed = await bindAttempt(server.url, {
      requestId: randomUUID(), exerciseId: 'introductions-topic', mode: 'lesson', answer: 'を',
    });
    const seeded = await ok(server, 'attempts', seed);
    assert.equal(seeded.result.correct, false);
    const before = await ok(server, 'progress/export');
    assert.equal(before.attempts.length, 1);
    const form = requestFor(status, { role: 'feedback', level: 'N4', consent: true });
    const reply = await ok(server, endpoint, form);
    assertLocal(reply);
    assert.deepEqual(await ok(server, endpoint, form), reply);
    assert.deepEqual(await ok(server, 'progress/export'), before);
    await backupProfile(profile, backup);

    const port = new URL(server.url).port;
    await server.stop();
    server = null;
    await restoreProfile(backup, restored);
    server = await launch(root, restored, port, 'hybrid', enabledWithoutCredentials);

    const { status: current, session: restoredSession } = await closedStatus(server);
    assert.equal(current.profileId, status.profileId);
    assert.notEqual(current.attemptContext, status.attemptContext);
    assert.equal(restoredSession.stateRevision, seeded.stateRevision);
    const rejected = await call(server, endpoint, form);
    assert.equal(rejected.status, 409);
    assert.equal(rejected.data.code, 'stale_session');
    assert.deepEqual(await ok(server, 'progress/export'), before);

    assertLocal(await ok(server, endpoint, requestFor(current, { role: 'feedback', level: 'N4', consent: true })));
    assert.deepEqual(await ok(server, 'progress/export'), before);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
