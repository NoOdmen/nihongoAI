import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { loadCourse } from '../lib/course.mjs';
import { loadCoverageExternalPractice } from '../lib/coverage-external-practice.mjs';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const run = promisify(execFile);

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
    const { practices } = JSON.parse(await readFile(join(root, 'knowledge/external-practice.json'), 'utf8'));
    assert.deepEqual(topics.flatMap(({ id: topicId, skills }) => skills.flatMap(({ id: skillId, externalPractice = [] }) =>
      externalPractice.map(item => ({ ...item, topicId, skillId })))).sort((first, second) => first.id.localeCompare(second.id)),
    practices.sort((first, second) => first.id.localeCompare(second.id)));
    assert.equal((await fetch(server.url + '/api/coverage', { method: 'POST' })).status, 404);
    await assert.rejects(access(join(profile, 'knowledge.sqlite')), { code: 'ENOENT' });
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Внешняя практика допускает HTTPS-ссылки и только существующие пары темы и навыка', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-external-practice-'));
  const file = join(workspace, 'practice.json');
  const coverage = { levels: [{ topics: [{ id: 'topic', skills: [{ id: 'reading', exercises: [] }] }] }] };
  const source = { title: 'Документ', url: 'https://example.test/lesson', locator: 'Раздел 1' };
  const practice = { id: 'practice', topicId: 'topic', skillId: 'reading', title: 'Задание',
    prompt: 'Сделайте вывод.', sources: [source], selfCheck: ['Проверьте основание.'] };
  const load = async practices => {
    await writeFile(file, JSON.stringify({ formatVersion: 1, practices }), 'utf8');
    return loadCoverageExternalPractice(file, coverage);
  };
  try {
    const withPractice = await load([practice]);
    const { topicId, skillId, ...expected } = practice;
    assert.deepEqual(withPractice.levels[0].topics[0].skills[0].externalPractice, [expected]);
    assert.equal(Object.hasOwn(coverage.levels[0].topics[0].skills[0], 'externalPractice'), false);
    for (const invalid of [
      [practice, practice],
      [{ ...practice, topicId: 'missing' }],
      [{ ...practice, skillId: 'listening' }],
      [{ ...practice, sources: [{ ...source, url: 'http://example.test/lesson' }] }],
      [{ ...practice, sources: [{ ...source, url: 'https://user@example.test/lesson' }] }],
      [{ ...practice, selfCheck: [] }],
    ]) await assert.rejects(load(invalid), /Некорректное задание внешней практики/u);
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Локальные главы видны только в своём профиле и для проверенной редакции допуска', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-coverage-local-http-'));
  const profile = join(workspace, 'student');
  const database = join(profile, 'knowledge.sqlite');
  const file = join(workspace, 'chapter.json');
  let server, peer, store;
  async function get(query = {}, instance = server) {
    const response = await fetch(instance.url + '/api/coverage/local?' + new URLSearchParams(query));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  async function importChapter(definition) {
    await writeFile(file, JSON.stringify(definition), 'utf8');
    const result = await run(process.execPath, ['--disable-warning=ExperimentalWarning',
      join(root, 'scripts', 'knowledge.mjs'), 'coverage-import', file], {
      cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15_000,
      env: { SystemRoot: process.env.SystemRoot, NIHONGO_DATA_DIR: profile },
    });
    return JSON.parse(result.stdout);
  }
  try {
    server = await launch(root, profile);
    const { profileId } = await fetch(server.url + '/api/session').then(response => response.json());
    const empty = { status: 200, data: { profileId, links: [], hasMore: false } };
    assert.equal((await get()).status, 400);
    assert.equal((await get({ level: 'N0' })).status, 400);
    assert.equal((await get({ level: 'N5', limit: 500 })).status, 400);
    assert.deepEqual(await get({ level: 'N5' }), empty);
    await assert.rejects(access(database), { code: 'ENOENT' });

    store = openKnowledgeStore(database);
    const passage = '初めまして、田中です。';
    const bytes = Buffer.from(passage + '\n\n' + passage);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const { sourceId } = store.stage({ format: 'txt', displayName: 'Частное чтение.txt', sha256, bytes });
    assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
    const { fragments } = store.inspect(sourceId);
    assert.equal(fragments.length, 2);
    assert.equal(fragments[0].sha256, fragments[1].sha256);
    const attribution = 'Авторский синтетический материал.';
    const definition = { sourceId, topicId: 'introductions', skillId: 'reading', chapterTitle: 'Глава 2',
      fragmentSha256: fragments[1].sha256, position: fragments[1].position, attribution };
    const evidence = 'Внутреннее основание локального допуска.';
    const approve = () => store.review({ sourceId, reviewToken: store.inspect(sourceId).reviewToken, evidence });
    await assert.rejects(importChapter(definition), error => JSON.parse(error.stderr).error === 'coverage_link_source_unavailable');
    assert.equal(approve().status, 'reviewed');
    await assert.rejects(importChapter({ ...definition, skillId: 'unknown' }),
      error => JSON.parse(error.stderr).error === 'coverage_link_target');
    const first = await importChapter({ ...definition, chapterTitle: 'Глава 1', position: fragments[0].position });
    const second = await importChapter(definition);
    assert.equal(first.status, 'imported');
    assert.equal(second.status, 'imported');
    assert.notEqual(first.linkId, second.linkId);
    assert.deepEqual(await importChapter(definition), { status: 'unchanged', linkId: second.linkId });

    const { data: firstPage } = await get({ level: 'N5', limit: 1 });
    const { data: secondPage } = await get({ level: 'N5', limit: 1, offset: 1 });
    assert.equal(firstPage.profileId, profileId);
    assert.equal(firstPage.hasMore, true);
    assert.equal(secondPage.hasMore, false);
    assert.equal(firstPage.links[0].id, first.linkId);
    const [link] = secondPage.links;
    assert.deepEqual(Object.keys(link).sort(), ['anchor', 'attribution', 'chapterTitle', 'id', 'skillId', 'source', 'topicId']);
    assert.deepEqual(Object.keys(link.source).sort(), ['displayName', 'format', 'id', 'reviewedAt', 'rights', 'sha256']);
    assert.equal(link.source.rights, 'local');
    assert.equal(link.source.sha256, sha256);
    assert.equal(link.attribution, attribution);
    assert.equal(link.id, second.linkId);
    assert.deepEqual(link.anchor, { offset: 1, fragmentSha256: fragments[1].sha256,
      position: { kind: 'lines', startLine: 3, endLine: 3 } });
    assert.equal(JSON.stringify(link).includes(evidence), false);
    assert.equal(JSON.stringify(link).includes(passage), false);
    assert.deepEqual(await get({ level: 'N4' }), empty);
    const publicMap = await fetch(server.url + '/api/coverage').then(response => response.text());
    assert.equal(publicMap.includes(sourceId), false);

    peer = await launch(root, join(workspace, 'other'));
    const other = await get({ level: 'N5' }, peer);
    assert.notEqual(other.data.profileId, profileId);
    assert.deepEqual(other.data.links, []);
    assert.equal(store.quarantine(sourceId).status, 'quarantined');
    assert.deepEqual(await get({ level: 'N5' }), empty);
    assert.equal(approve().status, 'reviewed');
    assert.deepEqual(await get({ level: 'N5' }), empty);
    const renewed = await importChapter(definition);
    assert.equal(renewed.status, 'imported');
    assert.notEqual(renewed.linkId, second.linkId);
    assert.deepEqual((await get({ level: 'N5' })).data.links.map(({ id }) => id), [renewed.linkId]);
  } finally {
    store?.close();
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
