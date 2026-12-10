import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { grade } from '../lib/course.mjs';
import { loadFoundations, verifyFoundations } from '../lib/foundations-course.mjs';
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
