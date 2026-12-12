import { planChange } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { progressFilename } from '../lib/profile.mjs';
import { recoveryTextFiles } from '../lib/recovery-editions.mjs';
import { openRecoveryPracticeProgress } from '../lib/recovery-practice-progress.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const workloadPath = 'n5-workload?timeZone=Asia%2FKrasnoyarsk';
const diagnosticPath = 'recovery?skill=grammar';

async function call(server, path, body, { method = body === undefined ? 'GET' : 'POST', status = 200 } = {}) {
  const response = await fetch(server.url + '/api/' + path, {
    method, ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  });
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return data;
}

function command(view, action, fields = {}) {
  const { profileId, version, skillId, revision, attemptContext } = view;
  return { profileId, version, skillId, revision, attemptContext, requestId: randomUUID(), action, ...fields };
}

async function catalog(filename, key) {
  const raw = await readFile(join(root, 'knowledge', filename), 'utf8');
  return JSON.parse(raw.replace(/^\uFEFF/u, ''))[key];
}

function assertNoTiming({ workload }) {
  for (const { count, samples, days, estimate } of [workload.text, workload.cards]) {
    assert.ok(Number.isSafeInteger(count) && count >= 0);
    assert.equal(samples, 0);
    assert.equal(days, 0);
    assert.equal(estimate, null);
  }
  for (const key of ['audio', 'speaking', 'unavailable']) assert.ok(Object.hasOwn(workload, key));
}

test('Сводка N5 ведёт от независимой ошибки к блоку практики и повторной проверке, сохраняя историю и ручной план', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-n5-workload-http-'));
  const profile = join(workspace, 'profile');
  let server;
  try {
    server = await launch(root, profile);
    const { profileId } = await call(server, 'session');
    const before = await call(server, 'progress/export');
    const clean = await call(server, workloadPath);
    assert.equal(clean.profileId, profileId);
    assert.equal(clean.level, 'N5');
    assert.deepEqual(Object.keys(clean.summary).sort(), ['check', 'confirmed', 'practice', 'recheck', 'uncovered']);
    const allSkills = clean.topics.flatMap(topic => topic.skills);
    assert.ok(allSkills.length > 0);
    assert.ok(clean.summary.check > 0);
    assert.equal(clean.summary.confirmed, 0);
    assert.equal(clean.summary.practice, 0);
    for (const [status, count] of Object.entries(clean.summary)) {
      assert.equal(count, allSkills.filter(skill => skill.status === status).length);
    }
    assertNoTiming(clean);
    assert.deepEqual(await call(server, workloadPath), clean);
    assert.deepEqual(await call(server, workloadPath + '&level=N5'), clean);
    const coverageTopics = await catalog('coverage.json', 'topics');
    for (const level of ['N4', 'N3', 'N2', 'N1']) {
      const report = await call(server, workloadPath + '&level=' + level);
      assert.equal(report.formatVersion, clean.formatVersion);
      assert.equal(report.profileId, profileId);
      assert.equal(report.level, level);
      assert.deepEqual(report.topics.map(topic => topic.id),
        coverageTopics.filter(topic => topic.level === level).map(topic => topic.id));
      assert.equal(report.summary.confirmed, 0);
      const skills = report.topics.flatMap(topic => topic.skills);
      assert.equal(report.summary.uncovered, skills.filter(skill => skill.status === 'uncovered').length);
      assert.equal(report.summary.check + report.summary.uncovered, skills.length);
      assert.ok(level !== 'N4' || report.summary.check > 0);
      assertNoTiming(report);
    }
    for (const level of ['N6', '', 'N4&level=N5']) {
      await call(server, workloadPath + '&level=' + level, undefined, { status: 400 });
    }
    await call(server, 'n5-workload?timeZone=Mars%2FOlympus', undefined, { status: 400 });
    await call(server, 'n5-workload?timeZone=', undefined, { status: 400 });
    assert.deepEqual(await call(server, 'progress/export'), before);

    await call(server, 'study-plan', await planChange(server, 10), { method: 'PUT' });
    assert.deepEqual(await call(server, workloadPath), clean);

    const intro = await call(server, diagnosticPath);
    const started = await call(server, 'recovery', command(intro, 'start', { level: 'N5' }));
    assert.equal(started.question.level, 'N5');
    assert.equal(started.question.practice, false);
    const topicId = started.question.topicId;
    const findGrammar = snapshot => snapshot.topics.find(topic => topic.id === topicId)?.skills.find(skill => skill.id === 'grammar');
    assert.equal(findGrammar(clean).status, 'check');

    const questions = (await Promise.all(recoveryTextFiles.map(filename => catalog(filename, 'questions')))).flat();
    const probe = questions.find(question => question.id === started.question.id);
    assert.ok(probe);
    const wrongAnswer = probe.options?.find(option => !probe.answers.includes(option)) ?? 'れんしゅうちゅう';
    const answerInput = command(started, 'answer', { exerciseId: probe.id, answer: wrongAnswer });
    let view = await call(server, 'recovery', answerInput);
    assert.equal(view.feedback.status, 'incorrect');
    assert.deepEqual(await call(server, 'recovery', answerInput), view);
    const maximumQuestions = view.progress.limit;
    for (let attempt = 0; attempt < maximumQuestions && view.step !== 'complete'; attempt++) {
      view = await call(server, 'recovery', command(view, 'advance'));
      if (view.step === 'question') view = await call(server, 'recovery', command(view, 'skip', { exerciseId: view.question.id }));
    }
    assert.equal(view.step, 'complete');
    const diagnostic = await call(server, diagnosticPath);
    const diagnosedExport = await call(server, 'progress/export');
    assert.ok(diagnostic.history.some(run => run.attempts.some(item =>
      item.exerciseId === probe.id && item.status === 'incorrect' && item.practice === false)));

    const weak = await call(server, workloadPath);
    const skill = findGrammar(weak);
    assert.equal(skill.status, 'practice');
    assert.equal(skill.freshProbes, findGrammar(clean).freshProbes - 1);
    assert.equal(skill.practice.available, true);
    const practice = await call(server, 'recovery-practice?block=' + encodeURIComponent(skill.practice.id));
    assert.equal(practice.block.id, skill.practice.id);
    assert.equal(practice.block.title, skill.practice.title);
    assert.equal(practice.block.topicId, topicId);
    assert.equal(practice.block.skillId, 'grammar');
    const authoredBlocks = await catalog('recovery-practice-basics.json', 'blocks');
    const block = authoredBlocks.find(item => item.id === practice.block.id);
    assert.ok(block);
    const practiceInput = {
      profileId, blockId: block.id, exerciseId: practice.block.exercise.id, version: practice.block.version,
      requestId: randomUUID(), answer: block.exercise.answers[0], ...practiceBinding(practice),
    };
    const practiced = await call(server, 'recovery-practice', practiceInput);
    assert.equal(practiced.feedback.status, 'correct');
    assert.deepEqual(await call(server, 'recovery-practice', practiceInput), practiced);

    const recheck = await call(server, workloadPath);
    const practicedSkill = findGrammar(recheck);
    assert.equal(practicedSkill.status, 'recheck');
    assert.deepEqual(practicedSkill.freshProbes, skill.freshProbes);
    assertNoTiming(recheck);
    assert.deepEqual(await call(server, diagnosticPath), diagnostic);
    const practicedExport = await call(server, 'progress/export');
    assert.deepEqual(practicedExport.recovery, diagnosedExport.recovery);
    assert.equal(practicedExport.recoveryPractice.attempts.length, 1);
    assert.equal(practicedExport.preferences.studyMinutes, 10);

    await server.stop();
    server = await launch(root, profile);
    assert.deepEqual(await call(server, workloadPath), recheck);
    assert.deepEqual(await call(server, 'progress/export'), practicedExport);
    assert.equal((await call(server, 'study-plan')).minutes, 10);

    const textBlocks = allSkills.filter(({ practice: item }) => item?.mode === 'text' && item.available).slice(0, 5);
    assert.equal(textBlocks.length, 5);
    const n4Id = authoredBlocks.find(item => item.id.startsWith('practice-n4-') &&
      !item.exercise.audio && !item.exercise.spoken)?.id;
    assert.ok(n4Id);
    const currentBlock = id => call(server, 'recovery-practice?block=' + encodeURIComponent(id)).then(view => view.block);
    const [n5Blocks, n4Block] = await Promise.all([
      Promise.all(textBlocks.map(item => currentBlock(item.practice.id))),
      currentBlock(n4Id),
    ]);
    assert.ok(n5Blocks.every(item => item.level === 'N5'));
    assert.equal(n4Block.level, 'N4');

    await server.stop();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const store = openRecoveryPracticeProgress(database);
      const fixtureTime = Date.now();
      const record = (item, { status = 'correct', activeAnswerMs, daysAgo = 0, contentVersion = item.version }) =>
        assert.ok(store.record({
          blockId: item.id, contentVersion, status, activeAnswerMs, requestId: randomUUID(), answer: '日本語',
        }, new Date(fixtureTime - daysAgo * 86_400_000)));
      n5Blocks.forEach((item, index) => record(item, {
        activeAnswerMs: 1000 * (index + 1), daysAgo: 1 + Math.floor(index / 2),
      }));
      record(n4Block, { activeAnswerMs: 50_000, daysAgo: 4 });
      record(n5Blocks[0], { activeAnswerMs: 70_000, daysAgo: 4, contentVersion: 'retired-workload-test-v1' });
      record(practice.block, { status: 'incorrect' });
    }
    server = await launch(root, profile);
    const measured = await call(server, workloadPath);
    assert.equal(findGrammar(measured).status, 'practice');
    assert.deepEqual(measured.workload.text, {
      count: 1, samples: 5, days: 3, estimate: { medianMs: 3000, lowerMs: 2000, upperMs: 4000 },
    });
    const measuredN4 = await call(server, workloadPath + '&level=N4');
    assert.deepEqual(measuredN4.workload.text, { count: 0, samples: 1, days: 1, estimate: null });
    assert.equal(measuredN4.workload.lessons.ordinary.samples, 0);
    assert.equal(measuredN4.workload.lessons.guided.samples, 0);
    const activity = await call(server, 'study-activity?timeZone=Asia%2FKrasnoyarsk');
    assert.equal(activity.pace.periods[30].find(item => item.kind === 'skillPractice').samples, 7);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Сводка N5 считает отложенную проверку темы один раз до самостоятельного ответа', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-n5-workload-transfer-'));
  const filename = 'recovery-transfer.json';
  const [check] = await catalog(filename, 'units');
  const checkVersion = await catalog(filename, 'version');
  const delayMs = 72 * 60 * 60 * 1000;
  const currentTopic = snapshot => snapshot.topics.find(topic => topic.id === check.topicId);
  const project = snapshot => ({
    count: snapshot.workload.lessons.topicDelayed, transfer: currentTopic(snapshot).topicTransfer,
  });
  let server;
  try {
    server = await launch(root, profile);
    const { profileId } = await call(server, 'session');
    const clean = await call(server, workloadPath);
    assert.deepEqual(project(clean), { count: 0, transfer: null });
    const authored = await Promise.all(['grammar', 'reading', 'writing'].map(async skill => {
      const [block] = await catalog('recovery-n5-reference-' + skill + '.json', 'blocks');
      return block;
    }));
    const practiceRequests = [];
    const correctAt = [];
    for (const [index, published] of authored.entries()) {
      const view = await call(server, 'recovery-practice?block=' + encodeURIComponent(published.id));
      const { block } = view;
      const input = {
        profileId, blockId: block.id, exerciseId: block.exercise.id, version: block.version,
        requestId: randomUUID(), answer: published.exercise.answers[0], ...practiceBinding(view),
      };
      const outcome = await call(server, 'recovery-practice', input);
      assert.equal(outcome.feedback.status, 'correct');
      assert.deepEqual(await call(server, 'recovery-practice', input), outcome);
      practiceRequests.push(input.requestId);
      correctAt.push(Date.parse(outcome.feedback.createdAt));
      if (index < authored.length - 1) {
        assert.deepEqual(project(await call(server, workloadPath)), { count: 0, transfer: null });
      }
    }

    const transfer = { id: check.exercise.id, title: check.title, mode: 'recovery' };
    const waiting = await call(server, workloadPath);
    assert.deepEqual(project(waiting), {
      count: 1, transfer: { ...transfer, status: 'waiting', dueAt: new Date(Math.max(...correctAt) + delayMs).toISOString() },
    });
    assert.deepEqual(project(await call(server, workloadPath)), project(waiting));

    await server.stop();
    const then = Date.now() - delayMs - 3000;
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const age = database.prepare('UPDATE recovery_practice_attempts SET created_at = ? WHERE request_id = ?');
      for (const id of practiceRequests) assert.equal(age.run(new Date(then).toISOString(), id).changes, 1);
    }
    server = await launch(root, profile);
    const dueAt = new Date(then + delayMs).toISOString();
    assert.deepEqual(project(await call(server, workloadPath)), {
      count: 1, transfer: { ...transfer, status: 'due', dueAt },
    });

    const { version, attemptContext } = await call(server, 'transfers');
    const answer = { profileId, attemptContext, attemptRevision: 0, version, checkVersion, exerciseId: check.exercise.id, answer: check.exercise.answers[0],
      requestId: randomUUID() };
    const review = await call(server, 'transfers', {
      ...answer, requestId: randomUUID(), answer: 'あのマフラーの持ち主はどなたですか。',
    });
    assert.equal(review.result.status, 'review');
    assert.deepEqual(project(await call(server, workloadPath)), {
      count: 1, transfer: { ...transfer, status: 'due', dueAt },
    });
    answer.attemptRevision = review.attemptRevision;
    const completed = await call(server, 'transfers', answer);
    assert.equal(completed.result.status, 'independent');
    assert.deepEqual(await call(server, 'transfers', answer), completed);
    const finished = await call(server, workloadPath);
    assert.deepEqual(project(finished), {
      count: 0, transfer: { ...transfer, status: 'complete', dueAt },
    });
    assert.deepEqual(finished.workload.lessons, clean.workload.lessons);

    await server.stop();
    server = await launch(root, profile);
    assert.deepEqual(project(await call(server, workloadPath)), project(finished));
    const history = (await call(server, 'progress/export')).recoveryTransfers.attempts;
    assert.deepEqual(history.map(({ exerciseId, status }) => [exerciseId, status]), [
      [check.exercise.id, 'review'], [check.exercise.id, 'independent'],
    ]);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
