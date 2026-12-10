import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const content = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-listening.json'), 'utf8'));

async function api(server, path, input, status = 200) {
  const response = await fetch(server.url + '/api/' + path, input === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

test('Аудирование выдаёт аудио без расшифровки и хранит идемпотентный результат отдельно от заказа', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-listening-http-'));
  let server;
  const path = 'sensei-cafe/listening';
  try {
    server = await launch(root, workspace);
    const before = await api(server, 'progress/export');
    const cafe = await api(server, 'sensei-cafe');
    const initial = await api(server, path);
    assert.equal(initial.profileId, cafe.profileId);
    assert.equal(initial.version, content.version);
    assert.deepEqual(initial.items.map(item => item.id), content.items.map(item => item.id));
    for (const [publicAudio, registered] of [
      [cafe.playback.opening, content.opening], [cafe.playback.closing, content.closing],
      ...initial.items.map((item, index) => {
        const exercise = content.items[index];
        assert.deepEqual(Object.keys(item).sort(), ['audio', 'feedback', 'id', 'options', 'prompt']);
        assert.equal(item.feedback, null);
        assert.deepEqual(item.options, exercise.options);
        assert.doesNotMatch(JSON.stringify(item), new RegExp(exercise.audio.transcript, 'u'));
        return [item.audio, exercise.audio];
      }),
    ]) {
      assert.deepEqual(Object.keys(publicAudio).sort(), ['durationMs', 'label', 'url']);
      assert.equal(publicAudio.url, '/audio/' + registered.file);
      const clip = await fetch(server.url + publicAudio.url);
      assert.equal(clip.status, 200);
      assert.equal(clip.headers.get('content-type'), 'audio/mpeg');
      assert.equal(createHash('sha256').update(Buffer.from(await clip.arrayBuffer())).digest('hex'), registered.sha256);
    }
    assert.deepEqual(await api(server, 'progress/export'), before);

    const [item, untouched] = content.items;
    const answer = { profileId: initial.profileId, version: initial.version, itemId: item.id,
      requestId: randomUUID(), optionId: item.answerId };
    await api(server, path, { ...answer, profileId: randomUUID() }, 409);
    await api(server, path, { ...answer, optionId: 'missing' }, 400);
    await api(server, path, { ...answer, version: 'expired' }, 409);
    assert.deepEqual(await api(server, 'progress/export'), before);

    const [saved, retried] = await Promise.all([api(server, path, answer), api(server, path, answer)]);
    assert.deepEqual(saved, retried);
    assert.equal(saved.feedback.correct, true);
    assert.equal(saved.feedback.transcript, item.audio.transcript);
    assert.equal(saved.feedback.source.position.pointer, '/items/0');
    const otherOption = item.options.find(option => option.id !== item.answerId).id;
    await api(server, path, { ...answer, optionId: otherOption }, 409);
    const after = await api(server, 'progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.equal(after.senseiCafe.attempts.length, 1);
    assert.equal(after.senseiCafe.attempts[0].sceneId, item.id);
    assert.equal(Object.hasOwn(after.senseiCafe.attempts[0], 'answer'), false);

    await server.stop();
    server = await launch(root, workspace);
    const restored = await api(server, path);
    assert.deepEqual(restored.items.find(candidate => candidate.id === item.id).feedback, saved.feedback);
    assert.equal(restored.items.find(candidate => candidate.id === untouched.id).feedback, null);
    assert.equal((await api(server, 'sensei-cafe')).feedback, null);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
