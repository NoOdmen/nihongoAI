import { planChange } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { progressFilename } from '../lib/profile.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

const root = resolve(import.meta.dirname, '..');
const hour = 3600_000;
const meetingId = 'meeting-plans';
const introId = 'introductions';
const cafeId = 'cafe-order';
const workloadPath = 'n5-workload?timeZone=Asia%2FKrasnoyarsk';
const routePath = part => 'lesson-route?' + new URLSearchParams({ lesson: meetingId, part });
const zeroEstimate = count => ({ count, samples: 0, days: 0, estimate: null });

async function call(server, path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(server.url + '/api/' + path, {
    method, ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  });
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return data;
}

function command(view, action, changes) {
  const { profileId, lessonId, version, part, step, revision, attemptContext } = view;
  return { profileId, lessonId, version, part, step, revision, attemptContext, requestId: randomUUID(), action, ...changes };
}

function assertLesson(report, id, mode, status, remainingAnswers) {
  const row = report.topics.find(topic => topic.id === id).lesson;
  assert.deepEqual(row, { id, title: row.title, mode, status, remainingAnswers });
  assert.ok(row.title.trim());
}

async function assertTransfer(server, report, lessonId, id, mode, status) {
  const row = report.topics.find(topic => topic.id === lessonId).transfer;
  const { schedule } = await call(server, 'transfers');
  const scheduled = schedule.find(item => item.lessonId === lessonId);
  assert.equal(scheduled.exerciseId, id);
  assert.equal(scheduled.status, status);
  assert.deepEqual(row, { id, title: scheduled.title, mode, status, dueAt: scheduled.dueAt });
  return row;
}

test('Сводка N5 учитывает этапы уроков и ровно одну отложенную проверку для каждого урока', async () => {
  const course = JSON.parse(await readFile(join(root, 'public', 'course.json'), 'utf8'));
  const { routes } = JSON.parse(await readFile(join(root, 'knowledge', 'lesson-routes.json'), 'utf8'));
  const route = routes.find(item => item.lessonId === meetingId);
  const routeChecks = [route.words, route.kanji, route.grammar].flatMap(item => item.checks);
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-n5-lesson-workload-'));
  let server;
  const report = () => call(server, workloadPath);
  const act = (view, action, fields) => call(server, 'lesson-route', command(view, action, fields));
  try {
    server = await launch(root, profile);
    const empty = await report();
    assertLesson(empty, introId, 'ordinary', 'new', 3);
    assertLesson(empty, cafeId, 'ordinary', 'new', 3);
    assertLesson(empty, meetingId, 'guided', 'new', 8);
    await assertTransfer(server, empty, meetingId, 'transfer-meeting-exhibition', 'ordinary', 'locked');
    assert.deepEqual(empty.workload.lessons, {
      ordinary: zeroEstimate(6), guided: zeroEstimate(8), delayed: zeroEstimate(0), legacyDelayed: 0, topicDelayed: 0,
      topicDelayedTime: zeroEstimate(0),
    });
    const before = await call(server, 'progress/export');
    assert.deepEqual(await report(), empty);
    assert.deepEqual(await call(server, 'progress/export'), before);
    await call(server, 'study-plan', await planChange(server, 20), 'PUT');

    const answerClassic = async (exerciseId, answer) => call(server, 'attempts', await bindAttempt(server.url, {
      requestId: randomUUID(), mode: 'lesson', exerciseId, answer,
    }));
    assert.equal((await answerClassic('introductions-topic', 'を')).result.correct, false);
    assertLesson(await report(), introId, 'ordinary', 'started', 3);
    assert.equal((await answerClassic('introductions-topic', 'は')).result.correct, true);
    assertLesson(await report(), introId, 'ordinary', 'started', 2);
    for (const lesson of course.lessons.filter(item => [meetingId, cafeId].includes(item.id))) {
      for (const exercise of lesson.exercises) {
        assert.equal((await answerClassic(exercise.id, exercise.answers[0])).result.correct, true);
      }
    }

    const classic = await report();
    assertLesson(classic, cafeId, 'ordinary', 'complete', 0);
    assertLesson(classic, meetingId, 'ordinary', 'complete', 0);
    await assertTransfer(server, classic, meetingId, 'transfer-meeting-exhibition', 'ordinary', 'waiting');
    await assertTransfer(server, classic, cafeId, 'transfer-cafe-soup', 'ordinary', 'waiting');
    assert.deepEqual(classic.workload.lessons, {
      ordinary: zeroEstimate(2), guided: zeroEstimate(0), delayed: zeroEstimate(0), legacyDelayed: 2, topicDelayed: 0,
      topicDelayedTime: zeroEstimate(0),
    });

    await server.stop();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const age = database.prepare("UPDATE attempts SET created_at = ? WHERE mode = 'lesson' AND scope_id = ? AND correct = 1");
      assert.equal(age.run(new Date(Date.now() - 80 * hour).toISOString(), cafeId).changes, 3);
    }
    server = await launch(root, profile);
    const dueClassic = await report();
    await assertTransfer(server, dueClassic, cafeId, 'transfer-cafe-soup', 'ordinary', 'due');
    assert.equal(dueClassic.workload.lessons.legacyDelayed, 2);
    const transfers = await call(server, 'transfers');
    const cafeAnswer = await call(server, 'transfers', {
      profileId: transfers.profileId, attemptRevision: transfers.attemptRevisions['transfer-cafe-soup'], attemptContext: transfers.attemptContext, version: transfers.version, requestId: randomUUID(), exerciseId: 'transfer-cafe-soup', answer: 'をください',
    });
    assert.equal(cafeAnswer.result.correct, true);
    assert.equal((await report()).workload.lessons.legacyDelayed, 1);
    await assertTransfer(server, await report(), cafeId, 'transfer-cafe-soup', 'ordinary', 'complete');

    let view = await call(server, routePath('main'));
    assert.equal(view.step, 'intro');
    view = await act(view, 'advance');
    const started = await report();
    assertLesson(started, meetingId, 'guided', 'started', 8);
    await assertTransfer(server, started, meetingId, 'transfer-meeting-exhibition', 'ordinary', 'waiting');
    const timedRequests = [];
    for (const [index, exercise] of routeChecks.entries()) {
      if (!view.content?.question) view = await act(view, 'advance');
      assert.equal(view.content.question.id, exercise.id);
      const wrong = exercise.options?.find(option => !exercise.answers.includes(option));
      const send = command(view, 'answer', {
        answer: index === 0 ? wrong : exercise.answers[0],
        ...(index < 5 ? { activeAnswerMs: 1000 * (index + 1) } : {}),
      });
      view = await call(server, 'lesson-route', send);
      assert.equal(view.feedback.status, index === 0 ? 'incorrect' : 'correct');
      if (index < 5) timedRequests.push(send.requestId);
      const remainingAnswers = routeChecks.length - index;
      assertLesson(await report(), meetingId, 'guided', 'started', remainingAnswers);
      view = await act(view, 'advance');
      assertLesson(await report(), meetingId, 'guided', 'started', remainingAnswers);
    }
    assert.equal(view.step, 'reinforcement');
    view = await act(view, 'answer', { answer: route.reinforcement.mistakes[0] });
    assert.equal(view.step, 'reinforcement');
    assert.equal(view.feedback.status, 'incorrect');
    assertLesson(await report(), meetingId, 'guided', 'started', 1);

    await server.stop();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const age = database.prepare('UPDATE lesson_route_events SET created_at = ? WHERE request_id = ?');
      const fixtureTime = Date.now();
      const daysAgo = days => new Date(fixtureTime - days * 24 * hour).toISOString();
      timedRequests.forEach((requestId, index) => {
        assert.equal(age.run(daysAgo(1 + Math.floor(index / 2)), requestId).changes, 1);
      });
      const retiredId = randomUUID();
      assert.equal(database.prepare(`
        INSERT INTO lesson_route_events
          (request_id, lesson_id, content_version, revision, signature_sha256, part, state_json, feedback_json, review_answer, created_at)
        SELECT ?, lesson_id, ?, revision, signature_sha256, part, state_json, feedback_json, review_answer, ?
        FROM lesson_route_events WHERE request_id = ?
      `).run(retiredId, 'retired-meeting-route-v1', daysAgo(4), timedRequests[0]).changes, 1);
      assert.equal(database.prepare('INSERT INTO lesson_route_answer_times (request_id, active_ms) VALUES (?, ?)')
        .run(retiredId, 50_000).changes, 1);
    }
    server = await launch(root, profile);
    const measured = await report();
    assert.deepEqual(measured.workload.lessons.guided, {
      count: 1, samples: 5, days: 3, estimate: { medianMs: 3000, lowerMs: 2000, upperMs: 4000 },
    });
    const activity = await call(server, 'study-activity?timeZone=Asia%2FKrasnoyarsk');
    assert.equal(activity.pace.periods[30].find(item => item.kind === 'guided').samples, 6);
    view = await call(server, routePath('main'));
    view = await act(view, 'answer', { answer: route.reinforcement.answers[0] });
    assert.equal(view.step, 'complete');
    const waiting = await report();
    assertLesson(waiting, meetingId, 'guided', 'complete', 0);
    const waitingRow = await assertTransfer(server, waiting, meetingId, route.delayed.id, 'guided', 'waiting');
    assert.ok(Date.parse(waitingRow.dueAt) > Date.now());
    assert.equal(waiting.workload.lessons.legacyDelayed, 0);
    assert.deepEqual(waiting.workload.lessons.delayed, zeroEstimate(1));

    await server.stop();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const older = new Date(Date.now() - 80 * hour).toISOString();
      assert.equal(database.prepare(`
        UPDATE lesson_route_events SET state_json = json_set(state_json, '$.completedAt', ?)
        WHERE lesson_id = ? AND content_version = ? AND revision = ?
      `).run(older, meetingId, view.version, view.revision).changes, 1);
    }
    server = await launch(root, profile);
    const due = await report();
    const dueRow = await assertTransfer(server, due, meetingId, route.delayed.id, 'guided', 'due');
    assert.ok(Date.parse(dueRow.dueAt) < Date.now());
    assert.deepEqual(due.workload.lessons.delayed, zeroEstimate(1));
    const delayed = await call(server, routePath('delayed'));
    const outcome = await act(delayed, 'answer', { answer: route.delayed.answers[0] });
    assert.equal(outcome.step, 'delayed-complete');
    const done = await report();
    await assertTransfer(server, done, meetingId, route.delayed.id, 'guided', 'complete');
    assert.deepEqual(done.workload.lessons.delayed, zeroEstimate(0));
    assert.equal(done.workload.lessons.legacyDelayed, 0);
    assert.equal((await call(server, 'study-plan')).minutes, 20);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
