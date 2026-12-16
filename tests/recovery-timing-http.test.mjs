import { planChange } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { recoveryTextFiles, recoveryVoiceFiles } from '../lib/recovery-editions.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const timeZone = '?timeZone=Asia%2FKrasnoyarsk';
const recoveryPath = 'recovery';
const skillPath = skillId => recoveryPath + '?' + new URLSearchParams({ skill: skillId });

async function call(server, path, body, status = 200) {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return data;
}

function command(view, action, changes) {
  const { profileId, version, skillId, revision, attemptContext } = view;
  return { profileId, version, skillId, revision, attemptContext, requestId: randomUUID(), action, ...changes };
}

function startCommand(view, changes) {
  return command(view, 'start', { version: view.startVersion, revision: view.startRevision, level: 'N5', ...changes });
}

test('Свежие текстовые пробы измеряются один раз, темп N5 строится по актуальным ответам N5', async () => {
  const catalogs = await Promise.all(recoveryTextFiles.map(async filename => {
    const raw = await readFile(join(root, 'knowledge', filename), 'utf8');
    return JSON.parse(raw.replace(/^\uFEFF/u, '')).questions;
  }));
  const questions = new Map(catalogs.flat().map(question => [question.id, question]));
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-recovery-timing-http-'));
  let server;
  try {
    server = await launch(root, profile);
    const initial = await call(server, 'n5-workload' + timeZone);
    const textSkills = initial.topics.flatMap(topic => topic.skills).filter(skill => skill.practice?.mode === 'text');
    assert.deepEqual(textSkills.filter(skill => skill.forms).map(skill => skill.forms), [{ correct: 0, total: 16 }]);
    // Three distinct forms appear in the first three probes of lesson 13.
    // The fourth repeats a form and the six reserved questions are still locked.
    const wishes = initial.topics.find(topic => topic.id === 'n5-wishes-and-purpose')
      .skills.find(skill => skill.id === 'grammar');
    assert.equal(wishes.freshProbes, 4);
    const baseCount = textSkills.reduce((count, skill) =>
      count + Math.min(skill.freshProbes, skill === wishes ? 3 : skill.forms?.total ?? 2), 0);
    assert.ok(baseCount > 5);
    assert.deepEqual(initial.workload.checks, { count: baseCount, samples: 0, days: 0, estimate: null });
    const answers = [];
    let firstReceipt;
    let withoutTiming;

    for (const [topicIndex, topicId] of ['introductions', 'cafe-order', 'meeting-plans'].entries()) {
      const path = recoveryPath + '?' + new URLSearchParams({ skill: 'grammar', level: 'N5', topic: topicId });
      const intro = await call(server, path);
      const start = startCommand(intro, { topicId });
      if (topicIndex === 0) await call(server, recoveryPath, { ...start, activeAnswerMs: 2000 }, 400);
      let view = await call(server, recoveryPath, start);
      for (let position = 0; position < 2; position++) {
        assert.equal(view.question.practice, false);
        assert.equal(view.question.level, 'N5');
        assert.equal(view.question.topicId, topicId);
        const exercise = questions.get(view.question.id);
        assert.ok(exercise);
        assert.ok(!answers.some(item => item.exerciseId === exercise.id));
        const isFirst = topicIndex === 0 && position === 0;
        const isLast = topicIndex === 2 && position === 1;
        const correct = !isFirst && !isLast;
        const wrong = exercise.options?.find(option => !exercise.answers.includes(option)) ?? 'れんしゅうちゅう';
        const send = command(view, 'answer', { exerciseId: exercise.id, answer: correct ? exercise.answers[0] : wrong });
        if (isFirst) {
          const beforeInvalid = await call(server, 'progress/export');
          await call(server, recoveryPath, command(view, 'skip', { exerciseId: exercise.id, activeAnswerMs: 2000 }), 400);
          for (const invalid of [null, 0, -1, 2000.5, '2000', 900_001]) {
            await call(server, recoveryPath, { ...send, activeAnswerMs: invalid }, 400);
          }
          await call(server, recoveryPath, { ...send, activeAnswerMs: 2000, playbackMs: 5000 }, 400);
          assert.deepEqual(await call(server, 'progress/export'), beforeInvalid);
        }
        const activeAnswerMs = 1000 * (answers.length + 1);
        const measured = !isLast;
        view = await call(server, recoveryPath, measured ? { ...send, activeAnswerMs } : send);
        assert.equal(view.feedback.status, correct ? 'correct' : 'incorrect');
        if (measured) answers.push({ ...send, activeAnswerMs });
        else withoutTiming = send;
        if (isFirst) {
          firstReceipt = view.feedback;
          assert.deepEqual(await call(server, recoveryPath, { ...send, activeAnswerMs: 40_000 }), view);
        }
        view = await call(server, recoveryPath, command(view, 'advance'));
      }
      assert.equal(view.step, 'complete');
    }

    const unrelated = await call(server, recoveryPath, startCommand(await call(server, skillPath('reading')), { level: 'N4' }));
    assert.equal(unrelated.question.level, 'N4');
    const unrelatedQuestion = questions.get(unrelated.question.id);
    const foreign = command(unrelated, 'answer', {
      exerciseId: unrelatedQuestion.id, answer: unrelatedQuestion.answers[0], activeAnswerMs: 50_000,
    });
    await call(server, recoveryPath, foreign);

    const audio = await call(server, recoveryPath, startCommand(await call(server, skillPath('listening'))));
    const voice = await call(server, recoveryPath, startCommand(await call(server, skillPath('speaking'))));
    assert.ok(audio.question.audio);
    assert.equal(voice.question.spoken, true);
    const mediaExport = await call(server, 'progress/export');
    await call(server, recoveryPath, command(audio, 'answer', {
      exerciseId: audio.question.id, answer: audio.question.options[0], activeAnswerMs: 900_001,
    }), 400);
    await call(server, recoveryPath, command(voice, 'speak', {
      exerciseId: voice.question.id, ticket: randomUUID(), activeAnswerMs: 2000,
    }), 400);
    assert.deepEqual(await call(server, 'progress/export'), mediaExport);

    const practice = await call(server, recoveryPath, startCommand(await call(server, skillPath('vocabulary'))));
    assert.equal(practice.question.practice, false);
    await server.stop();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const moveAnswer = database.prepare('UPDATE recovery_events SET created_at = ? WHERE request_id = ?');
      const fixtureTime = Date.now();
      [...answers, foreign].forEach(({ requestId }, index) => {
        const daysAgo = index === 5 ? 4 : 1 + Math.floor(index / 2);
        const date = new Date(fixtureTime - daysAgo * 86_400_000).toISOString();
        assert.equal(moveAnswer.run(date, requestId).changes, 1);
      });
      const timed = database.prepare('SELECT active_ms FROM recovery_answer_times ORDER BY active_ms').all();
      assert.deepEqual(timed.map(row => row.active_ms), [1000, 2000, 3000, 4000, 5000, 50_000]);
      // Simulate reopening an exposed question in practice mode in the temporary profile.
      assert.equal(database.prepare(`
        UPDATE recovery_events SET state_json = json_set(state_json, '$.practice', json('true'))
        WHERE skill_id = ? AND content_version = ? AND revision = ?
      `).run(practice.skillId, practice.version, practice.revision).changes, 1);
      database.exec(`
        ALTER TABLE recovery_answer_times DROP COLUMN playback_ms;
        ALTER TABLE recovery_practice_answer_times DROP COLUMN playback_ms;
        ALTER TABLE recovery_answer_times DROP COLUMN answer_mode;
        ALTER TABLE recovery_practice_answer_times DROP COLUMN answer_mode;
        PRAGMA user_version = 34;
      `);
    }
    server = await launch(root, profile);
    const reopened = await call(server, skillPath('vocabulary'));
    assert.equal(reopened.question.practice, true);
    const practiced = command(reopened, 'answer', {
      exerciseId: reopened.question.id, answer: questions.get(reopened.question.id).answers[0],
    });
    await call(server, recoveryPath, { ...practiced, activeAnswerMs: 2000 }, 400);
    assert.equal((await call(server, recoveryPath, practiced)).feedback.practice, true);
    const beforeReplay = await call(server, 'progress/export');
    for (const [input, elapsed] of [[answers[0], 60_000], [withoutTiming, 7000]]) {
      const { attemptContext } = await call(server, skillPath(input.skillId));
      const { feedback } = await call(server, recoveryPath, { ...input, attemptContext, activeAnswerMs: elapsed });
      if (input === answers[0]) assert.deepEqual(feedback, firstReceipt);
      else assert.equal(feedback.status, 'incorrect');
    }
    assert.deepEqual(await call(server, 'progress/export'), beforeReplay);
    assert.deepEqual(beforeReplay.recovery.events.map(event => event.activeAnswerMs).filter(value => value !== undefined),
      [1000, 2000, 3000, 4000, 5000, 50_000]);

    const activity = await call(server, 'study-activity' + timeZone);
    const pace = activity.pace.periods[30].find(item => item.kind === 'recoveryCheck');
    assert.equal(pace.samples, 6);
    assert.equal(pace.days, 4);
    const timedDays = activity.days.filter(day => day.answerTime);
    assert.equal(timedDays.length, 4);
    assert.equal(timedDays.reduce((sum, day) => sum + day.answerTime.activeMs, 0), 65_000);
    assert.ok(activity.days.every(day => day.listeningTime === undefined));
    const n5 = await call(server, 'n5-workload' + timeZone);
    for (const [topicId, status] of [['introductions', 'check'], ['cafe-order', 'confirmed'], ['meeting-plans', 'practice']]) {
      assert.equal(n5.topics.find(topic => topic.id === topicId).skills.find(skill => skill.id === 'grammar').status, status);
    }
    const count = baseCount - 5;
    assert.deepEqual(n5.workload.checks, {
      count, samples: 5, days: 3, estimate: { medianMs: 3000 * count, lowerMs: 2000 * count, upperMs: 4000 * count },
    });
    assert.equal(n5.workload.text.samples, 0);
    assert.equal(n5.workload.cards.samples, 0);
    const n4 = await call(server, 'n5-workload' + timeZone + '&level=N4');
    assert.equal(n4.workload.checks.samples, 1);
    assert.equal(n4.workload.checks.days, 1);
    assert.equal(n4.workload.checks.estimate, null);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Ответы после прослушивания измеряются раздельно и восстанавливаются вместе с планом N5', async () => {
  const catalogs = await Promise.all(recoveryVoiceFiles.filter(file => file.includes('listening'))
    .map(async file => JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'))));
  const questions = new Map(catalogs.flatMap(({ questions }) => questions.map(question => [question.id, question])));
  const practiceById = new Map(catalogs.flatMap(({ blocks = [] }) => blocks.map(block => [block.id, block])));
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-listening-timing-http-'));
  const profile = join(directory, 'profile');
  let server;
  try {
    server = await launch(root, profile);
    const initial = await call(server, 'n5-workload' + timeZone);
    const topics = initial.topics.filter(topic => topic.skills.some(skill => skill.id === 'listening' && skill.practice?.mode === 'audio'));
    assert.ok(topics.length >= 9);
    assert.deepEqual(initial.workload.audioChecks, { count: topics.length * 2, samples: 0, days: 0, estimate: null });
    const timedChecks = [];
    for (const [index, topic] of topics.slice(0, 3).entries()) {
      const path = recoveryPath + '?' + new URLSearchParams({ skill: 'listening', level: 'N5', topic: topic.id });
      let view = await call(server, recoveryPath, startCommand(await call(server, path), { topicId: topic.id }));
      for (let position = 0; position < 2; position++) {
        const exercise = questions.get(view.question.id);
        assert.equal(view.question.level, 'N5');
        assert.equal(view.question.practice, false);
        assert.equal(view.question.topicId, topic.id);
        if (index === 2 && position === 1) {
          const skip = command(view, 'skip', { exerciseId: exercise.id });
          await call(server, recoveryPath, { ...skip, activeAnswerMs: 1000 }, 400);
          view = await call(server, recoveryPath, skip);
          assert.equal(view.feedback.status, 'skipped');
        } else {
          const correct = index < 2;
          const answer = correct ? exercise.answers[0] : exercise.options.find(option => !exercise.answers.includes(option));
          const sample = timedChecks.length + 1;
          const submit = command(view, 'answer', {
            exerciseId: exercise.id, answer, activeAnswerMs: 1000 * sample, playbackMs: 6000 * sample,
          });
          if (!timedChecks.length) {
            for (const activeAnswerMs of [0, undefined]) await call(server, recoveryPath, { ...submit, activeAnswerMs }, 400);
            for (const playbackMs of [null, 0, '6000', 900_001]) await call(server, recoveryPath, { ...submit, playbackMs }, 400);
          }
          view = await call(server, recoveryPath, submit);
          assert.equal(view.feedback.status, correct ? 'correct' : 'incorrect');
          assert.deepEqual(await call(server, recoveryPath, { ...submit, activeAnswerMs: 39_000, playbackMs: 59_000 }), view);
          timedChecks.push(submit);
        }
        view = await call(server, recoveryPath, command(view, 'advance'));
      }
      assert.equal(view.step, 'complete');
    }

    const coverage = await call(server, 'coverage');
    const higherTopicId = coverage.levels.find(level => level.id === 'N4').topics
      .find(topic => topic.skills.some(skill => skill.id === 'listening')).id;
    const higherPath = recoveryPath + '?' + new URLSearchParams({ skill: 'listening', level: 'N4', topic: higherTopicId });
    let higher = await call(server, recoveryPath, startCommand(await call(server, higherPath), { level: 'N4', topicId: higherTopicId }));
    assert.equal(higher.question.level, 'N4');
    const higherAnswer = command(higher, 'answer', {
      exerciseId: higher.question.id, answer: questions.get(higher.question.id).answers[0], activeAnswerMs: 29_000,
    });
    higher = await call(server, recoveryPath, command(await call(server, recoveryPath, higherAnswer), 'advance'));
    assert.equal(higher.question.level, 'N4');
    const higherPaired = command(higher, 'answer', {
      exerciseId: higher.question.id, answer: questions.get(higher.question.id).answers[0], activeAnswerMs: 31_000, playbackMs: 35_000,
    });
    await call(server, recoveryPath, higherPaired);

    const timedPractice = [];
    for (const topic of topics.slice(4, 9)) {
      const blockId = topic.skills.find(skill => skill.id === 'listening').practice.id;
      const practice = await call(server, 'recovery-practice?' + new URLSearchParams({ block: blockId }));
      const { profileId, block } = practice;
      assert.equal(block.skillId, 'listening');
      const sample = timedPractice.length + 1;
      const send = {
        profileId, blockId, version: block.version, exerciseId: block.exercise.id, requestId: randomUUID(),
        answer: practiceById.get(blockId).exercise.answers[0], activeAnswerMs: 2000 * sample, playbackMs: 4000 * sample,
        ...practiceBinding(practice),
      };
      if (!timedPractice.length) {
        await call(server, 'recovery-practice', { ...send, activeAnswerMs: undefined }, 400);
        await call(server, 'recovery-practice', { ...send, playbackMs: false }, 400);
      }
      const checked = await call(server, 'recovery-practice', send);
      assert.equal(checked.feedback.status, 'correct');
      assert.deepEqual(await call(server, 'recovery-practice', { ...send, activeAnswerMs: 69_000, playbackMs: 95_000 }), checked);
      timedPractice.push(send);
    }
    const manual = await fetch(server.url + '/api/study-plan', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(await planChange(server, 30)),
    });
    assert.equal(manual.status, 200);

    await server.stop();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      for (const [table, items] of [['recovery_events', timedChecks], ['recovery_practice_attempts', timedPractice]]) {
        const move = database.prepare(`UPDATE ${table} SET created_at = ? WHERE request_id = ?`);
        const now = Date.now();
        items.forEach(({ requestId }, index) => {
          const at = new Date(now - (1 + Math.floor(index / 2)) * 86_400_000).toISOString();
          assert.equal(move.run(at, requestId).changes, 1);
        });
      }
    }
    const snapshot = join(directory, 'snapshot');
    const restoredProfile = join(directory, 'restored');
    await backupProfile(profile, snapshot);
    await restoreProfile(snapshot, restoredProfile);
    server = await launch(root, restoredProfile);
    const exported = await call(server, 'progress/export');
    const measured = items => items.filter(item => item.activeAnswerMs !== undefined);
    assert.deepEqual(measured(exported.recovery.events).map(item => [item.answerTimeMode, item.activeAnswerMs, item.playbackMs]),
      [...timedChecks, higherAnswer, higherPaired].map(item => ['listening', item.activeAnswerMs, item.playbackMs]));
    assert.deepEqual(measured(exported.recoveryPractice.attempts).map(item => [item.answerTimeMode, item.activeAnswerMs, item.playbackMs]),
      timedPractice.map(item => ['listening', item.activeAnswerMs, item.playbackMs]));
    assert.equal(exported.preferences.studyMinutes, 30);
    const activity = await call(server, 'study-activity' + timeZone);
    assert.ok(activity.days.every(day => day.answerTime === undefined));
    const totals = { attempts: 0, activeMs: 0, playedAttempts: 0, playbackMs: 0 };
    for (const { listeningTime } of activity.days) {
      for (const key of Object.keys(totals)) totals[key] += listeningTime?.[key] ?? 0;
    }
    assert.deepEqual(totals, { attempts: 12, activeMs: 105_000, playedAttempts: 11, playbackMs: 185_000 });
    for (const period of [7, 30]) {
      const rows = new Map(activity.pace.periods[period].map(row => [row.kind, row]));
      assert.equal(rows.get('recoveryCheck').samples, 0);
      assert.equal(rows.get('skillPractice').samples, 0);
      assert.equal(rows.get('listeningCheck').samples, 7);
      assert.equal(rows.get('listeningPractice').samples, 5);
      assert.equal(rows.get('listeningCheckTotal').samples, 6);
      assert.equal(rows.get('listeningPracticeTotal').samples, 5);
    }
    const plan = await call(server, 'n5-workload' + timeZone);
    const remaining = initial.workload.audioChecks.count - 6;
    assert.deepEqual(plan.workload.audioChecks, {
      count: remaining, samples: 5, days: 3,
      estimate: { medianMs: 3000 * remaining, lowerMs: 2000 * remaining, upperMs: 4000 * remaining },
    });
    assert.deepEqual(plan.workload.audioPractice, {
      count: 1, samples: 5, days: 3, estimate: { medianMs: 6000, lowerMs: 4000, upperMs: 8000 },
    });
    assert.deepEqual(plan.workload.audioChecksTotal, {
      count: remaining, samples: 5, days: 3,
      estimate: { medianMs: 21_000 * remaining, lowerMs: 14_000 * remaining, upperMs: 28_000 * remaining },
    });
    assert.deepEqual(plan.workload.audioPracticeTotal, {
      count: 1, samples: 5, days: 3, estimate: { medianMs: 18_000, lowerMs: 12_000, upperMs: 24_000 },
    });
    assert.equal(plan.workload.audio, 1);
    assert.equal(plan.workload.checks.samples, 0);
    assert.equal(plan.workload.text.samples, 0);
  } finally {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
