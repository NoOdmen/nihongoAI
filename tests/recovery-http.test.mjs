import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { recoveryTextFiles } from '../lib/recovery-editions.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const catalogs = await Promise.all(recoveryTextFiles.map(async file => JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'))));
const questions = new Map(catalogs.flatMap(({ questions }) => questions.map(question => [question.id, question])));
const recoveryPath = 'recovery?skill=';

async function call(server, path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(server.url + '/api/' + path, {
    method, ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

async function ok(server, path, body, method) {
  const response = await call(server, path, body, method);
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data;
}

function command(view, action, fields = {}) {
  const { profileId, version, skillId, revision } = view;
  return { profileId, version, skillId, revision, requestId: randomUUID(), action, ...fields };
}

const apply = (server, view, action, fields) => ok(server, 'recovery', command(view, action, fields));

async function answer(server, view, correct) {
  const exerciseId = view.question.id;
  const question = questions.get(exerciseId);
  const value = correct ? question.answers[0] :
    question.options?.find(option => !question.answers.includes(option)) ?? 'れんしゅうちゅう';
  return apply(server, view, 'answer', { exerciseId, answer: value });
}

test('Оценка разделяет навыки, учитывает сложность и предпосылки, возобновляется и сохраняет переоценку', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-http-'));
  const profile = join(workspace, 'profile');
  const grammar = recoveryPath + 'grammar';
  let server = await launch(root, profile);
  let peer;
  try {
    const { profileId } = await ok(server, 'session');
    await ok(server, 'learning-entry', { profileId, path: 'returning', previousLevel: 'N4' }, 'PUT');
    const before = await ok(server, 'progress/export');
    const overview = await ok(server, 'recovery');
    assert.equal(overview.skills.length, 8);
    assert.deepEqual(overview.skills.find(skill => skill.id === 'listening').levels, ['N5', 'N4', 'N3', 'N2', 'N1']);
    assert.deepEqual(overview.skills.find(skill => skill.id === 'speaking').levels, ['N5', 'N4', 'N3', 'N2', 'N1']);
    const speaking = await ok(server, recoveryPath + 'speaking');
    assert.equal(speaking.step, 'intro');
    assert.deepEqual(speaking.uncoveredTopics, []);
    assert.equal(speaking.voice.transcription, false);

    const intro = await ok(server, grammar);
    assert.equal(intro.revision, 0);
    assert.equal(intro.requestedLevel, 'N4');
    assert.deepEqual(intro.coveredLevels, ['N5', 'N4', 'N3', 'N2', 'N1']);
    assert.deepEqual(intro.uncoveredTopics, []);
    const start = command(intro, 'start');
    const [active, replayed] = await Promise.all([ok(server, 'recovery', start), ok(server, 'recovery', start)]);
    assert.equal(active.question.id, replayed.question.id);
    assert.equal(active.question.level, 'N4');
    assert.equal(active.revision, 1);
    assert.equal(Object.hasOwn(active.question, 'answers'), false);
    assert.equal(Object.hasOwn(active.question, 'explanation'), false);
    assert.equal(Object.hasOwn(active, 'feedback'), false);
    assert.equal((await call(server, 'recovery', command(active, 'answer', {
      exerciseId: 'unrelated-question', answer: '未回答',
    }))).status, 409);

    const answerInput = command(active, 'answer', { exerciseId: active.question.id, answer: questions.get(active.question.id).answers[0] });
    const first = await ok(server, 'recovery', answerInput);
    assert.equal(first.feedback.status, 'correct');
    assert.equal(first.feedback.source.position.kind, 'json-pointer');
    assert.deepEqual(await ok(server, 'recovery', answerInput), first);
    assert.equal((await call(server, 'recovery', { ...answerInput, answer: '別の答え' })).status, 409);
    await server.stop();
    server = await launch(root, profile);
    assert.deepEqual(await ok(server, grammar), first);

    const second = await apply(server, first, 'advance');
    assert.equal(second.question.level, 'N4');
    assert.notEqual(second.question.id, active.question.id);
    const higher = await apply(server, await answer(server, second, true), 'advance');
    assert.equal(higher.question.level, 'N3');
    const gap = await answer(server, higher, false);
    assert.equal(gap.feedback.status, 'incorrect');
    let view = await apply(server, gap, 'advance');
    assert.ok(['N5', 'N4'].includes(view.question.level));
    const prerequisiteLevel = view.question.level;
    const skipped = await apply(server, view, 'skip', { exerciseId: view.question.id });
    assert.equal(skipped.feedback.status, 'skipped');
    assert.equal(Object.hasOwn(skipped.feedback, 'expected'), false);

    view = await apply(server, skipped, 'advance');
    for (let attempt = 0; view.step !== 'complete' && attempt < 6; attempt++) {
      view = await apply(server, await answer(server, view, true), 'advance');
    }
    assert.equal(view.step, 'complete');
    assert.equal(view.result.highestSupportedLevel, 'N4');
    assert.ok(view.result.recommendedBlocks.length);
    const blockLink = view.result.recommendedBlocks.find(block => block.practiceBlockId);
    assert.ok(blockLink, 'Восстановление должно открывать готовый учебный блок');
    const recommendedPractice = await ok(server, 'recovery-practice?block=' + blockLink.practiceBlockId);
    assert.equal(recommendedPractice.block.topicId, blockLink.topicId);
    assert.equal(recommendedPractice.block.skillId, 'grammar');
    assert.equal(view.result.checkedBands.find(band => band.level === prerequisiteLevel).skipped, 1);
    assert.equal(view.history.length, 1);

    const vocabulary = await ok(server, recoveryPath + 'vocabulary');
    assert.equal(vocabulary.revision, 0);
    assert.equal(vocabulary.step, 'intro');
    const independentSkill = await apply(server, vocabulary, 'start', { level: 'N2' });
    assert.equal(independentSkill.question.level, 'N2');
    assert.equal((await ok(server, grammar)).history.length, 1);

    const reviewed = new Set(view.result.attempts.filter(item => item.status !== 'skipped').map(item => item.exerciseId));
    view = await apply(server, view, 'start', { level: 'N4' });
    assert.equal(view.question.practice, false);
    assert.equal(reviewed.has(view.question.id), false);
    const repeated = await answer(server, view, true);
    assert.equal(repeated.feedback.practice, false);
    view = await apply(server, repeated, 'advance');
    for (let attempt = 0; view.step !== 'complete' && attempt < 6; attempt++) {
      view = await apply(server, await answer(server, view, true), 'advance');
    }
    assert.equal(view.step, 'complete');
    assert.equal(view.history.length, 2);
    assert.equal(view.history[1].highestSupportedLevel, 'N4');

    const after = await ok(server, 'progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.deepEqual(after.preferences, before.preferences);
    assert.equal(after.recovery.sessions.length, 2);
    assert.ok(!JSON.stringify(after.recovery).includes('"answer":'));
    const progress = await ok(server, 'skill-progress');
    assert.ok(progress.levels.find(level => level.id === 'N4').skills.find(skill => skill.id === 'grammar').correct >= 2);

    const kana = await ok(server, recoveryPath + 'kana');
    assert.deepEqual(kana.uncoveredLevels, ['N3', 'N2']);
    const availableKana = await apply(server, kana, 'start', { level: 'N3' });
    assert.equal(availableKana.requestedLevel, 'N3');
    assert.equal(availableKana.question.level, 'N4');

    const writing = await ok(server, recoveryPath + 'writing');
    let writingView = await apply(server, writing, 'start', { level: 'N1' });
    assert.equal(writingView.question.level, 'N1');
    assert.equal(writingView.question.kind, 'input');
    for (let attempt = 0; writingView.step !== 'complete' && attempt < 6; attempt++) {
      writingView = await apply(server, await answer(server, writingView, true), 'advance');
    }
    assert.equal(writingView.step, 'complete');
    assert.equal(writingView.result.highestSupportedLevel, 'N1');
    assert.ok(writingView.result.checkedBands.find(band => band.level === 'N1').correct >= 2);
    assert.ok(writingView.result.attempts.some(attempt => attempt.exerciseId.startsWith('recovery-depth-n1-') &&
      !attempt.practice && attempt.status === 'correct'));

    peer = await launch(root, join(workspace, 'peer'));
    assert.equal((await call(peer, 'recovery', start)).status, 409);
    assert.equal((await ok(peer, grammar)).step, 'intro');
  } finally {
    await Promise.all([server.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

for (const [previousLevel, initial, confirmed, kanaStart] of [
  ['N5', 'N5', 'N5', 'N5'],
  ['N4', 'N4', 'N5', 'N4'],
  ['N3', 'N3', 'N3', 'N4'],
  ['N2', 'N2', 'N2', 'N4'],
  ['N1', 'N1', 'N1', 'N1'],
  ['unknown', 'N5', 'N5', 'N5'],
]) test(`Восстановление с самооценки ${previousLevel} уточняет диапазон ответами на задания`, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-recovery-placement-'));
  let server;
  try {
    server = await launch(root, profile);
    const { profileId } = await ok(server, 'session');
    await ok(server, 'learning-entry', { profileId, path: 'returning', previousLevel }, 'PUT');
    const grammar = await ok(server, recoveryPath + 'grammar');
    const kana = await ok(server, recoveryPath + 'kana');
    assert.equal(grammar.requestedLevel, initial);
    assert.equal(kana.requestedLevel, initial);
    assert.equal(kana.startLevel, kanaStart);
    assert.deepEqual(kana.uncoveredLevels, ['N3', 'N2']);

    let view = await apply(server, grammar, 'start');
    assert.equal(view.question.level, initial);
    if (previousLevel === 'N4') {
      assert.equal(view.question.topicId, 'n4-te-form-and-requests');
      const gap = await answer(server, view, false);
      assert.equal(gap.feedback.status, 'incorrect');
      view = await apply(server, gap, 'advance');
      assert.equal(view.question.topicId, 'n5-message-and-dialogue');
      assert.equal(view.question.level, 'N5');
    }

    const evidence = new Set();
    for (let index = 0; index < 2; index++) {
      assert.equal(view.question.level, confirmed);
      assert.equal(view.question.practice, false);
      evidence.add(view.question.id);
      const feedback = await answer(server, view, true);
      assert.equal(feedback.feedback.status, 'correct');
      view = await apply(server, feedback, 'advance');
    }
    assert.equal(evidence.size, 2);
    for (let index = 0; index < view.progress.limit && view.step !== 'complete'; index++) {
      const skipped = await apply(server, view, 'skip', { exerciseId: view.question.id });
      assert.equal(skipped.feedback.status, 'skipped');
      assert.equal(Object.hasOwn(skipped.feedback, 'expected'), false);
      view = await apply(server, skipped, 'advance');
    }
    assert.equal(view.step, 'complete');
    assert.equal(view.result.highestSupportedLevel, confirmed);
    assert.equal(view.nextStartLevel, confirmed);
    assert.equal(view.result.attempts.filter(attempt => attempt.status === 'correct').length, 2);
    assert.deepEqual(await ok(server, recoveryPath + 'kana'), kana);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
