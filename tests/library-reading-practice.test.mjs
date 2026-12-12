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
    assert.equal(page.fragments[0].preparationExercises[0].status, 'ready');
    assert.deepEqual(counts(), [0, 0]);

    const attempt = { exerciseId: exercise.id, version: entry.version, requestId: randomUUID(), answer: definition.expected };
    const first = store.checkPracticeExercise(attempt);
    assert.equal(first.status, 'ok');
    assert.equal(first.result.correct, true);
    assert.equal(first.result.source.reviewRevision, 1);
    assert.deepEqual(store.checkPracticeExercise(attempt), first);
    assert.deepEqual(counts(), [1, 1]);
    const [prepared] = store.libraryPage(sourceId, { includePractice: true }).fragments[0].preparationExercises;
    assert.equal(prepared.status, 'complete');
    assert.equal(prepared.attempt, undefined);
    assert.equal(prepared.answer, undefined);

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
    assert.equal(store.libraryPage(sourceId, { includePractice: true }).fragments[0].preparationExercises[0].status, 'ready');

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

test('Новый пример доступен после ошибки, а сохранённый результат восстанавливается без второй попытки', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-reading-recheck-'));
  const database = join(directory, 'knowledge.sqlite');
  const text = 'ここで写真を撮ってはいけません。';
  const bytes = Buffer.from('Учебный образец правила.');
  const anchor = { sourceSha256: digest(bytes), fragmentSha256: digest(text), position: position(5) };
  const primary = prepareBundledPractice({ ...anchor, question: 'Что запрещено?',
    options: ['Снимать', 'Входить'], expected: 'Снимать', explanation: 'В примере речь о съёмке.' });
  const passage = 'この部屋で電話をかけてはいけません。';
  const prompt = 'Что нельзя делать в этой комнате?';
  const recheck = prepareBundledPractice({ ...anchor, question: passage + '\n\n' + prompt,
    options: ['Звонить', 'Входить'], expected: 'Звонить', explanation: 'Правило касается звонков.' });
  const candidate = { prompt: 'ここに自転車を置いてはいけません。', answer: 'Здесь нельзя оставлять велосипед.' };
  const bundledPractice = [{ ...primary, candidate, followUp: { ...recheck, parentId: primary.id, passage, prompt, candidate } }];
  const opens = () => openKnowledgeStore(database, { bundledPractice });
  let store;
  try {
    store = opens();
    const { sourceId } = store.stage({ format: 'docx', displayName: 'Правила.docx', sha256: anchor.sourceSha256, bytes });
    assert.ok(store.finish(store.claim(), { extractorVersion: 'synthetic-v1', status: 'extracted',
      fragments: [{ text, position: anchor.position }], issues: [] }));
    const approve = () => store.review({ sourceId, reviewToken: store.inspect(sourceId).reviewToken, evidence: 'Авторская сверка.' });
    assert.equal(approve().status, 'reviewed');
    let [entry] = store.practiceExercises(sourceId).exercises;
    assert.equal(entry.id, primary.id);
    assert.equal(entry.followUp, undefined);
    assert.equal(store.practiceExercises(sourceId, { exerciseId: recheck.id }), null);

    const correct = { exerciseId: primary.id, version: entry.version, requestId: randomUUID(), answer: primary.expected };
    const wrong = { ...correct, requestId: randomUUID(), answer: 'Входить' };
    assert.equal(store.checkPracticeExercise(correct).result.followUp, undefined);
    assert.deepEqual(store.readingCandidateOffers(), []);
    const first = store.checkPracticeExercise(wrong);
    const { followUp } = first.result;
    assert.equal(first.result.correct, false);
    assert.equal(first.result.readingCandidate, true);
    assert.deepEqual(followUp, { exerciseId: recheck.id, after: wrong.requestId, version: followUp.version });
    const prepared = () => store.libraryPage(sourceId, { includePractice: true }).fragments[0].preparationExercises[0];
    assert.equal(prepared().status, 'incorrect');
    assert.equal(prepared().attempt, wrong.requestId);
    assert.deepEqual(prepared().followUp, followUp);
    assert.deepEqual(store.checkPracticeExercise(wrong), first);
    const [offer] = store.readingCandidateOffers();
    assert.deepEqual(offer.reading, { requestId: wrong.requestId, exerciseId: primary.id,
      version: entry.version, source: first.result.source });
    assert.equal(offer.prompt, candidate.prompt);
    assert.equal(offer.answer, candidate.answer);
    assert.equal(store.practiceExercises(sourceId, { ...followUp, after: correct.requestId }), null);
    assert.equal(store.practiceExercises(sourceId, { ...followUp, after: randomUUID() }), null);

    store.close();
    store = opens();
    [entry] = store.practiceExercises(sourceId).exercises;
    assert.deepEqual(entry.followUp, followUp);
    const [available] = store.practiceExercises(sourceId, followUp).exercises;
    assert.equal(available.passage, passage);
    assert.equal(available.question, prompt);
    assert.equal(available.savedResult, undefined);
    assert.equal(Object.hasOwn(available, 'expected'), false);

    const answer = { ...followUp, requestId: randomUUID(), answer: recheck.expected };
    assert.equal(store.checkPracticeExercise({ ...answer, after: undefined }).status, 'unavailable');
    assert.equal(store.checkPracticeExercise({ ...answer, after: correct.requestId }).status, 'unavailable');
    const completed = store.checkPracticeExercise(answer);
    assert.equal(completed.result.correct, true);
    assert.deepEqual(store.checkPracticeExercise(answer), completed);
    assert.deepEqual(store.checkPracticeExercise({ ...answer, requestId: randomUUID() }), completed);
    assert.equal(store.checkPracticeExercise({ ...answer, answer: 'Входить', requestId: randomUUID() }).status, 'conflict');
    assert.equal(store.practiceExercises(sourceId).exercises[0].followUp, undefined);
    assert.equal(prepared().status, 'complete');
    const retryId = randomUUID();
    const secondWrong = store.checkPracticeExercise({ ...wrong, requestId: retryId });
    assert.equal(secondWrong.result.followUp, undefined);
    assert.equal(prepared().status, 'incorrect');
    assert.equal(prepared().attempt, retryId);
    const list = store.readingHistory({ status: 'correct', limit: 1 });
    assert.deepEqual(list.summary, { correct: 2, incorrect: 2, review: 0 });
    const stages = [{ stage: 'initial', correct: 1, incorrect: 2, review: 0 },
      { stage: 'follow-up', correct: 1, incorrect: 0, review: 0 }];
    assert.deepEqual(list.breakdown, { stages, answerModes: [], unavailable: [],
      materials: [{ source: { id: sourceId, displayName: 'Правила.docx' }, stages }] });
    const filtered = store.readingHistory({ sourceId, stage: 'initial', status: 'incorrect', limit: 1 });
    assert.deepEqual(filtered.breakdown, list.breakdown);
    assert.equal(filtered.hasMore, true);
    assert.equal(filtered.attempts[0].stage, 'initial');
    assert.deepEqual(store.readingHistory({ sourceId, stage: 'initial', status: 'incorrect', limit: 1, offset: 1 })
      .attempts.map(row => row.requestId), [wrong.requestId]);
    assert.equal(list.hasMore, true);
    assert.equal(list.attempts[0].requestId, answer.requestId);
    assert.equal(list.attempts[0].stage, 'follow-up');
    assert.equal(list.attempts[0].source.reviewRevision, 1);
    assert.equal(list.attempts[0].after, wrong.requestId);
    assert.equal(Object.hasOwn(list.attempts[0], 'answer'), false);
    assert.deepEqual(store.readingHistory({ status: 'correct', limit: 1, offset: 1 }).attempts.map(row => row.requestId), [correct.requestId]);
    const [details] = store.practiceExercises(sourceId, { exerciseId: primary.id, version: entry.version,
      attempt: wrong.requestId }).exercises;
    assert.equal(details.savedResult.correct, false);
    assert.equal(details.savedResult.readingCandidate, true);
    assert.deepEqual(store.readingCandidateOffers(), [offer]);
    assert.equal(details.savedAnswer, wrong.answer);
    assert.equal(store.practiceExercises(sourceId, { ...followUp, attempt: wrong.requestId }), null);

    store.close();
    {
      using legacy = new DatabaseSync(database);
      legacy.prepare("UPDATE knowledge_practice_attempts SET result_json = json_remove(result_json, '$.after', '$.stage') WHERE request_id = ?")
        .run(answer.requestId);
    }
    store = opens();
    const [reopened] = store.practiceExercises(sourceId, followUp).exercises;
    const { after: recordedAfter, stage: recordedStage, ...legacyResult } = completed.result;
    assert.equal(recordedAfter, wrong.requestId);
    assert.equal(recordedStage, 'follow-up');
    assert.deepEqual(reopened.savedResult, legacyResult);
    assert.equal(store.readingHistory({ status: 'correct' }).attempts[0].after, wrong.requestId);
    assert.deepEqual(store.readingHistory({ sourceId, stage: 'follow-up' }).attempts.map(row => row.requestId),
      [answer.requestId]);
    using reader = new DatabaseSync(database, { readOnly: true });
    assert.equal(reader.prepare('SELECT count(*) AS count FROM knowledge_practice_attempts WHERE exercise_id = ?')
      .get(recheck.id).count, 1);
    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    assert.deepEqual(store.readingCandidateOffers(), []);
    assert.equal(store.practiceExercises(sourceId, followUp), null);
    assert.deepEqual(store.readingHistory({ status: 'correct' }).attempts.map(({ available, stage }) => [available, stage]),
      [[false, 'follow-up'], [false, 'initial']]);
    assert.equal(store.readingHistory().attempts.some(row => row.question || row.source || row.after || row.followUp), false);
    assert.deepEqual(store.readingHistory().breakdown, { stages, answerModes: [], materials: [], unavailable: stages });
    assert.deepEqual(store.readingHistory({ sourceId }).attempts, []);
    assert.equal(approve().status, 'reviewed');
    assert.deepEqual(store.readingHistory({ sourceId }).attempts, []);
    assert.deepEqual(store.readingCandidateOffers(), []);
    assert.equal(store.practiceExercises(sourceId, followUp), null);
    assert.equal(store.checkPracticeExercise(answer).status, 'unavailable');
  } finally {
    store?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
