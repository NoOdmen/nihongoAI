import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

test('Обычная попытка связана с исходным профилем, запуском сервера и ревизией упражнения', async t => {
  const root = resolve(import.meta.dirname, '..');
  const temp = await mkdtemp(join(tmpdir(), 'nihongo-attempt-context-'));
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  });
  const dir = join(temp, 'a');
  server = await launch(root, dir);
  const port = new URL(server.url).port;
  const read = async path => (await fetch(server.url + '/api/' + path)).json();
  const post = async body => fetch(server.url + '/api/attempts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const exerciseId = 'introductions-affirmative';
  const base = { requestId: randomUUID(), exerciseId, mode: 'lesson', answer: '大学生です' };
  const initial = await read('session');
  const stale = await bindAttempt(server.url, base);
  const binding = { profileId: initial.profileId, mode: 'lesson', exerciseId, version: initial.draftCourseVersion };
  const draftPath = 'answer-draft?' + new URLSearchParams(binding);
  const save = await fetch(server.url + '/api/answer-draft', { method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...binding, attemptContext: initial.attemptContext, writer: randomUUID(), revision: 0, text: base.answer }) });
  assert.equal(save.status, 200);
  const draft = await read(draftPath);
  await backupProfile(dir, join(temp, 'copy'));
  assert.equal((await post(base)).status, 409);
  const pair = [stale, { ...stale, requestId: randomUUID() }];
  const responses = await Promise.all(pair.map(post));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  assert.equal((await post(pair[responses.findIndex(r => r.ok)])).status, 200);
  assert.equal((await read('progress/export')).attempts.length, 1);
  const retry = await bindAttempt(server.url, { ...base, requestId: randomUUID() });
  assert.ok(retry.attemptRevision > 0);
  assert.equal((await post(retry)).status, 200);
  assert.equal((await read('progress/export')).attempts.length, 2);
  await server.stop();
  await restoreProfile(join(temp, 'copy'), join(temp, 'restored'));
  for (const target of ['b', 'restored']) {
    server = await launch(root, join(temp, target), port);
    assert.equal((await read('session')).profileId === initial.profileId, target === 'restored');
    const before = await read('progress/export');
    const response = await post(stale);
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'stale_session');
    assert.deepEqual(await read('progress/export'), before);
    if (target === 'restored') assert.deepEqual(await read(draftPath), draft);
    await server.stop();
  }
});
