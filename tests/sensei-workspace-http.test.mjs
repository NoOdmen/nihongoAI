import { entryGuard, planChange } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');

test('Sensei продолжает занятия из разных режимов и сохраняет настройки отдельно от прогресса', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-workspace-http-'));
  let server, peer;
  try {
    const directory = join(workspace, 'profile');
    server = await launch(root, directory);
    async function call(path, body, method = 'POST', host = server) {
      const options = body === undefined ? undefined : {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      };
      const response = await fetch(host.url + '/api/' + path, options);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return { status: response.status, data: await response.json() };
    }
    async function ok(path, body, method, host) {
      const { status, data } = await call(path, body, method, host);
      assert.equal(status, 200, JSON.stringify(data));
      return data;
    }
    const endpoint = 'sensei-workspace';
    const opening = await ok(endpoint);
    const { profileId } = opening;
    assert.deepEqual(opening.preferences, { focus: 'lesson', scene: 'any', revision: 0, updatedAt: null });
    assert.deepEqual(opening.profile, { learningPath: null, previousLevel: null, minutes: 60,
      completedLessons: 0, totalLessons: 3, pendingErrors: 0 });
    assert.deepEqual(opening.roles.map(role => role.id), ['lesson', 'conversation', 'assessment', 'listening', 'pronunciation', 'review']);
    assert.equal(opening.recommendation.roleId, 'lesson');
    assert.equal(Object.hasOwn(await ok('progress/export'), 'senseiPreferences'), false);

    await ok('learning-entry', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null }, 'PUT');
    await ok('study-plan', await planChange(server, 20), 'PUT');
    const beginner = await ok(endpoint);
    assert.equal(beginner.profile.learningPath, 'beginner');
    assert.equal(beginner.profile.minutes, 20);
    assert.equal(beginner.recommendation.actionId, 'foundations');

    const route = 'sensei-conversation';
    async function start(mode) {
      const { scene, attemptContext } = await ok(route + '?mode=' + mode);
      return ok(route, { profileId, attemptContext, version: scene.version, action: 'start', requestId: randomUUID(), previousId: null });
    }
    async function answer(state, text) {
      return ok(route, { profileId, attemptContext: state.attemptContext, version: state.scene.version, sessionId: state.session.id, stepId: state.step.id,
        action: 'submit', requestId: randomUUID(), answer: text, assisted: false });
    }
    await answer(await start('meeting'), '東口で会いましょう。');
    const meeting = await ok(route + '?mode=meeting');
    const free = await start('free');
    const exam = await answer(await start('check-meeting'), '東口で会いましょう。');
    const before = await ok('progress/export');

    const change = { profileId, attemptContext: opening.attemptContext, focus: 'conversation', scene: 'meeting', revision: 0 };
    const invalid = await call(endpoint, { ...change, interest: 'Пользовательский текст' }, 'PUT');
    assert.equal(invalid.status, 400);
    assert.equal((await call(endpoint, { ...change, focus: 'administrator' }, 'PUT')).status, 400);
    assert.equal((await call(endpoint, { ...change, profileId: randomUUID() }, 'PUT')).status, 409);
    const [saved, receipt] = await Promise.all([ok(endpoint, change, 'PUT'), ok(endpoint, change, 'PUT')]);
    assert.deepEqual(saved, receipt);
    assert.equal(saved.preferences.revision, 1);
    assert.equal(saved.recommendation.roleId, 'conversation');
    assert.equal(saved.recommendation.actionId, 'meeting');
    const roles = Object.fromEntries(saved.roles.map(role => [role.id, role.actions]));
    assert.equal(roles.conversation.find(action => action.id === 'meeting').status, 'active');
    assert.equal(roles.conversation.find(action => action.id === 'free').status, 'active');
    assert.equal(roles.assessment.find(action => action.id === 'check-meeting').status, 'active');
    assert.equal(roles.assessment.find(action => action.id === 'check-cafe').status, 'ready');
    for (const forbidden of [meeting.session.id, free.session.id, exam.session.id, '東口', 'observation']) {
      assert.ok(!JSON.stringify(saved).includes(forbidden));
    }
    const conflict = await call(endpoint, { ...change, focus: 'assessment' }, 'PUT');
    assert.equal(conflict.status, 409);
    assert.deepEqual(conflict.data.preferences, saved.preferences);
    const checked = await ok(endpoint, { ...change, focus: 'assessment', revision: 1 }, 'PUT');
    assert.equal(checked.preferences.revision, 2);
    assert.equal(checked.recommendation.actionId, 'check-meeting');
    assert.deepEqual(await ok('progress/export'), { ...before, senseiPreferences: checked.preferences });

    await server.stop();
    server = await launch(root, directory);
    const restored = await ok(endpoint);
    assert.notEqual(restored.attemptContext, checked.attemptContext);
    assert.deepEqual(restored, { ...checked, attemptContext: restored.attemptContext });
    const stale = await call(endpoint, { ...change, revision: checked.preferences.revision }, 'PUT');
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'stale_session');
    assert.deepEqual(await ok('progress/export'), { ...before, senseiPreferences: checked.preferences });
    for (const [mode, previous] of [['meeting', meeting], ['free', free], ['check-meeting', exam]]) {
      const current = await ok(route + '?mode=' + mode);
      assert.notEqual(current.attemptContext, previous.attemptContext);
      assert.deepEqual(current, { ...previous, attemptContext: current.attemptContext });
    }
    peer = await launch(root, join(workspace, 'peer'));
    const other = await ok(endpoint, undefined, undefined, peer);
    assert.notEqual(other.profileId, profileId);
    assert.deepEqual(other.preferences, opening.preferences);
    const rejected = await call(endpoint, { ...change, revision: 2 }, 'PUT', peer);
    assert.deepEqual(rejected, { status: 409, data: { error: 'Открыт другой локальный профиль.', code: 'profile_changed' } });
  } finally {
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
