import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { launch } from './qa-server.mjs';

const root = join(import.meta.dirname, '..');

const read = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/u, ''));
const cases = await read(join(root, 'scripts', 'ollama-cases.json'));
const report = (await readFile(join(root, 'LOCAL_TUTOR.md'), 'utf8')).split('### Встроенный режим на тех же 24 случаях')[1];
const mapping = Object.fromEntries([...report.matchAll(/^\| `((?:explain|variants|error|exercise|adapt|dialogue)-N[45]-[12])` \| ([^|]+) \|/gmu)]
  .map(([, id, references]) => [id, [...references.matchAll(/`([^`]+)`/gu)].map(match => match[1])]));
assert.equal(new Set(cases.map(item => item.id)).size, 24);
assert.deepEqual(Object.keys(mapping), cases.map(item => item.id));

const { course, recoveryPractice: { blocks } } = loadLearningContent(root);
const data = await mkdtemp(join(tmpdir(), 'nihongo-tutor-baseline-'));
let server;
try {
  server = await launch(root, data, '0', 'local');
  async function call(path, status, body) {
    const response = await fetch(server.url + '/api/' + path, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(result));
    return result;
  }

  const before = await call('progress/export', 200);
  const base = await call('recovery-practice?block=practice-n5-location-grammar', 200);
  for (const { id, task, prompt } of cases) {
    const input = { requestId: randomUUID(), exerciseId: id.toLowerCase(), intent: 'explain' };
    const [unsupported, missing, unanchored] = [
      await call('tutor', 400, { ...input, prompt }),
      await call('tutor', 404, input),
      await call('library/questions', 400, { profileId: base.profileId, question: prompt }),
    ];
    assert.ok([unsupported, missing, unanchored].every(item => typeof item.error === 'string'));
    if (task === 'dialogue') {
      await call('sensei-conversation?' + new URLSearchParams({ mode: prompt }), 400);
    }
  }
  assert.deepEqual(await call('progress/export', 200), before);

  const alternateAnswers = new Map([
    ['practice-core-meeting-open-writing', [0, 2]],
    ['practice-n5-write-past-tense', [0, 2]],
    ['practice-n4-write-reason', [0, 2]],
    ['practice-n5-writing-movement', [0, 2]],
  ]);
  const ids = new Set(Object.values(mapping).flat());
  for (const id of ids) {
    if (id.startsWith('meeting-plans-')) {
      let proof;
      for (const intent of ['hint', 'explain']) {
        if (intent === 'explain') {
          const { attemptContext, attemptRevisions } = await call('session', 200);
          const { answers: [answer] } = course.lessons.flatMap(lesson => lesson.exercises).find(exercise => exercise.id === id);
          const attemptId = randomUUID();
          const saved = await call('attempts', 200, { requestId: attemptId, exerciseId: id, mode: 'lesson', answer,
            attemptContext, attemptRevision: attemptRevisions[id] ?? 0 });
          assert.equal(saved.result.correct, true);
          proof = { attemptId, attemptContext };
        }
        const result = await call('tutor', 200, { requestId: randomUUID(), exerciseId: id, intent, ...proof });
        assert.equal(result.source, 'local');
        assert.equal(result.reason, 'local');
        console.log(id, intent, result.text);
      }
    } else if (id.startsWith('practice-')) {
      const open = () => call('recovery-practice?block=' + id, 200);
      const first = await open();
      assert.equal(first.feedback, null);
      for (const field of ['answers', 'expected', 'explanation']) {
        assert.equal(Object.hasOwn(first.block.exercise, field), false);
      }
      const expected = blocks.get(id).exercise.answers;
      for (const index of alternateAnswers.get(id) ?? [0]) {
        const { block, profileId, attemptContext, attemptRevision } = await open();
        const result = await call('recovery-practice', 200, { profileId, attemptContext, attemptRevision,
          blockId: id, version: block.version, exerciseId: block.exercise.id,
          answer: expected[index], requestId: randomUUID() });
        assert.equal(result.feedback.status, 'correct');
        assert.equal(result.feedback.expected, expected[0]);
        if (index === 0) console.log(id, block.exercise.ja, block.explanation,
          result.feedback.expected, result.feedback.explanation);
        else console.log(id, 'accepted', expected[index]);
      }
    } else {
      assert.equal(id, 'sensei:meeting');
      const route = 'sensei-conversation';
      const view = await call(route + '?mode=meeting', 200);
      let current = await call(route, 200, { action: 'start', profileId: view.profileId,
        version: view.scene.version, previousId: view.session?.id ?? null,
        attemptContext: view.attemptContext, requestId: randomUUID() });
      for (const answer of ['東口で会いましょう。', '午後三時に会いましょう。', 'はい、大丈夫です。']) {
        console.log(id, current.step.id, current.step.line.ja);
        const { profileId, attemptContext, attemptRevision, scene, session, step } = current;
        current = await call(route, 200, { action: 'submit', profileId, attemptContext, attemptRevision,
          version: scene.version, sessionId: session.id, stepId: step.id, answer,
          assisted: false, requestId: randomUUID() });
        assert.equal(current.feedback.outcome, 'accepted');
      }
      assert.equal(current.session.status, 'completed');
      console.log(id, 'completed', current.scene.closing.ja);
    }
  }
  const fresh = await call('recovery-practice?block=practice-core-meeting-open-writing', 200);
  const review = await call('recovery-practice', 200, { profileId: fresh.profileId,
    attemptContext: fresh.attemptContext, attemptRevision: fresh.attemptRevision,
    blockId: fresh.block.id, version: fresh.block.version, exerciseId: fresh.block.exercise.id,
    answer: '二時に映画館の前で待ち合わせましょう。', requestId: randomUUID() });
  assert.equal(review.feedback.status, 'review');
  assert.equal(Object.hasOwn(review.feedback, 'expected'), false);

  let blockId = 'practice-core-meeting-invitation';
  const baseId = blockId;
  const served = [];
  while (blockId) {
    const view = await call('recovery-practice?block=' + blockId, 200);
    assert.equal(view.feedback, null);
    assert.equal(Object.hasOwn(view.block.exercise, 'answers'), false);
    const answer = blockId === baseId ? blocks.get(baseId).exercise.answers[0]
      : view.block.exercise.options.find(option => served.length === 2 ? option === 'どこで'
        : /^(二時に店の前|四時に学校の前)で会いましょう。$/u.test(option));
    assert.ok(answer);
    const saved = await call('recovery-practice', 200, {
      profileId: view.profileId, attemptContext: view.attemptContext, attemptRevision: view.attemptRevision,
      blockId, version: view.block.version, exerciseId: view.block.exercise.id, answer, requestId: randomUUID(),
    });
    served.push({ blockId, key: saved.feedback.expected });
    assert.equal(saved.feedback.status, 'correct');
    blockId = saved.variants.nextId;
    if (!blockId) assert.equal(saved.variants.exhausted, true);
    assert.ok(served.length <= 3);
  }
  assert.equal(served.length, 3);
  console.log('covered', cases.length, 'unique supports', ids.size, 'deck', served);
} finally {
  await server?.stop();
  await rm(data, { force: true, recursive: true, maxRetries: 3 });
}
