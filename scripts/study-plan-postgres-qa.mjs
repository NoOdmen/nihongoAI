import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { loadCourse } from '../lib/course.mjs';
import { openPostgresProgress } from '../lib/postgres-progress.mjs';
import { studyActivityPeriod } from '../lib/study-activity.mjs';
import { createTutor } from '../lib/tutor.mjs';

const image = 'postgres:17-alpine';
const password = randomBytes(24).toString('hex');
const dockerEnv = { ...process.env };
delete dockerEnv.DOCKER_HOST;
const docker = (args, env = dockerEnv) => execFileSync('docker', args, {
  env,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  timeout: 15_000,
}).trim();

const endpoint = docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
if (!endpoint.startsWith('npipe:////./pipe/') && !endpoint.startsWith('unix:///')) {
  throw new Error('Для этой проверки нужен локальный Docker.');
}

const container = docker(['run', '--detach', '--rm', '--pull', 'never',
  '--publish', '127.0.0.1::5432', '--env', 'POSTGRES_PASSWORD', image],
{ ...dockerEnv, POSTGRES_PASSWORD: password });
let first;
let second;
try {
  const mapped = docker(['port', container, '5432/tcp']);
  const match = /^127\.0\.0\.1:(\d+)$/u.exec(mapped);
  assert.ok(match, 'PostgreSQL должен быть привязан к временному loopback-порту.');
  const address = 'postgresql://postgres:' + password + '@127.0.0.1:' + match[1];
  const readiness = new pg.Pool({ connectionString: address + '/postgres', connectionTimeoutMillis: 1000 });
  try {
    const deadline = Date.now() + 15_000;
    for (;;) {
      try {
        await readiness.query('SELECT 1');
        break;
      } catch (error) {
        if (Date.now() >= deadline) throw error;
        await delay(250);
      }
    }
    await readiness.query('CREATE DATABASE study_a');
    await readiness.query('CREATE DATABASE study_b');
  } finally {
    await readiness.end();
  }

  const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
  first = await openPostgresProgress(address + '/study_a', course);
  second = await openPostgresProgress(address + '/study_b', course);
  assert.equal(await first.studyMinutes(), 60);
  const profileId = await first.attemptProfile();
  assert.equal(await first.setStudyMinutes(20, { profileId: await second.attemptProfile(), previousMinutes: 60 }), false);
  assert.equal(await first.setStudyMinutes(20, { profileId, previousMinutes: 60 }), true);
  assert.equal(await first.setStudyMinutes(30, { profileId, previousMinutes: 60 }), false);
  assert.equal(await second.studyMinutes(), 60);
  const exported = await first.exportHistory();
  assert.equal(exported.preferences.studyMinutes, 20);
  const secondBeforeImport = await second.exportHistory();
  assert.notEqual(exported.profile.id, secondBeforeImport.profile.id);
  assert.throws(() => second.importHistory({ ...exported, lessonRoutes: {
    furiganaMode: 'always', routes: [], events: [],
  } }), /четырёхэтапные уроки/u);
  assert.throws(() => second.importHistory({ ...exported, recovery: { sessions: [], events: [] } }), /оценку навыков/u);
  assert.throws(() => second.importHistory({ ...exported, recoveryPractice: { attempts: [] } }), /практику восстановления/u);
  assert.throws(() => second.importHistory({ ...exported, senseiCafe: { attempts: [] } }), /диалог с Sensei/u);
  assert.throws(() => second.importHistory({ ...exported, senseiConversation: { sessions: [], attempts: [] } }),
    /многошаговый разговор с Sensei/u);
  assert.throws(() => second.importHistory({ ...exported, senseiPreferences: { focus: 'conversation', scene: 'meeting', revision: 1 } }),
    /настройки Sensei/u);
  assert.throws(() => second.importHistory({ ...exported, senseiListeningPreferences: { showJapanese: true, revision: 1 } }),
    /настройки аудирования Sensei/u);
  assert.throws(() => second.importHistory({ ...exported, transfers: { attempts: [{ contentVersion: 'sensei-repair-v1' }] } }),
    /проверки разбора ошибок Sensei/u);
  assert.throws(() => second.importHistory({ ...exported, foundations: { attempts: [{}] },
    preferences: { ...exported.preferences, learningEntry: { path: 'beginner' } } }), /каны.*выбор маршрута/u);
  assert.deepEqual(await second.exportHistory(), secondBeforeImport);
  await second.importHistory(exported);
  assert.equal(await second.studyMinutes(), 20);
  assert.deepEqual(await second.exportHistory(), exported);
  await first.close();
  first = undefined;
  first = await openPostgresProgress(address + '/study_a', course);
  assert.equal(await first.studyMinutes(), 20);
  assert.equal(await second.importHistory(exported), 0);
  console.log('PostgreSQL: длительность изолирована между профилями, сохраняется после переподключения и переносится с историей.');

  const exerciseId = course.lessons[0].exercises[0].id;
  const requestId = randomUUID();
  const attempt = { requestId, exerciseId, mode: 'lesson', correct: false, activeAnswerMs: 6_200 };
  assert.equal(await first.record(attempt), true);
  assert.equal(await first.record({ ...attempt, activeAnswerMs: 9_000 }), true);
  assert.equal(await first.record({
    requestId: randomUUID(), exerciseId, mode: 'review', correct: true,
  }), true);
  assert.equal(await first.record({
    requestId: randomUUID(), exerciseId: course.diagnostic[0].id, mode: 'diagnostic', correct: true,
  }), true);
  const period = studyActivityPeriod('UTC');
  const activity = period.summarize(await first.studyActivity(period));
  assert.equal(activity.scope, 'classic');
  assert.equal(activity.profileId, exported.profile.id);
  for (const [kind, expected] of [['practice', 2], ['diagnostic', 1], ['cards', 0]]) {
    assert.equal(activity.days.reduce((total, day) => total + day[kind], 0), expected);
    assert.ok(period.summarize(await second.studyActivity(period)).days.every(day => day[kind] === 0));
  }
  assert.deepEqual(activity.days.flatMap(day => day.answerTime ?? []), [{ attempts: 1, activeMs: 6_200 }]);
  const expectedPace = [
    { kind: 'lesson', samples: 1, days: 1, estimate: null },
    { kind: 'diagnostic', samples: 0, days: 0, estimate: null },
    { kind: 'review', samples: 0, days: 0, estimate: null },
  ];
  assert.deepEqual(activity.pace, { minimumSamples: 5, minimumDays: 3, periods: { 7: expectedPace, 30: expectedPace } });
  const timedHistory = await first.exportHistory();
  assert.equal(timedHistory.attempts[0].activeAnswerMs, 6_200);
  assert.ok(timedHistory.attempts.slice(1).every(row => !Object.hasOwn(row, 'activeAnswerMs')));
  const invalidHistory = {
    ...timedHistory, attempts: [{ ...timedHistory.attempts[0], activeAnswerMs: -1 }, ...timedHistory.attempts.slice(1)],
  };
  assert.throws(() => second.importHistory(invalidHistory), /несовместимая запись попытки/u);
  assert.equal(await second.importHistory(timedHistory), 3);
  assert.deepEqual(await second.exportHistory(), timedHistory);
  assert.deepEqual(period.summarize(await second.studyActivity(period)), activity);
  assert.equal(await second.importHistory(timedHistory), 0);
  assert.deepEqual(period.summarize(await second.studyActivity(period)), activity);
  console.log('PostgreSQL: сводка и выборки темпа за 7 и 30 дней сохраняются при переносе и повторном импорте истории.');

  const retry = { requestId: randomUUID(), exerciseId, mode: 'lesson', correct: true,
    assessment: { entered: '七時', status: 'correct' } };
  const before = (await first.exportHistory()).attempts.length;
  assert.deepEqual(await Promise.all([first.record(retry), first.record(retry)]), [true, true]);
  assert.equal(await first.record({ ...retry, assessment: { ...retry.assessment, entered: '７時' } }), false);
  assert.equal((await first.exportHistory()).attempts.length, before + 1);

  const provider = { type: 'simulated', units: 6, async answer() {
    await delay(50);
    return { text: 'Учебный пример из проверки.', units: 6 };
  } };
  const requests = Array.from({ length: 2 }, () => ({
    requestId: randomUUID(), exerciseId: 'introductions-topic', intent: 'hint',
  }));
  const options = { course, provider, dailyLimit: 6, monthlyLimit: 6, timeoutMs: 2000 };
  const otherConnection = await openPostgresProgress(address + '/study_a', course);
  const results = await (async () => {
    try {
      const ledgers = [first.tutorLedger, otherConnection.tutorLedger];
      return await Promise.all(requests.map((request, index) =>
        createTutor({ ...options, ledger: ledgers[index] })(request)));
    } finally {
      await otherConnection.close();
    }
  })();
  assert.deepEqual(results.map(({ body }) => body.reason).sort(), ['budget', 'provider']);
  await first.close();
  first = undefined;
  first = await openPostgresProgress(address + '/study_a', course);
  const replay = createTutor({ ...options, ledger: first.tutorLedger });
  assert.deepEqual(await Promise.all(requests.map(replay)), results);
  const isolated = createTutor({ ...options, ledger: second.tutorLedger });
  assert.equal((await isolated({ ...requests[0], requestId: randomUUID() })).body.reason, 'provider');
  console.log('PostgreSQL: атомарный резерв преподавателя из двух соединений, изоляция профилей и повтор после переподключения.');
} finally {
  try {
    await Promise.all([first?.close(), second?.close()]);
  } finally {
    docker(['rm', '--force', container]);
  }
}
