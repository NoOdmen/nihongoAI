import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { voiceLimits } from '../lib/sensei-voice.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');

test('Локальный диалог работает без распознавания, а голосовой запрос проверяет профиль и формат', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'nihongo-voice-http-'));
  let server;
  try {
    server = await launch(root, dataDir);
    const sceneUrl = server.url + '/api/sensei-cafe';
    const response = await fetch(sceneUrl);
    assert.equal(response.status, 200);
    const { profileId, voice, feedback } = await response.json();
    assert.ok(profileId);
    assert.deepEqual(voice, { transcription: false, ...voiceLimits });
    assert.equal(feedback, null);

    const recognize = (id, type, extra = {}) => fetch(sceneUrl + '/transcribe', {
      method: 'POST', headers: { 'X-Nihongo-Profile-Id': id, 'Content-Type': type, ...extra }, body: 'sample',
    });
    const wrongOrigin = await recognize(profileId, 'audio/webm', { Origin: 'https://other.invalid' });
    assert.equal(wrongOrigin.status, 403);
    const wrongProfile = await recognize('wrong-profile', 'audio/webm');
    assert.equal(wrongProfile.status, 409);
    const wrongType = await recognize(profileId, 'application/json');
    assert.equal(wrongType.status, 415);
    const disabled = await recognize(profileId, 'audio/webm;codecs=opus');
    assert.equal(disabled.status, 503);
    assert.deepEqual(await disabled.json(), { error: 'Локальное распознавание сейчас недоступно.' });
    const after = await fetch(sceneUrl);
    assert.equal((await after.json()).feedback, null);
  } finally {
    await server?.stop();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
