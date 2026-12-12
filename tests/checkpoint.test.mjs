import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { runChecks, collectChangedPaths, nodeFailureLocations, pythonTestReport, selectCheckpoint } from '../scripts/checkpoint.mjs';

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

const pythonMarker = 'NIHONGO_CHECKPOINT_UNITTEST ';
const pythonReceipt = (ids, tests = 6, skipped = 0) => pythonMarker + JSON.stringify({ tests, skipped, ids }) + '\r\n';

test('итог unittest принимает только ограниченный отчёт и безопасные ID нужного набора', async t => {
  const f = await fixture();
  t.after(f.cleanup);
  const anki = 'test_anki_fixture';
  const word = 'test_knowledge_docx_fixture';
  const marker = 'CHECKPOINT_PRIVATE_MARKER_78142';
  await f.file('tests/' + anki + '.py', '');
  await f.file('tests/' + word + '.py', '');
  const ids = [
    anki + '.Cases.test_retry',
    anki + '.Cases.test_retry',
    word + '.Cases.test_restore',
    anki + '.Cases.test_export (parameter=' + marker + ')',
    'test_anki_missing.Cases.test_import',
  ];
  assert.deepEqual(pythonTestReport(f.root, pythonReceipt(ids, 3, 5), 'test_anki_*.py'),
    { tests: 3, skipped: 5, ids: [ids[0]] });
  assert.deepEqual(pythonTestReport(f.root, pythonReceipt(ids), 'test_knowledge_docx*.py'),
    { tests: 6, skipped: 0, ids: [ids[2]] });
  for (const output of [
    'Traceback\n' + pythonReceipt(ids),
    pythonReceipt(ids) + 'untrusted output',
    pythonReceipt([...ids, ids[0]]),
    pythonReceipt(ids, -1),
    pythonReceipt(ids, 6, '0'),
    pythonMarker + '{invalid json',
  ]) {
    assert.equal(pythonTestReport(f.root, output, 'test_anki_*.py'), null);
  }
});

test('CLI пишет ID родителя subTest и метода после многострочного литерала', async t => {
  const command = process.env.NIHONGO_CHECKPOINT_PYTHON || 'python';
  const python = /[\\/]/u.test(command) ? resolve(command) : command;
  const probe = spawnSync(python, ['-c', 'import unittest'], { timeout: 10000 });
  if (probe.error || probe.status !== 0) {
    t.diagnostic('Python недоступен. Проверка формата отчёта выполнена отдельно.');
    return;
  }
  const f = await fixture();
  t.after(f.cleanup);
  const moduleName = 'test_anki_fixture';
  const marker = 'CHECKPOINT_PRIVATE_MARKER_78142';
  await f.file('tests/' + moduleName + '.py', [
    'import os',
    'import subprocess',
    'import sys',
    'import unittest',
    '',
    'class Cases(unittest.TestCase):',
    '    def id(self):',
    '        return __name__ + ".Cases.test_passes"',
    '    def test_passes(self):',
    '        child = r"""',
    'import unittest',
    '"""',
    '        self.assertIn("import", child)',
    '        os.write(1, ' + JSON.stringify(pythonReceipt([moduleName + '.Cases.test_passes'])) + '.encode())',
    '        subprocess.run([sys.executable, "-c", "print(1234)"], stdin=subprocess.DEVNULL, check=True, timeout=10)',
    '    def test_retry_after_literal(self):',
    '        self.fail("C:/private/' + marker + '")',
    '    def test_versions(self):',
    '        for number in range(2):',
    '            with self.subTest(secret="' + marker + '", number=number):',
    '                self.assertEqual(number, 3)',
    '    def test_unexpected_error(self):',
    '        raise ValueError("' + marker + '")',
    '',
  ].join('\n'));
  await f.file('tests/test_knowledge_docx_fixture.py', [
    'import unittest',
    '',
    'class Cases(unittest.TestCase):',
    '    @unittest.skip("private synthetic reason")',
    '    def test_skip(self):',
    '        pass',
    '',
  ].join('\n'));
  await f.file('scripts/checkpoint_unittest.py', await readFile(join(dirname(runner), 'checkpoint_unittest.py'), 'utf8'));
  await f.file('scripts/verify.mjs', "console.log('ℹ tests 1\\nℹ pass 1\\nℹ fail 0\\nℹ skipped 0');\n");
  await f.file('anki-26.11.dist-info/METADATA', 'Metadata-Version: 2.1\nName: anki\nVersion: 26.11\n');
  f.git('add', '.');
  f.git('commit', '-qm', 'initial');

  const helper = ['-m', 'scripts.checkpoint_unittest'];
  const options = { cwd: f.root, encoding: 'utf8', timeout: 30000 };
  const skipped = spawnSync(python, [...helper, 'test_knowledge_docx*.py'], options);
  assert.ifError(skipped.error);
  assert.equal(skipped.status, 0);
  assert.deepEqual(pythonTestReport(f.root, skipped.stdout, 'test_knowledge_docx*.py'),
    { tests: 1, skipped: 1, ids: [] });

  const emptyPattern = 'test_anki_absent*.py';
  const emptyStandard = spawnSync(python, ['-m', 'unittest', 'discover', '-s', 'tests', '-p', emptyPattern, '-v'], options);
  const emptyCheckpoint = spawnSync(python, [...helper, emptyPattern], options);
  assert.ifError(emptyStandard.error);
  assert.ifError(emptyCheckpoint.error);
  assert.equal(emptyCheckpoint.status, emptyStandard.status);
  assert.deepEqual(pythonTestReport(f.root, emptyCheckpoint.stdout, emptyPattern), { tests: 0, skipped: 0, ids: [] });

  const env = { ...process.env, NIHONGO_CHECKPOINT_PYTHON: python };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, [runner, '--full'], { ...options, env });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  const names = await readdir(join(f.root, '.checkpoint'));
  assert.equal(names.length, 1);
  const log = await readFile(join(f.root, '.checkpoint', names[0]), 'utf8');
  const expected = 'Не пройдены · ' + [
    'test_retry_after_literal', 'test_versions', 'test_unexpected_error',
  ].map(method => moduleName + '.Cases.' + method).join(', ');
  for (const output of [result.stdout, log]) {
    assert.match(output, /^Сбой · Тесты Anki · \d+ мс · тестов 4, пропущено 0 · AssertionError · код 1$/mu);
    assert.ok(output.split(/\r?\n/u).includes(expected));
    assert.doesNotMatch(output, new RegExp(marker + '|Traceback|test_passes|Тесты Word', 'u'));
  }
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

test('checkpoint overlaps verify with Python only after preflight and waits for both', async () => {
  const checks = ['git', 'scripts/verify.mjs', 'version', 'anki', 'word'].map(name => ({ args: [name] }));
  const events = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const result = await runChecks(checks, async ({ args: [name] }) => {
    events.push(name);
    if (name === 'scripts/verify.mjs') {
      await gate;
      events.push('finished');
    }
    if (name === 'anki') release();
    return name !== 'anki';
  }, true);
  assert.equal(result, false);
  assert.deepEqual(events, ['git', 'scripts/verify.mjs', 'version', 'anki', 'finished']);
  for (const [parallel, fail] of [[true, 'git'], [false, 'scripts/verify.mjs']]) {
    const seen = [];
    assert.equal(await runChecks(checks, async check => {
      seen.push(check.args[0]);
      return check.args[0] !== fail;
    }, parallel), false);
    assert.deepEqual(seen, fail === 'git' ? ['git'] : ['git', 'scripts/verify.mjs']);
  }
});
