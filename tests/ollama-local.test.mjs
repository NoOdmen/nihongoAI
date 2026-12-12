import assert from 'node:assert/strict';
import test from 'node:test';
import { openLocalProbe } from '../scripts/ollama-local.mjs';

function localServer(model, { missing, tag, details, port = 11434 } = {}) {
  const calls = [];
  async function request(url, options) {
    assert.equal(options.redirect, 'error');
    assert.equal(new URL(url).origin, 'http://127.0.0.1:' + port);
    const path = new URL(url).pathname;
    calls.push(path);
    if (path === '/api/tags') return Response.json({ models: missing ? [] : [{ name: model, ...tag }] });
    if (path === '/api/show') {
      assert.deepEqual(JSON.parse(options.body), { model });
      return Response.json({ capabilities: ['completion'], ...details });
    }
    assert.fail('Неожиданный вызов ' + path);
  }
  return { calls, request };
}

test('проверка шести локальных тегов не загружает веса и не запускает генерацию', async () => {
  for (const model of ['gemma3:4b', 'qwen3.5:4b', 'qwen3.5:9b', 'qwen3:14b', 'qwen3.6:27b', 'qwen3.6:35b']) {
    const { request, calls } = localServer(model);
    const probe = await openLocalProbe(model, 2048, request);
    assert.equal(probe.installed.name, model);
    await assert.rejects(probe.api('pull', { model }), /операция/u);
    await assert.rejects(probe.api('generate', { model: 'other' }), /не совпадает/u);
    assert.deepEqual(calls, ['/api/tags', '/api/show']);
  }
});

test('неизвестные и облачные теги, превышение контекста отклоняются до обращения к серверу', async () => {
  for (const [model, context] of [['unknown', 1024], ['qwen3.6:35b-cloud', 2048], ['qwen3.5:4b', 4096]]) {
    const { request, calls } = localServer(model);
    await assert.rejects(openLocalProbe(model, context, request), /разрешённую/u);
    assert.deepEqual(calls, []);
  }
});

test('отсутствие модели и облачные метаданные блокируют даже разрешённое имя', async () => {
  const model = 'qwen3.5:4b';
  for (const flags of [{ missing: true }, { tag: { remote_host: 'other' } },
    { details: { remote_model: 'other' } }, { details: { capabilities: ['cloud'] } }]) {
    const { request, calls } = localServer(model, flags);
    await assert.rejects(openLocalProbe(model, 1024, request), /локальн/u);
    assert.ok(calls.every(path => ['/api/tags', '/api/show'].includes(path)));
  }
});

test('изолированный процесс Ollama доступен только на выбранном loopback-порту', async () => {
  const model = 'qwen3.5:4b';
  const port = 11438;
  const { request, calls } = localServer(model, { port });
  await openLocalProbe(model, 2048, request, port);
  for (const invalid of [0, 65536, 1.5, '11438/other']) {
    await assert.rejects(openLocalProbe(model, 2048, request, invalid), /локальный порт/u);
  }
  assert.deepEqual(calls, ['/api/tags', '/api/show']);
});
