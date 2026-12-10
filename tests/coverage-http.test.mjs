import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');

test('Карта программы связывает все упражнения текущего курса с их проверенными позициями', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-coverage-http-'));
  let server;
  try {
    server = await launch(root, profile);
    const response = await fetch(server.url + '/api/coverage');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const coverage = await response.json();
    const course = loadCourse(join(root, 'public/course.json'));
    const locations = new Map(course.diagnostic.map((exercise, index) => [
      exercise.id, { exercise, pointer: '/diagnostic/' + index, scope: 'diagnostic', lessonId: null },
    ]));
    for (const [lessonIndex, lesson] of course.lessons.entries()) {
      for (const [index, exercise] of lesson.exercises.entries()) {
        locations.set(exercise.id, { exercise, pointer: `/lessons/${lessonIndex}/exercises/${index}`,
          scope: 'lesson', lessonId: lesson.id });
      }
    }

    assert.equal(coverage.courseVersion, course.version);
    assert.deepEqual(coverage.levels.map(({ id }) => id), ['N5', 'N4', 'N3', 'N2', 'N1']);
    const topics = coverage.levels.flatMap(({ topics }) => topics);
    assert.ok(topics.some(topic => topic.prerequisites.length > 0));
    const allSkills = topics.flatMap(topic => topic.skills);
    assert.ok(allSkills.some(skill => skill.id === 'listening' && skill.exercises.length === 0));
    const mapped = new Set();
    for (const { exercises } of allSkills) {
      for (const item of exercises) {
        const { exercise, pointer, scope, lessonId } = locations.get(item.id);
        assert.deepEqual(Object.keys(item).sort(), ['id', 'lessonId', 'prompt', 'scope', 'source']);
        assert.equal(item.prompt, exercise.prompt);
        assert.equal(item.scope, scope);
        assert.equal(item.lessonId, lessonId);
        assert.equal(item.source.sourceId, 'nihongoai-starter');
        assert.equal(item.source.version, course.version);
        assert.equal(item.source.fragmentId, item.id);
        assert.deepEqual(item.source.position, { kind: 'json-pointer', pointer });
        mapped.add(item.id);
      }
    }
    assert.deepEqual(mapped, new Set(locations.keys()));
    assert.equal((await fetch(server.url + '/api/coverage', { method: 'POST' })).status, 404);
    await assert.rejects(access(join(profile, 'knowledge.sqlite')), { code: 'ENOENT' });
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
