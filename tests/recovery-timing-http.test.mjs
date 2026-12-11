import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { progressFilename } from '../lib/profile.mjs';
import { recoveryTextFiles } from '../lib/recovery-editions.mjs';
import { launch } from '../scripts/qa-server.mjs';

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
  const { profileId, version, skillId, revision } = view;
  return { profileId, version, skillId, revision, requestId: randomUUID(), action, ...changes };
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
    const baseCount = initial.topics.flatMap(topic => topic.skills).filter(skill => skill.practice?.mode === 'text')
      .reduce((count, skill) => count + Math.min(skill.freshProbes, 2), 0);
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
      exerciseId: audio.question.id, answer: audio.question.options[0], activeAnswerMs: 2000,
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
    assert.deepEqual((await call(server, recoveryPath, { ...answers[0], activeAnswerMs: 60_000 })).feedback, firstReceipt);
    assert.equal((await call(server, recoveryPath, { ...withoutTiming, activeAnswerMs: 7000 })).feedback.status, 'incorrect');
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
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
