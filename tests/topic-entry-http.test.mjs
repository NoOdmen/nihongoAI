import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { minnaSequence } from '../lib/minna-sequence.mjs';

const root = resolve(import.meta.dirname, '..');
const plans = ['study-plan?mode=today&home=1', 'study-plan?mode=today', 'study-plan', 'sensei-session'];

test('Общий вход с любой темы не засчитывает пропуски и продолжает выбранный навык после рестарта', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'topic-entry-'));
  const source = join(dir, 'original');
  let app = await launch(root, source);
  t.after(async () => {
    await app?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  async function api(path, body, status = 200) {
    const response = await fetch(app.url + '/api/' + path, body && {
      method: path === 'learning-entry' ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(result).slice(0, 180));
    return result;
  }
  const initial = await api('session');
  assert.equal(initial.learningEntry, null);
  const original = await api('progress/export');
  const { profileId, attemptContext, topics, ...extra } = await api('learning-entry?catalog=1');
  assert.equal(profileId, initial.profileId);
  assert.equal(attemptContext, initial.attemptContext);
  assert.deepEqual(extra, {});
  assert.ok(topics.some(t => t.skills.some(s => s.available === false)));
  const at = lesson => topics.find(topic => topic.id === minnaSequence[lesson - 1].topicIds[0]);
  const selected = (topic, skillId = 'grammar') => ({
    path: 'returning', previousLevel: topic.level, target: { topicId: topic.id, skillId },
  });
  let current = null;
  const guard = () => ({ profileId, attemptContext, previousEntry: current });
  const select = async choice => {
    const before = guard();
    const result = await api('learning-entry', { ...before, ...choice });
    assert.deepEqual(result.learningEntry, choice);
    current = choice;
    return before;
  };
  const checkPlans = async (choice, action) => {
    for (const path of plans) {
      const plan = await api(path);
      const step = plan.steps.find(step => step.kind === 'recovery-check') ?? plan.nextRecovery;
      assert.equal(step?.topicId, choice.target.topicId, path);
      assert.equal(step.skillId, choice.target.skillId);
      assert.equal(step.level, choice.previousLevel);
      assert.equal(step.action, action);
    }
  };
  for (const lesson of [6, 12, 14, 31, 39]) {
    const topic = at(lesson);
    assert.ok(topic.skills.find(skill => skill.id === 'grammar')?.available);
    await select(selected(topic));
    await checkPlans(current, 'start');
  }
  for (const level of ['N3', 'N2', 'N1']) {
    const topic = topics.find(topic => topic.level === level && topic.skills.some(skill => skill.available));
    await select(selected(topic, topic.skills.find(skill => skill.available).id));
    await checkPlans(current, 'start');
  }
  await select(selected(at(14)));
  const stale = await select(selected(at(31)));
  await api('learning-entry', { ...stale, ...selected(at(39)) }, 409);
  await api('learning-entry', { ...guard(), ...selected(at(31)), previousLevel: 'N5' }, 400);
  await api('learning-entry', { ...guard(), ...selected(at(31), 'missing') }, 400);
  await api('learning-entry', { ...guard(), ...current, target: { ...current.target, lesson: 12 } }, 400);
  const after = await api('progress/export');
  delete after.preferences.learningEntry;
  assert.deepEqual(after, original);
  const { skillId, topicId } = current.target;
  const level = current.previousLevel;
  const path = 'recovery?' + new URLSearchParams({ skill: skillId, level, topic: topicId });
  const view = await api(path);
  const question = await api(path, { action: 'start', profileId, requestId: randomUUID(), skillId, level, topicId,
    attemptContext: view.attemptContext, version: view.startVersion, revision: view.startRevision });
  assert.equal(question.step, 'question');
  const port = new URL(app.url).port;
  await app.stop();
  await backupProfile(source, join(dir, 'backup'));
  await restoreProfile(join(dir, 'backup'), join(dir, 'restored'));
  app = await launch(root, join(dir, 'restored'), port);
  const session = await api('session');
  assert.deepEqual(session.learningEntry, current);
  assert.notEqual(session.attemptContext, attemptContext);
  assert.equal((await api(path)).question.id, question.question.id);
  await checkPlans(current, 'resume');
  await api('learning-entry', { ...guard(), ...selected(at(6)) }, 409);
});
