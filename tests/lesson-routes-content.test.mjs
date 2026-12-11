import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { grade, loadCourse, normalizeAnswer } from '../lib/course.mjs';
import { loadLessonRoutes, verifyLessonRoutes } from '../lib/lesson-routes.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = resolve(import.meta.dirname, '..');
const filename = resolve(root, 'knowledge/lesson-routes.json');
const course = loadCourse(resolve(root, 'public/course.json'));
const registry = () => loadSourceRegistry(resolve(root, 'knowledge/sources.json'));
const content = () => JSON.parse(readFileSync(filename, 'utf8'));

test('Урок о встрече даёт связные этапы, отдельные задания и проверяемые варианты фраз', () => {
  const routes = loadLessonRoutes(filename, course, registry());
  assert.deepEqual([...routes.keys()], ['meeting-plans']);
  const { version, words, kanji, grammar, reinforcement, delayed } = routes.get('meeting-plans');
  assert.equal(version, 'meeting-route-v1');
  assert.equal(words.checks.length, 2);
  assert.deepEqual(kanji.checks.map(({ wordId, answers }) => [wordId, answers[0]]), [
    ['meeting-word-what-time', 'なんじ'],
    ['meeting-word-library', 'としょかん'],
  ]);
  assert.deepEqual(grammar.checks.map(({ id, answers }) => [id, answers[0]]), [
    ['meeting-check-grammar-place', 'で'],
    ['meeting-check-grammar-time', 'に'],
    ['meeting-check-grammar-place-question', 'どこで'],
  ]);
  assert.match(grammar.explanation, /何時に会いますか/u);
  assert.match(grammar.explanation, /どこで会いますか/u);
  assert.ok(kanji.cards.every(card => words.cards.some(word => word.id === card.wordId && word.term.includes(card.character))));
  const charsInWords = words.cards.flatMap(({ term }) => term.match(/\p{Script=Han}/gu) ?? []);
  assert.deepEqual(new Set(kanji.cards.map(({ character }) => character)), new Set(charsInWords));
  assert.deepEqual(
    kanji.cards.filter(({ character }) => '三四五'.includes(character)).map(({ character, wordId, reading }) => [character, wordId, reading]),
    [['三', 'meeting-word-three', 'さん'], ['四', 'meeting-word-four', 'よ'], ['五', 'meeting-word-five', 'ご']],
  );
  assert.deepEqual(grammar.example.find(token => token.text === '会'),
    { text: '会', reading: 'あ', wordId: 'meeting-word-meet' });
  assert.equal(grade(reinforcement, '四時に駅の前で会いましょう。'), true);
  assert.equal(grade(reinforcement, '駅の前で、4時に会いましょう。'), true);
  assert.equal(grade(reinforcement, '四時にえきの前で会いましょう。'), true);
  assert.equal(grade(reinforcement, '駅の前でよじに会いましょう。'), true);
  assert.equal(grade(delayed, '図書館の前で五時に会いましょう。'), true);
  assert.equal(grade(delayed, '五時に図書館のまえで会いましょう。'), true);
  assert.equal(grade(delayed, 'ごじに図書館の前で会いましょう。'), true);
  assert.equal(grade(delayed, '四時に駅の前で会いましょう。'), false);
  assert.equal(delayed.source.position.pointer, '/routes/0/delayed');
});

test('Открытые задания различают проверенные написания, однозначные ошибки и свободный вариант', () => {
  const { reinforcement, delayed } = loadLessonRoutes(filename, course, registry()).get('meeting-plans');
  for (const [question, knownMistakes] of [
    [reinforcement, ['こんにちは。', '五時に駅の前で会いましょう。', '四時で駅の前に会いましょう。']],
    [delayed, ['こんにちは。', '四時に図書館の前で会いましょう。', '五時で図書館の前に会いましょう。']],
  ]) {
    assert.ok(knownMistakes.every(answer => question.mistakes.includes(answer)));
    const accepted = new Set(question.answers.map(normalizeAnswer));
    assert.ok(question.mistakes.every(answer => !accepted.has(normalizeAnswer(answer))));
    assert.ok(!question.answers.includes('駅の前で午後四時に待ち合わせましょう。'));
    assert.ok(!question.mistakes.includes('駅の前で午後四時に待ち合わせましょう。'));
  }
});

test('Загрузчик отклоняет неверную связь, раскрытие чтения и одинаковое закрепление', () => {
  const wrongWord = content();
  wrongWord.routes[0].kanji.cards[0].wordId = 'meeting-word-library';
  assert.throws(() => verifyLessonRoutes(wrongWord, course), /карточка кандзи/u);

  const leakedReading = content();
  leakedReading.routes[0].kanji.checks[0].ja = '何時（なんじ）に会いますか。';
  assert.throws(() => verifyLessonRoutes(leakedReading, course), /раскрывает ответ/u);

  const unrelatedReading = content();
  unrelatedReading.routes[0].kanji.checks[0].wordId = 'meeting-word-library';
  assert.throws(() => verifyLessonRoutes(unrelatedReading, course), /не связана с проверяемым словом/u);

  const duplicate = content();
  duplicate.routes[0].delayed.answers = duplicate.routes[0].reinforcement.answers;
  assert.throws(() => verifyLessonRoutes(duplicate, course), /нужен новый контекст/u);

  const leakedPhrase = content();
  leakedPhrase.routes[0].reinforcement.prompt += ' 会いましょう。';
  assert.throws(() => verifyLessonRoutes(leakedPhrase, course), /без готовой японской формы/u);

  const contradictory = content();
  contradictory.routes[0].reinforcement.mistakes.push('４時に 駅の前で 会いましょう！');
  assert.throws(() => verifyLessonRoutes(contradictory, course), /список известных ошибок/u);
});

test('Реестр закрывает изменённую, перемещённую или недопущенную оценку', () => {
  const changed = content();
  changed.routes[0].delayed.explanation += ' Изменено.';
  assert.throws(() => verifyLessonRoutes(changed, course, registry()), /зарегистрированным фрагментом/u);

  const moved = content();
  moved.routes[0].kanji.checks.reverse();
  assert.throws(() => verifyLessonRoutes(moved, course, registry()), /зарегистрированным фрагментом/u);

  const restricted = registry();
  restricted.sources.find(source => source.id === 'nihongoai-lesson-routes').editions[0].rights.redistribution = false;
  assert.throws(() => loadLessonRoutes(filename, course, restricted), /отсутствует допуск/u);
});
