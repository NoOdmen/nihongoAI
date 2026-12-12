import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { collectChangedPaths, nodeFailureLocations, pythonFailureIds, selectCheckpoint } from '../scripts/checkpoint.mjs';

const runner = resolve(import.meta.dirname, '../scripts/checkpoint.mjs');

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'nihongo-checkpoint-test-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  async function file(path, contents) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents, 'utf8');
  }
  git('init', '-q');
  git('config', 'user.name', 'Checkpoint Test');
  git('config', 'user.email', 'checkpoint@example.invalid');
  return { root, git, file, cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 3 }) };
}

test('выбор степени проверки учитывает документацию, известный домен и общий риск', () => {
  const quick = selectCheckpoint(['docs/guide.md', 'README.md']);
  assert.equal(quick.tier, 'quick');
  assert.ok(Array.isArray(quick.tests) && Array.isArray(quick.reasons));
  const integration = selectCheckpoint(['lib/recovery-flow.mjs']);
  assert.equal(integration.tier, 'integration');
  assert.ok(integration.tests.includes('tests/recovery-topic-http.test.mjs'));
  assert.ok(integration.reasons.length > 0);
  for (const path of ['server.mjs', 'unknown/new.component']) {
    assert.equal(selectCheckpoint([path]).tier, 'full');
    assert.equal(selectCheckpoint(['README.md', path]).tier, 'full');
  }
});

test('Git учитывает индекс, рабочее дерево, untracked, обе стороны переименования и удаления', async () => {
  const f = await fixture();
  try {
    await f.file('old name.md', 'rename\n');
    await f.file('deleted.md', 'delete\n');
    await f.file('work.md', 'before\n');
    f.git('add', '.');
    f.git('commit', '-qm', 'initial');
    f.git('mv', 'old name.md', 'new name.md');
    f.git('rm', '-q', 'deleted.md');
    await f.file('work.md', 'after\n');
    await f.file('new/untracked.md', 'new\n');
    assert.deepEqual(await collectChangedPaths(f.root), [
      'deleted.md', 'new name.md', 'new/untracked.md', 'old name.md', 'work.md',
    ]);
  } finally { await f.cleanup(); }
});

test('база и диапазон коммитов учитывают сохранённые изменения', async () => {
  const f = await fixture();
  try {
    await f.file('first.md', 'first\n');
    f.git('add', '.');
    f.git('commit', '-qm', 'initial');
    const base = f.git('rev-parse', 'HEAD');
    await f.file('committed.md', 'committed\n');
    f.git('add', '.');
    f.git('commit', '-qm', 'second');
    const head = f.git('rev-parse', 'HEAD');
    assert.deepEqual(await collectChangedPaths(f.root, { base }), ['committed.md']);
    assert.deepEqual(await collectChangedPaths(f.root, { range: `${base}..${head}` }), ['committed.md']);
  } finally { await f.cleanup(); }
});

test('CLI проверяет синтаксис до тестов и не сохраняет строку исходника в лог', async () => {
  const f = await fixture();
  try {
    await f.file('README.md', 'fixture\n');
    f.git('add', '.');
    f.git('commit', '-qm', 'initial');
    const marker = 'CHECKPOINT_PRIVATE_MARKER_78142';
    await f.file('public/recovery.js', `const = '${marker}';\n`);
    const result = spawnSync(process.execPath, [runner], { cwd: f.root, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
    const names = (await readdir(join(f.root, '.checkpoint'))).filter(name => name.endsWith('.log'));
    assert.ok(names.length, 'создан журнал проверки');
    const logs = (await Promise.all(names.map(name => readFile(join(f.root, '.checkpoint', name), 'utf8')))).join('\n');
    assert.match(logs, /(?:node\s+--check|syntax|синтакс)/iu);
    assert.doesNotMatch(logs, new RegExp(marker));
  } finally { await f.cleanup(); }
});

test('сбой Python сообщает только ограниченный список объявленных идентификаторов unittest', async t => {
  const f = await fixture();
  t.after(f.cleanup);
  const anki = 'test_anki_fixture';
  const word = 'test_knowledge_docx_fixture';
  const tests = ['test_retry', 'test_restore', 'test_sync', 'test_archive', 'test_import', 'test_export'];
  const source = [
    'class Cases(unittest.TestCase):',
    ...[...tests, 'test_passed', 'test_other_status'].flatMap(method => ['    def ' + method + '(self):', '        pass']),
    '',
  ].join('\n');
  await f.file('tests/' + anki + '.py', source);
  await f.file('tests/' + word + '.py', source);

  const separator = '='.repeat(70);
  const tracebackSeparator = '-'.repeat(70);
  const privateMarker = 'CHECKPOINT_PRIVATE_MARKER_78142';
  const descriptor = (moduleName, method) => method + ' (' + moduleName + '.Cases.' + method + ')';
  const heading = (moduleName, method, status = 'FAIL') => status + ': ' + descriptor(moduleName, method);
  const block = (title, declaration = []) => [
    separator, title, ...declaration, tracebackSeparator,
    'Traceback (most recent call last):',
    '  File "C:/private/' + privateMarker + '", line 7',
    'AssertionError: ' + privateMarker, '',
  ].join('\r\n');
  const valid = tests.map((method, index) => block(
    heading(anki, method, index === 1 ? 'ERROR' : 'FAIL'),
    index === 1 ? ['Описание с ' + privateMarker] : [],
  ));
  const malformed = [
    'token=' + privateMarker,
    heading(anki, tests[5]),
    block(heading('test_anki_' + privateMarker.toLowerCase(), tests[0])),
    block(heading(anki, 'test_' + privateMarker)),
    block('FAIL: test_retry (' + anki + '.Unknown.test_retry)'),
    block('FAIL: test_retry (../' + anki + '.Cases.test_retry)'),
    block('FAIL: test_retry (' + anki + '.Cases.test_restore)'),
    block(heading(anki, tests[0]) + ' ' + privateMarker),
    block('\x1b[31m' + heading(anki, tests[0])),
    block(heading(anki, tests[0], 'SKIP')),
  ].join('\r\n');
  assert.deepEqual(pythonFailureIds(f.root, malformed, 'test_anki_*.py'), []);
  const progress = [
    descriptor(word, tests[0]) + ' ... FAIL',
    descriptor(anki, 'test_passed') + ' ... ok',
    descriptor(anki, 'test_other_status') + ' ... ERROR',
    ...tests.map((method, index) => descriptor(anki, method) + (index === 1 ?
      '\r\nОписание с ' + privateMarker + ' ... ERROR' : ' ... FAIL')),
  ];
  const output = [
    ...progress, '', malformed, block(heading(word, tests[0])), valid[0],
    // The following two headings are part of the preceding exception text.
    descriptor(anki, 'test_passed') + ' ... FAIL',
    block(heading(anki, 'test_passed')), block(heading(anki, 'test_other_status')),
    ...valid,
  ].join('\r\n');
  const ids = pythonFailureIds(f.root, output, 'test_anki_*.py');
  assert.deepEqual(ids, tests.slice(0, 5).map(method => anki + '.Cases.' + method));
  assert.doesNotMatch(ids.join('\n'), new RegExp(privateMarker, 'iu'));
  assert.deepEqual(pythonFailureIds(f.root, output, 'test_knowledge_docx*.py'), [word + '.Cases.test_retry']);
  assert.deepEqual(pythonFailureIds(f.root, 'AssertionError: ' + privateMarker, 'test_anki_*.py'), []);
});

const nodeSpecFooter = failures => [
  'ℹ fail ' + failures, 'ℹ cancelled 0', 'ℹ skipped 0', 'ℹ todo 0', 'ℹ duration_ms 110.2', '',
  ...(failures ? ['✖ failing tests:', ''] : []),
].join('\n');

const nodeSpecFailure = location => 'test at ' + location + '\n✖ Пример (1ms)\n';

test('координаты Node.js берутся из последнего итога spec и проверяются по рабочему дереву', async t => {
  const f = await fixture();
  t.after(f.cleanup);
  const marker = 'CHECKPOINT_PRIVATE_MARKER_78142';
  const real = 'tests/nested/real.test.mjs';
  const other = 'tests/other.test.mjs';
  await f.file(real, 'first line\nsecond line\n');
  await f.file(other, 'first line\n');
  await f.file('private/hidden.test.mjs', 'private line\n');
  await mkdir(join(f.root, 'tests', 'folder.test.mjs'));
  await symlink(join(f.root, 'private'), join(f.root, 'tests', 'alias'), 'junction');
  const forged = nodeSpecFooter(1) + '\n' + nodeSpecFailure(other + ':1:1');
  const invalid = [
    'tests/missing.test.mjs:1:1',
    'tests/../private/hidden.test.mjs:1:1',
    'tests/alias/hidden.test.mjs:1:1',
    'tests/folder.test.mjs:1:1',
    'file:///' + real + ':1:1',
    'C:/' + real + ':1:1',
    real + ':10:1',
    real + ':1:99',
    real + ':1:0',
    real + ':1:1 ' + marker,
  ];
  const output = [
    forged, nodeSpecFooter(1), ...invalid.map(nodeSpecFailure),
    nodeSpecFailure(real.replaceAll('/', '\\') + ':2:2'),
    '  Error: ' + marker,
    '  test at ' + other + ':1:1',
    '  ✖ Поддельный результат',
    '',
    nodeSpecFailure(real + ':2:2'),
    nodeSpecFailure(real + ':1'),
  ].join('\n').replaceAll('\n', '\r\n');
  assert.deepEqual(nodeFailureLocations(f.root, output), [real + ':2:2', real + ':1']);
  assert.deepEqual(nodeFailureLocations(f.root, forged + '\n' + nodeSpecFooter(0)), []);
  assert.deepEqual(nodeFailureLocations(f.root, nodeSpecFailure(real + ':1:1')), []);
  const many = [nodeSpecFooter(6), ...Array.from({ length: 6 }, (_value, index) =>
    nodeSpecFailure(real + ':1:' + (index + 1)))].join('\n');
  assert.deepEqual(nodeFailureLocations(f.root, many), Array.from({ length: 5 }, (_value, index) =>
    real + ':1:' + (index + 1)));
});

test('CLI пишет координату реального сбоя spec без названия или текста исключения', async t => {
  const f = await fixture();
  t.after(f.cleanup);
  const marker = 'CHECKPOINT_PRIVATE_MARKER_78142';
  await f.file('tests/course.test.mjs', [
    "import test from 'node:test';",
    'test(' + JSON.stringify(marker) + ', () => { throw Error(' + JSON.stringify('trace ' + marker) + '); });',
    '',
  ].join('\n'));
  await f.file('scripts/verify.mjs', await readFile(join(dirname(runner), 'verify.mjs'), 'utf8'));
  await f.file('scripts/qa-server.mjs', await readFile(join(dirname(runner), 'qa-server.mjs'), 'utf8'));
  await f.file('lib/build-identity.mjs', await readFile(join(dirname(runner), '../lib/build-identity.mjs'), 'utf8'));
  f.git('add', '.');
  f.git('commit', '-qm', 'initial');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const directory = join(f.root, '.checkpoint');
  for (const args of [[], ['--full']]) {
    const result = spawnSync(process.execPath, [runner, ...args], { cwd: f.root, env, encoding: 'utf8', timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /Не пройдены · tests\/course\.test\.mjs:2:1/u);
    assert.doesNotMatch(result.stdout, new RegExp(marker));
  }
  const names = await readdir(directory);
  assert.equal(names.length, 2);
  for (const name of names) {
    const log = await readFile(join(directory, name), 'utf8');
    assert.match(log, /Не пройдены · tests\/course\.test\.mjs:2:1/u);
    assert.doesNotMatch(log, new RegExp(marker));
  }
});
