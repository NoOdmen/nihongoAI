import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { foundationKanaForProbe, foundationKanaRevealId } from '../lib/foundations-course.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { applyRecoveryAction, recoveryProbeAvailableAt, recoveryProbePauseMs } from '../lib/recovery-flow.mjs';
import { openRecoveryProgress } from '../lib/recovery-progress.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const { foundationsRoute, recoveryBank } = loadLearningContent(root);
const routePath = 'foundations?route=kana';
const showPath = 'foundations/reveal?route=kana';
const smallY = 'reading-small-y';
const skillId = 'kana';
const topicId = 'n5-kana-and-input';
const level = 'N5';
const recoveryPath = 'recovery?' + new URLSearchParams({ skill: skillId, level, topic: topicId });
const zero = Date.parse('2026-12-10T12:00:00.000Z');
const hour = 60 * 60 * 1000;
const time = (offset = 0) => new Date(zero + offset).toISOString();
const unit = (id, view) => view.units.find(item => item.id === id);
const binding = ({ profileId, version, attemptContext }) => ({ profileId, version, attemptContext });

async function fixture(t) {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-foundations-reveals-'));
  const profile = join(workspace, 'profile');
  const clock = join(workspace, 'clock');
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  });
  const setTime = (offset = 0) => writeFile(clock, time(offset), 'utf8');
  await setTime();
  return {
    profile, workspace, setTime,
    async start(directory = profile) {
      await server?.stop();
      server = await launch(root, directory, '0', undefined, {
        NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(`
          import { readFileSync } from 'node:fs';
          const RealDate = globalThis.Date;
          const current = () => RealDate.parse(readFileSync(${JSON.stringify(clock)}, 'utf8'));
          globalThis.Date = class extends RealDate {
            constructor(...args) { super(...(args.length ? args : [current()])); }
            static now() { return current(); }
          };
        `),
      });
    },
    async call(path, body) {
      const response = await fetch(server.url + '/api/' + path, body && {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return { status: response.status, data: await response.json() };
    },
    async ok(...args) {
      const response = await this.call(...args);
      assert.equal(response.status, 200, JSON.stringify(response.data).slice(0, 400));
      return response.data;
    },
    sql(query, directory = profile) {
      using db = new DatabaseSync(join(directory, progressFilename), { readOnly: true });
      return db.prepare(query).all().map(row => ({ ...row }));
    },
  };
}

function show(view, unitId) {
  return { ...binding(view), unitId, requestId: randomUUID() };
}

function attempt(view, exerciseId, answer) {
  return { ...binding(view), exerciseId, answer, requestId: randomUUID(),
    attemptRevision: view.attemptRevisions[exerciseId] ?? 0 };
}

function diagnose(view, action, fields = {}) {
  return { ...binding(view), skillId, revision: view.revision, requestId: randomUUID(), action, ...fields };
}

const journal = 'SELECT request_id AS requestId, kind, glyphs, created_at AS at FROM foundation_reveals ORDER BY rowid';

test('Отображение примеров и результатов ставит на паузу только показанные знаки и переживает восстановление', async t => {
  const f = await fixture(t);
  await f.start();
  const view = await f.ok(routePath);
  const legacyView = await f.ok('foundations');
  const before = (await f.ok(recoveryPath)).target.remaining;
  assert.equal(unit(smallY, view).revealRequired, true);
  assert.equal(unit(smallY, view).examples, undefined);
  assert.equal(unit(smallY, view).intro, undefined);
  assert.equal(unit('first-phrases', legacyView).revealRequired, true);
  assert.equal(unit('first-phrases', legacyView).examples, undefined);
  assert.equal(unit('hiragana-vowels', legacyView).examples[0].ja, 'あ');
  assert.deepEqual(f.sql(journal), []);

  const first = show(view, smallY);
  assert.equal((await f.call(showPath, { ...first, version: legacyView.version })).status, 409);
  assert.equal((await f.call(showPath, { ...first, profileId: 'other' })).status, 409);
  assert.equal((await f.call(showPath, show(view, 'hiragana-row-n'))).status, 409);
  const shown = await f.ok(showPath, first);
  assert.ok(shown.examples.some(({ ja }) => ja === 'シャツ'));
  assert.equal(shown.createdAt, time());
  assert.deepEqual(await f.ok(showPath, first), shown);
  assert.equal((await f.call(showPath, { ...first, unitId: 'first-phrases' })).status, 409);
  const afterReading = (await f.ok(recoveryPath)).target;
  assert.equal(afterReading.remaining, before - 4);
  assert.equal(afterReading.availableAt, time(recoveryProbePauseMs));

  const submitted = attempt(view, 'hiragana-row-n-probe', 'あ');
  const [result, retry] = await Promise.all([f.ok(routePath, submitted), f.ok(routePath, submitted)]);
  assert.deepEqual(retry, result);
  assert.equal(result.result.expected, 'ぬのになね');
  assert.equal(result.result.correct, false);
  assert.equal(unit('hiragana-row-n', result.route).revealRequired, true);
  assert.equal(unit('hiragana-row-n', result.route).examples, undefined);
  assert.equal(unit(smallY, result.route).examples, undefined);
  assert.deepEqual((await f.ok(routePath)).units, result.route.units);
  assert.equal((await f.ok(recoveryPath)).target.remaining, before - 8);
  assert.deepEqual(f.sql(journal), [
    { requestId: first.requestId, kind: 'unit', glyphs: 'シツ', at: time() },
    { requestId: submitted.requestId, kind: 'answer', glyphs: 'ねぬ', at: time() },
  ]);
  assert.equal((await f.ok('progress/export')).foundations.attempts.length, 1);
  await f.setTime(hour);
  assert.equal((await f.call(showPath, first)).status, 409);
  const reopened = show(view, smallY);
  assert.equal((await f.ok(showPath, reopened)).createdAt, time(hour));
  assert.equal(f.sql(journal).length, 3);

  const backup = join(f.workspace, 'backup');
  const restored = join(f.workspace, 'restored');
  await backupProfile(f.profile, backup);
  await restoreProfile(backup, restored);
  await f.start(restored);
  assert.deepEqual(f.sql(journal, restored), f.sql(journal));
  assert.equal((await f.call(showPath, reopened)).data.code, 'stale_session');
  const restoredView = await f.ok(routePath);
  assert.equal(unit(smallY, restoredView).examples, undefined);
  assert.equal((await f.ok(recoveryPath)).target.remaining, before - 8);
  await f.setTime(recoveryProbePauseMs - 1);
  assert.equal((await f.ok(recoveryPath)).target.remaining, before - 8);
  await f.setTime(recoveryProbePauseMs);
  const halfway = (await f.ok(recoveryPath)).target;
  assert.equal(halfway.remaining, before - 4);
  assert.equal(halfway.availableAt, time(hour + recoveryProbePauseMs));
  assert.equal((await f.call(routePath, { ...submitted, ...binding(restoredView) })).status, 409);
  await f.setTime(hour + recoveryProbePauseMs);
  assert.equal((await f.ok(recoveryPath)).target.remaining, before);
  assert.equal((await f.call(showPath, { ...reopened, ...binding(restoredView) })).status, 409);
  assert.equal(f.sql(journal, restored).length, 3);
});

test('Открытая проба переноса блокирует совпадающие примеры и ключи без записи ответа', async t => {
  const f = await fixture(t);
  await mkdir(f.profile);
  const roleId = 'recovery-n5-kana-confusable-type-ne';
  const check = [...recoveryBank.questions.values()].find(item => item.roleId === roleId && item.kanaStage === 'transfer72h');
  const original = recoveryBank.questions.get(roleId);
  const counterpart = recoveryBank.questions.get(original.pairedProbeId);
  const evidence = [counterpart, original].map(({ id }, index) => ({
    exerciseId: id, topicId, level, status: 'correct', practice: false,
    bankVersion: recoveryBank.version, at: time((-120 + index * 24) * hour),
  }));
  const reduced = { ...recoveryBank, questions: new Map([counterpart, original, check].map(item => [item.id, item])) };
  {
    using db = new DatabaseSync(join(f.profile, progressFilename));
    migrateProgress(db);
    const outcome = openRecoveryProgress(db).record(skillId, recoveryBank.version, {
      requestId: randomUUID(), expectedRevision: 0, signature: 'fixture-transfer-ne',
    }, (_, now) => applyRecoveryAction(reduced, { skillId, evidence },
      { action: 'start', topicId, skillId, level }, now), new Date(time()));
    assert.equal(outcome.state.exerciseId, check.id);
  }
  await f.start();
  let recovery = await f.ok(recoveryPath);
  assert.equal(recovery.question.id, check.id);
  const view = await f.ok(routePath);
  const conflicting = attempt(view, 'hiragana-row-n-probe', 'ぬのになね');
  const examples = show(view, 'first-phrases');
  const before = await f.ok('progress/export');
  for (const [path, body] of [[showPath, examples], [routePath, conflicting],
    ['foundations/reveal', show(await f.ok('foundations'), 'first-phrases')]]) {
    const denied = await f.call(path, body);
    assert.equal(denied.status, 409);
    assert.equal(denied.data.code, 'recovery_active');
    assert.equal(denied.data.result, undefined);
    assert.equal(denied.data.examples, undefined);
  }
  assert.deepEqual(await f.ok('progress/export'), before);
  assert.deepEqual(f.sql(journal), []);
  const ordinary = await f.ok(routePath, attempt(view, 'hiragana-row-k-probe', 'けかこきく'));
  assert.equal(ordinary.result.correct, true);
  assert.equal((await f.ok(showPath, show(view, smallY))).examples[2].ja, 'シャツ');
  recovery = await f.ok('recovery', diagnose(recovery, 'answer', { exerciseId: check.id, answer: 'ね' }));
  assert.equal(recovery.feedback.status, 'correct');
  assert.equal((await f.call(showPath, examples)).data.code, 'recovery_active');
  assert.equal((await f.ok('recovery', diagnose(recovery, 'advance'))).step, 'complete');
  {
    using db = new DatabaseSync(join(f.profile, progressFilename));
    db.exec(`CREATE TRIGGER reject_test_reveal BEFORE INSERT ON foundation_reveals WHEN NEW.kind = 'answer'
      BEGIN SELECT RAISE(ABORT, 'synthetic reveal error'); END`);
    const beforeFailure = await f.ok('progress/export');
    assert.equal((await f.call(routePath, conflicting)).status, 500);
    assert.deepEqual(await f.ok('progress/export'), beforeFailure);
    db.exec('DROP TRIGGER reject_test_reveal');
  }
  assert.equal((await f.ok(routePath, conflicting)).result.correct, true);
  assert.equal((await f.ok(showPath, examples)).examples.at(-1).ja, 'またね。');
  assert.deepEqual(f.sql(journal).map(({ glyphs }) => glyphs), ['シツ', 'ねぬ', 'ね']);
});

test('Миграция v42 учитывает прежний показ результата и сохраняет прогресс foundations-v1', async t => {
  const f = await fixture(t);
  await mkdir(f.profile);
  {
    using db = new DatabaseSync(join(f.profile, progressFilename));
    migrateProgress(db);
    db.exec('DROP TABLE foundation_reveals; PRAGMA user_version = 42;');
    const insert = db.prepare(`INSERT INTO foundation_attempts (request_id, content_version, exercise_id, answer, correct, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`);
    insert.run(randomUUID(), 'foundations-v1', 'hiragana-letter-a', 'あ', 1, time(-hour));
    const question = foundationsRoute.questions.get('hiragana-row-r-probe');
    insert.run(randomUUID(), question.source.version, question.exercise.id, 'あ', 0, time(-hour));
  }
  await f.start();
  assert.equal(f.sql('PRAGMA user_version')[0].user_version, progressSchemaVersion);
  assert.deepEqual(f.sql(journal), []);
  assert.deepEqual((await f.ok('foundations')).solvedIds, ['hiragana-letter-a']);
  const view = await f.ok(routePath);
  assert.equal(unit('hiragana-row-r', view).revealRequired, true);
  assert.equal(unit('hiragana-row-r', view).examples, undefined);
  const target = (await f.ok(recoveryPath)).target;
  assert.equal(target.availableAt, time(recoveryProbePauseMs - hour));
  await f.setTime(recoveryProbePauseMs - hour);
  assert.equal((await f.ok(recoveryPath)).target.remaining, target.remaining + 2);
});

test('Каждый показ действует на исходные роли, исправление и перенос своего знака', () => {
  const questions = [...recoveryBank.questions.values()].filter(item => item.roleId);
  assert.equal(questions.length, 48);
  for (const glyph of 'ねれぬめシツソン') {
    const reveals = [{ exerciseId: foundationKanaRevealId(glyph), at: time() }];
    const affected = questions.filter(question =>
      recoveryProbeAvailableAt(question, reveals, new Date(time(recoveryProbePauseMs - 1))) === time(recoveryProbePauseMs));
    assert.equal(affected.length, 6);
    assert.ok(affected.every(question => foundationKanaForProbe(question) === glyph));
    assert.ok(affected.every(question =>
      recoveryProbeAvailableAt(question, reveals, new Date(time(recoveryProbePauseMs))) === undefined));
  }
});
