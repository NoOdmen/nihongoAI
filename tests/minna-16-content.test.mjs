import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { phraseWithOptionalPunctuation } from '../lib/answer-format.mjs';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { validateExercise } from '../lib/course.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { recoveryScreen, verifyRecoveryBank } from '../lib/recovery-bank.mjs';
import { gradeRecoveryPractice } from '../lib/recovery-practice.mjs';

const topicId = 'n4-sequences-and-descriptions';
const skills = ['grammar', 'reading', 'writing'];
const prefix = 'recovery-n4-minna-16-';
const coverage = { levels: [{ id: 'N4', topics: [{
  id: topicId, title: 'Порядок действий и описание признаков', prerequisites: [],
  skills: skills.map(id => ({ id })),
}] }] };
const blocked = /ないでください|なくても|なければ|ないといけません|[っんいしき]たら|[んい]だら|[っいしき]たり|[んい]だり|ておいて|ておき|てしま|てもかま|もらえます|いただけ|ことができます|ことにし|たまま/u;
const read = kind => JSON.parse(readFileSync(new URL('../knowledge/' + prefix + kind + '.json', import.meta.url), 'utf8'));
const decks = new Map(skills.map(skill => [skill, read(skill)]));

function registeredBank(skill, content) {
  const stem = prefix + skill;
  const locator = 'knowledge/' + stem + '.json';
  const fragment = (item, pointer) => ({
    id: item.id, status: 'verified', sha256: assessmentContentHash(item), position: { kind: 'json-pointer', pointer },
  });
  const source = {
    id: 'nihongoai-' + stem, format: 'json', title: stem,
    editions: [{ version: content.version, locator, sha256: assessmentContentHash(content),
      rights: { status: 'approved', study: true, assessment: true, redistribution: true, evidence: 'Тестовый реестр авторского каталога.' },
      chapters: [{ id: 'n4', status: 'reviewed', fragments: [
        ...content.questions.map((question, index) => fragment(question, '/questions/' + index)),
        fragment(content.blocks[0], '/blocks/0'),
      ] }],
    }],
  };
  return verifyRecoveryBank(content, coverage, { formatVersion: 1, sources: [source] }, { sourceId: source.id, locator });
}

test('Minna I/2 16 содержит по четыре отдельные пробы и одному учебному блоку на навык', () => {
  for (const [skill, deck] of decks) {
    assert.equal(deck.version, prefix + skill + '-v1');
    assert.equal(deck.questions.length, 4);
    assert.equal(deck.blocks.length, 1);
    assert.doesNotMatch(JSON.stringify(deck), blocked);
    const bank = registeredBank(skill, deck);
    assert.equal(bank.questions.size, 4);
    for (const [index, raw] of deck.questions.entries()) {
      assert.equal(raw.id, prefix + skill + '-0' + (index + 1));
      assert.equal(raw.topicId, topicId);
      assert.equal(raw.skillId, skill);
      assert.equal(raw.kind, skill === 'writing' ? 'input' : 'choice');
      assert.equal(raw.reviewUnlisted, skill === 'writing' ? true : undefined);
      assert.ok(!raw.tutorHint);
      const exercise = bank.questions.get(raw.id);
      for (const answer of exercise.answers) assert.equal(gradeRecoveryPractice(exercise, answer), 'correct', raw.id);
      if (skill === 'writing') {
        assert.equal(raw.ja, '');
        assert.ok(!raw.answers.some(answer => raw.prompt.includes(phraseWithOptionalPunctuation(answer))), raw.id);
      } else {
        for (const option of exercise.options.filter(option => !exercise.answers.includes(option))) {
          assert.equal(gradeRecoveryPractice(exercise, option), 'incorrect', raw.id);
        }
      }
    }
    const [block] = deck.blocks;
    assert.equal(block.id, 'practice-n4-minna-16-' + skill);
    assert.equal(block.exercise.id, block.id + '-exercise');
    assert.equal(block.topicId, topicId);
    assert.equal(block.skillId, skill);
    assert.ok(block.title && block.explanation && block.example.ja && block.example.ru);
    validateExercise(block.exercise);
    for (const answer of block.exercise.answers) {
      assert.equal(gradeRecoveryPractice(block.exercise, answer), 'correct', block.id);
    }
  }
});

test('Порядок, явное завершение, признак части и связное описание проверяются раздельно', () => {
  const { questions: grammar } = decks.get('grammar');
  const { questions: reading } = decks.get('reading');
  const { questions: writing } = decks.get('writing');
  assert.deepEqual(grammar.map(question => question.answers[0]), ['選んで', '食べてから', 'が', '小さくて・きれいで']);
  const readingModels = [/開けて、中を見ます/u, /説明を読んでから、名前を書きます/u, /この教室は窓が大きいです/u, /学生で、親切です/u];
  for (const [index, model] of readingModels.entries()) assert.match(reading[index].ja, model);
  for (const answer of writing[0].answers) {
    assert.match(answer, /[洗あ]ら?って.*[干ほ]します/u);
    assert.doesNotMatch(answer, /から/u);
  }
  for (const answer of writing[1].answers) assert.match(answer, /[開あ]けてから.*[入は]い?ります/u);
  for (const answer of writing[2].answers) assert.match(answer, /(?:町|まち)は.+が(?:広|ひろ)いです/u);
  for (const answer of writing[3].answers) assert.match(answer, /(?:会社員|かいしゃいん)で.*(?:明|あか)るくて/u);
  const wrong = [
    ['シャツを干して、洗います。', 'シャツを洗います。'],
    ['鍵でドアを開けて、中に入ります。', '中に入ってから、ドアを開けます。'],
    ['この町は広いです。'],
    ['ユキさんは会社員です。明るいです。親切です。'],
  ];
  for (const [index, cases] of wrong.entries()) {
    for (const answer of cases) assert.equal(gradeRecoveryPractice(writing[index], answer), 'review', answer);
  }
});

test('Перенос требует четыре сообщения и отклоняет перестановку действий', () => {
  const transfer = read('transfer');
  assert.equal(transfer.version, prefix + 'transfer-v1');
  assert.equal(transfer.units.length, 1);
  const [{ topicId: linkedTopic, title, intro, exercise }] = transfer.units;
  assert.equal(linkedTopic, topicId);
  assert.ok(title && intro);
  assert.deepEqual([exercise.id, exercise.kind, exercise.ja, exercise.reviewUnlisted, exercise.multiline],
    ['recovery-transfer-n4-minna-16', 'input', '', true, true]);
  assert.match(exercise.prompt, /「。」/u);
  assert.doesNotMatch(JSON.stringify(transfer), blocked);
  validateExercise(exercise);
  for (const answer of exercise.answers) {
    const lines = answer.split('。').filter(Boolean);
    assert.equal(lines.length, 4);
    assert.match(lines[0], /(?:書|か)いて.*(?:貼|は)ります/u);
    assert.doesNotMatch(lines[0], /から/u);
    assert.match(lines[1], /(?:沸|わ)かしてから.*(?:入|い)れます/u);
    assert.match(lines[2], /(?:机|つくえ)は.*(?:引き出し|ひきだし)が(?:深|ふか)いです/u);
    assert.match(lines[3], /(?:二階|にかい)で.*(?:明|あか)るくて.*(?:静|しず)かで.*(?:広|ひろ)いです/u);
    assert.equal(gradeRecoveryPractice(exercise, answer), 'correct');
    for (const [index] of lines.entries()) {
      const incomplete = lines.filter((_, position) => position !== index).join('。');
      assert.equal(gradeRecoveryPractice(exercise, incomplete), 'review');
    }
  }
  const [accepted] = exercise.answers;
  for (const [from, to] of [
    ['紙に部屋の番号を書いて、ドアに貼ります', '紙をドアに貼って、部屋の番号を書きます'],
    ['水を沸かしてから、お茶を入れます', 'お茶を入れてから、水を沸かします'],
    ['沸かしてから', '沸かして'],
    ['この机は引き出しが深いです', 'この机は深いです'],
    ['二階で、明るくて、静かで、広いです', '二階です。明るいです。静かです。広いです'],
  ]) {
    const wrong = accepted.replace(from, to);
    assert.notEqual(wrong, accepted);
    assert.equal(gradeRecoveryPractice(exercise, wrong), 'review');
  }
});

test('Задания урока дают новые экраны, а ключи практики не выдаются среди самостоятельных проб', () => {
  const root = resolve(import.meta.dirname, '..');
  const { recoveryBank, recoveryPractice, recoveryTransfers } = loadLearningContent(root);
  const { exercise: transfer } = read('transfer').units[0];
  const lesson = [...[...decks.values()].flatMap(deck => [...deck.questions, deck.blocks[0].exercise]), transfer];
  const ids = new Set(lesson.map(item => item.id));
  assert.equal(ids.size, 16);
  const prior = [
    ...recoveryBank.questions.values(), ...[...recoveryPractice.blocks.values()].map(block => block.exercise),
    ...[...recoveryTransfers.byExercise.values()].map(unit => unit.exercise),
  ].filter(item => !ids.has(item.id));
  const screens = new Set(prior.map(recoveryScreen));
  const keys = new Map();
  for (const exercise of lesson) {
    const screen = recoveryScreen(exercise);
    assert.ok(!screens.has(screen), exercise.id);
    screens.add(screen);
    for (const key of new Set(exercise.answers.map(phraseWithOptionalPunctuation))) {
      assert.ok(!keys.has(key), exercise.id + ': ' + key);
      keys.set(key, exercise.id);
    }
  }
});
