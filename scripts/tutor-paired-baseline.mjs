import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { launch } from './qa-server.mjs';
import { explanations, variants, errors, decks, adaptations, dialogues } from './tutor-paired-fixtures.mjs';
import { benchmark, checkPairedInputs, digest, pairedResultIsValid, tasks } from './tutor-paired-protocol.mjs';

const root = join(import.meta.dirname, '..');
const practice = 'recovery-practice';
const sensei = 'sensei-conversation';
const ms = start => Math.round(performance.now() - start);

function visibleExercise({ kind, prompt, ja, options }) {
  return { kind, prompt, ja, ...(options ? { options } : {}) };
}

function blindPractice(view) {
  assert.equal(view.feedback, null, view.block.id);
  for (const field of ['answers', 'expected', 'explanation', 'key', 'answer']) {
    assert.equal(Object.hasOwn(view.block.exercise, field), false, view.block.id + ': ' + field);
  }
  assert.equal(view.block.exercise.spoken, undefined);
  assert.equal(view.block.exercise.audio, undefined);
}

function publishFixture(store, item) {
  const bytes = Buffer.from(item.original);
  const sha256 = digest(bytes);
  const { sourceId } = store.stage({ format: 'txt', displayName: item.id + '.txt', bytes, sha256 });
  assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
  const snapshot = store.inspect(sourceId);
  assert.equal(snapshot.fragments.length, 1);
  const [fragment] = snapshot.fragments;
  assert.equal(fragment.text, item.original);
  const review = store.review({ sourceId, reviewToken: snapshot.reviewToken, evidence: 'Авторский синтетический текст для сравнения.' });
  assert.equal(review.status, 'reviewed');
  const published = store.publishAdaptation({ sourceId, sourceSha256: sha256, reviewRevision: review.revision,
    position: fragment.position, fragmentSha256: fragment.sha256, expectedRevision: 0,
    requestId: randomUUID(), author: 'NihongoAI QA', text: item.published, rights: 'author-owned',
    rightsEvidence: 'Авторская синтетическая редакция для сравнения.', offlineAllowed: true });
  assert.equal(published.status, 'ok');
  return sourceId;
}

export async function runPairedBaseline() {
  const { course: { version: courseVersion }, recoveryPractice, recoveryVariants } = loadLearningContent(root);
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-tutor-paired-'));
  let server, store;
  try {
    server = await launch(root, directory, '0', 'local');
    store = openKnowledgeStore(join(directory, 'knowledge.sqlite'));
    const rows = new Map(), lessonAttempts = [], practiceAttempts = [], senseiAttempts = [];
    async function call(path, body, status = 200) {
      const response = await fetch(server.url + '/api/' + path, {
        signal: AbortSignal.timeout(10000),
        ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      const value = await response.json();
      assert.equal(response.status, status, path + ' ' + JSON.stringify(value));
      return value;
    }
    const before = await call('progress/export');
    assert.equal(before.recoveryPractice, undefined);
    assert.equal(before.senseiConversation, undefined);
    const open = (id, status) => call(practice + '?' + new URLSearchParams({ block: id }), undefined, status);
    function save(id, input, answer, start) {
      const [, task, level] = id.match(/^([a-z]+)-(N[45])-[12]$/u);
      const row = { id, task, level, input };
      const result = { answer };
      assert.ok(pairedResultIsValid(row, result), id);
      assert.equal(rows.has(id), false, id);
      rows.set(id, { row, result: { id, ...result, httpMs: ms(start) } });
    }
    async function submit(view, answer, status) {
      const { block, profileId, attemptContext, attemptRevision } = view;
      const requestId = randomUUID();
      const next = await call(practice, { profileId, attemptContext, attemptRevision, blockId: block.id,
        version: block.version, exerciseId: block.exercise.id, answer, requestId });
      assert.equal(next.feedback.status, status, block.id + ' ' + answer);
      practiceAttempts.push({ id: requestId, blockId: block.id, contentVersion: block.version, status });
      return next;
    }

    const { course, attemptContext, attemptRevisions } = await call('session');
    const lessonExercises = course.lessons.flatMap(lesson => lesson.exercises);
    for (const { id, lesson, block } of explanations) {
      const start = performance.now();
      if (lesson) {
        const condition = lessonExercises.find(exercise => exercise.id === lesson);
        assert.equal(Object.hasOwn(condition, 'explanation'), false);
        assert.equal(Object.hasOwn(condition, 'answers'), false);
        const attemptId = randomUUID();
        const wrong = lesson === 'meeting-plans-time' ? 'で' : 'に';
        const saved = await call('attempts', { requestId: attemptId, exerciseId: lesson, mode: 'lesson', answer: wrong,
          attemptContext, attemptRevision: attemptRevisions[lesson] ?? 0 });
        assert.equal(saved.result.correct, false);
        lessonAttempts.push({ id: attemptId, exerciseId: lesson, mode: 'lesson', correct: false, contentVersion: courseVersion });
        const result = await call('tutor', { requestId: randomUUID(), exerciseId: lesson, intent: 'explain',
          attemptId, attemptContext });
        assert.equal(result.source, 'local');
        assert.equal(result.reason, 'local');
        save(id, { condition: visibleExercise(condition) }, result.text, start);
      } else {
        const view = await open(block);
        blindPractice(view);
        save(id, { condition: visibleExercise(view.block.exercise) }, view.block.explanation, start);
      }
    }

    for (const { id, block, trials } of variants) {
      let view = await open(block);
      blindPractice(view);
      const condition = visibleExercise(view.block.exercise);
      const start = performance.now();
      const answers = [];
      for (const [reply, expected] of trials) {
        view = await submit(view, reply, expected);
        if (expected === 'review') {
          for (const field of ['expected', 'explanation']) assert.equal(Object.hasOwn(view.feedback, field), false, id);
        }
        answers.push(view.feedback.status);
      }
      save(id, { condition, replies: trials.map(([reply]) => reply) }, answers, start);
    }

    for (const { id, block, wrong, correction } of errors) {
      const view = await open(block);
      blindPractice(view);
      const condition = visibleExercise(view.block.exercise);
      assert.ok(condition.options.includes(wrong));
      const start = performance.now();
      const { feedback } = await submit(view, wrong, 'incorrect');
      assert.equal(feedback.expected, correction, id);
      save(id, { condition, learnerAnswer: wrong }, { correction: feedback.expected, explanation: feedback.explanation }, start);
    }

    for (const { level, base, ids } of decks) {
      const deck = recoveryVariants.byBase.get(base);
      assert.deepEqual(deck.map(block => block.id), ids);
      const completed = new Set();
      const publicDeck = deck.map(block => ({ id: block.id, goal: block.topicId, condition: visibleExercise(block.exercise) }));
      for (const { id } of deck) await open(id, 409);
      let view = await open(base);
      blindPractice(view);
      const previous = { id: view.block.id, condition: visibleExercise(view.block.exercise) };
      let previousAnswer = recoveryPractice.blocks.get(base).exercise.answers[0];
      for (const [index, block] of deck.entries()) {
        const input = {
          previous: index === 0 ? previous : { id: view.block.id, condition: visibleExercise(view.block.exercise) },
          options: publicDeck.map(option => ({ ...option, completed: completed.has(option.id) || option.id === view.block.id })),
        };
        const start = performance.now();
        const answered = await submit(view, previousAnswer, 'correct');
        const nextId = answered.variants.nextId;
        assert.equal(nextId, block.id);
        view = await open(nextId);
        blindPractice(view);
        assert.deepEqual(visibleExercise(view.block.exercise), publicDeck[index].condition);
        save('exercise-' + level + '-' + (index + 1), input, nextId, start);
        completed.add(input.previous.id);
        previousAnswer = block.exercise.answers[0];
      }
    }

    for (const item of adaptations) {
      const sourceId = publishFixture(store, item);
      const start = performance.now();
      const library = await call('library?' + new URLSearchParams({ sourceId }));
      assert.equal(library.fragments.length, 1);
      const { text, adaptation } = library.fragments[0];
      assert.equal(text, item.original);
      assert.equal(adaptation.text, item.published);
      assert.equal(adaptation.revision, 1);
      save(item.id, { original: text }, adaptation.text, start);
    }

    const scene = await call(sensei + '?mode=meeting');
    assert.equal(scene.session, null);
    assert.equal(scene.voice.transcription, false);
    const startId = randomUUID();
    let state = await call(sensei, { action: 'start', profileId: scene.profileId, version: scene.scene.version,
      previousId: null, attemptContext: scene.attemptContext, requestId: startId });
    const sessionId = state.session.id;
    const sceneVersion = state.scene.version;
    // Clarifications keep the same public step, so run those before either accepted turn.
    for (const item of [...dialogues.slice(2), ...dialogues.slice(0, 2)]) {
      const { id, step: expectedStep, turn, reply, nextStep } = item;
      const { profileId, attemptContext, scene: currentScene, step, session, context } = state;
      assert.equal(step.id, expectedStep, id);
      const facts = context.map(({ label }) => label);
      const sceneOptions = step.id === 'meeting-place' ? ['駅の前', '東口'] : ['午後三時', '午後四時', '午後五時'];
      if (id === 'dialogue-N5-1') sceneOptions.push('午後三時', '午後四時', '午後五時');
      const input = { scene: currentScene.title, step: step.id, senseiLine: step.line.ja, facts, sceneOptions, learnerTurn: turn };
      const start = performance.now();
      const requestId = randomUUID();
      state = await call(sensei, { profileId, attemptContext, version: currentScene.version, sessionId: session.id,
        stepId: step.id, attemptRevision: step.attemptRevision, action: 'submit', requestId, answer: turn, assisted: false });
      const status = nextStep ? 'accepted' : 'review';
      assert.equal(state.feedback.outcome, status, id);
      assert.equal(state.step.id, nextStep ?? step.id, id);
      if (!nextStep) assert.deepEqual(state.context, context, id);
      const line = nextStep ? state.step.line.ja : state.feedback.reply.ja;
      assert.equal(line, reply, id);
      senseiAttempts.push({ id: requestId, sessionId, stepId: step.id, outcome: status, assisted: false });
      save(id, input, line, start);
    }

    const { recoveryPractice: practiceHistory, senseiConversation, attempts: lessonHistory, ...after } = await call('progress/export');
    assert.deepEqual(lessonHistory.map(({ id, exerciseId, mode, correct, contentVersion }) =>
      ({ id, exerciseId, mode, correct, contentVersion })), lessonAttempts);
    after.attempts = before.attempts;
    assert.deepEqual(after, before, 'Изменился прогресс за пределами синтетических попыток.');
    assert.deepEqual(Object.keys(practiceHistory), ['attempts']);
    const { sessions, attempts, ...otherSensei } = senseiConversation;
    assert.deepEqual(otherSensei, {});
    assert.deepEqual(practiceHistory.attempts.map(({ id, blockId, contentVersion, status }) =>
      ({ id, blockId, contentVersion, status })), practiceAttempts);
    assert.deepEqual(attempts.map(({ id, sessionId, stepId, outcome, assisted }) =>
      ({ id, sessionId, stepId, outcome, assisted })), senseiAttempts);
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].id, sessionId);
    assert.equal(sessions[0].version, sceneVersion);
    assert.equal(sessions[0].status, 'active');
    assert.deepEqual(sessions[0].facts, { meetingPlace: 'east-exit', meetingTime: 3 });

    const ordered = tasks.flatMap(task => ['N5', 'N4'].flatMap(level => [1, 2].map(n => rows.get(task + '-' + level + '-' + n))));
    assert.equal(rows.size, ordered.length);
    const cases = ordered.map(({ row }) => row);
    return {
      packet: { benchmark, sha256: digest(JSON.stringify(cases)), cases },
      report: { benchmark, kind: 'http-baseline', results: ordered.map(({ result }) => result),
        syntheticProgress: { lessonAttempts: lessonAttempts.length, practiceAttempts: practiceAttempts.length,
          senseiAttempts: senseiAttempts.length, otherChanges: 0 } },
    };
  } finally {
    store?.close();
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

if (import.meta.main) {
  const [flag, file, ...extra] = process.argv.slice(2);
  assert.ok(flag === undefined || flag === '--export' && file && extra.length === 0,
    'Запуск: node scripts/tutor-paired-baseline.mjs [--export файл.json]');
  const { packet, report } = await runPairedBaseline();
  checkPairedInputs(packet);
  if (file) await writeFile(file, JSON.stringify(packet, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ ...report, inputSha256: packet.sha256 }, null, 2));
}
