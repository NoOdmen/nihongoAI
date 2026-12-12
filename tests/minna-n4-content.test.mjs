import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { phraseWithOptionalPunctuation } from '../lib/answer-format.mjs';
import { validateExercise } from '../lib/course.mjs';
import { recoveryScreen, verifyRecoveryBank } from '../lib/recovery-bank.mjs';
import { gradeRecoveryPractice } from '../lib/recovery-practice.mjs';

const skills = ['grammar', 'reading', 'writing'];
const topics = new Map([
  [14, { id: 'n4-requests-help-and-actions', title: 'Просьба, помощь и действие сейчас' }],
  [15, { id: 'n4-permission-and-state', title: 'Разрешение, запрет и состояние' }],
]);
const forms = new Map([
  [14, [/てください|でください/u, /ましょうか/u, /ています|でいます/u]],
  [15, [/てもいいですか|でもいいですか/u, /てはいけません|ではいけません/u, /住んでいます|すんでいます|持っています|もっています|知っています|しっています|結婚しています/u]],
]);
const coverage = { levels: [{ id: 'N4', topics: [...topics.values()].map(topic => ({
  ...topic, prerequisites: [], skills: skills.map(id => ({ id })),
})) }] };
const read = (lesson, kind) => {
  const stem = 'recovery-n4-minna-' + lesson + '-' + kind;
  const file = 'knowledge/' + stem + '.json';
  return { stem, file, content: JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8')) };
};
const blocked = /ないでください|なくても|なければ|ないといけません|[っんいしき]たら|[んい]だら|[てで]から|[っいしき]たり|[んい]だり|ておいて|ておき|てしま|てもかま|もらえます|いただけ|ことができます|ことにし|たまま/u;
const canonical = answer => phraseWithOptionalPunctuation(answer).replace(/\?$/u, '');

function sourceFor({ stem, file, content }) {
  const fragments = content.questions.map((question, index) => ({
    id: question.id, status: 'verified', sha256: assessmentContentHash(question),
    position: { kind: 'json-pointer', pointer: '/questions/' + index },
  }));
  return {
    id: 'nihongoai-' + stem, format: 'json', title: stem,
    editions: [{ version: content.version, locator: file, sha256: assessmentContentHash(content),
      rights: { status: 'approved', study: true, assessment: true, redistribution: true, evidence: 'Тестовый реестр авторского каталога.' },
      chapters: [{ id: 'n4', status: 'reviewed', fragments }],
    }],
  };
}

test('Minna I/2 14–15 содержит по четыре отдельные пробы на навык и проверяет все цели каждого урока', () => {
  for (const [lesson, topic] of topics) {
    const models = forms.get(lesson);
    for (const skill of skills) {
      const catalog = read(lesson, skill);
      const { content, stem, file } = catalog;
      assert.equal(content.version, stem + '-v1');
      assert.equal(content.questions.length, 4);
      assert.equal(content.blocks.length, 1);
      const source = sourceFor(catalog);
      const bank = verifyRecoveryBank(content, coverage, { formatVersion: 1, sources: [source] },
        { sourceId: source.id, locator: file });
      assert.equal(bank.questions.size, 4);
      for (const [index, raw] of content.questions.entries()) {
        assert.equal(raw.id, stem + '-0' + (index + 1));
        assert.equal(raw.topicId, topic.id);
        assert.equal(raw.skillId, skill);
        assert.equal(raw.kind, skill === 'writing' ? 'input' : 'choice');
        assert.equal(raw.reviewUnlisted, skill === 'writing' ? true : undefined);
        assert.ok(!raw.tutorHint);
        const exercise = bank.questions.get(raw.id);
        for (const answer of exercise.answers) assert.equal(gradeRecoveryPractice(exercise, answer), 'correct', raw.id);
        if (skill === 'writing') {
          assert.equal(raw.ja, '');
          assert.ok(!raw.answers.some(answer => raw.prompt.includes(canonical(answer))), raw.id);
          assert.equal(gradeRecoveryPractice(exercise, 'これは本です。'), 'review', raw.id);
        } else {
          for (const wrong of exercise.options.filter(option => !exercise.answers.includes(option))) {
            assert.equal(gradeRecoveryPractice(exercise, wrong), 'incorrect', raw.id);
          }
        }
      }
      for (const model of models) {
        assert.ok(content.questions.some(question => (skill === 'reading' ? [question.ja] : question.answers)
          .some(line => model.test(line))), file + ': ' + model);
      }
      assert.doesNotMatch(JSON.stringify(content), blocked, file);
      if (lesson === 14) assert.doesNotMatch(JSON.stringify(content), /[てで]もいいです|[てで]はいけません/u, file);
      const [block] = content.blocks;
      assert.equal(block.id, 'practice-n4-minna-' + lesson + '-' + skill);
      assert.equal(block.exercise.id, block.id + '-exercise');
      assert.equal(block.topicId, topic.id);
      assert.equal(block.skillId, skill);
      assert.ok(block.title && block.explanation && block.example.ja && block.example.ru);
      validateExercise(block.exercise);
      assert.equal(block.exercise.reviewUnlisted, skill === 'writing' ? true : undefined);
      for (const answer of block.exercise.answers) {
        assert.equal(gradeRecoveryPractice(block.exercise, answer), 'correct', block.id);
      }
    }
  }
});

test('Учебные, независимые и отложенные задания имеют разные экраны и ключи', () => {
  const exerciseIds = new Set();
  const screens = new Set();
  const keys = new Map();
  for (const lesson of topics.keys()) {
    const decks = skills.map(skill => read(lesson, skill).content);
    const { exercise } = read(lesson, 'transfer').content.units[0];
    for (const question of [...decks.flatMap(deck => [...deck.questions, deck.blocks[0].exercise]), exercise]) {
      assert.ok(!exerciseIds.has(question.id), question.id);
      exerciseIds.add(question.id);
      const screen = recoveryScreen(question);
      assert.ok(!screens.has(screen), question.id);
      screens.add(screen);
      for (const answer of new Set(question.answers.map(canonical))) {
        assert.ok(!keys.has(answer), question.id + ' и ' + keys.get(answer) + ': ' + answer);
        keys.set(answer, question.id);
      }
    }
  }
  assert.equal(exerciseIds.size, 32);
});

test('Письмо не засчитывает подмену роли, текущего действия или требуемой формы', () => {
  for (const [lesson, wrongAnswers] of [
    [14, ['テレビを消します。', '箱を下ろしてください。', 'いま店の前で友だちを待ちます。', 'コップはトレーの上です。']],
    [15, ['この窓を開けますか。', 'この部屋で食べます。', '姉は京都に住みます。', '先生の電話番号は何ですか。']],
  ]) {
    const { questions } = read(lesson, 'writing').content;
    for (const [index, question] of questions.entries()) {
      assert.equal(gradeRecoveryPractice(question, wrongAnswers[index]), 'review', question.id);
    }
  }
  assert.equal(gradeRecoveryPractice(read(14, 'writing').content.questions[1], '箱を下ろしましょうか？'), 'correct');
  assert.equal(gradeRecoveryPractice(read(15, 'writing').content.questions[0], 'この窓を開けてもいいですか？'), 'correct');
});

test('Новые ситуации переноса требуют всех трёх действий урока', () => {
  for (const [lesson, topic] of topics) {
    const { content, stem, file } = read(lesson, 'transfer');
    assert.equal(content.version, stem + '-v1');
    assert.equal(content.units.length, 1);
    const [unit] = content.units;
    const { exercise } = unit;
    assert.equal(unit.topicId, topic.id);
    assert.ok(unit.title && unit.intro);
    assert.deepEqual([exercise.id, exercise.kind, exercise.ja, exercise.reviewUnlisted, exercise.multiline],
      ['recovery-transfer-n4-minna-' + lesson, 'input', '', true, true]);
    validateExercise(exercise);
    assert.doesNotMatch(JSON.stringify(content), blocked, file);
    assert.ok(exercise.answers.length >= 2 && exercise.answers.some(answer => answer.includes('？')));
    const models = lesson === 14 ? [forms.get(14)[2], forms.get(14)[0], forms.get(14)[1]]
      : [forms.get(15)[2], forms.get(15)[0], forms.get(15)[1]];
    for (const answer of exercise.answers) {
      const lines = answer.split(/[。？]/u).filter(Boolean);
      assert.equal(lines.length, 3, answer);
      for (const [index, model] of models.entries()) assert.match(lines[index], model);
      assert.equal(gradeRecoveryPractice(exercise, answer), 'correct');
      for (const [index] of lines.entries()) {
        const incomplete = lines.filter((_, position) => position !== index).join('。');
        assert.equal(gradeRecoveryPractice(exercise, incomplete), 'review');
      }
    }
  }
  const requests = read(14, 'transfer').content.units[0].exercise;
  for (const substitute of ['弾きます', '住んでいます']) {
    assert.equal(gradeRecoveryPractice(requests, requests.answers[0].replace('弾いています', substitute)), 'review');
  }
  assert.equal(gradeRecoveryPractice(requests, requests.answers[0].replace('閉めましょうか', '閉めてください')), 'review');
  const state = read(15, 'transfer').content.units[0].exercise;
  assert.equal(gradeRecoveryPractice(state, state.answers[0].replace('住んでいます', '行きます')), 'review');
  assert.equal(gradeRecoveryPractice(state, state.answers[0].replace('使ってもいいですか', '使います')), 'review');
  assert.equal(gradeRecoveryPractice(state, state.answers[0].replace('飲んではいけません', '飲みません')), 'review');
});
