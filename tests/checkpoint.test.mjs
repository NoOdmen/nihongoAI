import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { collectChangedPaths, selectCheckpoint } from '../scripts/checkpoint.mjs';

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
