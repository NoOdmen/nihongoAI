import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { loadCourse } from '../lib/course.mjs';
import { gradeSenseiCafe, loadSenseiCafe, verifySenseiCafe } from '../lib/sensei-cafe.mjs';
import { validateSourceRegistry } from '../lib/source-registry.mjs';

const root = resolve(import.meta.dirname, '..');
const filename = resolve(root, 'knowledge/sensei-cafe.json');
const course = loadCourse(resolve(root, 'public/course.json'));
const content = () => JSON.parse(readFileSync(filename, 'utf8'));

function registry(raw = content()) {
  return validateSourceRegistry({
    formatVersion: 1,
    sources: [{
      id: 'nihongoai-sensei-cafe',
      title: 'Текстовый диалог Sensei',
      owner: 'Проект NihongoAI',
      format: 'json',
      editions: [{
        version: raw.version,
        locator: 'knowledge/sensei-cafe.json',
        sha256: assessmentContentHash(raw),
        rights: { status: 'approved', evidence: 'Авторская сцена', study: true, assessment: true, redistribution: true },
        chapters: [{
          id: 'tea-order',
          title: raw.title,
          status: 'reviewed',
          fragments: [{
            id: raw.exercise.id, status: 'verified', position: { kind: 'json-pointer', pointer: '/exercise' },
            sha256: assessmentContentHash(raw.exercise),
          }],
        }],
      }],
    }],
  });
}

test('Сцена переиспользует реплики урока и оставляет самостоятельную реплику без японского шаблона', () => {
  const scene = loadSenseiCafe(filename, course, registry());
  const samples = course.lessons.find(item => item.id === 'cafe-order').examples;
  assert.ok(samples.some(({ ja, ru }) => ja === scene.opening.ja && ru === scene.opening.ru));
  assert.ok(samples.some(({ ja, ru }) => ja === scene.closing.ja && ru === scene.closing.ru));
  assert.equal(scene.exercise.ja, '');
  assert.equal(scene.source.chapterId, 'tea-order');
  assert.equal(scene.source.fragmentId, scene.exercise.id);
  assert.equal(scene.source.position.pointer, '/exercise');
});

test('Оценка принимает естественные варианты, пробелы, ширину знаков и пунктуацию в конце', () => {
  const { exercise } = loadSenseiCafe(filename, course, registry());
  for (const answer of [
    'アイスティーをください',
    '  アイスティー を　ください。  ',
    'ｱｲｽﾃｨｰをください｡',
    'すみません、アイスティーをお願いします。',
    '冷たい紅茶をください。',
    'アイスティーをいただけますか？',
    'アイスティーを１杯ください。',
  ]) assert.equal(gradeSenseiCafe(exercise, answer), 'correct', answer);
  assert.equal(gradeSenseiCafe(exercise, 'アイスコーヒーをください。'), 'incorrect');
  assert.equal(gradeSenseiCafe(exercise, 'アイスティー'), 'incorrect');
  for (const answer of ['', '　。', '\u0000', 'あ'.repeat(241), undefined]) {
    assert.equal(gradeSenseiCafe(exercise, answer), null);
  }
});

test('Загрузчик отклоняет выдачу готового ответа и неточную привязку к уроку', () => {
  const leaked = content();
  leaked.exercise.hint += ' アイスティーをください。';
  assert.throws(() => verifySenseiCafe(leaked, course, registry(leaked)), /раскрывает готовую реплику/u);

  const other = content();
  other.opening.ru = 'Чего желаете?';
  assert.throws(() => verifySenseiCafe(other, course, registry(other)), /соответствовать репликам урока/u);
});

test('Реестр проверяет права, точную позицию, фрагмент и весь выпуск', () => {
  const restricted = registry();
  restricted.sources[0].editions[0].rights.redistribution = false;
  assert.throws(() => loadSenseiCafe(filename, course, restricted), /не допущена/u);

  const moved = registry();
  moved.sources[0].editions[0].chapters[0].fragments[0].position.pointer = '/not-the-exercise';
  assert.throws(() => loadSenseiCafe(filename, course, moved), /зарегистрированным фрагментом/u);

  const changedQuestion = content();
  changedQuestion.exercise.prompt += ' Самостоятельно.';
  assert.throws(() => verifySenseiCafe(changedQuestion, course, registry()), /зарегистрированным фрагментом/u);

  const changedEdition = content();
  changedEdition.title += ' в кафе';
  assert.throws(() => verifySenseiCafe(changedEdition, course, registry()), /сумма выпуска/u);
});
