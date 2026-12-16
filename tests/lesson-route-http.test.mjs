import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { progressFilename } from '../lib/profile.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';

const root = resolve(import.meta.dirname, '..');
const lessonId = 'meeting-plans';
const hour = 3600000;

async function call(server, path, body, method = 'POST') {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? {} : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

async function ok(server, path, body) {
  const response = await call(server, path, body);
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data;
}

function command(view, action, fields = {}) {
  const { profileId, lessonId, version, part, step, revision, attemptContext } = view;
  return { profileId, lessonId, version, part, step, revision, attemptContext, requestId: randomUUID(), action,
    ...(action === 'preference' ? { stateRevision: view.stateRevision } : {}), ...fields };
}

const lessonPath = part => 'lesson-route?lesson=' + lessonId + '&part=' + part;
const stepAction = (server, view, action, fields) => ok(server, 'lesson-route', command(view, action, fields));
const skill = (profile, id) => profile.levels.find(level => level.id === 'N5').skills.find(item => item.id === id);

test('фуригана в уроке и чтении сравнивает одну ревизию после гонки, смены профиля и восстановления', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-furigana-scope-'));
  const original = join(directory, 'original');
  const other = join(directory, 'other');
  const backup = join(directory, 'backup');
  const restored = join(directory, 'restored');
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  server = await launch(root, original);
  const origin = server.url;
  const port = new URL(origin).port;
  const switchTo = async profile => {
    await server.stop();
    server = undefined;
    server = await launch(root, profile, port);
    assert.equal(server.url, origin);
  };
  const reading = () => ok(server, 'reading/preferences');
  const lesson = () => ok(server, lessonPath('main'));
  const readingForm = ({ profileId, attemptContext, stateRevision }, mode) => ({ profileId, attemptContext, stateRevision, mode });
  const put = body => call(server, 'reading/preferences', body, 'PUT');
  const post = body => call(server, 'lesson-route', body);
  const initial = await reading();
  const intro = await lesson();
  assert.equal(initial.stateRevision, intro.stateRevision);
  assert.equal(initial.attemptContext, intro.attemptContext);
  const oldReading = readingForm(initial, 'always');
  const oldLesson = command(intro, 'preference', { value: 'on-demand' });
  const checkStale = async () => {
    const before = await lesson();
    for (const result of [await put(oldReading), await post(oldLesson)]) {
      assert.equal(result.status, 409);
      assert.equal(result.data.code, 'stale_session');
    }
    assert.deepEqual(await lesson(), before);
  };
  await backupProfile(original, backup);
  assert.equal((await put(oldReading)).status, 200);
  assert.equal((await lesson()).mode, 'always');
  assert.equal((await post(oldLesson)).data.code, 'stale_furigana');
  assert.equal((await lesson()).revision, intro.revision);

  await switchTo(other);
  const foreign = await reading();
  assert.notEqual(foreign.profileId, initial.profileId);
  assert.equal(foreign.mode, initial.mode);
  assert.equal(foreign.stateRevision, initial.stateRevision);
  await checkStale();
  await restoreProfile(backup, restored);
  await switchTo(restored);
  const restoredReading = await reading();
  assert.equal(restoredReading.profileId, initial.profileId);
  assert.notEqual(restoredReading.attemptContext, initial.attemptContext);
  assert.equal(restoredReading.stateRevision, initial.stateRevision);
  assert.equal((await lesson()).revision, intro.revision);
  assert.equal(restoredReading.mode, initial.mode);
  await checkStale();

  const newLesson = command(await lesson(), 'preference', { value: 'on-demand' });
  const selected = await post(newLesson);
  assert.equal(selected.status, 200);
  assert.equal((await reading()).mode, 'on-demand');
  assert.equal((await put(readingForm(restoredReading, 'always'))).data.code, 'stale_furigana');
  assert.deepEqual(await post(newLesson), selected);
  assert.equal((await reading()).stateRevision, selected.data.stateRevision);

  const simultaneous = await reading();
  const simultaneousLesson = await lesson();
  assert.equal(simultaneous.stateRevision, simultaneousLesson.stateRevision);
  const [readingResult, lessonResult] = await Promise.all([
    put(readingForm(simultaneous, 'always')), post(command(simultaneousLesson, 'preference', { value: 'unfamiliar' })),
  ]);
  assert.deepEqual([readingResult.status, lessonResult.status].sort(), [200, 409]);
  const expectedMode = readingResult.status === 200 ? 'always' : 'unfamiliar';
  assert.equal((await reading()).mode, expectedMode);
  assert.equal((await lesson()).mode, expectedMode);
});

async function finishPreparation(server, view) {
  for (const [step, action, answer] of [
    ['words', 'advance'], ['words-check', 'answer', '図書館'], ['words-check', 'advance'],
    ['words-check', 'answer', '四時'], ['words-check', 'advance'], ['kanji', 'advance'],
    ['kanji-check', 'hint'], ['kanji-check', 'answer', 'なんじ'], ['kanji-check', 'advance'],
    ['kanji-check', 'answer', 'としょかん'], ['kanji-check', 'advance'], ['grammar', 'advance'],
    ['grammar-check', 'answer', 'で'], ['grammar-check', 'advance'], ['grammar-check', 'answer', 'に'],
    ['grammar-check', 'advance'], ['grammar-check', 'answer', 'どこで'], ['grammar-check', 'advance'],
  ]) {
    assert.equal(view.step, step);
    if (action === 'answer') assert.equal(Object.hasOwn(view.content.question, 'answers'), false);
    if (step === 'kanji-check' && answer === 'なんじ') {
      const mistyped = command(view, 'answer', { answer: '何時', activeAnswerMs: 1800 });
      const format = await ok(server, 'lesson-route', mistyped);
      assert.deepEqual(await ok(server, 'lesson-route', mistyped), format);
      assert.equal(format.revision, view.revision);
      assert.equal(format.feedback, null);
      assert.deepEqual(format.format, { entered: '何時', status: 'format', issues: ['reading-required'] });
    }
    const previous = view;
    view = await stepAction(server, view, action, answer ? { answer } : {});
    if (step === 'kanji-check' && action === 'hint') {
      const stale = command(previous, 'answer', { answer: 'なんじ' });
      assert.equal((await call(server, 'lesson-route', stale)).status, 409);
      assert.equal((await ok(server, lessonPath('main'))).revision, view.revision);
    }
    if (step === 'kanji-check' && action === 'hint') assert.equal(view.content.hint.reading, 'なんじ');
    if (step === 'kanji-check' && answer === 'なんじ') assert.equal(view.feedback.status, 'assisted');
    if (view.step === 'kanji') assert.equal(view.content.cards.find(card => card.term === '図書館').known, true);
  }
  assert.equal(view.step, 'reinforcement');
  assert.equal(Object.hasOwn(view.content.question, 'ja'), false);
  assert.equal(Object.hasOwn(view.content, 'hint'), false);
  return view;
}

function advanceClock(profile, completedAt) {
  using database = new DatabaseSync(join(profile, progressFilename));
  // Change this synthetic profile's completion time without changing any real clock or attempts.
  const query = database.prepare(`UPDATE lesson_route_events
    SET state_json = json_set(state_json, '$.completedAt', ?)
    WHERE lesson_id = ? AND revision = (
      SELECT max(revision) FROM lesson_route_events WHERE lesson_id = ?
    )`);
  assert.equal(query.run(completedAt, lessonId, lessonId).changes, 1);
}

test('Четыре шага, сохранение места, повтор запроса и замена прежней проверки одним новым заданием', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-lesson-route-http-'));
  const profile = join(workspace, 'profile');
  let server = await launch(root, profile);
  try {
    const session = await ok(server, 'session');
    assert.deepEqual(session.guidedLessonIds, [lessonId]);
    const coverage = await ok(server, 'skill-progress');
    assert.equal(coverage.profileId, session.profileId);
    assert.equal(skill(coverage, 'kana').attempted, 0);
    assert.equal(skill(coverage, 'listening').available, 74);
    assert.equal(skill(coverage, 'listening').attempted, 0);
    assert.equal(skill(coverage, 'speaking').available, 72);
    assert.equal(skill(coverage, 'speaking').attempted, 0);
    const advanced = coverage.levels.find(level => level.id === 'N1').skills;
    assert.ok(advanced.find(item => item.id === 'grammar').available >= 2);
    assert.equal(advanced.find(item => item.id === 'listening').available, 8);
    const { version: foundationVersion, attemptContext } = await ok(server, 'foundations');
    await ok(server, 'foundations', {
      profileId: session.profileId, attemptContext, attemptRevision: 0, version: foundationVersion, exerciseId: 'hiragana-letter-a',
      answer: 'い', requestId: randomUUID(),
    });
    const practiced = await ok(server, 'skill-progress');
    assert.equal(skill(practiced, 'kana').attempted, 1);
    assert.equal(skill(practiced, 'kana').needsReview, 1);
    assert.equal((await call(server, 'lesson-route?lesson=cafe-order')).status, 404);
    assert.equal((await ok(server, lessonPath('delayed'))).step, 'delayed-locked');
    for (const [exerciseId, answer] of [
      ['meeting-plans-time', 'に'], ['meeting-plans-place', 'で'], ['meeting-plans-combine', 'にで'],
    ]) {
      const { result } = await ok(server, 'attempts',
        await bindAttempt(server.url, { exerciseId, answer, mode: 'lesson', requestId: randomUUID() }));
      assert.equal(result.correct, true);
    }
    assert.equal((await ok(server, 'transfers')).schedule.find(item => item.lessonId === lessonId).exerciseId, 'transfer-meeting-exhibition');
    const before = await ok(server, 'progress/export');
    const intro = await ok(server, lessonPath('main'));
    assert.equal(intro.step, 'intro');
    assert.equal(intro.mode, 'unfamiliar');
    assert.equal((await call(server, 'lesson-route', command(intro, 'advance', { profileId: randomUUID() }))).status, 409);
    assert.equal((await call(server, 'lesson-route', command(intro, 'advance', { activeAnswerMs: 2000 }))).status, 400);

    const always = command(intro, 'preference', { value: 'always' });
    const selected = await ok(server, 'lesson-route', always);
    assert.equal(selected.mode, 'always');
    const start = command(selected, 'advance');
    const [first, repeated] = await Promise.all([ok(server, 'lesson-route', start), ok(server, 'lesson-route', start)]);
    assert.equal(first.step, 'words');
    assert.equal(repeated.revision, first.revision);
    assert.ok(first.content.cards.every(card => !card.known));
    const onDemand = await stepAction(server, first, 'preference', { value: 'on-demand' });
    assert.equal(onDemand.mode, 'on-demand');
    const late = await ok(server, 'lesson-route', always);
    assert.equal(late.mode, 'on-demand');
    assert.equal(late.step, onDemand.step);
    assert.equal(late.revision, onDemand.revision);
    assert.equal(late.stateRevision, onDemand.stateRevision);
    const stale = command(onDemand, 'advance');
    assert.equal((await call(server, 'lesson-route', command(first, 'advance'))).status, 409);
    await server.stop();
    server = await launch(root, profile);
    const resumed = await ok(server, lessonPath('main'));
    assert.notEqual(stale.attemptContext, resumed.attemptContext);
    assert.equal((await call(server, 'lesson-route', stale)).status, 409);
    assert.equal((await call(server, 'lesson-route', { ...stale, attemptContext: undefined })).status, 409);
    assert.deepEqual(await ok(server, lessonPath('main')), resumed);
    assert.equal(resumed.step, 'words');
    assert.equal(resumed.mode, 'on-demand');

    const ready = await finishPreparation(server, resumed);
    const finish = command(ready, 'answer', { answer: '４時に 駅の前で 会いましょう。', activeAnswerMs: 14_500 });
    assert.equal((await call(server, 'lesson-route', { ...finish, activeAnswerMs: 900_001 })).status, 400);
    const result = await ok(server, 'lesson-route', finish);
    assert.equal(result.step, 'complete');
    assert.equal(result.progress.reinforcement, 'independent');
    assert.equal(result.feedback.assessment.entered, finish.answer);
    assert.equal(result.feedback.source.chapterId, lessonId);
    assert.equal(Date.parse(result.progress.dueAt) - Date.parse(result.progress.completedAt), 72 * hour);
    assert.ok(result.state.completed.includes(lessonId));
    assert.deepEqual(result.state.attemptKinds, { diagnostic: 0, lesson: 3, review: 0 });
    assert.deepEqual(result.state.guide[lessonId].mainAnswers,
      { correct: 6, independent: 1, assisted: 1, incorrect: 0, review: 0 });
    assert.equal((await ok(server, 'lesson-route', { ...finish, activeAnswerMs: 20_000 })).revision, result.revision);
    const schedule = (await ok(server, 'transfers')).schedule.filter(item => item.lessonId === lessonId);
    assert.equal(schedule.length, 1);
    assert.equal(schedule[0].status, 'waiting');
    assert.equal(schedule[0].lessonRoute, true);

    await server.stop();
    advanceClock(profile, new Date(Date.now() - 97 * hour).toISOString());
    server = await launch(root, profile);
    const today = await ok(server, 'study-plan?mode=today');
    assert.equal(today.steps.find(step => step.kind === 'transfers').limit, 1);
    const due = await ok(server, 'transfers');
    assert.deepEqual(due.units.map(unit => [unit.id, unit.lessonRoute]), [[lessonId, true]]);
    const delayed = await ok(server, lessonPath('delayed'));
    assert.equal(delayed.step, 'delayed');
    assert.equal(Object.hasOwn(delayed.content.question, 'ja'), false);
    assert.equal(Object.hasOwn(delayed.content.question, 'mistakes'), false);
    const wrongTime = command(delayed, 'answer', { answer: '４時に 図書館の前で 会いましょう。' });
    const retry = await ok(server, 'lesson-route', wrongTime);
    assert.equal(retry.step, 'delayed');
    assert.equal(retry.progress.delayed, null);
    assert.equal(retry.feedback.status, 'incorrect');
    assert.deepEqual(retry.state.guide[lessonId].mistakes.map(({ id }) => id), [delayed.content.question.id]);
    assert.equal(Object.hasOwn(retry.content, 'hint'), false);
    assert.equal((await ok(server, 'lesson-route', wrongTime)).revision, retry.revision);
    assert.deepEqual((await ok(server, 'study-activity')).days.flatMap(day => day.delayedChecks ?? []), [
      { independent: 0, assisted: 0, review: 0, incorrect: 1, measured: 0, activeMs: 0 },
    ]);
    assert.equal((await ok(server, 'transfers')).schedule.filter(item => item.lessonId === lessonId && item.status === 'due').length, 1);
    await server.stop();
    {
      // The next response replaces the previous day's outcome in the period summary.
      using database = new DatabaseSync(join(profile, progressFilename));
      const previousDay = new Date(Date.now() - 24 * hour).toISOString();
      assert.equal(database.prepare('UPDATE lesson_route_events SET created_at = ? WHERE request_id = ?')
        .run(previousDay, wrongTime.requestId).changes, 1);
    }
    server = await launch(root, profile);
    const retryAfterRestart = await ok(server, lessonPath('delayed'));
    assert.equal(retryAfterRestart.revision, retry.revision);
    assert.equal(retryAfterRestart.feedback.status, 'incorrect');
    const final = await stepAction(server, retryAfterRestart, 'answer', {
      answer: '図書館の前で五時に会いましょう。', activeAnswerMs: 8_050,
    });
    assert.equal(final.progress.delayed, 'assisted');
    assert.deepEqual(final.state.guide[lessonId].delayedAnswers,
      { correct: 0, independent: 0, assisted: 1, incorrect: 1, review: 0 });
    assert.deepEqual(final.state.guide[lessonId].mistakes, []);
    assert.equal(final.step, 'delayed-complete');
    assert.ok(!(await ok(server, 'study-plan?mode=today')).steps.some(step => step.kind === 'transfers'));
    const after = await ok(server, 'progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.deepEqual(after.preferences, before.preferences);
    const timedEvents = after.lessonRoutes.events.filter(event => Object.hasOwn(event, 'activeAnswerMs'));
    assert.deepEqual(timedEvents.map(event => [event.part, event.activeAnswerMs]), [['main', 14_500], ['delayed', 8_050]]);
    const { days, pace } = await ok(server, 'study-activity');
    assert.deepEqual(days.flatMap(day => day.delayedChecks ?? []), [
      { independent: 0, assisted: 1, review: 0, incorrect: 0, measured: 1, activeMs: 8050 },
    ]);
    const measured = days.flatMap(day => day.answerTime ?? []);
    assert.equal(measured.reduce((sum, day) => sum + day.attempts, 0), 2);
    assert.equal(measured.reduce((sum, day) => sum + day.activeMs, 0), 22_550);
    assert.deepEqual(pace.periods[7].filter(row => row.samples).map(row => [row.kind, row.samples]),
      [['guided', 1], ['delayed', 1]]);
  } finally {
    await server.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Незнакомый вариант сохраняется на разбор без штрафа, а поздний правильный ответ подтверждает самостоятельность', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-lesson-route-review-'));
  const profile = join(workspace, 'profile');
  let server = await launch(root, profile);
  try {
    const start = await stepAction(server, await ok(server, lessonPath('main')), 'advance');
    const ready = await finishPreparation(server, start);
    const alternative = '駅の前で午後四時に待ち合わせましょう。';
    const pending = await stepAction(server, ready, 'answer', { answer: alternative });
    assert.equal(pending.progress.reinforcement, 'review');
    assert.equal(pending.progress.reviews[0].answer, alternative);
    assert.equal(pending.feedback.status, 'review');
    assert.ok(pending.state.completed.includes(lessonId));
    assert.equal(pending.state.attempts, 0);
    const history = await ok(server, 'progress/export');
    assert.doesNotMatch(JSON.stringify(history), new RegExp(alternative, 'u'));
    assert.ok(history.lessonRoutes.events.some(event => event.needsReview));

    await server.stop();
    advanceClock(profile, new Date(Date.now() - 73 * hour).toISOString());
    server = await launch(root, profile);
    assert.equal((await ok(server, lessonPath('main'))).progress.reviews[0].answer, alternative);
    const delayed = await ok(server, lessonPath('delayed'));
    assert.ok((await ok(server, 'study-activity')).days.every(day => day.delayedChecks === undefined));
    const final = await stepAction(server, delayed, 'answer', { answer: '５時に図書館のまえで会いましょう' });
    assert.equal(final.progress.delayed, 'independent');
    assert.equal(final.progress.reinforcement, 'review');
    assert.deepEqual((await ok(server, 'study-activity')).days.flatMap(day => day.delayedChecks ?? []), [
      { independent: 1, assisted: 0, review: 0, incorrect: 0, measured: 0, activeMs: 0 },
    ]);
    assert.equal((await ok(server, 'session')).state.guide[lessonId].delayed, 'independent');
    const evidence = await ok(server, 'skill-progress');
    const kanji = skill(evidence, 'kanji');
    assert.equal(kanji.attempted, 2);
    assert.equal(kanji.correct, 1);
    assert.equal(kanji.assisted, 1);
    const writing = skill(evidence, 'writing');
    assert.equal(writing.attempted, 2);
    assert.equal(writing.correct, 1);
    assert.equal(writing.needsReview, 1);
    assert.doesNotMatch(JSON.stringify(evidence), new RegExp(alternative, 'u'));
  } finally {
    await server.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
