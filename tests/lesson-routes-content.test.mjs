import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { grade, loadCourse } from '../lib/course.mjs';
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
  const { words, kanji, grammar, reinforcement, delayed } = routes.get('meeting-plans');
  assert.equal(words.checks.length, 2);
  assert.equal(kanji.checks.length, 2);
  assert.equal(grammar.checks.length, 1);
  assert.ok(kanji.cards.every(card => words.cards.some(word => word.id === card.wordId && word.term.includes(card.character))));
  assert.deepEqual(grammar.example.find(token => token.text === '会'),
    { text: '会', reading: 'あ', wordId: 'meeting-word-meet' });
  assert.equal(grade(reinforcement, '四時に駅の前で会いましょう。'), true);
  assert.equal(grade(reinforcement, '駅の前で、4時に会いましょう。'), true);
  assert.equal(grade(delayed, '図書館の前で五時に会いましょう。'), true);
  assert.equal(grade(delayed, '四時に駅の前で会いましょう。'), false);
  assert.equal(delayed.source.position.pointer, '/routes/0/delayed');
});

test('Загрузчик отклоняет неверную связь, раскрытие чтения и одинаковое закрепление', () => {
  const wrongWord = content();
  wrongWord.routes[0].kanji.cards[0].wordId = 'meeting-word-library';
  assert.throws(() => verifyLessonRoutes(wrongWord, course), /карточка кандзи/u);

  const leakedReading = content();
  leakedReading.routes[0].kanji.checks[0].ja = '何時（なんじ）に会いますか。';
  assert.throws(() => verifyLessonRoutes(leakedReading, course), /раскрывает ответ/u);

  const duplicate = content();
  duplicate.routes[0].delayed.answers = duplicate.routes[0].reinforcement.answers;
  assert.throws(() => verifyLessonRoutes(duplicate, course), /нужен новый контекст/u);

  const leakedPhrase = content();
  leakedPhrase.routes[0].reinforcement.prompt += ' 会いましょう。';
  assert.throws(() => verifyLessonRoutes(leakedPhrase, course), /без готовой японской формы/u);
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
