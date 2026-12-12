import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { writePcmWave } from '../lib/lesson-audio.mjs';
import { restoreKnowledge, transferLocalProfile } from '../lib/backup.mjs';

const root = resolve(import.meta.dirname, '..');
const digest = value => createHash('sha256').update(value).digest('hex');

test('Письменный ответ не штрафуется за незнакомый вариант, сохраняет историю и скрывает отозванный источник', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-writing-http-'));
  const profile = join(workspace, 'profile');
  let server, isolated, store;
  async function get(path, query = {}, instance = server) {
    const response = await fetch(instance.url + '/api/library/' + path + '?' + new URLSearchParams(query));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  async function answer(body, instance = server) {
    const response = await fetch(instance.url + '/api/library/exercises', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  try {
    server = await launch(root, profile);
    const { profileId } = await fetch(server.url + '/api/session').then(response => response.json());
    store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
    const text = '駅の近くで待ちます。';
    const bytes = Buffer.from(`${text}\n\n${text}`);
    const { sourceId } = store.stage({ format: 'txt', displayName: 'Авторский текст.txt', bytes, sha256: digest(bytes) });
    assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
    const inspected = store.inspect(sourceId);
    assert.equal(store.review({ sourceId, reviewToken: inspected.reviewToken, evidence: 'Авторская синтетика.' }).status, 'reviewed');
    const fragment = inspected.fragments[1];
    const anchor = { sourceId, fragmentSha256: fragment.sha256, position: fragment.position };
    const definition = { ...anchor, kind: 'input', question: 'Предложите встретиться у станции.',
      answers: ['駅の前で会いましょう。', '駅で会いましょう。'], explanation: 'Указано место встречи.' };
    const imported = store.importPracticeExercise(definition);
    assert.equal(imported.status, 'imported');
    assert.equal(store.importPracticeExercise({ ...anchor, question: 'Где встретиться?', options: ['У станции', 'Дома'],
      expected: 'У станции', explanation: 'Станция.' }).status, 'imported');
    const listing = await get('exercises', { sourceId });
    assert.equal(listing.status, 200);
    assert.equal(listing.data.voice, undefined);
    const input = listing.data.exercises.find(exercise => exercise.id === imported.exerciseId);
    const choice = listing.data.exercises.find(exercise => exercise.id !== imported.exerciseId);
    async function binding(exerciseId) {
      const { data } = await get('exercises', { sourceId, exerciseId });
      const [{ version, attemptRevision }] = data.exercises;
      return { attemptContext: data.attemptContext, attemptRevision, version };
    }
    assert.equal(input.kind, 'input');
    assert.equal(input.anchor.offset, 1);
    assert.equal(Object.hasOwn(input, 'answers'), false);
    assert.equal(Object.hasOwn(input, 'example'), false);
    assert.equal(Object.hasOwn(input, 'explanation'), false);
    assert.ok(Array.isArray(choice.options));
    const voiceBinding = await binding(input.id);
    const voice = (extra = {}) => fetch(server.url + '/api/library/exercises/voice', {
      method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-Nihongo-Profile-Id': profileId,
        'X-Nihongo-Source-Id': sourceId, 'X-Nihongo-Exercise-Id': input.id, 'X-Nihongo-Version': input.version,
        'X-Nihongo-Attempt-Context': voiceBinding.attemptContext, 'X-Nihongo-Attempt-Revision': String(voiceBinding.attemptRevision), ...extra },
      body: Buffer.alloc(60),
    });
    assert.equal((await voice({ 'X-Nihongo-Profile-Id': randomUUID() })).status, 409);
    assert.equal((await voice({ 'Content-Type': 'application/json' })).status, 415);
    assert.equal((await voice({ 'X-Nihongo-Exercise-Id': choice.id, 'X-Nihongo-Version': choice.version })).status, 404);
    assert.equal((await voice({ 'X-Nihongo-Version': '0'.repeat(64) })).status, 404);
    assert.equal((await voice()).status, 503);
    const check = { profileId, exerciseId: input.id, ...await binding(input.id),
      requestId: randomUUID(), answer: '駅の前で会いましょう。' };
    assert.equal((await answer({ ...check, answer: 'English only', requestId: randomUUID() })).status, 400);
    const correct = await answer(check);
    assert.equal(correct.status, 200);
    assert.equal(correct.data.result.kind, 'input');
    assert.equal(correct.data.result.status, 'correct');
    assert.equal(correct.data.result.answerMode, 'typed');
    assert.deepEqual(await answer(check), correct);
    assert.equal((await answer({ ...check, answer: '駅で会いましょう。' })).status, 409);
    const alternateId = randomUUID();
    const alternate = await answer({ ...check, ...await binding(input.id), answer: '駅で会いましょう。', requestId: alternateId });
    assert.equal(alternate.status, 200);
    assert.equal(alternate.data.result.status, 'correct');
    {
      using legacy = new DatabaseSync(join(profile, 'knowledge.sqlite'));
      legacy.prepare("UPDATE knowledge_practice_attempts SET result_json = json_remove(result_json, '$.answerMode') WHERE request_id = ?")
        .run(alternateId);
    }
    const unknown = { ...check, ...await binding(input.id), requestId: randomUUID(), answer: '駅のそばでお会いしましょう。' };
    const review = await answer(unknown);
    assert.equal(review.status, 200);
    assert.equal(review.data.result.status, 'review');
    assert.equal(review.data.result.example, definition.answers[0]);
    assert.deepEqual(await answer(unknown), review);
    const material = await fetch(server.url + '/api/library?' + new URLSearchParams({ sourceId })).then(r => r.json());
    const suggestedReview = material.fragments[1].preparationExercises.find(item => item.id === input.id);
    assert.equal(suggestedReview.status, 'review');
    assert.equal(suggestedReview.attempt, unknown.requestId);
    assert.equal(Object.hasOwn(suggestedReview, 'answer'), false);
    assert.equal(Object.hasOwn(suggestedReview, 'example'), false);
    using reader = new DatabaseSync(join(profile, 'knowledge.sqlite'), { readOnly: true });
    assert.equal(reader.prepare('SELECT count(*) AS count FROM knowledge_practice_attempts').get().count, 3);
    const choiceResult = await answer({ profileId, exerciseId: choice.id, ...await binding(choice.id),
      requestId: randomUUID(), answer: 'У станции' });
    assert.equal(choiceResult.status, 200);
    assert.equal(choiceResult.data.result.correct, true);
    assert.equal(choiceResult.data.result.answerMode, undefined);
    const history = await get('written-reviews');
    assert.equal(history.status, 200);
    const entry = history.data.answers.find(item => item.requestId === unknown.requestId);
    assert.equal(entry.answer, unknown.answer);
    assert.equal(entry.answerMode, 'typed');
    assert.equal(entry.available, true);
    assert.equal(entry.question, definition.question);
    assert.equal(entry.example, definition.answers[0]);
    assert.equal(entry.source.offset, 1);
    const readingHistory = await get('reading-history', { status: 'review', stage: 'written', sourceId, limit: 1 });
    assert.equal(readingHistory.status, 200);
    assert.equal(readingHistory.data.profileId, profileId);
    assert.deepEqual(readingHistory.data.summary, { correct: 3, incorrect: 0, review: 1 });
    const stages = [{ stage: 'initial', correct: 1, incorrect: 0, review: 0 },
      { stage: 'written', correct: 2, incorrect: 0, review: 1 }];
    const answerModes = [{ mode: 'typed', correct: 1, incorrect: 0, review: 1 },
      { mode: 'unknown', correct: 1, incorrect: 0, review: 0 }];
    assert.deepEqual(readingHistory.data.breakdown, { stages, answerModes, unavailable: [],
      materials: [{ source: { id: sourceId, displayName: 'Авторский текст.txt' }, stages }] });
    assert.equal(readingHistory.data.hasMore, false);
    const [readingReview] = readingHistory.data.attempts;
    assert.equal(readingReview.requestId, unknown.requestId);
    assert.equal(readingReview.stage, 'written');
    assert.equal(readingReview.available, true);
    for (const key of ['answer', 'savedAnswer', 'savedResult', 'example', 'explanation']) {
      assert.equal(Object.hasOwn(readingReview, key), false);
    }
    const detailsQuery = { sourceId, exerciseId: input.id, version: input.version, attempt: unknown.requestId };
    const details = await get('exercises', detailsQuery);
    assert.equal(details.status, 200);
    assert.equal(details.data.exercises[0].savedAnswer, unknown.answer);
    assert.equal(details.data.exercises[0].savedResult.status, 'review');
    assert.equal((await get('exercises', { ...detailsQuery, exerciseId: choice.id, version: choice.version })).status, 404);
    assert.equal((await get('reading-history', { status: 'pending' })).status, 400);
    assert.equal((await get('reading-history', { stage: 'pending' })).status, 400);
    assert.equal((await get('reading-history', { sourceId: 'посторонний' })).status, 400);
    assert.deepEqual((await get('reading-history', { sourceId, stage: 'follow-up' })).data.attempts, []);
    isolated = await launch(root, join(workspace, 'other'));
    assert.deepEqual((await get('written-reviews', {}, isolated)).data.answers, []);
    const empty = (await get('reading-history', {}, isolated)).data;
    assert.deepEqual(empty.attempts, []);
    assert.deepEqual(empty.breakdown, { stages: [], answerModes: [], materials: [], unavailable: [] });
    assert.equal((await get('exercises', detailsQuery, isolated)).status, 404);
    assert.equal((await answer(unknown, isolated)).status, 409);
    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    assert.equal((await voice()).status, 404);
    const hidden = (await get('written-reviews')).data.answers.find(item => item.requestId === unknown.requestId);
    assert.equal(hidden.answer, unknown.answer);
    assert.equal(hidden.available, false);
    for (const key of ['source', 'question', 'example', 'explanation']) assert.equal(Object.hasOwn(hidden, key), false);
    const anonymous = (await get('reading-history', { status: 'review', stage: 'written' })).data;
    const [hiddenHistory] = anonymous.attempts;
    assert.deepEqual(hiddenHistory, { requestId: unknown.requestId, exerciseId: input.id, version: input.version,
      answeredAt: readingReview.answeredAt, status: 'review', stage: 'written', answerMode: 'typed', available: false });
    assert.deepEqual(anonymous.breakdown, { stages, answerModes, unavailable: stages, materials: [] });
    assert.deepEqual((await get('reading-history', { sourceId })).data.attempts, []);
    assert.equal((await get('exercises', detailsQuery)).status, 404);
    assert.equal(store.review({ sourceId, reviewToken: store.inspect(sourceId).reviewToken, evidence: 'Авторская синтетика.' }).status, 'reviewed');
    const restored = (await get('written-reviews')).data.answers.find(item => item.requestId === unknown.requestId);
    assert.equal(restored.answer, unknown.answer);
    assert.equal(restored.available, false);

    const exerciseQuery = { sourceId, exerciseId: input.id };
    const [renewed] = (await get('exercises', exerciseQuery)).data.exercises;
    const scope = { ...exerciseQuery, version: renewed.version, text: check.answer };
    assert.equal(store.issueLibraryVoiceDraft({ ...scope, version: input.version }), null);
    const expiredDraft = store.issueLibraryVoiceDraft(scope, new Date(Date.now() - 25 * 60 * 60 * 1_000));
    const newAnswer = async extra => answer({ ...check, ...await binding(extra.exerciseId ?? input.id),
      requestId: randomUUID(), ...extra });
    assert.equal((await newAnswer({ voiceDraftId: expiredDraft })).data.result.answerMode, 'unknown');
    assert.equal((await newAnswer({ voiceDraftId: 'invalid' })).status, 400);
    assert.equal((await newAnswer({ voiceDraftId: randomUUID(), answerMode: 'dictated' })).data.result.answerMode, 'unknown');
    const recording = store.issueLibraryVoiceDraft(scope);
    const pending = reader.prepare('SELECT * FROM knowledge_voice_drafts WHERE id = ?').get(recording);
    assert.match(pending.answer_digest, /^[0-9a-f]{64}$/u);
    assert.equal(JSON.stringify(pending).includes(check.answer), false);
    assert.equal(reader.prepare('SELECT count(*) AS count FROM knowledge_practice_attempts').get().count, 6);

    const otherInput = store.importPracticeExercise({ ...definition, question: 'Где встретимся?' });
    const [other] = (await get('exercises', { sourceId, exerciseId: otherInput.exerciseId })).data.exercises;
    assert.equal((await newAnswer({ exerciseId: other.id, version: other.version,
      voiceDraftId: recording })).data.result.answerMode, 'unknown');
    const firstPost = { ...check, ...await binding(input.id), requestId: randomUUID(), voiceDraftId: recording };
    const [first, duplicate] = await Promise.all([answer(firstPost), answer(firstPost)]);
    assert.deepEqual(first, duplicate);
    assert.equal(first.data.result.answerMode, 'unknown');
    assert.ok(reader.prepare('SELECT id FROM knowledge_voice_drafts WHERE id = ?').get(recording));
    assert.equal((await newAnswer({ voiceDraftId: recording })).data.result.answerMode, 'unknown');

    const edit = store.issueLibraryVoiceDraft(scope);
    const editedId = randomUUID();
    const edited = await newAnswer({ voiceDraftId: edit, answer: unknown.answer, requestId: editedId });
    assert.equal(edited.data.result.answerMode, 'unknown');
    assert.equal((await get('written-reviews')).data.answers.find(item => item.requestId === editedId).answerMode, 'unknown');
    const modes = (await get('reading-history')).data.breakdown.answerModes;
    assert.deepEqual(modes, [{ mode: 'typed', correct: 1, incorrect: 0, review: 1 },
      { mode: 'unknown', correct: 6, incorrect: 0, review: 1 }]);
    await server.stop();
    server = await launch(root, profile);
    assert.deepEqual(await answer({ ...firstPost, ...await binding(input.id) }), first);
  } finally {
    store?.close();
    await Promise.all([server?.stop(), isolated?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Голосовая метка в библиотеке привязана к профилю, поколению и ревизии выдачи', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-writing-voice-scope-'));
  const original = join(workspace, 'original');
  const other = join(workspace, 'other');
  const backup = join(workspace, 'backup');
  const restored = join(workspace, 'restored');
  const audioFile = join(workspace, 'voice.wav');
  const preload = join(workspace, 'preload.mjs');
  const tool = join(workspace, 'tool.mjs');
  const model = join(workspace, 'model.bin');
  const gate = join(workspace, 'hold-asr');
  const started = join(workspace, 'asr-started');
  const transcript = '駅の前で会いましょう。';
  const altered = '駅で会いましょう。';
  let server;
  t.after(async () => {
    await rm(gate, { force: true });
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const samples = Buffer.alloc(32_000);
  for (let index = 0; index < samples.length / 2; index++) {
    samples.writeInt16LE(Math.round(1800 * Math.sin(2 * Math.PI * 147 * index / 16_000)), index * 2);
  }
  const audio = writePcmWave(samples);
  await Promise.all([
    writeFile(audioFile, audio),
    writeFile(model, 'Синтетический ASR.'),
    writeFile(preload, `import childProcess from 'node:child_process';
      import { syncBuiltinESMExports } from 'node:module';
      const { spawn } = childProcess;
      childProcess.spawn = (command, args, options) => {
        const voiceTool = command === process.execPath && ['-hide_banner', '-m'].includes(args[0]);
        return spawn(command, voiceTool ? [${JSON.stringify(tool)}, ...args] : args, options);
      };
      syncBuiltinESMExports();`),
    writeFile(tool, `import { access, copyFile, writeFile } from 'node:fs/promises';
      import { setTimeout as sleep } from 'node:timers/promises';
      const args = process.argv.slice(2);
      const gate = ${JSON.stringify(gate)};
      const paused = () => access(gate).then(() => true, error => {
        if (error.code === 'ENOENT') return false;
        throw error;
      });
      if (args[0] === '-hide_banner') await copyFile(${JSON.stringify(audioFile)}, args.at(-1));
      else if (args[0] === '-m') {
        if (await paused()) {
          await writeFile(${JSON.stringify(started)}, '');
          while (await paused()) await sleep(20);
        }
        await writeFile(args[args.indexOf('-of') + 1] + '.txt', ${JSON.stringify(transcript)});
      } else throw new Error('Unsupported voice command');`),
  ]);
  const env = { NODE_OPTIONS: '--import=' + pathToFileURL(preload).href, NIHONGO_VOICE_FFMPEG: process.execPath,
    NIHONGO_VOICE_WHISPER: process.execPath, NIHONGO_VOICE_MODEL: model };
  server = await launch(root, original, '0', undefined, env);
  const origin = server.url;
  const port = new URL(origin).port;
  const switchTo = async profile => {
    await server.stop();
    server = undefined;
    server = await launch(root, profile, port, undefined, env);
    assert.equal(server.url, origin);
  };
  function seed(profile) {
    const store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
    try {
      const bytes = Buffer.from('駅の前で待ちます。');
      const { sourceId } = store.stage({ format: 'txt', displayName: 'Авторский пример.txt', bytes, sha256: digest(bytes) });
      assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
      const snapshot = store.inspect(sourceId);
      assert.equal(store.review({ sourceId, reviewToken: snapshot.reviewToken, evidence: 'Авторская синтетика.' }).status, 'reviewed');
      const fragment = snapshot.fragments[0];
      const imported = store.importPracticeExercise({ sourceId, fragmentSha256: fragment.sha256, position: fragment.position,
        kind: 'input', question: 'Предложите встретиться у станции.', answers: [transcript, altered], explanation: 'Указано место встречи.' });
      assert.equal(imported.status, 'imported');
      return { sourceId, exerciseId: imported.exerciseId };
    } finally { store.close(); }
  }
  const anchor = seed(original);
  const endpoint = origin + '/api/library/exercises';
  const snapshot = async () => {
    const response = await fetch(endpoint + '?' + new URLSearchParams(anchor));
    assert.equal(response.status, 200);
    const { profileId, attemptContext, exercises: [exercise], voice } = await response.json();
    assert.equal(voice.transcription, true);
    return { ...anchor, profileId, attemptContext, version: exercise.version, attemptRevision: exercise.attemptRevision };
  };
  const voice = async (form, extra = {}) => {
    const response = await fetch(endpoint + '/voice', {
      method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-Nihongo-Profile-Id': form.profileId,
        'X-Nihongo-Source-Id': form.sourceId, 'X-Nihongo-Exercise-Id': form.exerciseId, 'X-Nihongo-Version': form.version,
        'X-Nihongo-Attempt-Context': form.attemptContext, 'X-Nihongo-Attempt-Revision': String(form.attemptRevision), ...extra },
      body: audio, signal: AbortSignal.timeout(10_000),
    });
    return { status: response.status, data: await response.json() };
  };
  const answer = async form => {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form) });
    return { status: response.status, data: await response.json() };
  };
  const answerForm = (form, voiceDraftId, text = transcript) => ({ ...form, voiceDraftId, requestId: randomUUID(), answer: text });
  const records = profile => {
    using db = new DatabaseSync(join(profile, 'knowledge.sqlite'), { readOnly: true, timeout: 5000 });
    return {
      drafts: db.prepare('SELECT id FROM knowledge_voice_drafts ORDER BY id').all().map(row => row.id),
      attempts: db.prepare('SELECT count(*) AS total FROM knowledge_practice_attempts').get().total,
    };
  };

  const originalForm = await snapshot();
  assert.equal((await voice(originalForm, { 'X-Nihongo-Attempt-Context': '' })).data.code, 'stale_session');
  assert.equal((await voice(originalForm, { 'X-Nihongo-Attempt-Revision': '' })).data.code, 'stale_session');
  const initial = await voice(originalForm);
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  assert.equal(initial.data.attemptContext, originalForm.attemptContext);
  assert.equal(initial.data.attemptRevision, originalForm.attemptRevision);
  assert.equal(initial.data.text, transcript);
  const heldId = initial.data.voiceDraftId;
  assert.deepEqual(records(original), { drafts: [heldId], attempts: 0 });
  await transferLocalProfile(original, backup, false);

  await writeFile(gate, '');
  const delayedRecognition = voice(originalForm);
  try {
    for (let poll = 0; poll < 200; poll++) {
      if (await access(started).then(() => true, () => false)) break;
      await sleep(20);
    }
    await access(started);
    const typed = await answer(answerForm(originalForm));
    assert.equal(typed.status, 200);
    assert.equal(typed.data.result.answerMode, 'typed');
  } finally { await rm(gate, { force: true }); }
  const delayed = await delayedRecognition;
  assert.equal(delayed.status, 409);
  assert.equal(delayed.data.code, 'library_exercise_changed');
  assert.equal(Object.hasOwn(delayed.data, 'voiceDraftId'), false);
  assert.deepEqual(records(original), { drafts: [heldId], attempts: 1 });
  const moved = await snapshot();
  assert.equal((await answer(answerForm(moved, heldId))).data.result.answerMode, 'unknown');
  assert.deepEqual(records(original), { drafts: [heldId], attempts: 2 });

  await restoreKnowledge(backup, other);
  await switchTo(other);
  const foreign = await snapshot();
  assert.notEqual(foreign.profileId, originalForm.profileId);
  assert.equal(foreign.version, originalForm.version);
  assert.equal(foreign.attemptRevision, originalForm.attemptRevision);
  assert.equal((await voice(originalForm)).data.code, 'profile_changed');
  assert.equal((await answer(answerForm(originalForm, heldId))).data.code, 'profile_changed');
  assert.deepEqual(records(other), { drafts: [heldId], attempts: 0 });
  assert.equal((await answer(answerForm(foreign, heldId))).data.result.answerMode, 'unknown');
  assert.deepEqual(records(other), { drafts: [heldId], attempts: 1 });

  await transferLocalProfile(backup, restored, true);
  await switchTo(restored);
  const recovered = await snapshot();
  assert.equal(recovered.profileId, originalForm.profileId);
  assert.notEqual(recovered.attemptContext, originalForm.attemptContext);
  assert.equal(recovered.version, originalForm.version);
  assert.equal(recovered.attemptRevision, originalForm.attemptRevision);
  assert.equal((await voice(originalForm)).data.code, 'stale_session');
  assert.equal((await answer(answerForm(originalForm, heldId))).data.code, 'stale_session');
  assert.deepEqual(records(restored), { drafts: [heldId], attempts: 0 });
  assert.equal((await answer(answerForm(recovered, heldId))).data.result.answerMode, 'unknown');
  assert.deepEqual(records(restored), { drafts: [heldId], attempts: 1 });

  const fresh = await snapshot();
  const freshVoice = await voice(fresh);
  const secondVoice = await voice(fresh);
  assert.equal(freshVoice.status, 200);
  assert.equal(secondVoice.status, 200);
  assert.notEqual(freshVoice.data.voiceDraftId, secondVoice.data.voiceDraftId);
  const candidates = [freshVoice, secondVoice].map(result => answerForm(fresh, result.data.voiceDraftId));
  const results = await Promise.all(candidates.map(answer));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const winner = results.findIndex(result => result.status === 200);
  const remaining = [heldId, candidates[1 - winner].voiceDraftId].sort();
  assert.equal(results[winner].data.result.answerMode, 'dictated');
  assert.deepEqual(await answer(candidates[winner]), results[winner]);
  assert.deepEqual(records(restored), { drafts: remaining, attempts: 2 });
  const forEdit = await snapshot();
  const another = await voice(forEdit);
  assert.equal(another.status, 200);
  const edited = await answer(answerForm(forEdit, another.data.voiceDraftId, altered));
  assert.equal(edited.status, 200);
  assert.equal(edited.data.result.answerMode, 'dictated-edited');
  assert.deepEqual(records(restored), { drafts: remaining, attempts: 3 });
});
