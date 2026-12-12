import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const path = 'particle-practice';
const diagnostic = 'diagnostic-meeting-plans';
const terrace = 'recovery-recheck-n5-cafe-grammar-terrace';
const terraceTarget = 'recovery?skill=grammar&level=N5&topic=cafe-order';
const initial = '2026-12-10T12:00:00.000Z';
const deadline = '2026-12-13T12:00:00.000Z';
const answers = new Map([
  ['pp-a1', 'に・で'], ['pp-a2', 'でに'], ['pp-a3', '台所にりんごがあります。台所で昼ご飯を作ります。'],
  ['pp-a4', 'カフェでケーキを食べます。部屋に時計があります。'],
  ['pp-b1', 'で・に'], ['pp-b2', 'にで'], ['pp-b3', '公園に犬がいます。公園で絵を描きます。'],
  ['pp-b4', '庭で車を洗います。入り口の近くに木があります。'],
]);

function launchAt(profile, instant) {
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

async function call(server, route, body, expectedStatus = 200) {
  const response = await fetch(server.url + '/api/' + route, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const result = await response.json();
  assert.equal(response.status, expectedStatus, JSON.stringify(result));
  return result;
}

function command(view, action, changes = {}) {
  const { profileId, attemptContext, version, revision } = view;
  return { profileId, attemptContext, version, revision, requestId: randomUUID(), action, ...changes };
}

async function diagnosticCommand(server, requested = {}) {
  const session = await call(server, 'session');
  const exerciseId = requested.exerciseId ?? diagnostic;
  return {
    requestId: randomUUID(), exerciseId, mode: 'diagnostic', attemptContext: session.attemptContext,
    attemptRevision: session.attemptRevisions?.[exerciseId] ?? 0, ...requested,
  };
}

async function openTerrace(server) {
  const start = () => call(server, terraceTarget).then(view => call(server, 'recovery',
    command(view, 'start', { skillId: 'grammar', topicId: 'cafe-order', level: 'N5',
      version: view.startVersion, revision: view.startRevision })));
  let state = await start();
  for (const [id, answer] of [['recovery-core-cafe-combined-order', 'と'], ['recovery-core-cafe-availability-question', 'か']]) {
    assert.equal(state.question.id, id);
    state = await call(server, 'recovery', command(state, 'answer', { skillId: 'grammar', exerciseId: id, answer }));
    state = await call(server, 'recovery', command(state, 'advance', { skillId: 'grammar' }));
  }
  assert.equal(state.step, 'complete');
  state = await start();
  assert.equal(state.question.id, terrace);
  assert.equal(state.question.practice, false);
  return state;
}

test('От двух самостоятельных ошибок до переноса +72 ч с резервом и защитой старых квитанций', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-particle-http-'));
  const profile = join(directory, 'profile');
  const backup = join(directory, 'backup');
  const restored = join(directory, 'restored');
  let server = await launchAt(profile, initial);
  try {
    let view = await call(server, path);
    assert.equal(view.step, 'unavailable');
    assert.equal(view.revision, 0);
    assert.deepEqual(view.actions, []);
    assert.equal((await call(server, path, command(view, 'start'), 409)).code, 'particle_practice_changed');
    await call(server, 'tutor', { requestId: randomUUID(), exerciseId: diagnostic, intent: 'hint' }, 404);
    const sharedRequest = randomUUID();
    const first = await diagnosticCommand(server, { requestId: sharedRequest, answer: 'に・に' });
    assert.equal((await call(server, 'attempts', first)).result.correct, false);
    assert.equal((await call(server, path)).step, 'unavailable');
    const open = await openTerrace(server);
    const second = command(open, 'answer', { skillId: 'grammar', exerciseId: terrace, answer: 'に', requestId: sharedRequest });
    assert.equal((await call(server, 'recovery', second)).feedback.status, 'incorrect');
    assert.equal((await call(server, 'recovery', second)).feedback.status, 'incorrect');
    {
      using db = new DatabaseSync(join(profile, progressFilename));
      const rows = db.prepare(`SELECT source, request_id AS requestId, exercise_id AS exerciseId, outcome, expected
        FROM particle_practice_facts ORDER BY sequence`).all().map(row => ({ ...row }));
      assert.deepEqual(rows, [
        { source: 'diagnostic', requestId: sharedRequest, exerciseId: diagnostic, outcome: 'swap', expected: 'で' },
        { source: 'recovery', requestId: sharedRequest, exerciseId: terrace, outcome: 'swap', expected: 'で' },
      ]);
    }

    view = await call(server, path);
    assert.deepEqual(Object.keys(view).sort(), ['actions', 'attemptContext', 'profileId', 'revision', 'step', 'version']);
    assert.equal(view.step, 'intro');
    const globalExport = await call(server, 'progress/export');
    const activity = await call(server, 'study-activity?timeZone=UTC');
    const beforeRevision = (await call(server, 'session')).stateRevision;
    const start = command(view, 'start');
    assert.equal((await call(server, path, { ...start, profileId: 'another-profile' }, 409)).code, 'profile_changed');
    assert.equal((await call(server, path, { ...start, attemptContext: 'old-context' }, 409)).code, 'stale_session');
    const contenders = [start, { ...start, requestId: randomUUID() }];
    const concurrent = await Promise.all(contenders.map(async body => {
      const response = await fetch(server.url + '/api/' + path,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    }));
    assert.deepEqual(concurrent.map(item => item.status).sort(), [200, 409]);
    const winner = concurrent.findIndex(item => item.status === 200);
    view = concurrent[winner].data;
    assert.deepEqual(await call(server, path, contenders[winner]), view);
    assert.equal(view.revision, 1);
    assert.equal(view.step, 'explanation');
    assert.equal((await call(server, 'session')).stateRevision, beforeRevision + 1);
    view = await call(server, path, command(view, 'continue'));
    const question = view.question;
    const paused = await call(server, path, command(view, 'exit'));
    assert.equal(paused.step, 'paused');
    assert.equal(paused.question, undefined);
    view = await call(server, path, command(paused, 'resume'));
    assert.deepEqual(view.question, question);
    const invalid = await call(server, path, command(view, 'answer', { questionId: question.id, answer: 'abc' }), 400);
    assert.equal(invalid.code, 'particle_practice_invalid_answer');
    assert.deepEqual(await call(server, path), view);

    let waitingReceipt;
    for (const step of ['contrast', 'faded', 'independent']) {
      assert.equal(view.step, step);
      assert.equal(view.question.answers, undefined);
      assert.equal(view.question.key, undefined);
      if (step === 'independent') assert.deepEqual(Object.keys(view.question).sort(), ['id', 'kind', 'prompt']);
      const sent = command(view, 'answer', { questionId: view.question.id, answer: answers.get(view.question.id) });
      const feedback = await call(server, path, sent);
      assert.equal(feedback.feedback.result, 'correct');
      assert.ok(feedback.feedback.expected);
      assert.deepEqual(await call(server, path, sent), feedback);
      const continuation = command(feedback, 'continue');
      view = await call(server, path, continuation);
      const stale = await call(server, path, sent, 409);
      assert.equal(stale.code, 'particle_practice_changed');
      assert.equal(stale.feedback, undefined);
      if (step === 'independent') waitingReceipt = continuation;
    }
    assert.equal(view.step, 'waiting');
    assert.equal(view.dueAt, deadline);
    assert.equal(view.question, undefined);
    assert.deepEqual(await call(server, 'progress/export'), globalExport);
    assert.deepEqual(await call(server, 'study-activity?timeZone=UTC'), activity);
    await backupProfile(profile, backup);
    await restoreProfile(backup, restored);
    await server.stop();

    server = await launchAt(restored, '2026-12-13T11:59:59.999Z');
    const reopened = await call(server, path);
    assert.notEqual(reopened.attemptContext, view.attemptContext);
    assert.deepEqual(reopened, { ...view, attemptContext: reopened.attemptContext });
    assert.equal((await call(server, path, waitingReceipt, 409)).code, 'stale_session');
    assert.equal((await call(server, path, { ...waitingReceipt, attemptContext: reopened.attemptContext }, 409)).code,
      'particle_practice_changed');
    assert.equal((await call(server, path, command(reopened, 'start-transfer'), 409)).code, 'particle_practice_changed');
    assert.deepEqual(await call(server, path), reopened);
    await server.stop();
    server = await launchAt(restored, deadline);
    view = await call(server, path);
    assert.deepEqual(view.actions, ['start-transfer', 'exit']);
    assert.equal(view.question, undefined);
    view = await call(server, path, command(view, 'start-transfer'));
    assert.deepEqual(Object.keys(view.question).sort(), ['id', 'kind', 'prompt']);
    const transfer = command(view, 'answer', { questionId: view.question.id, answer: answers.get(view.question.id) });
    view = await call(server, path, transfer);
    assert.equal(view.feedback.result, 'correct');
    view = await call(server, path, command(view, 'continue'));
    assert.equal(view.outcome, 'confirmed');
    assert.deepEqual(view.actions, []);
    assert.equal((await call(server, path, transfer, 409)).feedback, undefined);
    assert.equal((await call(server, path, command(view, 'start'), 409)).code, 'particle_practice_changed');
    assert.deepEqual(await call(server, 'progress/export'), globalExport);
  } finally {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Устаревший ответ не добавляет свидетельство, а сбой принятия откатывает обе записи', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-particle-rollback-'));
  const profile = join(directory, 'profile');
  const server = await launchAt(profile, initial);
  try {
    const original = await diagnosticCommand(server, { answer: 'で・に' });
    assert.equal((await call(server, 'attempts', original)).result.correct, false);
    assert.equal((await call(server, 'attempts', { ...original, answer: 'に・に' })).result.correct, false);
    const lesson = await diagnosticCommand(server, { mode: 'lesson', exerciseId: 'meeting-plans-place', answer: 'に' });
    assert.equal((await call(server, 'attempts', lesson)).result.correct, false);
    const open = await openTerrace(server);
    const attempt = command(open, 'answer', { skillId: 'grammar', exerciseId: terrace, answer: 'に' });
    using db = new DatabaseSync(join(profile, progressFilename));
    db.exec(`CREATE TRIGGER reject_terrace BEFORE INSERT ON recovery_events
      WHEN json_extract(NEW.state_json, '$.feedback.exerciseId') = 'recovery-recheck-n5-cafe-grammar-terrace'
      BEGIN SELECT RAISE(ABORT, 'test rollback'); END`);
    const before = await call(server, 'progress/export');
    await call(server, 'recovery', attempt, 500);
    assert.deepEqual(await call(server, 'progress/export'), before);
    assert.equal(db.prepare('SELECT count(*) AS total FROM particle_practice_facts').get().total, 0);
    assert.equal((await call(server, path)).step, 'unavailable');
    db.exec('DROP TRIGGER reject_terrace');
    const accepted = await call(server, 'recovery', attempt);
    assert.equal(accepted.feedback.status, 'incorrect');
    assert.equal(db.prepare('SELECT count(*) AS total FROM particle_practice_facts').get().total, 1);
    assert.equal((await call(server, path)).step, 'unavailable');
  } finally {
    await server.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
