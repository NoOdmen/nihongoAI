import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');

async function api(server, path, body, status = 200) {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.status, status);
  return response.json();
}

test('Устный ответ требует подтверждённой записи, а отказ локального ASR сохраняет текущий вопрос', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-recovery-speaking-'));
  let server;
  try {
    server = await launch(root, directory);
    const topicId = 'n5-presence-and-location';
    const speaking = 'recovery?skill=speaking&level=N5&topic=' + topicId;
    const intro = await api(server, speaking);
    assert.deepEqual(intro.coveredLevels, ['N5', 'N4', 'N3', 'N2', 'N1']);
    assert.equal(intro.voice.transcription, false);
    const envelope = { profileId: intro.profileId, version: intro.version, skillId: 'speaking' };
    const view = await api(server, 'recovery', { ...envelope, revision: intro.revision,
      requestId: randomUUID(), level: 'N5', topicId, action: 'start' });
    const { id: exerciseId } = view.question;
    assert.equal(view.question.spoken, true);
    assert.equal(view.question.topicId, topicId);
    for (const key of ['answers', 'missed', 'explanation']) assert.equal(Object.hasOwn(view.question, key), false);
    const activeBefore = await api(server, speaking);
    assert.deepEqual(activeBefore.question, view.question);
    const pending = { ...envelope, revision: view.revision, requestId: randomUUID(), exerciseId };
    const before = await api(server, 'progress/export');
    await api(server, 'recovery', { ...pending, action: 'answer', answer: 'おはようございます' }, 400);
    await api(server, 'recovery', { ...pending, action: 'speak', ticket: randomUUID() }, 409);
    await api(server, 'recovery', { ...pending, action: 'speak', ticket: randomUUID(), spokenCorrect: true }, 409);
    const headers = {
      'Content-Type': 'audio/wav', 'X-Nihongo-Profile-Id': intro.profileId, 'X-Nihongo-Exercise-Id': exerciseId,
      'X-Nihongo-Version': intro.version, 'X-Nihongo-Revision': String(view.revision),
    };
    const upload = extra => fetch(server.url + '/api/recovery/speaking-preview', {
      method: 'POST', headers: { ...headers, ...extra }, body: Buffer.alloc(60),
    });
    for (const [extra, expected] of [
      [{ 'X-Nihongo-Profile-Id': randomUUID() }, 409],
      [{ 'X-Nihongo-Revision': String(view.revision - 1) }, 409],
      [{ 'Content-Type': 'application/json' }, 415],
      [{}, 503],
    ]) assert.equal((await upload(extra)).status, expected);

    const { blocks } = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-minna-speaking.json'), 'utf8'));
    const authored = blocks.find(block => block.topicId === topicId);
    const blockView = await api(server, 'recovery-practice?block=' + authored.id);
    assert.equal(blockView.block.exercise.spoken, true);
    assert.equal(blockView.voice.transcription, false);
    assert.equal(blockView.feedback, null);
    const practice = { profileId: intro.profileId, version: blockView.block.version, blockId: blockView.block.id,
      requestId: randomUUID(), exerciseId: blockView.block.exercise.id };
    await api(server, 'recovery-practice', { ...practice, answer: '京都出身です' }, 400);
    await api(server, 'recovery-practice', { ...practice, ticket: randomUUID() }, 409);
    assert.deepEqual(await api(server, speaking), activeBefore);
    assert.deepEqual(await api(server, 'progress/export'), before);

    const skipped = await api(server, 'recovery', { ...pending, requestId: randomUUID(), action: 'skip' });
    assert.equal(skipped.feedback.status, 'skipped');
    assert.equal(Object.hasOwn(skipped.feedback, 'expected'), false);

    const skippedIds = new Set([exerciseId]);
    let active = skipped;
    while (active.step !== 'complete') {
      active = await api(server, 'recovery', { ...envelope, revision: active.revision,
        requestId: randomUUID(), action: 'advance' });
      if (active.step === 'complete') break;
      assert.equal(skippedIds.has(active.question.id), false);
      skippedIds.add(active.question.id);
      active = await api(server, 'recovery', { ...envelope, revision: active.revision, requestId: randomUUID(),
        exerciseId: active.question.id, action: 'skip' });
    }
    assert.deepEqual(active.result.evidenceBands, []);
    assert.equal(active.result.highestSupportedLevel, null);
    await server.stop();
    server = await launch(root, directory);
    const resumed = await api(server, speaking);
    assert.deepEqual(resumed.history, active.history);
    const retry = await api(server, 'recovery', { ...envelope, revision: resumed.revision,
      requestId: randomUUID(), level: 'N5', topicId, action: 'start' });
    assert.equal(retry.question.id, exerciseId);
    assert.equal(retry.question.practice, false);
  } finally {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
