import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

const root = resolve(import.meta.dirname, '..');
const manifestPath = directory => join(directory, 'knowledge', 'sources.json');
const coursePath = directory => join(directory, 'public', 'course.json');
const writeJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n', 'utf8');
const sourceId = 'nihongoai-starter';
const exerciseId = 'introductions-topic';

async function request(server, route, body) {
  const response = await fetch(server.url + '/api/' + route, {
    signal: AbortSignal.timeout(10_000),
    ...(body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  });
  assert.equal(response.status, 200, route);
  return response.json();
}

function assertRejectedProcess(child, reason) {
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  assert.ok(Number.isInteger(child.status) && child.status !== 0, 'Подменённый источник должен быть отклонён.');
  assert.doesNotMatch(child.stdout, /http:\/\/127\.0\.0\.1:\d+/u);
  assert.match(child.stderr, /Проверка источника оценки/u);
  assert.match(child.stderr, reason);
}

test('локальная сборка оценивает только упражнения, связанные с разрешённым источником', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-knowledge-assessment-'));
  t.after(() => rm(workspace, { recursive: true, force: true, maxRetries: 3 }));
  const release = join(workspace, 'release');
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), release], { cwd: root });
  // Subtests run sequentially. Restore the exact build bytes before the next mutation,
  // keeping independent profiles without duplicating every audio file for each case.
  const courseBytes = await readFile(coursePath(release));
  const manifestBytes = await readFile(manifestPath(release));
  const course = JSON.parse(courseBytes);
  const manifest = JSON.parse(manifestBytes);
  const source = manifest.sources.find(entry => entry.id === sourceId);
  assert.ok(source?.title);

  await t.test('штатная оценка скрывает ключи и работает при карантине стороннего источника', async sub => {
    sub.after(() => writeFile(manifestPath(release), manifestBytes));
    const registry = structuredClone(manifest);
    registry.sources.push({
      id: 'synthetic-unreviewed',
      title: 'Синтетический источник в карантине',
      owner: 'Тестовый владелец',
      format: 'pdf',
      editions: [{
        version: 'unreviewed-v1',
        locator: 'private/not-imported.pdf',
        sha256: null,
        rights: { status: 'unknown', evidence: null, study: false, assessment: false, redistribution: false },
        chapters: [{ id: 'unreviewed', title: 'Несверенная глава', status: 'quarantined', fragments: [] }],
      }],
    });
    await writeJson(manifestPath(release), registry);
    const server = await launch(release, join(workspace, 'valid-profile'));
    try {
      const { course: publicCourse } = await request(server, 'session');
      const publicExercises = [...publicCourse.diagnostic, ...publicCourse.lessons.flatMap(lesson => lesson.exercises)];
      assert.equal(publicExercises.length, course.diagnostic.length +
        course.lessons.reduce((sum, lesson) => sum + lesson.exercises.length, 0));
      for (const exercise of publicExercises) {
        for (const property of ['answers', 'explanation', 'tutorHint']) {
          assert.ok(!Object.hasOwn(exercise, property), `${exercise.id} выдаёт ${property} до оценки.`);
        }
      }

      const cases = [
        { exercise: course.diagnostic[0], answer: 'は・です', mode: 'diagnostic',
          chapterId: 'diagnostic', pointer: '/diagnostic/0' },
        { exercise: course.lessons[0].exercises[0], answer: 'は', mode: 'lesson',
          chapterId: 'introductions', pointer: '/lessons/0/exercises/0' },
      ];
      assert.equal(cases[0].exercise.id, 'diagnostic-introductions');
      assert.equal(cases[1].exercise.id, exerciseId);
      const recorded = [];
      for (const { exercise, answer, mode, chapterId, pointer } of cases) {
        const requestId = randomUUID();
        const { result } = await request(server, 'attempts',
          await bindAttempt(server.url, { requestId, exerciseId: exercise.id, mode, answer }));
        assert.equal(result.correct, true);
        assert.equal(result.expected, answer);
        assert.equal(result.explanation, exercise.explanation);
        assert.deepEqual(result.source, {
          sourceId, version: course.version, title: source.title, chapterId, fragmentId: exercise.id,
          position: { kind: 'json-pointer', pointer },
        });
        recorded.push({ id: requestId, exerciseId: exercise.id, mode, correct: true,
          contentVersion: course.version, scopeId: chapterId });
      }
      const { attempts } = await request(server, 'progress/export');
      assert.deepEqual(attempts.map(({ sequence, createdAt, ...data }) => data), recorded);
    } finally {
      await server.stop();
    }
  });

  const mutations = [
    {
      name: 'карантин главы запрещает запуск',
      key: 'quarantined',
      reason: /карантин|недопущ|не допущ|нет допуска/iu,
      changeManifest: chapter => { chapter.status = 'quarantined'; },
    },
    {
      name: 'позиция соседнего упражнения запрещает запуск',
      key: 'wrong-position',
      reason: /позици|указател|json-pointer/iu,
      changeManifest: chapter => {
        const fragment = chapter.fragments.find(entry => entry.id === exerciseId);
        fragment.position.pointer = '/lessons/0/exercises/1';
      },
    },
    {
      name: 'подмена ответа и объяснения под прежней версией запрещает запуск',
      key: 'same-version-tamper',
      reason: /sha-?256|хеш|контрольн\S* сумм/iu,
      changeCourse: tampered => {
        const exercise = tampered.lessons[0].exercises[0];
        exercise.answers = ['を'];
        exercise.explanation = 'Синтетическая подмена объяснения для проверки контрольной суммы.';
      },
    },
  ];
  for (const { name, key, reason, changeManifest, changeCourse } of mutations) {
    await t.test(name, async sub => {
      const profileDir = join(workspace, key + '-profile');
      if (changeManifest) {
        sub.after(() => writeFile(manifestPath(release), manifestBytes));
        const changed = structuredClone(manifest);
        const edition = changed.sources.find(entry => entry.id === sourceId)
          .editions.find(entry => entry.version === course.version);
        changeManifest(edition.chapters.find(entry => entry.id === 'introductions'));
        await writeJson(manifestPath(release), changed);
      } else {
        sub.after(() => writeFile(coursePath(release), courseBytes));
        const changed = structuredClone(course);
        changeCourse(changed);
        assert.equal(changed.version, course.version);
        await writeJson(coursePath(release), changed);
      }
      assertRejectedProcess(spawnSync(process.execPath, [join(release, 'server.mjs')], {
        cwd: release, windowsHide: true, encoding: 'utf8', timeout: 10_000,
        env: { SystemRoot: process.env.SystemRoot, NIHONGO_DATA_DIR: profileDir, NIHONGO_PORT: '0' },
      }), reason);
      await assert.rejects(access(profileDir), { code: 'ENOENT' });
      if (key === 'quarantined') {
        const builder = join(release, 'scripts', 'build.mjs');
        const target = join(workspace, 'quarantined-build');
        await assert.rejects(access(builder), { code: 'ENOENT' });
        sub.after(() => rm(builder, { force: true }));
        await cp(join(root, 'scripts', 'build.mjs'), builder);
        assertRejectedProcess(spawnSync(process.execPath, [builder, target], {
          cwd: release, windowsHide: true, encoding: 'utf8', timeout: 10_000,
        }), reason);
        await assert.rejects(access(target), { code: 'ENOENT' });
      }
    });
  }
  assert.deepEqual(await readFile(coursePath(release)), courseBytes);
  assert.deepEqual(await readFile(manifestPath(release)), manifestBytes);
});
