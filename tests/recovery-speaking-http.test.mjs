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
import { openProgress } from '../lib/progress.mjs';
import { loadRecoveryEditions } from '../lib/recovery-editions.mjs';
import { applyRecoveryAction } from '../lib/recovery-flow.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');

async function api(server, path, body, status = 200) {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.status, status);
  return response.json();
}

test('Устный ответ требует подтверждения, а пропуск из-за распознавания сохраняет пробу для новой проверки', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-recovery-speaking-'));
  let server;
  try {
    server = await launch(root, directory);
    const topicId = 'n5-presence-and-location';
    const speaking = 'recovery?skill=speaking&level=N5&topic=' + topicId;
    const intro = await api(server, speaking);
    assert.deepEqual(intro.coveredLevels, ['N5', 'N4', 'N3', 'N2', 'N1']);
    assert.equal(intro.voice.transcription, false);
    const workload = await api(server, 'n5-workload?timeZone=UTC');
    assert.deepEqual(workload.workload.speakingChecks, { count: 0, samples: 0, days: 0, estimate: null });
    assert.equal(workload.workload.unavailableSpeakingChecks, 34);
    assert.equal(workload.topics.find(topic => topic.id === topicId).skills.find(skill => skill.id === 'speaking').checkAvailable, false);
    const envelope = { profileId: intro.profileId, version: intro.version, skillId: 'speaking', attemptContext: intro.attemptContext };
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
      requestId: randomUUID(), exerciseId: blockView.block.exercise.id, ...practiceBinding(blockView) };
    await api(server, 'recovery-practice', { ...practice, answer: '京都出身です' }, 400);
    await api(server, 'recovery-practice', { ...practice, ticket: randomUUID() }, 409);
    assert.deepEqual(await api(server, speaking), activeBefore);
    assert.deepEqual(await api(server, 'progress/export'), before);

    const reject = { ...pending, action: 'skip', skipReason: 'recognition' };
    await api(server, 'recovery', { ...reject, skipReason: 'other' }, 400);
    await api(server, 'recovery', { ...reject, ticket: randomUUID() }, 400);
    const skipped = await api(server, 'recovery', reject);
    assert.equal(skipped.feedback.status, 'skipped');
    assert.equal(skipped.feedback.skipReason, 'recognition');
    assert.equal(Object.hasOwn(skipped.feedback, 'expected'), false);
    assert.deepEqual(await api(server, 'recovery', reject), skipped);
    await api(server, 'recovery', { ...pending, action: 'skip' }, 409);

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
    assert.equal(active.result.checkedBands[0].recognition, 1);
    assert.equal(active.result.attempts[0].skipReason, 'recognition');
    assert.equal(active.result.attempts[1].skipReason, undefined);
    const history = await api(server, 'progress/export');
    assert.ok(history.recovery.events.every(event => event.speechDurationMs === undefined));
    assert.equal(history.recovery.sessions[0].attempts[0].skipReason, 'recognition');
    await server.stop();
    server = await launch(root, directory);
    const resumed = await api(server, speaking);
    assert.deepEqual(resumed.history, active.history);
    const retry = await api(server, 'recovery', { ...envelope, revision: resumed.revision, attemptContext: resumed.attemptContext,
      requestId: randomUUID(), level: 'N5', topicId, action: 'start' });
    assert.equal(retry.question.id, exerciseId);
    assert.equal(retry.question.practice, false);
  } finally {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Длительность реплик N5 отделена от других замеров и восстанавливается из резерва', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-speaking-pace-'));
  const profile = join(directory, 'profile');
  const dbPath = join(profile, progressFilename);
  const knowledge = join(root, 'knowledge');
  const course = loadCourse(join(root, 'public', 'course.json'));
  const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
  const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
  const { current, practice } = loadRecoveryEditions(knowledge, coverage, registry);
  const topics = coverage.levels.find(level => level.id === 'N5').topics.filter(topic => topic.skills.some(skill => skill.id === 'speaking'));
  assert.equal(topics.length, 17);
  assert.ok(topics.every(topic => practice.byTopicSkill.has(recoveryPracticeKey(topic.id, 'speaking'))));
  const questions = [...current.questions.values()].filter(question => question.level === 'N5' && question.spoken);
  assert.equal(questions.length, 72);
  assert.deepEqual(questions.filter(question => question.independentOnly).map(({ id }) => id),
    ['01', '02', '03', '04'].map(position => 'speak-minna-13-late-' + position));
  const voice = { NIHONGO_VOICE_FFMPEG: process.execPath, NIHONGO_VOICE_WHISPER: process.execPath, NIHONGO_VOICE_MODEL: process.execPath };
  const planPath = 'n5-workload?timeZone=UTC';
  let server;
  try {
    server = await launch(root, profile, '0', undefined, voice);
    const opening = await api(server, planPath);
    const wishes = opening.topics.find(topic => topic.id === 'n5-wishes-and-purpose');
    assert.equal(wishes.skills.find(skill => skill.id === 'speaking').freshProbes, 4);
    assert.deepEqual(opening.workload.speakingChecks, { count: 34, samples: 0, days: 0, estimate: null });
    assert.equal(opening.workload.unavailableSpeakingChecks, 0);
    await server.stop();
    server = null;
    {
      using database = new DatabaseSync(dbPath);
      database.exec('DROP TABLE recovery_speech_times; DROP TABLE recovery_practice_speech_times; PRAGMA user_version = 36');
    }
    const progress = openProgress(dbPath, course);
    try {
      const { record, getLatest } = progress.recoveryProgress;
      const now = Date.now();
      const day = offset => new Date(now - offset * 86_400_000);
      function transition(input, date, { correct, speechDurationMs } = {}) {
        const request = { ...input, skillId: 'speaking' };
        const expectedRevision = getLatest('speaking')?.state.revision ?? 0;
        const saved = record('speaking', current.version, {
          requestId: randomUUID(), expectedRevision, signature: JSON.stringify(request),
        }, (state, at) => {
          const result = applyRecoveryAction(current, state, request, at, undefined, correct);
          return result && { ...result, speechDurationMs };
        }, date);
        assert.ok(saved);
        return saved.state;
      }

      for (const [index, topic] of topics.slice(0, 3).entries()) {
        const date = day(index + 1);
        let state = transition({ action: 'start', topicId: topic.id, level: 'N5' }, date);
        for (let position = 0; position < 2; position++) {
          const exercise = current.questions.get(state.exerciseId);
          assert.equal(exercise.topicId, topic.id);
          assert.ok(!state.practice);
          const skip = index === 2 && position === 1;
          state = transition({ action: skip ? 'skip' : 'speak', exerciseId: exercise.id }, date,
            skip ? { speechDurationMs: 99_000 } : { correct: index < 2, speechDurationMs: 1000 * (index * 2 + position + 1) });
          assert.equal(state.feedback.status, skip ? 'skipped' : index < 2 ? 'correct' : 'incorrect');
          state = transition({ action: 'advance' }, date);
        }
        assert.equal(state.step, 'complete');
      }
      const upperTopic = coverage.levels.find(level => level.id === 'N4').topics.find(topic => topic.skills.some(skill => skill.id === 'speaking'));
      const upper = transition({ action: 'start', topicId: upperTopic.id, level: 'N4' }, day(4));
      transition({ action: 'speak', exerciseId: upper.exerciseId }, day(4), { correct: true, speechDurationMs: 21_000 });
      for (const [index, topic] of topics.slice(4, 9).entries()) {
        const block = practice.byTopicSkill.get(recoveryPracticeKey(topic.id, 'speaking'));
        const attempt = {
          requestId: randomUUID(), blockId: block.id, contentVersion: block.version, answer: 'voice:' + randomUUID(),
          status: 'correct', speechDurationMs: (index + 1) * 2000,
        };
        const date = day(1 + Math.floor(index / 2));
        const response = progress.recoveryPracticeProgress.record(attempt, date);
        assert.ok(response);
        assert.deepEqual(progress.recoveryPracticeProgress.record({ ...attempt, speechDurationMs: 90_000 }), response);
      }
      progress.setStudyMinutes(30);
    } finally {
      progress.close();
    }

    await backupProfile(profile, join(directory, 'snapshot'));
    const restored = join(directory, 'restored');
    await restoreProfile(join(directory, 'snapshot'), restored);
    server = await launch(root, restored, '0', undefined, voice);
    const plan = await api(server, planPath);
    const remaining = opening.workload.speakingChecks.count - 6;
    assert.deepEqual(plan.workload.speakingChecks, {
      count: remaining, samples: 5, days: 3,
      estimate: { medianMs: 3000 * remaining, lowerMs: 2000 * remaining, upperMs: 4000 * remaining },
    });
    assert.deepEqual(plan.workload.speakingPractice, {
      count: 1, samples: 5, days: 3, estimate: { medianMs: 6000, lowerMs: 4000, upperMs: 8000 },
    });
    for (const kind of ['checks', 'text', 'audioChecks', 'audioPractice']) assert.equal(plan.workload[kind].samples, 0);
    assert.equal((await api(server, 'study-plan')).minutes, 30);
    const activity = await api(server, 'study-activity?timeZone=UTC');
    assert.equal(activity.days.reduce((sum, day) => sum + (day.speakingTime?.speechMs ?? 0), 0), 66_000);
    assert.ok(activity.days.every(day => day.answerTime === undefined && day.listeningTime === undefined));
    const pace = new Map(activity.pace.periods[30].map(row => [row.kind, row]));
    assert.equal(pace.get('speakingCheck').samples, 6);
    assert.equal(pace.get('speakingPractice').samples, 5);
    const exported = await api(server, 'progress/export');
    assert.deepEqual(exported.recovery.events.map(event => event.speechDurationMs).filter(Boolean),
      [1000, 2000, 3000, 4000, 5000, 21_000]);
    assert.deepEqual(exported.recoveryPractice.attempts.map(attempt => attempt.speechDurationMs), [2000, 4000, 6000, 8000, 10_000]);
    assert.ok(!JSON.stringify(exported).includes('voice:'));
  } finally {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
