import { entryGuard, planChange } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { loadCourse } from '../lib/course.mjs';
import { loadRecoveryEditions } from '../lib/recovery-editions.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');

async function json(url, path, method = 'GET', body) {
  const response = await fetch(url + '/api/' + path, {
    method,
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  return { status: response.status, body: await response.json() };
}

test('Начатая из карты текстовая цепочка N4 возобновляется во всех планах', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-plan-resume-n4-'));
  let server = await launch(root, dir);
  t.after(async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const catalog = JSON.parse((await readFile(join(root, 'knowledge', 'recovery-expansion-n5-n4.json'), 'utf8'))
    .replace(/^\uFEFF/u, ''));
  const topicId = 'n4-plain-forms-and-plans';
  const level = 'N4';
  const block = skill => catalog.blocks.find(item => item.topicId === topicId && item.skillId === skill);
  const [grammar, reading, writing] = ['grammar', 'reading', 'writing'].map(block);
  const plans = ['study-plan?mode=today&home=1', 'study-plan?mode=today', 'study-plan', 'sensei-session'];
  const request = async (path, body) => {
    const result = await json(server.url, path, body === undefined ? 'GET' : 'POST', body);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
  const open = id => request('recovery-practice?block=' + id);
  const record = (view, answer) => request('recovery-practice', {
    profileId: view.profileId, blockId: view.block.id, version: view.block.version, exerciseId: view.block.exercise.id,
    requestId: randomUUID(), ...practiceBinding(view), answer,
  });
  const assertResume = async item => {
    const snapshots = await Promise.all(plans.map(path => request(path)));
    if (!item) {
      assert.ok(snapshots.every(plan => plan.steps.every(step => step.level !== level)));
      return;
    }
    const steps = snapshots.map(plan => plan.steps.find(step => step.action === 'resume'));
    assert.deepEqual(steps, steps.map(() => steps[0]));
    assert.match(steps[0].reason, /Основа N5 ожидает подтверждения/u);
    assert.deepEqual(steps[0], {
      kind: 'recovery-practice', action: 'resume', blockId: item.id, topicId, level, title: item.title,
      skillId: item.skillId, reason: steps[0].reason, minutes: 2,
    });
    assert.equal(snapshots[0].homeSnapshot.stateRevision, snapshots[0].stateRevision);
    return snapshots[0];
  };
  const before = await request(plans[0]);
  // Opening the last block and reading its example does not reserve a route.
  await open(writing.id);
  await assertResume();
  const review = await record(await open(writing.id), '日本語を勉強します。');
  assert.equal(review.feedback.status, 'review');
  const selected = await assertResume(grammar);
  assert.ok(selected.stateRevision > before.stateRevision);

  const wrong = grammar.exercise.options.find(option => !grammar.exercise.answers.includes(option));
  const extra = await record(await open(grammar.id), wrong);
  const variant = await open(extra.variants.nextId);
  const variantAnswer = variant.block.exercise.options.find(option => /^(使わない|見ない)$/u.test(option));
  assert.equal((await record(variant, variantAnswer)).feedback.status, 'correct');
  const afterVariant = await assertResume(grammar);
  assert.match(afterVariant.steps[0].reason, /Вернитесь к разбору/u);
  const accepted = await record(await open(grammar.id), grammar.exercise.answers[0]);
  assert.equal(accepted.delayedCheck.status, 'locked');
  await assertResume(reading);
  await server.stop();
  server = await launch(root, dir);
  await assertResume(reading);
  assert.ok((await request('sensei-session?review=1')).steps.every(step => step.action !== 'resume'));

  const preview = await request('recovery?skill=grammar&' + new URLSearchParams({ topic: topicId, level }));
  const { profileId, skillId, attemptContext, startVersion: version, startRevision: revision } = preview;
  const active = await request('recovery', { profileId, skillId, attemptContext, version, revision,
    requestId: randomUUID(), action: 'start', topicId, level });
  assert.equal(active.question.practice, false);
  const steps = await Promise.all(plans.map(path => request(path).then(plan => plan.steps[0])));
  assert.deepEqual(steps, steps.map(() => ({
    kind: 'recovery-check', action: 'resume', skillId, topicId, level,
    title: active.targetTopic.title, reason: steps[0].reason, minutes: 2,
  })));
});

test('После письма план назначает слух и учитывает доступность речи без изменения срока переноса', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-plan-resume-voice-'));
  let server = await launch(root, dir);
  t.after(async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const topic = 'n4-plain-forms-and-plans';
  const catalog = async name => JSON.parse((await readFile(join(root, 'knowledge', name + '.json'), 'utf8'))
    .replace(/^\uFEFF/u, '')).blocks.filter(item => item.topicId === topic);
  const [written, audio, speech] = await Promise.all(['recovery-expansion-n5-n4', 'recovery-listening', 'recovery-speaking'].map(catalog));
  const listening = audio.find(item => item.skillId === 'listening');
  const speaking = speech.find(item => item.skillId === 'speaking');
  const request = async (path, body = undefined, status = 200) => {
    const result = await json(server.url, path, body === undefined ? 'GET' : 'POST', body);
    assert.equal(result.status, status, JSON.stringify(result.body));
    return result.body;
  };
  const open = item => request('recovery-practice?block=' + item.id);
  const save = async (item, status) => {
    const view = await open(item);
    return request('recovery-practice', {
      profileId: view.profileId, blockId: item.id, version: view.block.version, exerciseId: view.block.exercise.id,
      requestId: randomUUID(), ...practiceBinding(view), answer: item.exercise.answers[0],
    }, status);
  };
  const plan = () => request('study-plan?mode=today&home=1');

  assert.ok((await plan()).steps.every(step => step.level !== 'N4'));
  for (const skill of ['grammar', 'reading']) await save(written.find(item => item.skillId === skill));
  const writing = await save(written.find(item => item.skillId === 'writing'));
  assert.deepEqual(writing.delayedCheck.requiredSkills, ['grammar', 'reading', 'writing']);
  assert.equal(writing.delayedCheck.status, 'waiting');
  assert.equal(Date.parse(writing.delayedCheck.dueAt) - Date.parse(writing.feedback.createdAt), 72 * 60 * 60 * 1000);
  assert.equal(writing.route.total, 4);
  assert.deepEqual(writing.route.next, { id: listening.id, title: listening.title });
  assert.equal(writing.route.speakingPending, true);
  assert.ok(writing.recheck.remaining > 0);
  assert.equal((await plan()).steps[0].blockId, listening.id);
  const notYet = await open(listening);
  assert.equal(notYet.feedback, null);
  assert.equal(notYet.route.next, undefined);
  assert.equal((await open(speaking)).voice.transcription, false);
  assert.equal((await open(speaking)).feedback, null);

  const listened = await save(listening);
  assert.equal(listened.feedback.status, 'correct');
  assert.deepEqual(listened.delayedCheck, writing.delayedCheck);
  assert.ok((await plan()).steps.every(step => step.level !== 'N4'));
  await server.stop();
  const enabled = { NIHONGO_VOICE_FFMPEG: process.execPath, NIHONGO_VOICE_WHISPER: process.execPath,
    NIHONGO_VOICE_MODEL: process.execPath };
  server = await launch(root, dir, '0', undefined, enabled);
  const after = await open(listening);
  assert.equal(after.route.total, 5);
  assert.equal(after.route.speakingPending, undefined);
  assert.deepEqual(after.route.next, { id: speaking.id, title: speaking.title });
  assert.equal((await plan()).steps[0].blockId, speaking.id);
  assert.equal((await open(speaking)).voice.transcription, true);
  assert.equal((await open(speaking)).feedback, null);
  await save(speaking, 400);
  assert.equal((await open(speaking)).attemptRevision, 0);
  assert.deepEqual((await open(speaking)).delayedCheck, writing.delayedCheck);
  const exportAfter = await request('progress/export');
  assert.deepEqual(exportAfter.recoveryPractice.attempts.map(({ blockId }) => blockId).sort(),
    [...written.map(({ id }) => id), listening.id].sort());
});

test('план адаптируется к диагностике, ошибкам и карточкам и помнит длительность после рестарта', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-plan-http-'));
  let server;
  const plan = async () => {
    const response = await json(server.url, 'study-plan');
    assert.equal(response.status, 200);
    return response.body;
  };
  const record = async (exerciseId, mode, answer) => {
    const response = await json(server.url, 'attempts', 'POST',
      await bindAttempt(server.url, { exerciseId, mode, answer, requestId: randomUUID() }));
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  try {
    server = await launch(root, data);
    const initial = await plan();
    assert.equal(initial.minutes, 60);
    assert.equal(initial.stateRevision, 0);
    assert.equal(initial.steps[0].kind, 'diagnostic');
    assert.ok(initial.remainingMinutes > 0);

    for (const invalid of ['10', 17, -1, null]) {
      assert.equal((await json(server.url, 'study-plan', 'PUT', { minutes: invalid })).status, 400);
    }
    assert.equal((await plan()).minutes, 60);
    const saved = await json(server.url, 'study-plan', 'PUT', await planChange(server, 10));
    assert.equal(saved.status, 200);
    assert.equal(saved.body.minutes, 10);
    await record('diagnostic-introductions', 'diagnostic', 'を・です');
    await record('diagnostic-cafe-order', 'diagnostic', 'を');
    await record('diagnostic-meeting-plans', 'diagnostic', 'に・で');
    const diagnosed = await plan();
    assert.ok(!diagnosed.steps.some(step => step.kind === 'diagnostic'));
    assert.equal(diagnosed.steps.find(step => step.kind === 'lesson').lessonId, 'introductions');

    await record('introductions-topic', 'lesson', 'を');
    const afterError = await plan();
    assert.ok(afterError.steps.some(step => step.kind === 'errors'));
    assert.equal(afterError.steps.find(step => step.kind === 'lesson').lessonId, 'introductions');
    assert.ok(afterError.usedMinutes <= 10);

    const fixed = await record('introductions-topic', 'review', 'は');
    assert.deepEqual(fixed.state.pending, ['diagnostic-introductions']);
    const afterFix = await plan();
    const home = (await json(server.url, 'study-plan?mode=today&home=1')).body;
    const session = (await json(server.url, 'session')).body;
    assert.ok(home.stateRevision > saved.body.stateRevision);
    assert.equal(home.stateRevision, afterFix.stateRevision);
    assert.equal(home.homeSnapshot.stateRevision, session.stateRevision);
    assert.deepEqual(home.homeSnapshot.state, session.state);
    assert.deepEqual(home.homeSnapshot.attemptRevisions, session.attemptRevisions);
    assert.equal(home.homeSnapshot.attemptContext, session.attemptContext);
    assert.equal(home.homeSnapshot.stateRevision, home.stateRevision);
    assert.equal(afterFix.steps.find(step => step.kind === 'cards').limit, 1);
    assert.equal(afterFix.usedMinutes + afterFix.remainingMinutes, 10);

    const { body: exported } = await json(server.url, 'progress/export');
    assert.equal(exported.preferences.studyMinutes, 10);
    await server.stop();
    server = await launch(root, data);
    const reopened = await plan();
    assert.notEqual(reopened.attemptContext, afterFix.attemptContext);
    assert.deepEqual(reopened, { ...afterFix, attemptContext: reopened.attemptContext });
    const stale = { minutes: 20, previousMinutes: 10, attemptContext: afterFix.attemptContext };
    assert.equal((await json(server.url, 'study-plan', 'PUT', stale)).status, 409);
    assert.equal((await json(server.url, 'study-plan', 'PUT', { minutes: 20 })).status, 409);
    assert.deepEqual(await plan(), reopened);

    const longer = await json(server.url, 'study-plan', 'PUT', await planChange(server, 30));
    assert.equal(longer.status, 200);
    const guard = await planChange(server, 60);
    const race = await Promise.all([60, 90].map(minutes =>
      json(server.url, 'study-plan', 'PUT', { ...guard, minutes })));
    assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
    assert.deepEqual(await plan(), race.find(r => r.status === 200).body);
    assert.ok(longer.body.steps.filter(step => step.kind === 'lesson').length >
      afterFix.steps.filter(step => step.kind === 'lesson').length);
  } finally {
    if (server) await server.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('после трёх уроков новые карточки доступны по выбору, а лимит соблюдается при двух запросах', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-plan-new-cards-'));
  const course = loadCourse(join(root, 'public', 'course.json'));
  let server;
  const request = async (path, method, body) => {
    const response = await json(server.url, path, method, body);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  try {
    server = await launch(root, data);
    const { profileId } = await request('session');
    for (const [mode, questions] of [['diagnostic', course.diagnostic], ['lesson', course.lessons.flatMap(lesson => lesson.exercises)]]) {
      for (const { id, answers } of questions) {
        const { result } = await request('attempts', 'POST',
          await bindAttempt(server.url, { exerciseId: id, mode, answer: answers[0], requestId: randomUUID() }));
        assert.equal(result.correct, true);
      }
    }

    const before = await request('progress/export');
    const optional = async (continuing = false) => {
      const today = await request('study-plan?mode=today');
      const sensei = await request('sensei-session');
      if (continuing) {
        assert.equal(today.steps[0].action, 'course');
        assert.deepEqual(sensei.steps[0], today.steps[0]);
        assert.equal(today.optionalCards.kind, 'new-cards');
        assert.deepEqual(sensei.optionalCards, today.optionalCards);
        return today.optionalCards.limit;
      }
      assert.deepEqual(today.steps, []);
      assert.deepEqual(sensei.ending, today.ending);
      assert.equal(today.ending.step.kind, 'new-cards');
      return today.ending.step.limit;
    };
    assert.equal(await optional(), 3);
    assert.deepEqual(await request('progress/export'), before);
    await request('learning-entry', 'PUT', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null });
    assert.equal(await optional(true), 3);
    await request('learning-entry', 'PUT', { ...await entryGuard(server), profileId, path: 'returning', previousLevel: 'N5' });
    for (const path of ['study-plan?mode=today', 'sensei-session']) {
      const planned = await request(path);
      assert.equal(planned.steps[0].kind, 'recovery-check');
      assert.equal(planned.steps[0].skillId, 'grammar');
      assert.equal(planned.ending, undefined);
    }
    await request('learning-entry', 'PUT', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null });
    const { cards, profileId: cardProfile, attemptContext } = await request('cards?new=1');
    assert.equal(cards.length, 3);
    const { profileId: candidateProfile, attemptContext: candidateContext, limitRevision } = await request('cards/candidates');
    await request('cards/candidates', 'POST', { requestId: randomUUID(), action: 'set-limit', dailyLimit: 1,
      profileId: candidateProfile, attemptContext: candidateContext, limitRevision });
    assert.equal(await optional(true), 1);
    assert.equal((await request('cards?new=1')).cards.length, 1);
    const responses = await Promise.all(cards.slice(0, 2).map(async ({ id, revision, contentVersion }) => {
      const input = { requestId: randomUUID(), cardId: id, revision, contentVersion,
        profileId: cardProfile, attemptContext, rating: 'good', newPractice: true };
      return { input, ...await json(server.url, 'cards/review', 'POST', input) };
    }));
    assert.deepEqual(responses.map(item => item.status).sort(), [200, 409]);
    const accepted = responses.find(item => item.status === 200);
    assert.deepEqual(await request('cards/review', 'POST', accepted.input), accepted.body);
    assert.equal((await request('cards?new=1')).cards.length, 0);
    assert.equal((await request('cards?due=1')).cards.length, 0);
    const closed = await request('study-plan?mode=today');
    assert.equal(closed.steps[0].action, 'course');
    assert.equal(closed.optionalCards, undefined);
    assert.equal(closed.nextAt, [accepted.body.card.dueAt, closed.transfers.nextDueAt].sort()[0]);
    assert.equal((await request('progress/export')).memory.reviews.length, 1);
  } finally {
    await server?.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('Сегодня после очереди продолжает оценку навыка и направляет от ошибки к практике и свежей пробе', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-plan-recovery-http-'));
  const topicId = 'n5-time-and-polite-verbs';
  const skillId = 'listening';
  const recovery = 'recovery?' + new URLSearchParams({ skill: skillId, level: 'N5', topic: topicId });
  const source = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-minna-listening-foundations.json'), 'utf8'));
  const block = source.blocks.find(item => item.topicId === topicId);
  let server = await launch(root, data);
  const request = async (path, method, body) => {
    const response = await json(server.url, path, method, body);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const today = () => request('study-plan?mode=today');
  const perform = (view, action, fields) => request('recovery', 'POST', {
    profileId: view.profileId, version: view.version, skillId, revision: view.revision, attemptContext: view.attemptContext,
    action, requestId: randomUUID(), ...fields,
  });
  const currentStep = async () => (await today()).steps.find(step => step.kind.startsWith('recovery-'));
  try {
    const { profileId } = await request('session');
    await request('learning-entry', 'PUT', { ...await entryGuard(server), profileId, path: 'returning', previousLevel: 'N4' });
    await request('study-plan', 'PUT', await planChange(server, 10));
    const initial = await request('progress/export');
    const initialStep = await currentStep();
    assert.equal(initialStep.action, 'start');
    assert.equal(initialStep.skillId, 'grammar');
    assert.equal(initialStep.minutes, 2);
    assert.ok(!(await today()).steps.some(step => step.kind === 'diagnostic'));
    assert.deepEqual((await request('progress/export')).recovery, initial.recovery);
    assert.equal((await request('recovery?skill=grammar')).requestedLevel, 'N4');
    assert.deepEqual((await request('study-plan')).steps[0], initialStep);
    assert.deepEqual((await request('sensei-session?minutes=10')).steps[0], initialStep);

    await request('attempts', 'POST', await bindAttempt(server.url, {
      exerciseId: 'diagnostic-introductions', mode: 'diagnostic', answer: 'を・です', requestId: randomUUID(),
    }));
    const intro = await request(recovery);
    const opened = await perform(intro, 'start', { level: 'N5', topicId });
    const resumedPlan = await today();
    assert.deepEqual(resumedPlan.steps.map(step => step.kind), ['errors', 'recovery-check']);
    const [, resumedStep] = resumedPlan.steps;
    assert.deepEqual([resumedStep.action, resumedStep.skillId, resumedStep.topicId, resumedStep.level],
      ['resume', skillId, topicId, 'N5']);

    const exercise = source.questions.find(item => item.id === opened.question.id);
    const incorrect = exercise.options.find(option => !exercise.answers.includes(option));
    let active = await perform(opened, 'answer', { exerciseId: exercise.id, answer: incorrect });
    assert.equal(active.feedback.status, 'incorrect');
    active = await perform(active, 'advance');
    if (active.step === 'question') {
      const skipped = await perform(active, 'skip', { exerciseId: active.question.id });
      active = await perform(skipped, 'advance');
    }
    assert.equal(active.step, 'complete');
    const practiceStep = await currentStep();
    assert.equal(practiceStep.kind, 'recovery-practice');
    assert.equal(practiceStep.blockId, block.id);
    const practicePath = 'recovery-practice?block=' + block.id;
    const visible = await request(practicePath);
    assert.equal(visible.feedback, null);
    const practiced = await request('recovery-practice', 'POST', {
      profileId, blockId: block.id, exerciseId: block.exercise.id, version: visible.block.version,
      requestId: randomUUID(), answer: block.exercise.answers[0],
      attemptContext: visible.attemptContext, attemptRevision: visible.attemptRevision,
    });
    assert.equal(practiced.feedback.status, 'correct');
    const recheckStep = await currentStep();
    assert.equal(recheckStep.action, 'recheck');
    assert.equal(recheckStep.topicId, topicId);
    assert.equal(recheckStep.skillId, skillId);

    await server.stop();
    server = await launch(root, data);
    assert.equal((await today()).minutes, 10);
    assert.deepEqual(await currentStep(), recheckStep);
    const recheck = await request(recovery);
    assert.equal(recheck.target.remaining, 3);
    const updated = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n5-voice-recheck-listening-foundations.json'), 'utf8'));
    let checked = await perform(recheck, 'start', { level: 'N5', topicId });
    for (let count = 0; count < 2; count++) {
      assert.notEqual(checked.question.id, exercise.id);
      assert.equal(checked.question.practice, false);
      const authored = [...source.questions, ...updated.questions].find(item => item.id === checked.question.id);
      const accepted = await perform(checked, 'answer', { exerciseId: authored.id, answer: authored.answers[0] });
      checked = await perform(accepted, 'advance');
    }
    assert.equal(checked.result.targetTopic.id, topicId);
    assert.equal(checked.result.highestSupportedLevel, null);
    assert.equal((await currentStep()).action, 'start');
  } finally {
    await server?.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('Сегодня сохраняет аудирование в плане после одних пропусков и учитывает более раннюю самостоятельную оценку', async () => {
  const knowledge = join(root, 'knowledge');
  const course = loadCourse(join(root, 'public', 'course.json'));
  const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
  const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
  const { current: bank } = loadRecoveryEditions(knowledge, coverage, registry);
  const data = await mkdtemp(join(tmpdir(), 'nihongo-plan-listening-skip-http-'));
  let server;
  const request = async (path, method, body) => {
    const response = await json(server.url, path, method, body);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const skillPath = skill => 'recovery?' + new URLSearchParams({ skill });
  const todayRecovery = async () => {
    const plan = await request('study-plan?mode=today');
    return plan.steps.find(step => step.kind.startsWith('recovery-')) ?? plan.nextRecovery;
  };
  const perform = (view, action, changes) => request('recovery', 'POST', {
    profileId: view.profileId, version: view.version, skillId: view.skillId, revision: view.revision, attemptContext: view.attemptContext,
    action, requestId: randomUUID(), ...changes,
  });
  async function complete(skillId, correctAnswers) {
    const intro = await request(skillPath(skillId));
    let view = await perform(intro, 'start', { version: intro.startVersion, revision: intro.startRevision, level: 'N1' });
    const limit = view.progress.limit;
    for (let index = 0; index < limit && view.step === 'question'; index++) {
      const { id, practice } = view.question;
      assert.equal(practice, false);
      if (index < correctAnswers) {
        const answer = bank.questions.get(id).answers[0];
        view = await perform(view, 'answer', { exerciseId: id, answer });
        assert.equal(view.feedback.status, 'correct');
      } else {
        view = await perform(view, 'skip', { exerciseId: id });
        assert.equal(view.feedback.status, 'skipped');
      }
      view = await perform(view, 'advance');
    }
    assert.equal(view.step, 'complete');
    assert.equal(view.result.attempts.filter(attempt => attempt.status === 'correct').length, correctAnswers);
    return view;
  }
  try {
    server = await launch(root, data);
    const { profileId } = await request('session');
    await request('learning-entry', 'PUT', { ...await entryGuard(server), profileId, path: 'returning', previousLevel: 'N1' });
    await request('study-plan', 'PUT', await planChange(server, 20));

    const { skills, voice } = await request('recovery');
    assert.equal(voice.transcription, false);
    for (const { id } of skills) {
      if (id !== 'listening' && id !== 'speaking') await complete(id, id === 'reading' ? 2 : 1);
    }
    const reading = (await request(skillPath('reading'))).history[0];
    assert.equal(reading.highestSupportedLevel, 'N1');
    assert.equal((await todayRecovery()).skillId, 'listening');

    const skipped = await complete('listening', 0);
    assert.equal(skipped.result.highestSupportedLevel, null);
    assert.ok(skipped.result.attempts.length > 0 && skipped.result.attempts.every(attempt => attempt.status === 'skipped'));
    assert.equal(skipped.history[0].highestSupportedLevel, null);
    const [recommendation] = skipped.result.recommendedBlocks;
    assert.equal(recommendation.reason, 'further-check');
    assert.equal(recommendation.level, 'N1');
    const step = await todayRecovery();
    assert.equal(step?.action, 'start');
    assert.equal(step.skillId, 'listening');

    const meaningful = await complete('listening', 1);
    assert.deepEqual(meaningful.history.slice(1), skipped.history);
    assert.equal(await todayRecovery(), undefined);
    const skippedAgain = await complete('listening', 0);
    assert.deepEqual(skippedAgain.history.slice(1), meaningful.history);
    assert.equal(skippedAgain.result.highestSupportedLevel, null);
    assert.equal(await todayRecovery(), undefined);

    await server.stop();
    server = await launch(root, data);
    assert.equal((await request('study-plan')).minutes, 20);
    assert.equal(await todayRecovery(), undefined);
    assert.deepEqual((await request(skillPath('listening'))).history, skippedAgain.history);
    assert.deepEqual((await request(skillPath('reading'))).history[0], reading);
  } finally {
    await server?.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});
