import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { phraseWithOptionalPunctuation } from '../lib/answer-format.mjs';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { normalizeAnswer } from '../lib/course.mjs';
import { recoveryScreen, verifyRecoveryBank } from '../lib/recovery-bank.mjs';
import { recoveryView } from '../lib/recovery-flow.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { gradeRecoveryPractice } from '../lib/recovery-practice.mjs';
import { allowsSourceAssessment, findSourceFragment, loadSourceRegistry } from '../lib/source-registry.mjs';

const file = name => new URL('../knowledge/' + name + '.json', import.meta.url);
const read = name => JSON.parse(readFileSync(file(name), 'utf8'));
const registry = loadSourceRegistry(fileURLToPath(file('sources')));
const coverage = read('coverage');
const blanks = question => ((question.ja ?? '').match(/[＿_]{2,}/gu) ?? []).length;
const { recoveryBank } = loadLearningContent(fileURLToPath(new URL('../', import.meta.url)));
const cases = [
  {
    lesson: 13, level: 'N5', topicId: 'n5-wishes-and-purpose', practice: 'wishes',
    original: 'recovery-n5-wishes-grammar', transfer: 'recovery-n5-wishes-transfer',
    groups: ['item-action', 'purpose', 'question-negative'],
    misses: [
      ['ほしい', 'ほしい 入れます', 'ほしくない 入れたい', 'ほしい 入れたくない'],
      ['取ります', '取りたい', '取りを'],
      ['休みたい', '休みたい 休みたい', '休みたくない 休みたくない', '休みます 休みたくない'],
    ],
  },
  {
    lesson: 14, level: 'N4', topicId: 'n4-requests-help-and-actions', practice: 'requests',
    original: 'recovery-n4-minna-14-grammar', transfer: 'recovery-n4-minna-14-transfer',
    groups: ['request', 'offer', 'ongoing'],
    misses: [
      ['集めましょうか', '集めています'],
      ['並べてください', '並べています'],
      ['待ってください', '待ちます'],
    ],
  },
  {
    lesson: 15, level: 'N4', topicId: 'n4-permission-and-state', practice: 'permission',
    original: 'recovery-n4-minna-15-grammar', transfer: 'recovery-n4-minna-15-transfer',
    groups: ['permission', 'prohibition', 'state'],
    misses: [
      ['掛けてはいけません', '掛けましょうか'],
      ['鳴らしてもいいです', '鳴らします'],
      ['ラケットを持ちます', 'ラケットがあります'],
    ],
  },
  {
    lesson: 16, level: 'N4', topicId: 'n4-sequences-and-descriptions', practice: 'sequence',
    original: 'recovery-n4-minna-16-grammar', transfer: 'recovery-n4-minna-16-transfer',
    groups: ['sequence', 'after', 'part', 'attributes'],
    misses: [
      ['抜く', '抜かないで'],
      ['合わせて', '合わせる前に'],
      ['が', 'この水筒が口を広いです', 'この水筒は口が狭いです'],
      ['この猫は黒いで元気で小さいです', 'この猫は黒くて元気くて小さいです'],
    ],
  },
  {
    lesson: 17, level: 'N4', topicId: 'n4-negative-requests-and-obligations', practice: 'obligations',
    original: 'recovery-n4-minna-17-grammar', transfer: 'recovery-n4-minna-17-transfer',
    groups: ['refrain', 'obligation', 'optional', 'deadline'],
    misses: [
      ['結んでください', '結びません'],
      ['返さなくてもいいです', '返しません'],
      ['読まなければなりません', '読んではいけません'],
      ['まで までに', 'までに までに', 'まで'],
    ],
  },
];

for (const lesson of cases) {
  const { level, topicId, practice, original, transfer, groups, misses } = lesson;
  const name = 'recovery-minna-' + lesson.lesson + '-grammar-recheck';
  const content = read(name);
  const scope = { levels: [{ id: level, topics: [coverage.topics.find(topic => topic.id === topicId)] }] };
  const locator = 'knowledge/' + name + '.json';
  const sourceId = 'nihongoai-' + name;
  const old = [
    ...read(original).questions,
    ...read(transfer).units.map(unit => unit.exercise),
    ...['start', 'core', 'application', 'assessment'].flatMap(section => read(practice + '-' + section).items),
  ];
  const oldScreens = new Set(old.map(question => recoveryScreen({ ...question, ja: question.ja ?? '' })));

  test(name + ' · допущенные источники и свежие задания', () => {
    assert.equal(content.version, name + '-v1');
    assert.deepEqual(Object.keys(content).sort(), ['questions', 'version']);
    const bank = verifyRecoveryBank(content, scope, registry, { sourceId, locator });
    assert.equal(bank.questions.size, groups.length * 2);
    for (const [index, question] of content.questions.entries()) {
      const suffix = index % 2 === 0 ? '-01' : '-02';
      assert.equal(question.id, 'grammar-minna-' + lesson.lesson + '-' + groups[Math.floor(index / 2)] + suffix);
      assert.equal(question.kind, suffix === '-01' ? 'choice' : 'input');
      assert.equal(question.skillId, 'grammar');
      assert.ok(!oldScreens.has(recoveryScreen(question)));
      if (question.kind === 'choice') {
        const key = phraseWithOptionalPunctuation(question.answers[0]);
        const duplicate = old.find(previous => blanks(previous) === blanks(question) &&
          previous.answers.some(answer => phraseWithOptionalPunctuation(answer) === key));
        assert.ok(!duplicate, question.id + ' повторяет ключ ' + duplicate?.id);
      }
      const match = findSourceFragment(registry, bank.questions.get(question.id).source);
      assert.ok(allowsSourceAssessment(match, { bundled: true }));
      assert.equal(match.edition.sha256, assessmentContentHash(content));
      assert.equal(match.fragment.position.pointer, '/questions/' + index);
      assert.equal(match.fragment.sha256, assessmentContentHash(question));
    }
  });

  test(name + ' · все ключи засчитываются, подмены отклоняются', () => {
    const bank = recoveryBank;
    for (const [index, question] of content.questions.entries()) {
      for (const answer of question.answers) assert.equal(gradeRecoveryPractice(question, answer), 'correct', question.id);
      if (question.id === 'grammar-minna-16-attributes-02') {
        for (const answer of ['この猫は、黒くて元気で小さいです。', 'この猫は黒くて、元気で小さいです。']) {
          assert.equal(gradeRecoveryPractice(question, answer), 'correct', question.id);
        }
      }
      if (question.kind === 'choice') {
        for (const option of question.options.filter(option => !question.answers.includes(option))) {
          assert.equal(gradeRecoveryPractice(question, option), 'incorrect', question.id);
        }
      } else {
        assert.match(question.ja, /＿＿/u);
        for (const answer of question.answers) {
          assert.ok(!normalizeAnswer(question.ja + question.prompt).includes(normalizeAnswer(answer)), question.id);
        }
        for (const bad of misses[Math.floor(index / 2)]) {
          assert.equal(gradeRecoveryPractice(question, bad), 'incorrect', question.id);
        }
      }
      const state = { step: 'question', skillId: 'grammar', bankVersion: bank.version, exerciseId: question.id,
        targetTopicId: topicId, currentLevel: level, startLevel: level, attempts: [], targetLimit: 2 };
      assert.equal(recoveryView(bank, state, 'grammar', level).question, undefined);
      const pairStart = index - index % 2;
      state.grammarRecheckIds = content.questions.slice(pairStart, pairStart + 2).map(item => item.id);
      state.practice = false;
      if (index % 2) state.attempts = [{ exerciseId: state.grammarRecheckIds[0], practice: false, status: 'correct' }];
      const publicQuestion = recoveryView(bank, state, 'grammar', level).question;
      assert.equal(publicQuestion.id, question.id);
      assert.equal(publicQuestion.answers, undefined);
      assert.equal(publicQuestion.explanation, undefined);
    }
  });
}
