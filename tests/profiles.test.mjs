import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

test('диагностика готовности и история независимы у двух локальных профилей', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-profiles-'));
  const root = resolve(import.meta.dirname, '..');
  let first;
  let second;
  try {
    first = await launch(root, join(data, 'one'));
    second = await launch(root, join(data, 'two'));

    const health = await fetch(first.url + '/api/health');
    assert.equal(health.status, 200);
    const readiness = await health.json();
    assert.equal(readiness.status, 'ready');
    assert.deepEqual(Object.keys(readiness).sort(), ['status', 'version']);
    const otherOrigin = { headers: { Origin: 'https://other.invalid' } };
    for (const route of ['/api/health', '/api/progress/export']) {
      assert.equal((await fetch(first.url + route, otherOrigin)).status, 403);
    }

    const attempt = await fetch(first.url + '/api/attempts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(await bindAttempt(first.url, {
        requestId: randomUUID(),
        exerciseId: 'introductions-topic',
        mode: 'lesson',
        answer: 'を',
      })),
    });
    assert.equal(attempt.status, 200);
    const firstExport = await (await fetch(first.url + '/api/progress/export')).json();
    const secondExport = await (await fetch(second.url + '/api/progress/export')).json();
    assert.equal(firstExport.attempts.length, 1);
    assert.deepEqual(secondExport.attempts, []);
    assert.notEqual(firstExport.profile.id, secondExport.profile.id);
  } finally {
    if (first) await first.stop();
    if (second) await second.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});
