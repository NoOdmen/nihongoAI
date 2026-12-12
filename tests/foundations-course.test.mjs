import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { grade } from '../lib/course.mjs';
import { foundationRouteState, loadFoundations, verifyFoundations } from '../lib/foundations-course.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = resolve(import.meta.dirname, '..');
const filename = join(root, 'knowledge/foundations.json');
const registry = () => loadSourceRegistry(join(root, 'knowledge/sources.json'));
const content = () => JSON.parse(readFileSync(filename, 'utf8'));

test('Начальные упражнения сверяются по источнику, а в браузер уходит форма без ключей', () => {
  const course = loadFoundations(filename, registry());
  assert.deepEqual(course.units.map(({ id }) => id), ['hiragana-vowels', 'katakana-vowels', 'first-phrases']);
  assert.equal(course.questions.size, 8);
  for (const [unitIndex, unit] of course.units.entries()) {
    for (const [exerciseIndex, item] of unit.exercises.entries()) {
      assert.deepEqual(Object.keys(item).sort(), item.kind === 'choice'
        ? ['id', 'ja', 'kind', 'options', 'prompt'] : ['id', 'ja', 'kind', 'prompt']);
      const { exercise, source } = course.questions.get(item.id);
      assert.equal(grade(exercise, exercise.answers[0]), true);
      assert.equal(source.fragmentId, item.id);
      assert.equal(source.chapterId, unit.id);
      assert.equal(source.position.pointer, `/units/${unitIndex}/exercises/${exerciseIndex}`);
    }
  }
});

test('Подмена задания или диапазона прав закрывает курс до выдачи', () => {
  const changed = content();
  changed.units[0].exercises[0].explanation = 'Подменённый разбор.';
  assert.throws(() => verifyFoundations(changed, registry()), /зарегистрированным фрагментом/u);
  const localOnly = registry();
  const source = localOnly.sources.find(item => item.id === 'nihongoai-foundations');
  source.editions[0].rights.redistribution = false;
  assert.throws(() => verifyFoundations(content(), localOnly), /отсутствует допуск/u);
});

test('Начальный маршрут охватывает по 46 знаков и даёт печатный и звуковой разбор слов', () => {
  const { foundations: legacy, foundationsRoute: route } = loadLearningContent(root);
  const expected = [
    ['hiragana', 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん'],
    ['katakana', 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン'],
  ];
  assert.deepEqual(route.units.slice(0, 2).map(unit => unit.id), ['hiragana-vowels', 'katakana-vowels']);
  assert.equal(route.units.at(-1).id, 'first-phrases');
  for (const [prefix, alphabet] of expected) {
    const units = route.units.filter(unit => unit.id.startsWith(prefix));
    assert.equal(units.flatMap(unit => unit.examples.map(item => item.ja)).join(''), alphabet);
    for (const unit of units.filter(unit => unit.probeId)) {
      const [probe, practice] = unit.exercises.map(({ id }) => route.questions.get(id).exercise);
      assert.equal(probe.kind, 'input');
      assert.equal(practice.kind, 'input');
      assert.notEqual(probe.answers[0], practice.answers[0]);
      assert.deepEqual([...probe.answers[0]].sort(), unit.examples.map(({ ja }) => ja).sort());
    }
  }
  for (const unit of route.units.filter(item => item.id.startsWith('reading-'))) {
    assert.ok(unit.examples.every(example => example.breakdown && example.reading));
    assert.ok(unit.examples.some(example => example.audio));
    assert.deepEqual(unit.exercises.map(question => question.answerLanguage), ['en', 'ja']);
    for (const question of unit.exercises) {
      assert.ok(!Object.hasOwn(question, 'answers'));
      const { exercise } = route.questions.get(question.id);
      assert.ok(unit.examples.every(({ ja }) => ja !== exercise.ja && !exercise.answers.includes(ja)));
      assert.ok(!unit.intro.includes(exercise.ja));
    }
  }
  const recordings = route.units.flatMap(unit => unit.examples.filter(item => item.audio));
  assert.deepEqual(recordings.map(({ ja }) => ja), ['えき', 'おと', 'おっと', 'としょかん', 'おばさん', 'おばあさん']);
  assert.ok(recordings.every(({ audio }) => audio.url.startsWith('/audio/') &&
    (audio.source?.license === 'CC BY 4.0' || audio.label.includes('VOICEVOX Nemo'))));
  const wrongEdition = foundationRouteState(route, version => version === legacy.version
    ? { attemptRevisions: { 'hiragana-row-k-probe': 12 }, solvedIds: ['hiragana-row-k-probe'] }
    : { attemptRevisions: {}, solvedIds: [] });
  assert.equal(wrongEdition.units.find(unit => unit.id === 'hiragana-row-k').stage, 'probe');
  assert.deepEqual(wrongEdition.solvedIds, []);
});
