import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { backupProfile, restoreProfile, transferLocalProfile } from '../lib/backup.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { studyStep } from '../public/sensei-session.js';
import { launch } from '../scripts/qa-server.mjs';
import { entryGuard } from './fixtures/plan.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const topic = 'n5-nominal-identity';

function stored(directory) {
  using db = new DatabaseSync(join(directory, progressFilename), { readOnly: true });
  const { revision, state_json } = db.prepare(
    'SELECT revision, state_json FROM wishes_state WHERE lesson_key = ?').get(topic);
  const receipts = db.prepare(
    'SELECT request_id, fingerprint FROM wishes_receipts WHERE lesson_key = ? ORDER BY request_id').all(topic);
  const attempts = db.prepare('SELECT * FROM recovery_practice_attempts ORDER BY sequence').all();
  return { revision, state: JSON.parse(state_json), receipts, attempts };
}

test('Резерв сохраняет текстовый путь, отказ от итога и незаконченный вопрос без зачёта', async t => {
  const { foundationsRoute, recoveryPractice } = loadLearningContent(root);
  const media = recoveryPractice.byTopicSkill.get(topic + ':listening').id;
  const tmp = await mkdtemp(join(tmpdir(), 'nihongo-final-backup-'));
  let directory = join(tmp, 'source');
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
  });
  await mkdir(directory);
  server = await launch(root, directory);

  async function api(path, body, status = 200) {
    const response = await fetch(server.url + '/api/' + path, body && {
      method: path === 'learning-entry' ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, path + ' · ' + JSON.stringify(data).slice(0, 160));
    return data;
  }
  const first = async () => (await api('study-plan?mode=today')).steps[0];
  const { profileId } = await api('session');
  const command = ({ version, revision, attemptContext }, action, courseFinal) =>
    ({ profileId, version, revision, attemptContext, action, courseFinal, requestId: randomUUID() });
  await api('learning-entry', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null });
  const path = 'foundations?route=kana';
  const { version, attemptContext } = await api(path);
  for (const { probeId, exercises } of foundationsRoute.units) {
    for (const { id } of probeId ? exercises.filter(item => item.id === probeId) : exercises) {
      const { exercise } = foundationsRoute.questions.get(id);
      await api(path, { profileId, version, attemptContext, attemptRevision: 0,
        exerciseId: id, requestId: randomUUID(), answer: exercise.answers[0] });
    }
  }
  for (const skill of ['grammar', 'reading', 'writing']) {
    const block = recoveryPractice.byTopicSkill.get(topic + ':' + skill);
    const view = await api('recovery-practice?block=' + block.id);
    const feedback = await api('recovery-practice', { profileId, blockId: block.id,
      version: block.version, exerciseId: block.exercise.id, ...practiceBinding(view),
      requestId: randomUUID(), answer: block.exercise.answers[0] });
    assert.equal(feedback.feedback.status, 'correct');
  }
  assert.equal((await first()).blockId, media);
  const pending = await api('identity', command(await api('identity'), 'start'));
  assert.ok(pending.question.id);
  const before = stored(directory);
  assert.equal(before.attempts.length, 3);

  async function nextPage(name) {
    const step = await first();
    if (name === 'decline') {
      assert.equal(step.blockId, 'practice-n5-reference-grammar');
      return 'identity';
    }
    // final-text is the one-time choice to skip media. After saving, the normal
    // course link resumes this question without requesting that choice again.
    assert.equal(step.kind, 'course-final');
    assert.equal(step.topicId, topic);
    assert.equal(step.practice.action, 'resume');
    const { href } = studyStep(step);
    assert.equal(href, '#/identity?course=final');
    return href.slice(2);
  }

  async function restore(name, action, field, mode) {
    const view = await api('identity?course=' + mode);
    assert.equal(view.canDeclineCourseFinal, true);
    const input = command(view, action, mode);
    const previous = stored(directory);
    const saved = await api('identity', input);
    assert.deepEqual(await api('identity', input), saved);
    const page = await nextPage(name);
    await server.stop();
    server = undefined;
    const expected = stored(directory);
    assert.deepEqual(expected.attempts, before.attempts);
    assert.deepEqual(expected.state, { ...previous.state, [field]: view.version });
    assert.equal(expected.receipts.length, previous.receipts.length + 1);
    assert.equal(expected.revision, previous.revision + 1);
    const backup = join(tmp, name + '-backup');
    const restored = join(tmp, name + '-restored');
    if (name === 'media') {
      // До первого использования библиотеки у ученика есть только база прогресса.
      await backupProfile(directory, backup);
      await restoreProfile(backup, restored);
    } else {
      openKnowledgeStore(join(directory, 'knowledge.sqlite')).close();
      await transferLocalProfile(directory, backup, false);
      await transferLocalProfile(backup, restored, true);
    }
    assert.deepEqual(stored(restored), expected);
    directory = restored;
    server = await launch(root, directory);
    assert.equal((await api('session')).profileId, profileId);
    assert.equal(await nextPage(name), page);
    const reopened = await api(page);
    assert.notEqual(reopened.attemptContext, input.attemptContext);
    assert.ok(reopened.actions.includes('skip'));
    const stale = { ...command(reopened, 'skip'), attemptContext: input.attemptContext };
    assert.equal((await api('identity', stale, 409)).code, 'stale_session');
    assert.deepEqual(reopened.question, pending.question);
    assert.deepEqual(reopened.stats, pending.stats);
    assert.equal(reopened.dueAt, pending.dueAt);
    assert.equal((await api('recovery-practice?block=' + media)).feedback, null);
    assert.deepEqual(stored(directory), expected);
    return reopened;
  }

  const text = await restore('media', 'continue-course-final-text', 'courseFinalMediaSkipped', 'final-text');
  assert.equal(text.canDeclineCourseFinal, true);
  const declined = await restore('decline', 'decline-course-final', 'courseFinalDeclined', 'final');
  assert.equal(declined.canDeclineCourseFinal, undefined);
  assert.equal(stored(directory).revision, before.revision + 2);
  assert.deepEqual((await api('identity')).question, pending.question);
});
