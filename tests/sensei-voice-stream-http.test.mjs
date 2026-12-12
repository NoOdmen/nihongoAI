import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { voiceStreamChunkBytes } from '../lib/sensei-voice-stream.mjs';

const root = resolve(import.meta.dirname, '..');
const conversation = '/api/sensei-conversation';
const streamPath = conversation + '/stream';

async function request(server, path, body, expected = 200) {
  const response = await fetch(server.url + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const data = await response.json();
  assert.equal(response.status, expected, JSON.stringify(data));
  return data;
}

async function startConversation(server) {
  const initial = await request(server, conversation);
  const base = { profileId: initial.profileId, attemptContext: initial.attemptContext, version: initial.scene.version, previousId: null,
    action: 'start', requestId: randomUUID() };
  const state = await request(server, conversation, base);
  return { attemptContext: state.attemptContext, profileId: base.profileId, version: base.version, sessionId: state.session.id, stepId: state.step.id,
    streamId: randomUUID() };
}

test('Отключённый локальный движок оставляет текст и отклоняет аудиопоток', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-stream-disabled-'));
  let server;
  try {
    server = await launch(root, join(directory, 'profile'));
    const state = await request(server, conversation);
    assert.equal(state.voice.streaming, false);
    const binding = await startConversation(server);
    await request(server, streamPath, { ...binding, action: 'start' }, 503);
    assert.equal((await request(server, conversation)).step.id, binding.stepId);
  } finally {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Поток проверяет текущую реплику, формат PCM и порядок, тишина не сдвигает разговор', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-stream-http-'));
  let server;
  try {
    const model = join(directory, 'probe.bin');
    await writeFile(model, 'enabled configuration fixture');
    // The test sends silence only. No configured executable should be invoked.
    server = await launch(root, join(directory, 'profile'), '0', undefined, {
      NIHONGO_VOICE_FFMPEG: process.execPath, NIHONGO_VOICE_WHISPER: process.execPath, NIHONGO_VOICE_MODEL: model,
    });
    const binding = await startConversation(server);
    const before = await request(server, '/api/progress/export');
    const action = (action, changes, status) => request(server, streamPath, { ...binding, action, ...changes }, status);
    async function packet(sequence, pcm, expected = 200, extra = {}) {
      const { profileId, version, sessionId, stepId, streamId } = binding;
      const response = await fetch(server.url + streamPath + '/chunk', {
        method: 'POST', headers: { 'Content-Type': 'audio/pcm', 'X-Nihongo-Profile-Id': profileId,
          'X-Nihongo-Version': version, 'X-Nihongo-Session-Id': sessionId,
          'X-Nihongo-Step-Id': stepId, 'X-Nihongo-Voice-Stream': streamId, 'X-Nihongo-Chunk-Sequence': String(sequence), ...extra },
        body: pcm,
      });
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const data = await response.json();
      assert.equal(response.status, expected, JSON.stringify(data));
      return data;
    }

    await action('start', { stepId: 'takeaway' }, 409);
    await action('start', { profileId: randomUUID() }, 409);
    await action('start', { streamId: 'not-an-id' }, 400);
    await action('start', { language: 'auto' }, 400);
    const earlyCancel = randomUUID();
    assert.equal((await action('cancel', { streamId: earlyCancel })).stream, null);
    await action('start', { streamId: earlyCancel }, 404);
    const opened = await action('start');
    assert.deepEqual(opened.stream, { id: binding.streamId, status: 'listening', nextSequence: 0, partial: '' });
    assert.deepEqual(await action('start'), opened);
    await action('start', { streamId: randomUUID() }, 409);

    const original = Buffer.alloc(8000);
    await packet(0, original, 403, { Origin: 'https://other.invalid' });
    await packet(0, original, 415, { 'Content-Type': 'audio/wav' });
    await packet(0, Buffer.alloc(voiceStreamChunkBytes + 2), 413);
    await packet(0, Buffer.alloc(3), 400);
    await packet(1, original, 409);
    const first = await packet(0, original);
    assert.deepEqual(await packet(0, original), first);
    await packet(0, Buffer.alloc(original.length, 1), 409);
    for (let sequence = 1; sequence < 100; sequence++) await packet(sequence, original);
    assert.deepEqual((await action('status')).stream, { ...opened.stream, nextSequence: 100 });
    assert.deepEqual(await request(server, '/api/progress/export'), before);
    await action('finish', { sequence: 99 }, 409);
    const finished = await action('finish', { sequence: 100 });
    assert.equal(finished.stream.status, 'error');
    assert.equal(Object.hasOwn(finished.stream, 'text'), false);
    assert.deepEqual(await action('finish', { sequence: 100 }), finished);
    assert.deepEqual(await request(server, '/api/progress/export'), before);
    assert.equal((await request(server, conversation)).step.id, binding.stepId);

    assert.equal((await action('cancel')).stream, null);
    await action('status', {}, 404);
    await action('start', {}, 404);
    binding.streamId = randomUUID();
    assert.equal((await action('start', { language: 'mixed' })).language, 'mixed');
    await action('start', { language: 'ru' }, 409);
    await action('status', { language: 'ru' }, 409);
    await packet(0, original, 409);
    const mixed = await packet(0, original, 200, { 'X-Nihongo-Voice-Language': 'mixed' });
    assert.equal(mixed.language, 'mixed');
    assert.equal(mixed.stream.nextSequence, 1);
    assert.equal((await action('status', { language: 'mixed' })).stream.nextSequence, 1);
    const answer = { attemptContext: binding.attemptContext, profileId: binding.profileId, version: binding.version, action: 'submit', requestId: randomUUID(),
      sessionId: binding.sessionId, stepId: binding.stepId, answer: 'アイスティーをください。', assisted: false };
    assert.equal((await request(server, conversation, answer)).step.id, 'takeaway');
    await action('status', {}, 409);
    await packet(0, original, 409);
    assert.equal((await action('cancel')).stream, null);
    assert.equal((await request(server, '/api/progress/export')).senseiConversation.attempts.length, 1);
  } finally {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
