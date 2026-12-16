import { entryGuard } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { loadCourse } from '../lib/course.mjs';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { loadRecoveryEditions, recoveryTextFiles } from '../lib/recovery-editions.mjs';
import { applyRecoveryAction } from '../lib/recovery-flow.mjs';
import { openRecoveryProgress } from '../lib/recovery-progress.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const catalogs = await Promise.all(recoveryTextFiles.map(async file => JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'))));
const questions = new Map(catalogs.flatMap(({ questions }) => questions.map(question => [question.publicId ?? question.id, question])));
const recoveryPath = 'recovery?skill=';
const currentVersion = 'recovery-v48';
const sequenceTopic = 'n4-sequences-and-descriptions';
const obligationsTopic = 'n4-negative-requests-and-obligations';
const abilitiesTopic = 'n4-abilities-and-hobbies';
const experienceTopic = 'n4-experience-and-changes';
const conversationTopic = 'n4-plain-conversation';
const timeTopic = 'n4-time-and-results';
const explanationsTopic = 'n4-explanations-and-help';
const mishapsTopic = 'n4-resulting-states-and-mishaps';
const adviceTopic = 'n4-advice-and-probability';
const conditionsTopic = 'n4-conditions-and-advice';
const actionsAsTopics = 'n4-actions-as-topics';
const politeGiftsTopic = 'n4-polite-gifts-and-help';
const excessTopic = 'n4-excess-ease-and-change';
const stagesTopic = 'n4-stages-and-expectations';
const reportsTopic = 'n4-reports-and-clues';
const respectTopic = 'n4-respectful-actions';
const humilityTopic = 'n4-humble-messages';
const minnaN4Topics = ['n4-requests-help-and-actions', 'n4-permission-and-state', sequenceTopic,
  obligationsTopic, abilitiesTopic, experienceTopic, conversationTopic, 'n4-opinions-and-quotes', 'n4-noun-modifiers',
  timeTopic, 'n4-favors-and-gifts', 'n4-conditional-plans',
  explanationsTopic, 'n4-potential-and-perception', 'n4-habits-and-reasons',
  mishapsTopic, 'n4-preparations-and-arrangements', 'n4-intentions-and-schedules',
  adviceTopic, 'n4-signs-and-messages', 'n4-instructions-and-order',
  conditionsTopic, 'n4-goals-and-efforts', 'n4-passive-events',
  actionsAsTopics, 'n4-causes-and-reactions', 'n4-indirect-questions-and-trials',
  politeGiftsTopic, 'n4-purpose-and-use', 'n4-appearances-and-returns',
  excessTopic, 'n4-contingencies-and-setbacks', stagesTopic,
  reportsTopic, 'n4-instructions-and-permission', respectTopic, humilityTopic];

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
  const { profileId, version, skillId, revision, attemptContext } = view;
  return { profileId, version, skillId, revision, attemptContext, requestId: randomUUID(), action, ...fields };
}

const apply = (server, view, action, fields) => ok(server, 'recovery', command(view, action, fields));

test('Восстановленная диагностика отклоняет старую форму с тем же профилем и ревизией', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-guard-'));
  const profile = join(workspace, 'profile');
  const backup = join(workspace, 'backup');
  const restoredProfile = join(workspace, 'restored');
  const path = recoveryPath + 'grammar';
  let source, restored;
  try {
    source = await launch(root, profile);
    const active = await apply(source, await ok(source, path), 'start', { level: 'N5' });
    const exercise = questions.get(active.question.id);
    const submitted = command(active, 'answer', { exerciseId: exercise.id, answer: exercise.answers[0] });
    await backupProfile(profile, backup);
    assert.equal((await ok(source, 'recovery', submitted)).feedback.status, 'correct');

    await restoreProfile(backup, restoredProfile);
    restored = await launch(root, restoredProfile);
    const before = await ok(restored, 'progress/export');
    const opened = await ok(restored, path);
    assert.notEqual(opened.attemptContext, active.attemptContext);
    assert.deepEqual(opened, { ...active, attemptContext: opened.attemptContext });
    const stale = await call(restored, 'recovery', submitted);
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'stale_session');
    assert.deepEqual(await ok(restored, 'progress/export'), before);

    const refreshed = { ...submitted, attemptContext: opened.attemptContext };
    const requests = [refreshed, { ...refreshed, requestId: randomUUID() }];
    const results = await Promise.all(requests.map(request => call(restored, 'recovery', request)));
    assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
    const winner = results.findIndex(({ status }) => status === 200);
    assert.equal(results[1 - winner].data.code, 'recovery_changed');
    const after = await ok(restored, 'progress/export');
    assert.equal(after.recovery.events.length, before.recovery.events.length + 1);
    assert.deepEqual(await ok(restored, 'recovery', requests[winner]), results[winner].data);
    assert.deepEqual(await ok(restored, 'progress/export'), after);
  } finally {
    await Promise.all([source?.stop(), restored?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Письмо N4 сохраняет неизвестную формулировку для сверки без ошибки и повторной независимой пробы', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-writing-review-'));
  const profile = join(workspace, 'profile');
  const topicId = 'n4-permission-and-prohibition';
  const path = recoveryPath + 'writing&level=N4&topic=' + topicId;
  const draft = '台所でならスープを温めても大丈夫です。';
  let server = await launch(root, profile);
  try {
    const intro = await ok(server, path);
    assert.equal(intro.target.remaining, 4);
    const first = await apply(server, intro, 'start', { level: 'N4', topicId });
    const question = questions.get(first.question.id);
    assert.equal(question.id, 'recovery-n4-write-permission-warm-soup');
    assert.equal(first.question.kind, 'input');
    assert.equal(Object.hasOwn(first.question, 'answers'), false);
    const submission = command(first, 'answer', { exerciseId: question.id, answer: draft, activeAnswerMs: 1200 });
    const review = await ok(server, 'recovery', submission);
    assert.equal(review.feedback.status, 'review');
    assert.equal(review.feedback.reviewAnswer, draft);
    assert.equal(review.feedback.expected, question.answers[0]);
    assert.deepEqual((await ok(server, 'recovery', submission)).feedback, review.feedback);
    assert.equal((await ok(server, path)).target.remaining, 3);

    await server.stop();
    server = await launch(root, profile);
    const restored = await ok(server, path);
    assert.equal(restored.profileId, first.profileId);
    assert.deepEqual(restored.feedback, review.feedback);
    const second = await apply(server, restored, 'advance');
    const known = questions.get(second.question.id).answers[1].replace(/。$/u, '！');
    const scored = await apply(server, second, 'answer', { exerciseId: second.question.id, answer: known });
    assert.equal(scored.feedback.status, 'correct');
    const complete = await apply(server, scored, 'advance');
    assert.deepEqual(complete.result.attempts.map(({ status }) => status), ['review', 'correct']);
    assert.deepEqual(complete.result.checkedBands.map(({ correct, incorrect, skipped, review }) =>
      ({ correct, incorrect, skipped, review })), [{ correct: 1, incorrect: 0, skipped: 0, review: 1 }]);
    assert.equal(complete.history[0].attempts[0].reviewAnswer, draft);
    assert.equal(complete.result.recommendedBlocks.some(item => item.reason === 'gap'), false);
    {
      using db = new DatabaseSync(join(profile, progressFilename));
      const state = openRecoveryProgress(db).get('writing', currentVersion);
      assert.deepEqual(state.evidence.map(({ exerciseId }) => exerciseId), [second.question.id]);
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM recovery_answer_times WHERE request_id = ?')
        .get(submission.requestId).count, 0);
    }

    const next = await apply(server, await ok(server, path), 'start', { level: 'N4', topicId });
    assert.ok(![first.question.id, second.question.id].includes(next.question.id));
    assert.equal(next.question.practice, false);
  } finally {
    await server.stop();
    await rm(workspace, { recursive: true, force: true });
  }
});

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
    await ok(server, 'learning-entry', { ...await entryGuard(server), profileId, path: 'returning', previousLevel: 'N4' }, 'PUT');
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
    const unbound = await call(server, 'recovery', { ...start, attemptContext: undefined });
    assert.equal(unbound.status, 409);
    assert.equal(unbound.data.code, 'stale_session');
    assert.deepEqual(await ok(server, 'progress/export'), before);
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
    const restored = await ok(server, grammar);
    assert.notEqual(restored.attemptContext, first.attemptContext);
    assert.deepEqual(restored, { ...first, attemptContext: restored.attemptContext });
    const stale = await call(server, 'recovery', command(first, 'advance'));
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'stale_session');
    assert.deepEqual(await ok(server, grammar), restored);

    const second = await apply(server, restored, 'advance');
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
    await ok(server, 'learning-entry', { ...await entryGuard(server), profileId, path: 'returning', previousLevel }, 'PUT');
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

async function checkTopicRecovery({ topicId, oldVersion, oldTopicId, unlistedAnswer, level = 'N5' }) {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-topic-recovery-http-'));
  const knowledge = join(root, 'knowledge');
  const skills = ['grammar', 'reading', 'writing'];
  const checks = skill => recoveryPath + skill + '&' + new URLSearchParams({ level, topic: topicId });
  let server = await launch(root, profile);
  try {
    const before = await ok(server, 'progress/export');
    await server.stop();
    const course = loadCourse(join(root, 'public', 'course.json'));
    const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
    const program = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
    const archived = loadRecoveryEditions(knowledge, program, registry).editions.get(oldVersion);
    const oldInput = { skillId: 'grammar', action: 'start', level, topicId: oldTopicId };
    let activeQuestion;
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const store = openRecoveryProgress(database);
      const out = store.record('grammar', archived.version, {
        requestId: randomUUID(), expectedRevision: 0, signature: JSON.stringify(['start', level, null, oldTopicId]),
      }, (state, now) => applyRecoveryAction(archived, state, oldInput, now));
      activeQuestion = out.state.exerciseId;
    }

    server = await launch(root, profile);
    let resumed = await ok(server, checks('grammar'));
    assert.equal(resumed.version, oldVersion);
    assert.equal(resumed.startVersion, currentVersion);
    assert.equal(resumed.question.id, activeQuestion);
    assert.equal(resumed.question.topicId, oldTopicId);
    assert.equal(resumed.target.remaining, 4);
    assert.equal((await call(server, 'recovery', command(resumed, 'start', {
      version: resumed.startVersion, revision: resumed.startRevision, level, topicId,
    }))).status, 409);
    for (let index = 0; index < 2; index++) {
      resumed = await apply(server, await answer(server, resumed, true), 'advance');
    }
    assert.equal(resumed.step, 'complete');
    assert.equal(resumed.result.targetTopic.id, oldTopicId);
    assert.equal(resumed.result.bankVersion, oldVersion);
    const previous = (await ok(server, 'progress/export')).recovery.sessions[0];
    assert.equal(previous.version, oldVersion);

    const coverage = await ok(server, 'coverage');
    const topic = coverage.levels.find(item => item.id === level).topics.find(item => item.id === topicId);
    assert.deepEqual(topic.skills.map(({ id }) => id), [...skills, 'listening', 'speaking']);
    for (const { id, recoveryPracticeId } of topic.skills.filter(skill => skills.includes(skill.id))) {
      const practiceFile = catalogs.find(catalog => catalog.blocks?.some(block => block.id === recoveryPracticeId));
      const authored = practiceFile.blocks.find(block => block.id === recoveryPracticeId);
      const practicePath = 'recovery-practice?block=' + recoveryPracticeId;
      let practice = await ok(server, practicePath);
      const { block, profileId, feedback } = practice;
      assert.equal(feedback, null);
      assert.equal(block.skillId, id);
      assert.equal(block.topicId, topicId);
      assert.equal(Object.hasOwn(block.exercise, 'answers'), false);
      const savePractice = { blockId: block.id, version: block.version, exerciseId: block.exercise.id, profileId };
      if (id === 'writing') {
        const unlisted = await ok(server, 'recovery-practice', { ...savePractice, requestId: randomUUID(),
          answer: unlistedAnswer, ...practiceBinding(practice) });
        assert.equal(unlisted.feedback.status, 'review');
        assert.equal(Object.hasOwn(unlisted.feedback, 'expected'), false);
        practice = await ok(server, practicePath);
      }
      const saved = await ok(server, 'recovery-practice', { ...savePractice, requestId: randomUUID(),
        answer: authored.exercise.answers.at(-1), ...practiceBinding(practice) });
      assert.equal(saved.feedback.status, 'correct');
      const available = 4;
      assert.equal(saved.recheck.remaining, available);
      const used = new Set([authored.exercise.id]);
      for (let visit = 0; visit < available / 2; visit++) {
        const preview = await ok(server, checks(id));
        assert.equal(preview.target.remaining, available - visit * 2);
        let view = await apply(server, preview, 'start', {
          version: preview.startVersion, revision: preview.startRevision, level, topicId,
        });
        assert.equal(view.version, currentVersion);
        for (let question = 0; question < 2; question++) {
          assert.equal(view.question.topicId, topicId);
          assert.equal(view.question.practice, false);
          assert.equal(used.has(view.question.id), false);
          used.add(view.question.id);
          view = await apply(server, await answer(server, view, true), 'advance');
        }
        assert.equal(view.step, 'complete');
        assert.equal(view.result.targetTopic.id, topicId);
        assert.equal(view.result.highestSupportedLevel, null);
      }
      assert.equal((await ok(server, checks(id))).target.remaining, 0);
    }
    await server.stop();
    server = await launch(root, profile);
    const after = await ok(server, 'progress/export');
    assert.deepEqual(after.recovery.sessions[0], previous);
    const sessions = 6;
    assert.deepEqual(after.recovery.sessions.slice(1).map(item => item.version), Array(sessions).fill(currentVersion));
    assert.deepEqual(after.memory, before.memory);
    assert.deepEqual(after.attempts, before.attempts);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

test('Урок 17 доступен после завершения восстановленного сеанса v33', () =>
  checkTopicRecovery({ topicId: obligationsTopic, oldVersion: 'recovery-v33', oldTopicId: sequenceTopic, level: 'N4',
    unlistedAnswer: '明日は友達に会うつもりです。' }));

test('Урок 18 доступен после завершения восстановленного сеанса v34', () =>
  checkTopicRecovery({ topicId: abilitiesTopic, oldVersion: 'recovery-v34', oldTopicId: obligationsTopic, level: 'N4',
    unlistedAnswer: '週末は図書館で静かに勉強します。' }));

test('Урок 19 доступен после завершения восстановленного сеанса v35', () =>
  checkTopicRecovery({ topicId: experienceTopic, oldVersion: 'recovery-v35', oldTopicId: abilitiesTopic, level: 'N4',
    unlistedAnswer: '庭に赤い花が二つあります。' }));

test('Урок 20 доступен после завершения восстановленного сеанса v36', () =>
  checkTopicRecovery({ topicId: conversationTopic, oldVersion: 'recovery-v36', oldTopicId: experienceTopic, level: 'N4',
    unlistedAnswer: '図書館で英語の本を借りました。' }));

test('Урок 23 доступен после завершения восстановленного сеанса v37', () =>
  checkTopicRecovery({ topicId: timeTopic, oldVersion: 'recovery-v37', oldTopicId: 'n4-noun-modifiers', level: 'N4',
    unlistedAnswer: '昨日は青い傘を買いました。' }));

test('Урок 26 доступен после завершения восстановленного сеанса v38 урока 25', () =>
  checkTopicRecovery({ topicId: explanationsTopic, oldVersion: 'recovery-v38', oldTopicId: 'n4-conditional-plans', level: 'N4',
    unlistedAnswer: '来週は図書館で映画を見ます。' }));

test('Урок 29 доступен после завершения восстановленного сеанса v39 урока 28', () =>
  checkTopicRecovery({ topicId: mishapsTopic, oldVersion: 'recovery-v39', oldTopicId: 'n4-habits-and-reasons', level: 'N4',
    unlistedAnswer: '近所の公園で犬と散歩します。' }));

test('Урок 32 доступен после завершения восстановленного сеанса v40 урока 31', () =>
  checkTopicRecovery({ topicId: adviceTopic, oldVersion: 'recovery-v40', oldTopicId: 'n4-intentions-and-schedules', level: 'N4',
    unlistedAnswer: '黒い靴を店で買います。' }));

test('Урок 35 доступен после завершения восстановленного сеанса v41 урока 34', () =>
  checkTopicRecovery({ topicId: conditionsTopic, oldVersion: 'recovery-v41', oldTopicId: 'n4-instructions-and-order', level: 'N4',
    unlistedAnswer: '昨日は駅で友達を待ちました。' }));

test('Урок 38 доступен после завершения восстановленного сеанса v42 урока 37', () =>
  checkTopicRecovery({ topicId: actionsAsTopics, oldVersion: 'recovery-v42', oldTopicId: 'n4-passive-events', level: 'N4',
    unlistedAnswer: '去年、友達と海へ行きました。' }));

test('Урок 41 доступен после завершения восстановленного сеанса v43 урока 40', () =>
  checkTopicRecovery({ topicId: politeGiftsTopic, oldVersion: 'recovery-v43', oldTopicId: 'n4-indirect-questions-and-trials',
    level: 'N4', unlistedAnswer: '来週は新しい自転車を買います。' }));

test('Урок 44 доступен после завершения восстановленного сеанса v44 урока 43', () =>
  checkTopicRecovery({ topicId: excessTopic, oldVersion: 'recovery-v44', oldTopicId: 'n4-appearances-and-returns',
    level: 'N4', unlistedAnswer: '昨日の夕方、川で魚を見ました。' }));

test('Урок 47 доступен после завершения восстановленного сеанса v45 урока 46', () =>
  checkTopicRecovery({ topicId: reportsTopic, oldVersion: 'recovery-v45', oldTopicId: stagesTopic,
    level: 'N4', unlistedAnswer: '昨日の夕方、川で魚を見ました。' }));

test('Урок 50 доступен после завершения восстановленного сеанса v46 урока 49', () =>
  checkTopicRecovery({ topicId: humilityTopic, oldVersion: 'recovery-v46', oldTopicId: respectTopic,
    level: 'N4', unlistedAnswer: '昨日の夕方、川で魚を見ました。' }));

test('Предметы и принадлежность открываются из карты, дают свежие пробы и сохраняют сеанс v10', () =>
  checkTopicRecovery({ topicId: 'n5-reference-and-possession', oldVersion: 'recovery-v10', oldTopicId: 'introductions',
    unlistedAnswer: 'あれはナナさんのギターだと思います。' }));

test('Место, происхождение и цена открываются из карты, дают свежие пробы и сохраняют сеанс v11', () =>
  checkTopicRecovery({ topicId: 'n5-place-origin-and-price', oldVersion: 'recovery-v11', oldTopicId: 'n5-reference-and-possession',
    unlistedAnswer: 'チケット売り場を教えていただけませんか。' }));

test('Средство действия и передача предмета открываются из карты, дают свежие пробы и сохраняют сеанс v12', () =>
  checkTopicRecovery({ topicId: 'n5-means-and-giving', oldVersion: 'recovery-v12', oldTopicId: 'n5-place-origin-and-price',
    unlistedAnswer: 'その準備は済ませました。' }));

for (const [name, topicId, unlistedAnswer] of [
  ['Описание предметов и мест', 'n5-adjective-description', '毎日使えると思います。'],
  ['Количество, длительность и частота', 'n5-quantity-duration-frequency', '必要な数を来週までにそろえます。'],
  ['Прошедшие описания и сравнение', 'n5-past-descriptions-and-comparison', '前に行ったときより広く感じました。'],
]) {
  test(name + ' · открывается из карты, даёт свежие пробы и сохраняет сеанс v13', () =>
    checkTopicRecovery({ topicId, oldVersion: 'recovery-v13', oldTopicId: 'n5-means-and-giving', unlistedAnswer }));
}

for (const [name, topicId, unlistedAnswer] of [
  ['Знакомство и именные формы', 'n5-nominal-identity', '学生として来ました。'],
  ['Часы работы и вежливые глагольные формы', 'n5-time-and-polite-verbs', '昨日の分はもう終わりました。'],
  ['Поездка, транспорт и спутник', 'n5-travel-and-companions', '途中で乗り換えて着きました。'],
  ['Приглашение и место действия', 'n5-actions-and-invitations', '近くで一緒に過ごしませんか。'],
  ['Предпочтения, понимание и причина', 'n5-preferences-understanding-and-reasons', '興味があって続けています。'],
  ['Наличие и расположение', 'n5-presence-and-location', '手前の棚を見てみてください。'],
]) {
  test(name + ' · открывается из карты, даёт свежие пробы и сохраняет сеанс v14', () =>
    checkTopicRecovery({ topicId, oldVersion: 'recovery-v14', oldTopicId: 'n5-adjective-description', unlistedAnswer }));
}

test('Письмо о планах N4 возобновляет v24 и получает отдельные самостоятельные пробы в актуальной редакции', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-n4-plans-contrast-http-'));
  const knowledge = join(root, 'knowledge');
  const topicId = 'n4-plain-forms-and-plans';
  const path = recoveryPath + 'writing&' + new URLSearchParams({ level: 'N4', topic: topicId });
  const start = { action: 'start', skillId: 'writing', level: 'N4', topicId };
  let server = await launch(root, profile);
  try {
    await server.stop();
    const course = loadCourse(join(root, 'public', 'course.json'));
    const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
    const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
    const archived = loadRecoveryEditions(knowledge, coverage, registry).editions.get('recovery-v24');
    const oldIds = [...archived.questions.values()].filter(question => question.topicId === topicId &&
      question.skillId === 'writing').map(question => question.id);
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const stored = openRecoveryProgress(database).record('writing', archived.version, {
        requestId: randomUUID(), expectedRevision: 0, signature: JSON.stringify(['start', 'N4', null, topicId]),
      }, (state, now) => applyRecoveryAction(archived, state, start, now));
      assert.equal(stored.state.exerciseId, oldIds[0]);
    }

    server = await launch(root, profile);
    let view = await ok(server, path);
    assert.equal(view.version, archived.version);
    assert.equal(view.startVersion, currentVersion);
    for (const id of oldIds.slice(0, 2)) {
      assert.equal(view.question.id, id);
      assert.equal(view.question.prompt, archived.questions.get(id).prompt);
      view = await apply(server, await answer(server, view, true), 'advance');
    }
    assert.equal(view.step, 'complete');

    view = await apply(server, view, 'start', {
      level: 'N4', topicId, version: view.startVersion, revision: view.startRevision,
    });
    assert.equal(view.version, currentVersion);
    for (const id of oldIds.slice(2)) {
      assert.equal(view.question.id, id);
      view = await apply(server, await answer(server, view, true), 'advance');
    }
    assert.equal(view.step, 'complete');

    view = await apply(server, view, 'start', {
      level: 'N4', topicId, version: view.startVersion, revision: view.startRevision,
    });
    assert.equal(view.question.id, 'recovery-n4-plans-contrast-write-email');
    assert.equal(view.question.practice, false);
    assert.equal(Object.hasOwn(view.question, 'answers'), false);
    assert.equal(Object.hasOwn(view.question, 'explanation'), false);
    const knownAnswer = questions.get(view.question.id).answers[0].replace(/。$/u, '');
    view = await apply(server, view, 'answer', { exerciseId: view.question.id, answer: knownAnswer });
    assert.equal(view.feedback.status, 'correct');
    view = await apply(server, view, 'advance');
    assert.equal(view.question.id, 'recovery-n4-plans-contrast-write-dictionary');
    assert.equal(view.question.practice, false);
    const unlisted = '辞書は図書館で借りないつもりだったけど、授業が終わってから借りることにしたよ。';
    view = await apply(server, view, 'answer', { exerciseId: view.question.id, answer: unlisted });
    assert.equal(view.feedback.status, 'review');
    assert.equal(view.feedback.reviewAnswer, unlisted);
    view = await apply(server, view, 'advance');
    assert.deepEqual(view.result.attempts.map(({ status }) => status), ['correct', 'review']);
    const { recovery } = await ok(server, 'progress/export');
    assert.deepEqual(recovery.sessions.map(({ version }) => version), [archived.version, currentVersion, currentVersion]);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

function launchRecoveryAt(profile, instant) {
  return launch(root, profile, '0', undefined, {
    NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(`
      const RealDate = globalThis.Date;
      const clock = RealDate.parse(${JSON.stringify(instant)});
      globalThis.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [clock])); }
        static now() { return clock; }
      };
    `),
  });
}

test('Кана v29 раздельно открывает ввод, повтор после ошибки и перенос каждой роли', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-n5-kana-confusable-http-'));
  const knowledge = join(root, 'knowledge');
  const topicId = 'n5-kana-and-input';
  const skillId = 'kana';
  const level = 'N5';
  const path = recoveryPath + skillId + '&' + new URLSearchParams({ level, topic: topicId });
  const start = { action: 'start', skillId, level, topicId };
  const course = loadCourse(join(root, 'public', 'course.json'));
  const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
  const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
  const { current, editions, practice } = loadRecoveryEditions(knowledge, coverage, registry);
  const archived = editions.get('recovery-v25');
  const topicProbes = bank => [...bank.questions.values()].filter(item => item.topicId === topicId && item.skillId === skillId);
  const old = topicProbes(archived);
  const fresh = topicProbes(current).filter(item => item.roleId === item.id);
  const repair = topicProbes(current).find(item => item.kanaStage === 'repair' && item.answers[0] === 'ン');
  const transfers = topicProbes(current).filter(item => item.kanaStage === 'transfer72h');
  const legacyTime = '2026-12-09T12:00:00.000Z';
  const initialTime = '2026-12-10T12:00:00.000Z';
  const typingAt = '2026-12-11T12:00:00.000Z';
  const repairAt = '2026-12-12T12:00:00.000Z';
  const readingTransferAt = '2026-12-13T12:00:00.000Z';
  const typingTransferAt = '2026-12-14T12:00:00.000Z';
  const lastTransferAt = '2026-12-15T12:00:00.000Z';
  const at = instant => launchRecoveryAt(profile, instant);
  let server = await at(legacyTime);
  try {
    await server.stop();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const saved = openRecoveryProgress(database).record(skillId, archived.version, {
        requestId: randomUUID(), expectedRevision: 0, signature: JSON.stringify(['start', level, null, topicId]),
      }, (state, now) => applyRecoveryAction(archived, state, start, now), new Date(legacyTime));
      assert.equal(saved.state.exerciseId, old[0].id);
    }

    server = await at(legacyTime);
    const lesson = practice.byTopicSkill.get(topicId + ':' + skillId);
    const training = await ok(server, 'recovery-practice?block=' + lesson.id);
    assert.equal(training.block.exercise.id, lesson.exercise.id);
    assert.equal(training.block.exercise.kind, 'choice');
    let view = await ok(server, path);
    assert.equal(view.version, archived.version);
    assert.equal(view.startVersion, currentVersion);
    for (const item of old.slice(0, 2)) {
      assert.equal(view.question.id, item.id);
      assert.equal(view.question.prompt, item.prompt);
      view = await apply(server, await answer(server, view, true), 'advance');
    }
    assert.equal(view.step, 'complete');
    assert.deepEqual([(await ok(server, path)).target.remaining, (await ok(server, path)).target.availableAt],
      [14, initialTime]);

    const startNext = async (status = 200) => {
      const response = await call(server, 'recovery', command(view, 'start', {
        level, topicId, version: view.startVersion, revision: view.startRevision,
      }));
      assert.equal(response.status, status, JSON.stringify(response.data));
      return response.data;
    };
    view = await startNext();
    assert.equal(view.version, currentVersion);
    assert.equal(view.question.id, old[2].id);
    assert.equal(view.question.id, 'recovery-recheck-n5-basic-kana-pen');
    assert.equal((await ok(server, path)).target.remaining, 11);
    view = await apply(server, await apply(server, view, 'skip', { exerciseId: view.question.id }), 'advance');
    assert.equal(view.question.id, old[3].id);
    view = await apply(server, await answer(server, view, true), 'advance');
    assert.deepEqual([(await ok(server, path)).target.remaining, (await ok(server, path)).target.availableAt],
      [11, initialTime]);
    view = await startNext();
    assert.equal(view.question.id, 'recovery-recheck-n5-basic-kana-pen');
    view = await apply(server, await answer(server, view, true), 'advance');
    const skippedId = view.question.id;
    assert.match(skippedId, /^q26-/u);
    view = await apply(server, view, 'skip', { exerciseId: skippedId });
    assert.equal(view.feedback.exerciseId, skippedId);
    assert.equal(view.feedback.expected, undefined);
    assert.equal(view.feedback.source, undefined);
    view = await apply(server, view, 'advance');
    assert.equal(view.step, 'complete');
    assert.equal(view.history[0].attempts.at(-1).exerciseId, skippedId);
    assert.ok(!JSON.stringify(view).includes('recovery-n5-kana-confusable-'));
    await server.stop();
    server = await at(initialTime);
    view = await ok(server, path);
    assert.equal(view.target.remaining, 16);
    const assessed = new Set();
    const check = async (items, answerFor = item => item.answers.at(-1)) => {
      for (const item of items) {
        if (view.step === 'complete') view = await startNext();
        const { publicId: id, kind, prompt, ja } = item;
        assert.ok(!assessed.has(id), id);
        assessed.add(id);
        assert.deepEqual(view.question, { id, level, topicId, kind, prompt, ja, practice: false });
        assert.match(view.question.id, item.kanaStage ? /^ki-[0-9a-f]{12}$/u : /^q26-[0-9]{8}$/u);
        assert.ok(item.answers.every(expected =>
          ![view.question.id, view.question.prompt, view.question.ja].some(value => value.includes(expected))));
        if (item === fresh[0] || item === repair || item === transfers[0]) {
          const refused = await call(server, 'tutor', { requestId: randomUUID(), exerciseId: id, intent: 'hint' });
          assert.equal(refused.status, 404);
        }
        const response = answerFor(item);
        const submission = command(view, 'answer', { exerciseId: id, answer: response });
        view = await ok(server, 'recovery', submission);
        assert.equal(view.feedback.status, response === 'nn' ? 'incorrect' : 'correct');
        assert.equal(view.feedback.expected, item.answers[0]);
        assert.equal(view.feedback.bankVersion, currentVersion);
        view = await apply(server, view, 'advance');
        assert.doesNotMatch(JSON.stringify(view), /"(?:roleId|kanaStage|pairedProbeId)"/u);
        if (item === repair) {
          const beforeReplay = await ok(server, 'progress/export');
          const replay = await call(server, 'recovery', submission);
          assert.equal(replay.status, 409);
          assert.equal(replay.data.code, 'recovery_changed');
          assert.equal(replay.data.feedback, undefined);
          assert.deepEqual(await ok(server, 'progress/export'), beforeReplay);
        }
      }
      assert.equal(view.step, 'complete');
    };
    const workload = async () => (await ok(server, 'n5-workload')).topics.find(topic => topic.id === topicId)
      .skills.find(skill => skill.id === skillId);
    const expectAvailability = async (remaining, correct, delayed, next) => {
      view = await ok(server, path);
      assert.equal(view.target.remaining, remaining);
      assert.equal(view.target.availableAt, next);
      const skill = await workload();
      assert.deepEqual(skill.forms, { correct, total: 16 });
      assert.equal(skill.transferForms, delayed);
      assert.equal(skill.freshProbes, remaining);
      assert.equal(skill.availableAt, next);
      assert.equal(skill.status === 'confirmed', correct === 16 && delayed === 16);
    };
    const waitFor = async (deadline, remaining, correct, delayed, next) => {
      const beforePause = await ok(server, 'progress/export');
      await expectAvailability(0, correct, delayed, deadline);
      assert.equal((await startNext(409)).code, 'recovery_waiting');
      assert.deepEqual(await ok(server, 'progress/export'), beforePause);
      await server.stop();
      server = await at(new Date(Date.parse(deadline) - 1).toISOString());
      await expectAvailability(0, correct, delayed, deadline);
      assert.equal((await startNext(409)).code, 'recovery_waiting');
      assert.deepEqual(await ok(server, 'progress/export'), beforePause);
      await server.stop();
      server = await at(deadline);
      await expectAvailability(remaining, correct, delayed, next);
    };

    await check(fresh.filter(item => item.ja));
    await waitFor(typingAt, 8, 8, 0);
    await check(fresh.filter(item => !item.ja), item => item.answers[0] === 'ン' ? 'nn' : item.answers[0]);
    await waitFor(repairAt, 1, 15, 0, readingTransferAt);
    await check([repair], () => 'ﾝ');
    await waitFor(readingTransferAt, 8, 16, 0, typingTransferAt);
    await check(transfers.filter(item => current.questions.get(item.roleId).ja));
    await waitFor(typingTransferAt, 7, 16, 8, lastTransferAt);
    await check(transfers.filter(item => !current.questions.get(item.roleId).ja && item.answers[0] !== 'ン'));
    await waitFor(lastTransferAt, 1, 16, 15);
    await check(transfers.filter(item => item.answers[0] === 'ン'));
    assert.equal(assessed.size, 33);
    await expectAvailability(0, 16, 16);
    const exhausted = await startNext(409);
    assert.equal(exhausted.code, 'recovery_exhausted');
    const { recovery } = await ok(server, 'progress/export');
    assert.deepEqual(recovery.sessions.map(({ version }) => version), [archived.version, ...Array(20).fill(currentVersion)]);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Открытая проба v26 ждёт своего срока, а переход в v29 сохраняет ответы и сопоставимые замеры', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-n5-kana-v26-http-'));
  const skillId = 'kana';
  const level = 'N5';
  const topicId = 'n5-kana-and-input';
  const path = recoveryPath + skillId + '&' + new URLSearchParams({ level, topic: topicId });
  const openedAt = '2026-12-10T12:00:00.000Z';
  const release = '2026-12-11T12:00:00.000Z';
  const knowledge = join(root, 'knowledge');
  const course = loadCourse(join(root, 'public', 'course.json'));
  const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
  const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
  const { editions } = loadRecoveryEditions(knowledge, coverage, registry);
  const archive = editions.get('recovery-v26');
  const read = archive.questions.get('recovery-n5-kana-confusable-read-ne');
  const type = archive.questions.get(read.pairedProbeId);
  // The transferred v26 SQLite state was created before paired questions had a waiting period.
  const originalBank = { ...archive, questions: new Map([...archive.questions].map(([id, question]) =>
    [id, { ...question, pairedProbeId: undefined }])) };
  const start = { action: 'start', topicId, skillId, level };
  const otherIds = [...archive.questions.values()].filter(item => item.topicId === topicId && item.skillId === skillId &&
    item.id !== read.id && item.id !== type.id).map(item => item.id);
  let server = await launchRecoveryAt(profile, openedAt);
  try {
    await server.stop();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const saved = openRecoveryProgress(database).record(skillId, archive.version, {
        requestId: randomUUID(), expectedRevision: 0, signature: JSON.stringify(['start', level, null, topicId]),
      }, (_, now) => applyRecoveryAction(originalBank, { skillId, seenIds: otherIds }, start, now), new Date(openedAt));
      assert.equal(saved.state.exerciseId, read.id);
    }

    server = await launchRecoveryAt(profile, openedAt);
    let view = await ok(server, path);
    assert.equal(view.version, archive.version);
    assert.equal(view.question.ja, 'こ【ね】こ');
    assert.equal(view.question.id, read.publicId);
    const oldRequest = command(view, 'answer', { exerciseId: read.id, answer: read.answers[0], activeAnswerMs: 2000 });
    view = await ok(server, 'recovery', oldRequest);
    assert.equal(view.feedback.exerciseId, read.publicId);
    assert.equal(view.feedback.expected, 'ne');
    const reopenedFeedback = await ok(server, path);
    assert.equal(reopenedFeedback.step, 'feedback');
    assert.deepEqual(reopenedFeedback.feedback, view.feedback);
    assert.equal((await ok(server, 'n5-workload')).workload.checks.samples, 0);

    await server.stop();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const saved = openRecoveryProgress(database).record(skillId, archive.version, {
        requestId: randomUUID(), expectedRevision: view.revision, signature: JSON.stringify(['advance', null, null]),
      }, (state, now) => applyRecoveryAction(originalBank, state, { skillId, action: 'advance' }, now), new Date(openedAt));
      assert.equal(saved.state.exerciseId, type.id);
    }

    server = await launchRecoveryAt(profile, '2026-12-11T11:59:59.999Z');
    view = await ok(server, path);
    assert.equal(view.version, archive.version);
    assert.equal(view.step, 'question');
    assert.equal(view.revision, 3);
    assert.equal(view.availableAt, release);
    assert.equal(view.question, undefined);
    const before = await ok(server, 'progress/export');
    const early = await call(server, 'recovery', command(view, 'answer', { exerciseId: type.publicId, answer: 'ね' }));
    assert.equal(early.status, 409);
    assert.equal(early.data.code, 'recovery_waiting');
    assert.deepEqual(await ok(server, 'progress/export'), before);

    await server.stop();
    server = await launchRecoveryAt(profile, release);
    view = await ok(server, path);
    assert.equal(view.revision, 3);
    assert.equal(view.question.id, type.publicId);
    assert.equal(view.availableAt, undefined);
    const replay = await call(server, 'recovery', { ...oldRequest, attemptContext: view.attemptContext });
    assert.equal(replay.status, 409);
    assert.equal(replay.data.code, 'recovery_changed');
    assert.equal(replay.data.feedback, undefined);
    assert.deepEqual(await ok(server, 'progress/export'), before);
    view = await apply(server, view, 'answer', { exerciseId: type.publicId, answer: 'ね', activeAnswerMs: 3000 });
    assert.equal(view.feedback.status, 'correct');
    view = await apply(server, view, 'advance');
    assert.equal(view.step, 'complete');
    assert.deepEqual(view.result.attempts.map(({ exerciseId }) => exerciseId), [read.publicId, type.publicId]);
    assert.deepEqual(view.history[0].attempts, view.result.attempts);
    const { recovery } = await ok(server, 'progress/export');
    assert.deepEqual(recovery.sessions[0].attempts.map(({ exerciseId }) => exerciseId), [read.id, type.id]);
    assert.equal(recovery.sessions[0].version, archive.version);
    assert.deepEqual(recovery.events.filter(({ activeAnswerMs }) => activeAnswerMs).map(event => event.activeAnswerMs),
      [2000, 3000]);
    const workload = await ok(server, 'n5-workload');
    assert.equal(workload.workload.checks.samples, 1);
    const skill = workload.topics.find(topic => topic.id === topicId).skills.find(skill => skill.id === skillId);
    assert.deepEqual(skill.forms, { correct: 0, total: 16 });
    assert.equal(skill.transferForms, 0);
    assert.equal((await ok(server, path)).target.remaining, 18);

    const next = await apply(server, view, 'start', { level, topicId, version: view.startVersion, revision: view.startRevision });
    assert.equal(next.version, currentVersion);
    assert.equal(next.question.id, 'recovery-n5-hiragana-ne');
    assert.equal((await ok(server, path)).target.remaining, 17);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('HTTP восстановления по Minna I/2 13 показывает задания, принимает полный ответ и сохраняет незачтённый пропуск', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-n5-lesson-13-'));
  const server = await launch(root, profile);
  const topicId = 'n5-wishes-and-purpose';
  try {
    const workload = async () => (await ok(server, 'n5-workload')).topics.find(topic => topic.id === topicId).skills;
    assert.deepEqual((await workload()).map(({ id, status, freshProbes }) => [id, status, freshProbes]), [
      ['grammar', 'check', 4], ['vocabulary', 'check', 4], ['reading', 'check', 4], ['writing', 'check', 4],
      ['listening', 'check', 4], ['speaking', 'check', 4],
    ]);
    const path = recoveryPath + 'writing&level=N5&topic=' + topicId;
    const opening = await ok(server, path);
    let view = await apply(server, { ...opening, version: opening.startVersion, revision: opening.startRevision },
      'start', { topicId, level: 'N5' });
    assert.equal(view.question.id, 'recovery-n5-wishes-writing-radio-and-news');
    assert.equal(view.question.ja, '');
    assert.equal(Object.hasOwn(view.question, 'answers'), false);
    view = await apply(server, view, 'answer', { exerciseId: view.question.id,
      answer: 'ラジオが欲しいです。ニュースが聞きたいです。' });
    assert.equal(view.feedback.status, 'correct');
    view = await apply(server, view, 'advance');
    assert.equal(view.question.id, 'recovery-n5-wishes-writing-park-for-tennis');
    view = await apply(server, view, 'skip', { exerciseId: view.question.id });
    assert.equal(view.feedback.status, 'skipped');
    view = await apply(server, view, 'advance');
    assert.equal(view.step, 'complete');
    assert.equal(view.result.highestSupportedLevel, null);
    assert.deepEqual(view.result.attempts.map(({ status }) => status), ['correct', 'skipped']);
    const after = (await workload()).find(skill => skill.id === 'writing');
    assert.equal(after.status, 'check');
    assert.equal(after.freshProbes, 3);

    const waiting = await ok(server, 'transfers');
    assert.ok(!waiting.schedule.some(item => item.topicId === topicId));
  } finally {
    await server.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('HTTP восстановления по Minna 14–50 показывает доступные текстовые и голосовые пробы', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-n4-minna-topics-'));
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  });
  server = await launch(root, profile);
  const workload = await ok(server, 'n5-workload?level=N4');
  for (const skillId of ['listening', 'speaking']) {
    const view = await ok(server, recoveryPath + skillId);
    assert.deepEqual(view.uncoveredTopics.filter(item => item.level === 'N4'), []);
  }
  for (const topicId of minnaN4Topics) {
    const topic = workload.topics.find(item => item.id === topicId);
    assert.deepEqual(topic.skills.map(({ id, status, freshProbes }) => [id, status, freshProbes]), [
      ['grammar', 'check', 4], ['reading', 'check', 4], ['writing', 'check', 4],
      ['listening', 'check', 4], ['speaking', 'check', 4],
    ]);
    const path = recoveryPath + 'writing&' + new URLSearchParams({ level: 'N4', topic: topicId });
    const opening = await ok(server, path);
    let view = await apply(server, { ...opening, version: opening.startVersion, revision: opening.startRevision },
      'start', { topicId, level: 'N4' });
    assert.equal(view.version, currentVersion);
    const { id } = view.question;
    assert.equal(questions.get(id).topicId, topicId);
    assert.equal(view.question.practice, false);
    assert.equal(Object.hasOwn(view.question, 'answers'), false);
    view = await apply(server, await answer(server, view, true), 'advance');
    assert.notEqual(view.question.id, id);
    assert.equal(questions.get(view.question.id).topicId, topicId);
    view = await apply(server, await apply(server, view, 'skip', { exerciseId: view.question.id }), 'advance');
    assert.equal(view.step, 'complete');
    assert.deepEqual(view.result.attempts.map(({ status }) => status), ['correct', 'skipped']);
  }
});
