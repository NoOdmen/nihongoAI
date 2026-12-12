import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { loadRecoveryEditions, recoveryTextFiles, recoveryVoiceFiles } from '../lib/recovery-editions.mjs';
import { applyRecoveryAction } from '../lib/recovery-flow.mjs';
import { openRecoveryProgress } from '../lib/recovery-progress.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const listening = 'recovery?skill=listening';
const catalogs = await Promise.all(recoveryVoiceFiles.filter(file => file.includes('listening'))
  .map(async file => JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'))));

async function call(server, path, body) {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

async function ok(server, path, body) {
  const { status, data } = await call(server, path, body);
  assert.equal(status, 200, JSON.stringify(data));
  return data;
}

function command(view, action, fields = {}) {
  const { profileId, version, skillId, revision, attemptContext } = view;
  return { profileId, version, skillId, revision, attemptContext, requestId: randomUUID(), action, ...fields };
}

const apply = (server, view, action, fields) => ok(server, 'recovery', command(view, action, fields));

function assertHidden(object, keys) {
  for (const key of keys) assert.equal(Object.hasOwn(object, key), false, key);
}

function assertPublicAudio(publicAudio, audio) {
  assert.deepEqual(publicAudio, { url: '/audio/' + audio.file, durationMs: audio.durationMs, label: audio.label });
}

async function assertMp3(server, publicAudio, spec) {
  assertPublicAudio(publicAudio, spec);
  const response = await fetch(server.url + publicAudio.url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'audio/mpeg');
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.length, Number(response.headers.get('content-length')));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), spec.sha256);

  let firstFrame = 0;
  if (bytes.subarray(0, 3).toString('ascii') === 'ID3') {
    const tagSize = bytes.subarray(6, 10).reduce((size, byte) => size * 128 + (byte & 0x7f), 0);
    firstFrame = 10 + tagSize + ((bytes[5] & 0x10) ? 10 : 0);
  }
  assert.ok(bytes.length > firstFrame + 4, 'В клипе есть аудиоданные после тега.');
  assert.equal(bytes[firstFrame], 0xff);
  assert.equal(bytes[firstFrame + 1] & 0xe6, 0xe2, 'Первый кадр использует MPEG Audio Layer III.');
}

function prerequisiteTopics(coverage, id) {
  const topics = new Map(coverage.levels.flatMap(level => level.topics.map(topic => [topic.id, topic])));
  const seen = new Set([id]);
  const queue = [id];
  for (let index = 0; index < queue.length; index += 1) {
    for (const prerequisite of topics.get(queue[index]).prerequisites) {
      if (seen.has(prerequisite.id)) continue;
      seen.add(prerequisite.id);
      queue.push(prerequisite.id);
    }
  }
  seen.delete(id);
  return seen;
}

test('Аудирование адаптируется по независимым ответам, сохраняет пропуск и предлагает отдельное аудио для практики', async () => {
  const questions = new Map(catalogs.flatMap(({ questions }) => questions.map(question => [question.id, question])));
  const blocks = new Map(catalogs.flatMap(({ blocks = [] }) => blocks.map(block => [block.id, block])));
  const readingQuestions = new Map((await Promise.all(recoveryTextFiles
    .map(async file => JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8')))))
    .flatMap(bank => bank.questions.map(question => [question.id, question])));
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-listening-http-'));
  const profile = join(workspace, 'profile');
  let server;

  function question(view, level) {
    assert.equal(view.step, 'question');
    assert.equal(view.question.level, level);
    assert.equal(view.question.kind, 'choice');
    assert.equal(view.question.ja, '');
    assert.equal(view.question.practice, false);
    assertHidden(view, ['feedback']);
    assertHidden(view.question, ['answer', 'answers', 'explanation', 'expected', 'transcript']);
    const source = questions.get(view.question.id);
    assert.ok(source, view.question.id);
    assertPublicAudio(view.question.audio, source.audio);
    assert.ok(!JSON.stringify(view).includes(source.audio.transcript));
    return source;
  }

  async function skip(view, source) {
    const skipped = await apply(server, view, 'skip', { exerciseId: source.id });
    assert.equal(skipped.feedback.status, 'skipped');
    assertHidden(skipped.feedback, ['transcript', 'expected', 'explanation']);
    assert.ok(!JSON.stringify(skipped).includes(source.audio.transcript));
    return skipped;
  }

  async function answer(view, source, correct) {
    const answer = correct ? source.answers[0] : source.options.find(option => !source.answers.includes(option));
    assert.ok(answer);
    const graded = await apply(server, view, 'answer', { exerciseId: source.id, answer });
    assert.equal(graded.feedback.status, correct ? 'correct' : 'incorrect');
    assert.equal(graded.feedback.transcript, source.audio.transcript);
    assert.equal(graded.feedback.expected, source.answers[0]);
    assert.equal(graded.feedback.source.fragmentId, source.id);
    assertPublicAudio(graded.question.audio, source.audio);
    return graded;
  }

  try {
    server = await launch(root, profile);
    const original = await ok(server, 'progress/export');
    const coverage = await ok(server, 'coverage');
    const readingPath = 'recovery?skill=reading';
    let reading = await apply(server, await ok(server, readingPath), 'start', { level: 'N1' });
    for (let count = 0; reading.step !== 'complete' && count < 6; count += 1) {
      assert.equal(reading.question.level, 'N1');
      const { id } = reading.question;
      const scored = count < 2
        ? await apply(server, reading, 'answer', { exerciseId: id, answer: readingQuestions.get(id).answers[0] })
        : await apply(server, reading, 'skip', { exerciseId: id });
      reading = await apply(server, scored, 'advance');
    }
    assert.equal(reading.result.highestSupportedLevel, 'N1');
    const intro = await ok(server, listening);
    assert.equal(intro.step, 'intro');
    assert.deepEqual(intro.coveredLevels, ['N5', 'N4', 'N3', 'N2', 'N1']);
    assert.deepEqual(intro.uncoveredTopics, [{ topicId: 'n4-sequences-and-descriptions',
      title: 'Порядок действий и описание признаков', level: 'N4', lessonId: null, reason: 'uncovered' }]);

    let view = await apply(server, intro, 'start', { level: 'N5' });
    const initial = question(view, 'N5');
    await assertMp3(server, view.question.audio, initial.audio);
    const skipped = await skip(view, initial);
    view = await apply(server, skipped, 'advance');
    const first = question(view, 'N5');
    assert.notEqual(first.id, initial.id);
    view = await apply(server, await answer(view, first, true), 'advance');
    const second = question(view, 'N5');
    assert.notEqual(second.id, first.id);
    assert.notEqual(second.audio.sha256, first.audio.sha256);
    view = await apply(server, await answer(view, second, true), 'advance');
    const higher = question(view, 'N4');
    assert.equal(higher.topicId, 'n4-permission-and-prohibition');
    const gap = await answer(view, higher, false);

    await server.stop();
    server = await launch(root, profile);
    const resumedGap = await ok(server, listening);
    assert.deepEqual(resumedGap, { ...gap, attemptContext: resumedGap.attemptContext });
    view = await apply(server, resumedGap, 'advance');
    const prerequisite = question(view, 'N5');
    assert.ok(prerequisiteTopics(coverage, higher.topicId).has(prerequisite.topicId));

    for (let count = 0; view.step !== 'complete' && count < 6; count += 1) {
      const current = question(view, 'N5');
      view = await apply(server, await skip(view, current), 'advance');
    }
    assert.equal(view.step, 'complete');
    const completed = view;
    assert.equal(view.result.highestSupportedLevel, 'N5');
    assert.deepEqual(view.result.evidenceBands, [
      { level: 'N5', correct: 2, incorrect: 0 },
      { level: 'N4', correct: 0, incorrect: 1 },
    ]);
    assert.ok(view.result.checkedBands.find(band => band.level === 'N5').skipped >= 2);
    assert.equal(view.result.attempts.find(attempt => attempt.exerciseId === initial.id).status, 'skipped');
    assert.equal(view.history.length, 1);
    const recommendation = view.result.recommendedBlocks.find(item => item.topicId === higher.topicId && item.reason === 'gap');
    assert.ok(recommendation?.practiceBlockId);
    const support = view.result.supportingPractice.find(item => item.topicId === 'n4-te-form-and-requests');
    assert.equal(support.skillId, 'grammar');
    assert.equal(support.practiceBlockId, 'practice-n4-te-request');
    assert.ok(support.explanation.trim());
    assert.equal(view.history[0].supportingPractice, undefined);
    const supportingBlock = await ok(server, 'recovery-practice?block=' + support.practiceBlockId);
    assert.equal(supportingBlock.block.skillId, 'grammar');
    assert.equal(supportingBlock.block.topicId, support.topicId);
    assert.equal(supportingBlock.feedback, null);
    const grammarBefore = await ok(server, 'recovery?skill=grammar');
    const supported = await ok(server, 'recovery-practice', {
      profileId: supportingBlock.profileId, blockId: supportingBlock.block.id,
      version: supportingBlock.block.version, exerciseId: supportingBlock.block.exercise.id,
      requestId: randomUUID(), answer: '脱いで', ...practiceBinding(supportingBlock),
    });
    assert.equal(supported.feedback.status, 'correct');
    assert.deepEqual(await ok(server, 'recovery?skill=grammar'), grammarBefore);
    assert.deepEqual(await ok(server, listening), completed);
    const resumedReading = await ok(server, readingPath);
    assert.deepEqual(resumedReading, { ...reading, attemptContext: resumedReading.attemptContext });

    const rawBlock = blocks.get(recommendation.practiceBlockId);
    assert.ok(rawBlock);
    assert.equal(rawBlock.topicId, higher.topicId);
    assert.equal(rawBlock.skillId, 'listening');
    assert.notEqual(rawBlock.exercise.id, higher.id);
    assert.notEqual(rawBlock.exercise.audio.sha256, higher.audio.sha256);
    assert.notEqual(rawBlock.exercise.audio.transcript, higher.audio.transcript);

    const practicePath = 'recovery-practice?block=' + rawBlock.id;
    const available = await ok(server, practicePath);
    assert.equal(available.block.topicId, higher.topicId);
    assert.equal(available.block.skillId, 'listening');
    assert.equal(available.feedback, null);
    assertHidden(available.block.exercise, ['answers', 'explanation', 'expected', 'transcript']);
    assert.ok(!JSON.stringify(available).includes(rawBlock.exercise.audio.transcript));
    await assertMp3(server, available.block.exercise.audio, rawBlock.exercise.audio);

    const submit = {
      profileId: available.profileId, blockId: rawBlock.id, exerciseId: rawBlock.exercise.id,
      version: available.block.version, requestId: randomUUID(), answer: rawBlock.exercise.answers[0],
      ...practiceBinding(available),
    };
    const [checked, replay] = await Promise.all([
      ok(server, 'recovery-practice', submit), ok(server, 'recovery-practice', submit),
    ]);
    assert.deepEqual(replay, checked);
    assert.equal(checked.feedback.status, 'correct');
    assert.equal(checked.feedback.transcript, rawBlock.exercise.audio.transcript);
    assert.equal(checked.feedback.source.fragmentId, rawBlock.id);
    assertPublicAudio(checked.block.exercise.audio, rawBlock.exercise.audio);
    const otherOption = rawBlock.exercise.options.find(option => !rawBlock.exercise.answers.includes(option));
    assert.ok(otherOption);
    assert.equal((await call(server, 'recovery-practice', { ...submit, answer: otherOption })).status, 409);

    await server.stop();
    server = await launch(root, profile);
    const restored = await ok(server, practicePath);
    assert.deepEqual(restored, { ...checked, attemptContext: restored.attemptContext });
    const replayAfterRestart = { ...submit, ...practiceBinding(restored) };
    assert.deepEqual(await ok(server, 'recovery-practice', replayAfterRestart), restored);
    for (const [path, saved] of [[listening, completed], [readingPath, reading]]) {
      const current = await ok(server, path);
      assert.deepEqual(current, { ...saved, attemptContext: current.attemptContext });
    }

    const exported = await ok(server, 'progress/export');
    assert.deepEqual(exported.attempts, original.attempts);
    assert.deepEqual(exported.memory, original.memory);
    assert.deepEqual(exported.recovery.sessions.map(({ skillId }) => skillId).sort(), ['listening', 'reading']);
    assert.deepEqual(exported.recoveryPractice.attempts.map(({ blockId, status }) => ({ blockId, status })),
      [{ blockId: support.practiceBlockId, status: 'correct' }, { blockId: rawBlock.id, status: 'correct' }]);
    assert.ok(!JSON.stringify(exported).includes(rawBlock.exercise.audio.transcript));
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

async function checkListeningRecheck({ level, topicId, previousVersion, originalPrefix, recheckPrefix, counts }) {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-voice-recheck-http-'));
  let server;
  try {
    server = await launch(root, profile);
    if (level === 'N5') {
      const minna = catalogs.find(catalog => catalog.version === 'recovery-minna-13-15-listening-v1');
      const clips = [...minna.questions, ...minna.blocks.map(block => block.exercise)].map(item => item.audio);
      assert.equal(new Set(clips.map(audio => audio.sha256)).size, 17);
      for (const audio of clips) {
        await assertMp3(server, { url: '/audio/' + audio.file, durationMs: audio.durationMs, label: audio.label }, audio);
      }
    }
    const original = catalogs.filter(catalog => catalog.version.startsWith(originalPrefix));
    const firstQuestions = original.flatMap(({ questions }) => questions);
    const newQuestions = catalogs.filter(catalog => catalog.version.startsWith(recheckPrefix))
      .flatMap(({ questions }) => questions);
    const blocks = original.flatMap(({ blocks }) => blocks);
    assert.deepEqual([firstQuestions.length, newQuestions.length, blocks.length], counts);
    for (const { audio } of [...firstQuestions, ...newQuestions, ...blocks.map(block => block.exercise)]) {
      await assertMp3(server, { url: '/audio/' + audio.file, durationMs: audio.durationMs, label: audio.label }, audio);
    }

    const scopedPath = listening + '&' + new URLSearchParams({ level, topic: topicId });
    const intro = await ok(server, scopedPath);
    assert.equal(intro.target.remaining, 4);
    await server.stop();
    const course = loadCourse(join(root, 'public', 'course.json'));
    const knowledge = join(root, 'knowledge');
    const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
    const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
    const archive = loadRecoveryEditions(knowledge, coverage, registry).editions.get(previousVersion);
    const start = { action: 'start', skillId: 'listening', level, topicId };
    let savedId;
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const store = openRecoveryProgress(database);
      const saved = store.record('listening', archive.version, {
        requestId: randomUUID(), expectedRevision: 0, signature: JSON.stringify(['start', level, null, topicId]),
      }, (state, now) => applyRecoveryAction(archive, state, start, now));
      savedId = saved.state.exerciseId;
    }
    server = await launch(root, profile);
    let active = await ok(server, scopedPath);
    assert.equal(active.version, previousVersion);
    assert.equal(active.question.id, savedId);
    assert.deepEqual(active.uncoveredTopics.map(item => item.topicId), ['n4-sequences-and-descriptions']);
    assert.equal(active.startVersion, 'recovery-v32');
    async function completeRound(candidates, correct) {
      for (let count = 0; count < 2; count++) {
        const authored = candidates.find(question => question.id === active.question.id);
        assert.equal(authored.topicId, topicId);
        assert.equal(active.question.practice, false);
        assertHidden(active.question, ['answers', 'explanation', 'transcript']);
        assertPublicAudio(active.question.audio, authored.audio);
        const answer = correct ? authored.answers[0] : authored.options.find(item => !authored.answers.includes(item));
        const answered = await apply(server, active, 'answer', { exerciseId: authored.id, answer });
        assert.equal(answered.feedback.status, correct ? 'correct' : 'incorrect');
        assert.equal(answered.feedback.transcript, authored.audio.transcript);
        active = await apply(server, answered, 'advance');
      }
    }
    await completeRound(firstQuestions, false);
    assert.equal(active.step, 'complete');
    assert.equal(active.result.targetTopic.id, topicId);
    assert.equal(active.result.highestSupportedLevel, null);
    const resumed = await ok(server, scopedPath);
    assert.equal(resumed.target.remaining, 2);
    assert.equal(resumed.version, previousVersion);
    assert.equal(resumed.result.bankVersion, previousVersion);
    assert.ok(!resumed.result.uncoveredTopics.some(item => item.topicId === 'n4-sequences-and-descriptions'));
    assert.deepEqual(resumed.uncoveredTopics.map(item => item.topicId), ['n4-sequences-and-descriptions']);

    const practiceBlock = blocks.find(block => block.topicId === topicId);
    const practice = await ok(server, 'recovery-practice?block=' + practiceBlock.id);
    const { profileId, block } = practice;
    assertHidden(block.exercise, ['answers', 'explanation', 'transcript']);
    assertPublicAudio(block.exercise.audio, practiceBlock.exercise.audio);
    assert.ok(newQuestions.every(({ audio }) => audio.sha256 !== practiceBlock.exercise.audio.sha256));
    const practiced = await ok(server, 'recovery-practice', {
      profileId, blockId: block.id, exerciseId: block.exercise.id, version: block.version,
      requestId: randomUUID(), answer: practiceBlock.exercise.answers[0], ...practiceBinding(practice),
    });
    assert.equal(practiced.feedback.status, 'correct');
    assert.equal(practiced.recheck?.remaining, 2);

    active = await apply(server, active, 'start', {
      version: active.startVersion, revision: active.startRevision, level, topicId,
    });
    assert.equal(active.version, 'recovery-v32');
    await completeRound(newQuestions, true);
    assert.equal(active.step, 'complete');
    assert.equal(active.result.targetTopic.id, topicId);
    assert.equal((await ok(server, scopedPath)).target.remaining, 0);
    const after = await ok(server, 'progress/export');
    assert.deepEqual(after.recovery.sessions.map(({ version }) => version), [previousVersion, 'recovery-v32']);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

for (const scenario of [
  { level: 'N5', topicId: 'n5-presence-and-location', previousVersion: 'recovery-v16',
    originalPrefix: 'recovery-minna-listening-', recheckPrefix: 'recovery-n5-voice-recheck-', counts: [24, 32, 12] },
  { level: 'N1', topicId: 'n1-source-synthesis', previousVersion: 'recovery-v17',
    originalPrefix: 'recovery-listening-v1', recheckPrefix: 'recovery-voice-recheck-', counts: [30, 22, 15] },
]) {
  test(scenario.level + '. После прежних проб аудирования практика открывает новые задания v18', () =>
    checkListeningRecheck(scenario));
}
