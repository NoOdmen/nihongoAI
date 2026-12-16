import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { loadRecoveryBank } from '../lib/recovery-bank.mjs';
import { gradeRecoveryPractice, loadRecoveryPractice, publicRecoveryPractice,
  recoveryGuidedInputFile, recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = resolve(import.meta.dirname, '..');
const directory = join(root, 'knowledge');
const course = loadCourse(join(root, 'public', 'course.json'));
const registry = loadSourceRegistry(join(directory, 'sources.json'));
const coverage = loadCourseCoverage(join(directory, 'coverage.json'), course, verifyCourseAssessment(course, registry));
const diagnosis = loadRecoveryBank(join(directory, 'recovery.json'), coverage, registry);
const basics = 'recovery-practice-basics.json';
const advanced = 'recovery-practice-advanced.json';

test('Для каждой темы и навыка диагностики есть отдельный авторский учебный блок', () => {
  const practice = loadRecoveryPractice(directory, diagnosis, registry);
  const required = new Set([...diagnosis.questions.values()].map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  assert.equal(practice.blocks.size, 50);
  assert.deepEqual(new Set(practice.byTopicSkill.keys()), required);
  for (const level of ['N5', 'N4', 'N3', 'N2', 'N1']) {
    const writing = [...practice.blocks.values()].filter(block => block.level === level && block.exercise.reviewUnlisted);
    assert.ok(writing.length > 0, level);
    for (const block of writing) {
      assert.equal(block.skillId, 'writing');
      assert.equal(block.exercise.ja, '');
      assert.ok(block.exercise.answers.length >= 2);
      assert.notEqual(publicRecoveryPractice(block).exercise.prompt, block.example.ja);
    }
  }
});

test('Письмо принимает проверенные варианты, а незнакомую формулировку оставляет на разбор', () => {
  const practice = loadRecoveryPractice(directory, diagnosis, registry);
  const block = [...practice.blocks.values()].find(item => item.exercise.reviewUnlisted);
  assert.equal(gradeRecoveryPractice(block.exercise, '　' + block.exercise.answers[1] + '　'), 'correct');
  assert.equal(gradeRecoveryPractice(block.exercise, '文の作り方について質問があります。'), 'review');
  assert.equal(gradeRecoveryPractice(block.exercise, 'plain ASCII'), null);
  assert.equal(Object.hasOwn(publicRecoveryPractice(block).exercise, 'answers'), false);

  const choice = [...practice.blocks.values()].find(item => item.exercise.kind === 'choice').exercise;
  assert.equal(gradeRecoveryPractice(choice, choice.answers[0]), 'correct');
  assert.equal(gradeRecoveryPractice(choice, choice.options.find(option => option !== choice.answers[0])), 'incorrect');
});

test('В письменном восстановлении конечный вопросительный знак необязателен после вежливой формы', () => {
  const questions = ['ここは出口ですか', '何時に始まりますか', '見ていただけませんか', '一緒に行きましょうか'];
  for (const phrase of questions) {
    for (const keyMark of ['', '?', '？']) {
      const exercise = { id: 'polite-question', kind: 'input', reviewUnlisted: true, answers: [phrase + keyMark] };
      for (const enteredMark of ['', '?', '？']) {
        assert.equal(gradeRecoveryPractice(exercise, phrase + enteredMark), 'correct', phrase + enteredMark);
      }
    }
  }
});

test('Знак вопроса остаётся значимым для утверждений, слов и письменной истории библиотеки', () => {
  const input = { id: 'written-input', kind: 'input', reviewUnlisted: true };
  for (const phrase of ['これは水です', 'すいか', 'いいのか']) {
    const exercise = { ...input, answers: [phrase] };
    assert.equal(gradeRecoveryPractice(exercise, phrase), 'correct');
    assert.equal(gradeRecoveryPractice(exercise, phrase + '?'), 'review');
    assert.equal(gradeRecoveryPractice(exercise, phrase + '？'), 'review');
  }

  const librarySpecification = { answers: ['ここは出口ですか'], reviewUnlisted: true };
  assert.equal(gradeRecoveryPractice(librarySpecification, 'ここは出口ですか？'), 'review');
  assert.equal(gradeRecoveryPractice(librarySpecification, 'ここは出口ですか'), 'correct');
  assert.equal(gradeRecoveryPractice({ ...librarySpecification, kind: 'input' }, 'ここは出口ですか？'), 'review');
});

test('В письменном переносе правило затрагивает только конечный вопросительный знак', () => {
  const answer = 'これは見本ですか？係の人に確認します。自分で動かしてみてもいいですか';
  const exercise = { id: 'three-utterance-transfer', kind: 'input', reviewUnlisted: true, multiline: true, answers: [answer] };
  assert.equal(gradeRecoveryPractice(exercise, answer), 'correct');
  assert.equal(gradeRecoveryPractice(exercise, answer + '？'), 'correct');
  assert.equal(gradeRecoveryPractice(exercise, answer.replace('？', '?') + '?'), 'correct');
  assert.equal(gradeRecoveryPractice(exercise, answer.replace('？', '。')), 'review');
  assert.equal(gradeRecoveryPractice(exercise, answer.replace('確認します。', '確認します？')), 'review');
  assert.equal(gradeRecoveryPractice(exercise, answer + '??'), 'review');
  assert.equal(gradeRecoveryPractice(exercise, answer + '？。'), 'review');
});

test('Отдельный учебный ввод сохраняет исторический блок и показывает в его публичном представлении только доступность', () => {
  const practice = loadRecoveryPractice(directory, diagnosis, registry);
  const base = practice.byTopicSkill.get('n5-kana-and-input:kana');
  assert.equal(base.id, 'practice-n5-hiragana-no');
  assert.equal(base.version, 'recovery-practice-basics-v1');
  assert.match(base.explanation, /ね — ne/u);
  const published = publicRecoveryPractice(base);
  assert.equal(published.guidedInput, true);
  assert.doesNotMatch(JSON.stringify(published), /ね — ne|Сверьтесь|петелька|シマウマ|クレヨン/u);
  assert.equal(practice.guidedInputByBlock.size, 1);
  const input = practice.guidedInputByBlock.get(base.id);
  assert.equal(input.id, 'practice-n5-kana-confusable-forms');
  assert.equal(practice.blocks.has(input.id), false);
  assert.deepEqual(input.pairs.map(({ script, signs }) => [script, signs.map(({ reading, answer }) => [reading, answer])]), [
    ['hiragana', [['ne', 'ね'], ['re', 'れ']]],
    ['hiragana', [['nu', 'ぬ'], ['me', 'め']]],
    ['katakana', [['shi', 'シ'], ['tsu', 'ツ']]],
    ['katakana', [['so', 'ソ'], ['n', 'ン']]],
  ]);
  assert.match(input.ime, /У ン чтение n\..+через nn/u);
  assert.doesNotMatch(JSON.stringify(input.pairs).replace(/[【】]/gu, ''), /こねこ|れっしゃ|ぬの|つめ|シール|ツナ|ソーダ|リボン/u);
});

test('Учебный ввод требует зарегистрированный фрагмент с правами на поставку и отвергает изменение материала', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'nihongo-recovery-guided-input-'));
  try {
    for (const file of [basics, advanced, recoveryGuidedInputFile]) {
      await copyFile(join(directory, file), join(temp, file));
    }
    const restricted = structuredClone(registry);
    const source = restricted.sources.find(item => item.id === 'nihongoai-recovery-practice-kana-confusable');
    source.editions[0].rights.redistribution = false;
    assert.throws(() => loadRecoveryPractice(temp, diagnosis, restricted), /Учебный ввод не совпадает/u);
    const target = join(temp, recoveryGuidedInputFile);
    const input = JSON.parse(await readFile(target, 'utf8'));
    input.pairs[0].distinction += ' Изменение без сверки.';
    await writeFile(target, JSON.stringify(input), 'utf8');
    assert.throws(() => loadRecoveryPractice(temp, diagnosis, registry), /Учебный ввод не совпадает/u);
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Изменение авторского примера и перенос задания из диагностики закрывают сборку блока', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'nihongo-recovery-practice-content-'));
  try {
    await copyFile(join(directory, advanced), join(temp, advanced));
    const original = JSON.parse(await readFile(join(directory, basics), 'utf8'));
    const changed = structuredClone(original);
    changed.blocks[0].example.ru += ' Изменение без сверки.';
    await writeFile(join(temp, basics), JSON.stringify(changed), 'utf8');
    assert.throws(() => loadRecoveryPractice(temp, diagnosis, registry), /зарегистрированным фрагментом/u);

    const duplicate = [...diagnosis.questions.values()][0];
    original.blocks[0].exercise.prompt = duplicate.prompt;
    original.blocks[0].exercise.ja = duplicate.ja;
    await writeFile(join(temp, basics), JSON.stringify(original), 'utf8');
    assert.throws(() => loadRecoveryPractice(temp, diagnosis, registry), /повторяет уже опубликованное условие/u);
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
});
