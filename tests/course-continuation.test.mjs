import { entryGuard } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { loadCourse } from '../lib/course.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { loadRecoveryEditions } from '../lib/recovery-editions.mjs';
import { loadRecoveryTransfers } from '../lib/recovery-transfer.mjs';
import { coursePracticeRoute } from '../lib/recovery-next-step.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const knowledge = join(root, 'knowledge');
const course = loadCourse(join(root, 'public/course.json'));
const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
const { current: bank, practice } = loadRecoveryEditions(knowledge, coverage, registry);
const checks = loadRecoveryTransfers(knowledge, registry, bank, practice).byTopic;

test('После вводного курса новичку доступны письменные цепочки и аудирование N5 с соблюдением предпосылок', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-continuation-'));
  let server = await launch(root, dir);
  t.after(async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  async function send(path, body, method = 'POST') {
    return fetch(server.url + '/api/' + path, body ? {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : undefined);
  }
  async function request(...args) {
    const response = await send(...args);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data).slice(0, 250));
    return data;
  }
  const { profileId } = await request('session');
  await request('learning-entry', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null }, 'PUT');
  const foundations = JSON.parse(await readFile(join(knowledge, 'foundations.json'), 'utf8'));
  assert.equal((await request('study-plan?mode=today')).steps[0].kind, 'foundations');
  const { attemptContext } = await request('foundations');
  for (const unit of foundations.units) for (const item of unit.exercises) {
    await request('foundations', { profileId, attemptContext, attemptRevision: 0, version: foundations.version, requestId: randomUUID(),
      exerciseId: item.id, answer: item.answers[0] });
  }
  for (const lesson of course.lessons) for (const item of lesson.exercises) {
    await request('attempts', await bindAttempt(server.url, { requestId: randomUUID(),
      mode: 'lesson', exerciseId: item.id, answer: item.answers[0] }));
  }
  const targets = [...bank.topics.values()].filter(topic => topic.level === 'N5' && !topic.lessonId);
  const remaining = new Set(targets.flatMap(topic => coursePracticeRoute({
    topic, written: checks.get(topic.id).requiredBlocks, byTopicSkill: practice.byTopicSkill, voiceAvailable: false,
  }).steps.map(item => item.id)));
  const finished = new Set(course.lessons.map(item => item.id));
  const originalCount = remaining.size;
  let previous;
  while (remaining.size) {
    const today = await request('study-plan?mode=today');
    const step = today.steps[0];
    assert.equal(step.action, 'course');
    assert.ok(remaining.delete(step.blockId), step.blockId);
    assert.ok(bank.topics.get(step.topicId).prerequisites.every(id => finished.has(id)), step.topicId);
    if (previous?.route.next) assert.equal(previous.route.next.id, step.blockId);
    const path = 'recovery-practice?block=' + step.blockId;
    let open = await request(path);
    const item = practice.blocks.get(step.blockId);
    const body = { profileId, requestId: randomUUID(), blockId: item.id, version: item.version,
      exerciseId: item.exercise.id, answer: item.exercise.answers[0], ...practiceBinding(open) };
    if (!previous) {
      assert.equal((await request('study-plan')).steps.find(s => s.action === 'course').blockId, step.blockId);
      assert.deepEqual((await request('sensei-session')).steps[0], step);
      assert.equal((await send('recovery-practice', { ...body, attemptContext: undefined })).status, 409);
      const competing = { ...body, requestId: randomUUID() };
      const pair = await Promise.all([send('recovery-practice', body), send('recovery-practice', competing)]);
      assert.deepEqual(pair.map(response => response.status).sort(), [200, 409]);
      if (pair[1].ok) body.requestId = competing.requestId;
      assert.deepEqual(await request('recovery-practice', body), await pair.find(r => r.ok).json());
      await server.stop();
      server = await launch(root, dir);
      assert.equal((await send('recovery-practice', body)).status, 409);
      open = await request(path);
      assert.equal(open.feedback.status, 'correct');
      previous = open;
    } else {
      previous = await request('recovery-practice', body);
    }
    assert.equal(previous.feedback.status, 'correct');
    const written = checks.get(step.topicId).requiredBlocks;
    assert.deepEqual(previous.delayedCheck.requiredSkills, written.map(item => item.skillId));
    if (previous.delayedCheck.status === 'waiting') {
      finished.add(step.topicId);
    }
  }
  assert.equal(finished.size, course.lessons.length + targets.length);
  assert.equal((await request('progress/export')).recoveryPractice.attempts.length, originalCount);
  assert.ok(!(await request('study-plan?mode=today')).steps.some(step => step.action === 'course'));
  t.diagnostic('Тем ' + targets.length + ', блоков ' + originalCount);
});
