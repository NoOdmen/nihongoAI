import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assessmentContentHash, verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage, resolveCourseCoverage } from '../lib/course-coverage.mjs';
import { validateSourceRegistry } from '../lib/source-registry.mjs';

function fixture() {
  const task = (id, prompt) => ({ id, prompt, ja: '例', answers: ['секретный ключ'],
    explanation: 'скрытое объяснение', tutorHint: 'скрытая подсказка' });
  const course = {
    version: 'test-v1',
    lessons: [
      { id: 'one', exercises: [task('task-one', 'Первый вопрос'), task('task-extra', 'Другой вопрос первой главы')] },
      { id: 'two', exercises: [task('task-two', 'Второй вопрос')] },
    ],
    diagnostic: [task('diagnostic-one', 'Первый входной вопрос'), task('diagnostic-two', 'Второй входной вопрос')],
  };
  const chapter = (id, tasks, prefix) => ({
    id, title: id, status: 'reviewed',
    fragments: tasks.map((exercise, index) => ({
      id: exercise.id,
      status: 'verified',
      position: { kind: 'json-pointer', pointer: `${prefix}/${index}` },
      sha256: assessmentContentHash(exercise),
    })),
  });
  const registry = validateSourceRegistry({
    formatVersion: 1,
    sources: [{
      id: 'nihongoai-starter', title: 'Синтетический курс', owner: 'Тестовый автор', format: 'json',
      editions: [{
        version: course.version, locator: 'public/course.json', sha256: assessmentContentHash(course),
        rights: { status: 'approved', evidence: 'Авторский тестовый материал', study: true, assessment: true, redistribution: true },
        chapters: [
          chapter('diagnostic', course.diagnostic, '/diagnostic'),
          ...course.lessons.map((lesson, index) => chapter(lesson.id, lesson.exercises, `/lessons/${index}/exercises`)),
        ],
      }],
    }],
  });
  const raw = {
    formatVersion: 1,
    courseVersion: course.version,
    levels: ['N1', 'N3', 'N5', 'N2', 'N4'].map(id => ({ id, title: `Уровень ${id}` })),
    topics: [
      { id: 'topic-one', level: 'N5', title: 'Первая тема', lessonId: 'one', prerequisites: [],
        skills: [{ id: 'grammar', exerciseIds: ['task-one', 'diagnostic-one'] }, { id: 'speaking', exerciseIds: [] }] },
      { id: 'topic-two', level: 'N4', title: 'Вторая тема', lessonId: 'two', prerequisites: ['topic-one'],
        skills: [{ id: 'reading', exerciseIds: ['task-two'] }] },
      { id: 'planned', level: 'N3', title: 'Будущая тема', lessonId: null, prerequisites: ['topic-one', 'topic-two'],
        skills: [{ id: 'kanji', exerciseIds: [] }] },
    ],
  };
  return { course, raw, citations: verifyCourseAssessment(course, registry) };
}

test('карта сохраняет точные позиции и диагностический scope, исключая ключи и лишние поля', t => {
  const { course, raw, citations } = fixture();
  raw.internal = 'сырой документ';
  raw.topics[0].answers = ['лишнее поле темы'];
  citations.get('task-one').evidence = 'внутреннее свидетельство';
  citations.get('task-one').position.extra = 'лишнее поле позиции';
  const projected = resolveCourseCoverage(raw, course, citations);
  assert.deepEqual(Object.keys(projected), ['courseVersion', 'levels']);
  assert.equal(projected.courseVersion, course.version);
  assert.deepEqual(projected.levels.map(({ id }) => id), ['N5', 'N4', 'N3', 'N2', 'N1']);
  assert.deepEqual(projected.levels[3].topics, []);
  const [first, second, planned] = projected.levels.map(level => level.topics[0]);
  assert.deepEqual(first, {
    id: 'topic-one', title: 'Первая тема', lessonId: 'one', prerequisites: [],
    skills: [
      { id: 'grammar', title: 'Грамматика', exercises: [
        { id: 'task-one', prompt: 'Первый вопрос', scope: 'lesson', lessonId: 'one', source: {
          sourceId: 'nihongoai-starter', version: 'test-v1', title: 'Синтетический курс',
          chapterId: 'one', fragmentId: 'task-one', position: { kind: 'json-pointer', pointer: '/lessons/0/exercises/0' },
        } },
        { id: 'diagnostic-one', prompt: 'Первый входной вопрос', scope: 'diagnostic', lessonId: null, source: {
          sourceId: 'nihongoai-starter', version: 'test-v1', title: 'Синтетический курс',
          chapterId: 'diagnostic', fragmentId: 'diagnostic-one', position: { kind: 'json-pointer', pointer: '/diagnostic/0' },
        } },
      ] },
      { id: 'speaking', title: 'Говорение', exercises: [] },
    ],
  });
  assert.deepEqual(second.prerequisites, [{ id: 'topic-one', title: 'Первая тема', level: 'N5' }]);
  assert.deepEqual(planned.skills, [{ id: 'kanji', title: 'Кандзи', exercises: [] }]);
  assert.equal(planned.lessonId, null);
  assert.doesNotMatch(JSON.stringify(projected), /секретный ключ|скрытый|скрытое|скрытая|сырой документ|лишнее поле|внутреннее свидетельство/u);

  const directory = mkdtempSync(join(tmpdir(), 'nihongo-course-coverage-'));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 3 }));
  const path = join(directory, 'coverage.json');
  writeFileSync(path, '\uFEFF' + JSON.stringify(raw), 'utf8');
  assert.deepEqual(loadCourseCoverage(path, course, citations), projected);
});

test('карта отклоняет несовместимые версии, незнакомые уровни и повторные идентификаторы', () => {
  const cases = [
    [({ raw }) => { raw.formatVersion = 2; }, /formatVersion/u],
    [({ raw }) => { raw.courseVersion = 'wrong-version'; }, /courseVersion/u],
    [({ raw }) => raw.levels.pop(), /каждый уровень/u],
    [({ raw }) => raw.levels.push(raw.levels[0]), /Повторный идентификатор/u],
    [({ raw }) => { raw.levels[0].id = 'N0'; }, /levels\[0\]\.id/u],
    [({ raw }) => raw.topics.push(raw.topics[0]), /Повторный идентификатор/u],
    [({ raw }) => { raw.topics[0].id = 'Bad-ID'; }, /topics\[0\]\.id/u],
    [({ raw }) => { raw.topics[0].level = 'N0'; }, /topics\[0\]\.level/u],
    [({ raw }) => { raw.topics[0].lessonId = 'bad-lesson'; }, /Урок темы отсутствует/u],
    [({ raw }) => raw.topics[0].skills.push(raw.topics[0].skills[0]), /Повторный идентификатор/u],
    [({ raw }) => { raw.topics[0].skills[0].id = 'typing'; }, /skills\[0\]\.id/u],
    [({ raw }) => raw.topics[0].skills[0].exerciseIds.push('task-one'), /Повторная ссылка/u],
  ];
  for (const [modify, reason] of cases) {
    const sample = fixture();
    modify(sample);
    assert.throws(() => resolveCourseCoverage(sample.raw, sample.course, sample.citations), reason);
  }
});

test('предпосылки не допускают отсутствующую тему, повторы, прямые и косвенные циклы', () => {
  const { course, raw, citations } = fixture();
  raw.topics[0].prerequisites = ['unknown'];
  assert.throws(() => resolveCourseCoverage(raw, course, citations), /отсутствует в карте/u);
  raw.topics[0].prerequisites = ['topic-two', 'topic-two'];
  assert.throws(() => resolveCourseCoverage(raw, course, citations), /Повторная ссылка/u);
  raw.topics[0].prerequisites = ['topic-one'];
  assert.throws(() => resolveCourseCoverage(raw, course, citations), /цикл/u);
  raw.topics[0].prerequisites = ['planned'];
  assert.throws(() => resolveCourseCoverage(raw, course, citations), /цикл/u);
});

test('задания требуют существующего урока, своей главы и точной подтверждённой позиции', () => {
  const cases = [
    [({ raw }) => raw.topics[0].skills[0].exerciseIds.push('missing'), /отсутствует в курсе/u],
    [({ raw }) => raw.topics[0].skills[0].exerciseIds.push('task-two'), /не относится к уроку/u],
    [({ raw }) => raw.topics[0].skills[0].exerciseIds.push('diagnostic-two'), /не относится к уроку/u],
    [({ raw }) => raw.topics[2].skills[0].exerciseIds.push('diagnostic-one'), /не относится к уроку/u],
    [({ citations }) => citations.delete('task-one'), /нет проверенной ссылки/u],
    [({ citations }) => { citations.get('task-one').chapterId = 'two'; }, /нет проверенной ссылки/u],
    [({ citations }) => { citations.get('task-one').fragmentId = 'task-extra'; }, /нет проверенной ссылки/u],
    [({ citations }) => { citations.get('diagnostic-one').chapterId = 'one'; }, /нет проверенной ссылки/u],
    [({ citations }) => { citations.get('task-one').version = 'wrong-version'; }, /нет проверенной ссылки/u],
    [({ citations }) => { citations.get('task-one').position.pointer = '/lessons/0/exercises/1'; }, /Позиция задания/u],
    [({ citations }) => { citations.get('diagnostic-one').position.pointer = '/diagnostic/1'; }, /Позиция задания/u],
  ];
  for (const [modify, reason] of cases) {
    const sample = fixture();
    modify(sample);
    assert.throws(() => resolveCourseCoverage(sample.raw, sample.course, sample.citations), reason);
  }
  const { course, raw, citations } = fixture();
  raw.topics[0].skills[1].exerciseIds = ['task-one'];
  assert.equal(resolveCourseCoverage(raw, course, citations).levels[0].topics[0].skills[1].exercises[0].id, 'task-one');
});
