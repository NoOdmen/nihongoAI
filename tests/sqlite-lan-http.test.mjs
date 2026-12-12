import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const origin = new URL('https://192.168.10.5:8444');
const password = randomBytes(32).toString('hex');
const credentials = 'Basic ' + Buffer.from('nihongo:' + password).toString('base64');
const lan = { NIHONGO_SQLITE_LAN: '1', NIHONGO_PUBLIC_ORIGIN: origin.origin, NIHONGO_PASSWORD: password };

function send(backend, path, headers, body) {
  return new Promise((resolveResponse, reject) => {
    const req = request(backend + path, { method: body ? 'POST' : 'GET', headers }, async response => {
      try {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        resolveResponse({ status: response.statusCode, headers: response.headers,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch (error) { reject(error); }
    });
    req.once('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

test('SQLite через HTTPS-прокси защищает профиль и оставляет Sensei в том же хранилище', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-sqlite-lan-'));
  let server;
  try {
    server = await launch(root, data, '0', undefined, lan);
    const proxy = { Host: origin.host, 'X-Forwarded-Proto': 'https' };
    const auth = { ...proxy, Authorization: credentials };
    const open = await send(server.url, '/api/progress/export', proxy);
    assert.equal(open.status, 401);
    assert.match(open.headers['www-authenticate'], /^Basic /u);
    assert.equal((await send(server.url, '/api/session', { ...proxy, Authorization: 'Basic ' + Buffer.from('nihongo:wrong').toString('base64') })).status, 401);
    assert.equal((await send(server.url, '/api/session', { Authorization: credentials })).status, 403);
    assert.equal((await send(server.url, '/api/session', { ...auth, 'X-Forwarded-Proto': 'http' })).status, 403);
    assert.equal((await send(server.url, '/api/session', { ...auth, Host: 'wrong.local:8444' })).status, 403);

    const catalog = await send(server.url, '/api/sensei-conversation?mode=free', auth);
    assert.equal(catalog.status, 200);
    assert.match(catalog.body.profileId, /^[0-9a-f]{32}$/u);
    const initial = await send(server.url, '/api/progress/export', auth);
    assert.equal(initial.body.profile.id, catalog.body.profileId);
    const payload = { action: 'start', attemptContext: catalog.body.attemptContext, profileId: catalog.body.profileId, version: catalog.body.scene.version,
      previousId: null, requestId: randomUUID() };
    const post = { ...auth, 'Content-Type': 'application/json' };
    assert.equal((await send(server.url, '/api/sensei-conversation', { ...post, Origin: 'https://other.local' }, payload)).status, 403);
    assert.deepEqual((await send(server.url, '/api/progress/export', auth)).body, initial.body);
    const result = await send(server.url, '/api/sensei-conversation', { ...post, Origin: origin.origin }, payload);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.ok(result.body.session.id);
  } finally {
    await server?.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('SQLite LAN требует HTTPS и пароль, отклоняет несовместимые режимы', () => {
  for (const [options, message] of [
    [{ NIHONGO_SQLITE_LAN: '2' }, /NIHONGO_SQLITE_LAN/u],
    [{ ...lan, NIHONGO_PUBLIC_ORIGIN: 'http://' + origin.host }, /NIHONGO_PUBLIC_ORIGIN/u],
    [{ ...lan, NIHONGO_PASSWORD: '' }, /NIHONGO_PASSWORD/u],
    [{ ...lan, NIHONGO_BIND: '0.0.0.0' }, /NIHONGO_BIND/u],
    [{ ...lan, DATABASE_URL: 'postgresql://localhost/unused' }, /DATABASE_URL/u],
    [{ ...lan, NIHONGO_SQLITE_LAN: '0' }, /NIHONGO_SQLITE_LAN/u],
  ]) {
    const result = spawnSync(process.execPath, ['server.mjs'], { cwd: root, encoding: 'utf8', timeout: 5000,
      env: { SystemRoot: process.env.SystemRoot, ...options } });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, message);
  }
});
