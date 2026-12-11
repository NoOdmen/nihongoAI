import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openKnowledgeStore, prepareBundledPractice } from '../lib/knowledge-store.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const position = index => ({ kind: 'docx-paragraph', index });

test('Задания выпуска открываются без записи и сохраняют одну попытку под действующим допуском Word', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-bundled-reading-'));
  const database = join(directory, 'knowledge.sqlite');
  const text = '明日、いっしょに図書館へ行きませんか。';
  const bytes = Buffer.from('Учебный образец Word.');
  const sourceSha256 = digest(bytes);
  const definition = {
    sourceSha256, fragmentSha256: digest(text), position: position(5),
    question: 'Что предлагает говорящий?', options: ['Сходить в библиотеку завтра', 'Позвонить в библиотеку сегодня'],
    expected: 'Сходить в библиотеку завтра', explanation: 'Вопрос о совместном походе звучит как приглашение.',
  };
  const exercise = prepareBundledPractice(definition);
  assert.ok(exercise);
  assert.equal(prepareBundledPractice({ ...definition, position: { kind: 'lines', startLine: 5, endLine: 5 } }), null);
  const open = options => openKnowledgeStore(database, options);
  const counts = () => {
    using reader = new DatabaseSync(database, { readOnly: true });
    const tableCount = table => reader.prepare('SELECT count(*) AS count FROM ' + table).get().count;
    return [tableCount('knowledge_practice_exercises'), tableCount('knowledge_practice_attempts')];
  };
  const options = { bundledPractice: [exercise] };
  let store;
  try {
    store = open(options);
    const { sourceId } = store.stage({ format: 'docx', displayName: 'Учебный образец.docx', sha256: sourceSha256, bytes });
    const fragments = [2, 5, 6].map(index => ({ text, position: position(index) }));
    assert.ok(store.finish(store.claim(), { extractorVersion: 'synthetic-v1', status: 'extracted', fragments, issues: [] }));
    assert.equal(store.practiceExercises(sourceId), null);
    const review = () => store.review({ sourceId, reviewToken: store.inspect(sourceId).reviewToken,
      evidence: 'Авторская сверка.', scope: [{ chapterTitle: 'Приглашение', startParagraph: 5, endParagraph: 6 }] });
    assert.equal(review().status, 'reviewed');
    const page = store.libraryPage(sourceId, { includePractice: true });
    assert.deepEqual(page.fragments.map(item => [item.position.index, item.preparationExercises?.map(link => link.id)]),
      [[5, [exercise.id]], [6, undefined]]);
    const [entry] = store.practiceExercises(sourceId).exercises;
    assert.deepEqual(Object.keys(entry).sort(), ['anchor', 'id', 'options', 'question', 'version']);
    assert.equal(entry.anchor.reviewRevision, 1);
    assert.equal(entry.version, page.fragments[0].preparationExercises[0].version);
    assert.deepEqual(counts(), [0, 0]);

    const attempt = { exerciseId: exercise.id, version: entry.version, requestId: randomUUID(), answer: definition.expected };
    const first = store.checkPracticeExercise(attempt);
    assert.equal(first.status, 'ok');
    assert.equal(first.result.correct, true);
    assert.equal(first.result.source.reviewRevision, 1);
    assert.deepEqual(store.checkPracticeExercise(attempt), first);
    assert.deepEqual(counts(), [1, 1]);

    store.close();
    store = open(options);
    assert.deepEqual(store.checkPracticeExercise(attempt), first);
    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    assert.equal(store.practiceExercises(sourceId), null);
    assert.equal(store.checkPracticeExercise(attempt).status, 'unavailable');
    assert.equal(review().status, 'reviewed');
    assert.equal(store.checkPracticeExercise(attempt).status, 'conflict');
    const renewed = store.practiceExercises(sourceId).exercises[0];
    assert.notEqual(renewed.version, entry.version);

    store.close();
    store = open();
    assert.deepEqual(store.practiceExercises(sourceId).exercises, []);
    assert.equal(store.checkPracticeExercise({ ...attempt, version: renewed.version }).status, 'unavailable');
    const imported = store.importPracticeExercise({ ...definition, sourceId });
    assert.equal(imported.status, 'imported');
    assert.notEqual(imported.exerciseId, exercise.id);
    assert.deepEqual(counts(), [2, 1]);
    store.close();
    store = open(options);
    assert.deepEqual(store.practiceExercises(sourceId).exercises.map(item => item.id), [imported.exerciseId]);
    assert.equal(store.practiceExercises(sourceId, { exerciseId: exercise.id, version: renewed.version }).exercises[0].id, exercise.id);
    assert.deepEqual(store.libraryPage(sourceId, { includePractice: true }).fragments[0].preparationExercises
      .map(item => item.id), [imported.exerciseId]);
  } finally {
    store?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
