import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { gradeRecoveryPractice, recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { loadRecoveryTransfers, publicRecoveryTransfer, recoveryTransferFiles } from '../lib/recovery-transfer.mjs';

const file18 = 'recovery-n4-minna-18-transfer.json';
const topic18 = 'n4-abilities-and-hobbies';
const file19 = 'recovery-n4-minna-19-transfer.json';
const topic19 = 'n4-experience-and-changes';
const directory = 'synthetic-recovery-transfer-readings';
const authored = JSON.parse(fs.readFileSync(new URL('../knowledge/' + file18, import.meta.url), 'utf8'));

function loadTransfers(t, { revise, tamper, useReadingsOnAnotherTransfer = false, lesson = 18 } = {}) {
  const sources = [];
  const files = new Map();
  const topics = new Map();
  const byTopicSkill = new Map();
  const [targetFile, targetTopic, version] = lesson === 19 ? [file19, topic19, 'recovery-v36'] : [file18, topic18, 'recovery-v35'];
  const draft = structuredClone(authored);
  if (lesson === 19) {
    draft.version = 'recovery-n4-minna-19-transfer-v1';
    draft.units[0].topicId = topic19;
    draft.units[0].exercise.id = 'recovery-transfer-n4-minna-19';
  }
  revise?.(draft.units[0].exercise);
  for (const [index, file] of recoveryTransferFiles.entries()) {
    const sourceId = 'nihongoai-' + file.slice(0, -5);
    const topicId = file === targetFile ? targetTopic : 'synthetic-topic-' + index;
    const exercise = file === targetFile ? draft.units[0].exercise : {
      id: 'synthetic-exercise-' + index, kind: 'input', ja: '', reviewUnlisted: true,
      prompt: 'Напиши простую фразу.', explanation: 'Учебный пример.',
      answers: ['犬がいます。', 'ネコがいます。'],
    };
    if (useReadingsOnAnotherTransfer && index === 0) {
      exercise.allowedReadings = [['犬', 'いぬ']];
      exercise.prompt += ' «Собака» — 犬（いぬ）.';
    }
    const content = file === targetFile ? draft : {
      version: 'synthetic-version-' + index,
      units: [{ topicId, title: 'Проба', intro: 'Синтетическая ситуация.', exercise }],
    };
    const skillIds = ['grammar', 'reading', 'writing'];
    topics.set(topicId, { id: topicId, level: 'N4', skillIds });
    for (const skillId of skillIds) byTopicSkill.set(recoveryPracticeKey(topicId, skillId), {
      topicId, skillId, id: topicId + '-' + skillId, version: content.version,
    });
    sources.push({ id: sourceId, title: 'Синтетический выпуск', format: 'json', editions: [{
      version: content.version, locator: 'knowledge/' + file, sha256: assessmentContentHash(content),
      rights: { status: 'approved', study: true, assessment: true, redistribution: true, evidence: 'Авторская синтетика.' },
      chapters: [{ id: 'n4', status: 'reviewed', fragments: [{
        id: exercise.id, status: 'verified', sha256: assessmentContentHash(exercise),
        position: { kind: 'json-pointer', pointer: '/units/0/exercise' },
      }] }],
    }] });
    if (file === targetFile) tamper?.(exercise);
    files.set(join(directory, file), JSON.stringify(content));
  }

  const io = t.mock.method(fs, 'readFileSync', file => {
    assert.ok(files.has(file), String(file));
    return files.get(file);
  });
  syncBuiltinESMExports();
  try {
    return loadRecoveryTransfers(directory, { formatVersion: 1, sources },
      { version, questions: new Map(), topics }, { byTopicSkill });
  } finally {
    io.mock.restore();
    syncBuiltinESMExports();
  }
}

test('В переносе 18 все подсказанные чтения сочетаются в полном ключе', t => {
  const check = loadTransfers(t).byTopic.get(topic18);
  const { exercise } = check;
  const canonical = exercise.answers[0];
  const pairs = exercise.allowedReadings;
  assert.equal(pairs.length, 5);
  for (const answer of exercise.answers) {
    const spellings = pairs.reduce((phrases, [written, reading]) => phrases.flatMap(phrase =>
      [phrase, phrase.replaceAll(written, reading)]), [answer]);
    for (const phrase of spellings) assert.equal(gradeRecoveryPractice(exercise, phrase), 'correct', phrase);
  }
  const withKana = canonical.replaceAll('星図', 'せいず').replaceAll('夜空', 'よぞら');
  assert.equal(gradeRecoveryPractice(exercise, withKana), 'correct');
  assert.equal(gradeRecoveryPractice(structuredClone(exercise), withKana), 'review');
  assert.equal(gradeRecoveryPractice({ ...exercise, id: 'synthetic-foreign-exercise' }, withKana), 'review');
  const publicView = publicRecoveryTransfer(check);
  assert.doesNotMatch(JSON.stringify(publicView), /"(?:allowedReadings|answers|explanation|expected)"\s*:/u);

  for (const [original, changed] of [
    ['撮ることができます', '撮ってもいいです'],
    ['作ることです', '作ることができます'],
    ['行く前に', '行った後で'],
    ['かばんに入れます', 'かばんから出します'],
    ['もらうことができます', 'もらうことができません'],
    ['受付でせいず', '図書館でせいず'],
  ]) {
    const contrast = withKana.replace(original, changed);
    assert.notEqual(contrast, withKana, original);
    assert.equal(gradeRecoveryPractice(exercise, contrast), 'review', contrast);
  }
  assert.equal(gradeRecoveryPractice(exercise, withKana.split('。')[0]), 'review');
});

test('Загрузчик отклоняет неоднозначные или неподписанные чтения, а также чтения чужого переноса', t => {
  for (const revise of [
    exercise => { exercise.allowedReadings = { 星図: 'せいず' }; },
    exercise => { exercise.allowedReadings = [['星図', 'セイズ']]; },
    exercise => { exercise.allowedReadings = [['図', 'せいず']]; },
    exercise => { exercise.allowedReadings.push(['星図', 'せいず']); },
    exercise => { exercise.prompt += ' «Другая лексема» — 成図（せいず）.'; },
    exercise => { exercise.allowedReadings.at(-1)[1] = 'ほしず'; },
    exercise => { exercise.answers[0] = exercise.answers[0].replace('星図', 'せいず'); },
    exercise => { exercise.answers[0] = exercise.answers[0].replace('星図', 'せ いず'); },
  ]) assert.throws(() => loadTransfers(t, { revise }), /Отложенная проверка темы/u);
  assert.throws(() => loadTransfers(t, { useReadingsOnAnotherTransfer: true }), /допустимые чтения не зарегистрированы/u);
  assert.throws(() => loadTransfers(t, { tamper: exercise => { exercise.allowedReadings.pop(); } }),
    /не совпадает с зарегистрированным фрагментом/u);
});

test('Для переноса 19 разрешена только точная пара файла и задания в новой редакции', t => {
  const archive = loadTransfers(t);
  assert.ok(!archive.byExercise.has('recovery-transfer-n4-minna-19'));
  const check = loadTransfers(t, { lesson: 19 }).byTopic.get(topic19);
  const { exercise } = check;
  assert.equal(gradeRecoveryPractice(exercise, exercise.answers[0].replace('星図', 'せいず')), 'correct');
  assert.equal(Object.hasOwn(publicRecoveryTransfer(check).exercises[0], 'allowedReadings'), false);
  assert.throws(() => loadTransfers(t, { lesson: 19, revise: exercise => { exercise.id = 'recovery-transfer-n4-minna-18'; } }),
    /допустимые чтения не зарегистрированы/u);
});
