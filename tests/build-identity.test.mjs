import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync,
  unlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { createBuildManifest, readBuildIdentity, reserveBuildTarget, verifyBuild } from '../lib/build-identity.mjs';

const cli = resolve(import.meta.dirname, '../scripts/verify-build.mjs');
const manifestName = 'build-manifest.json';

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'nihongo-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function populate(root, files) {
  for (const [path, bytes] of files) {
    const destination = join(root, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes);
  }
}

const packageBytes = '{"version":"0.2.184"}';

function fixture(t) {
  const root = workspace(t);
  populate(root, [['package.json', packageBytes], ['lesson/task.txt', '始める']]);
  const manifest = createBuildManifest(root);
  saveManifest(root, manifest);
  return { root, manifest };
}

function saveManifest(root, manifest) {
  writeFileSync(join(root, manifestName), JSON.stringify(manifest, null, 2) + '\n');
}

test('идентификатор зависит от относительных путей и байтов, при любом порядке записи и mtime', t => {
  const root = workspace(t);
  const a = join(root, 'a');
  const b = join(root, 'b');
  const asset = Buffer.from([0xff, 0x00, 0x01]);
  const files = [['音/例.mp3', asset], ['package.json', packageBytes], ['a.txt', '']];
  populate(a, files);
  populate(b, files.toReversed());
  utimesSync(join(b, '音/例.mp3'), 12345, 12345);
  utimesSync(join(b, 'package.json'), 12345, 12345);

  const manifest = createBuildManifest(a);
  assert.deepEqual(createBuildManifest(b), manifest);
  assert.equal(manifest.formatVersion, 1);
  assert.equal(manifest.version, '0.2.184');
  assert.match(manifest.buildId, /^[0-9a-f]{64}$/);
  assert.deepEqual(manifest.files.map(file => file.path), ['a.txt', 'package.json', '音/例.mp3']);
  assert.deepEqual(manifest.files.at(-1), {
    path: '音/例.mp3', size: 3, sha256: createHash('sha256').update(asset).digest('hex'),
  });
  assert.equal(readBuildIdentity(a), null);
  saveManifest(a, manifest);
  assert.deepEqual(createBuildManifest(a), manifest);
  assert.deepEqual(readBuildIdentity(a), { version: manifest.version, buildId: manifest.buildId });
  assert.deepEqual(verifyBuild(a), readBuildIdentity(a));
});

test('кадрирование различает разбиение пути и байтов, а версия входит в идентификатор', t => {
  const root = workspace(t);
  const a = join(root, 'a');
  const b = join(root, 'b');
  populate(a, [['package.json', packageBytes], ['ab', 'c']]);
  populate(b, [['package.json', packageBytes], ['a', 'bc']]);
  const original = createBuildManifest(a);
  assert.notEqual(createBuildManifest(b).buildId, original.buildId);

  writeFileSync(join(a, 'package.json'), '{"version":"0.2.185"}');
  const next = createBuildManifest(a);
  assert.equal(next.version, '0.2.185');
  assert.notEqual(next.buildId, original.buildId);
});

test('проверка дистрибутива обнаруживает лишний, изменённый и отсутствующий файл', t => {
  const { root, manifest } = fixture(t);
  const extra = join(root, '.env');
  writeFileSync(extra, 'synthetic-only');
  assert.throws(() => verifyBuild(root), /Лишний файл: \.env/);
  assert.equal(readFileSync(extra, 'utf8'), 'synthetic-only');
  unlinkSync(extra);

  const task = join(root, 'lesson/task.txt');
  writeFileSync(task, '続ける');
  assert.throws(() => verifyBuild(root), /Изменён файл: lesson\/task\.txt/);
  assert.deepEqual(readBuildIdentity(root), { version: manifest.version, buildId: manifest.buildId });
  unlinkSync(task);
  assert.throws(() => verifyBuild(root), /Отсутствует файл: lesson\/task\.txt/);
});

test('проверка сверяет версию, размер и оба уровня SHA-256', t => {
  const { root, manifest } = fixture(t);
  const hash = '0'.repeat(64);
  saveManifest(root, { ...manifest, version: '0.2.183' });
  assert.throws(() => verifyBuild(root), /Версия package\.json/);
  saveManifest(root, { ...manifest, buildId: hash });
  assert.throws(() => verifyBuild(root), /Идентификатор сборки не совпадает/);

  const extraHash = [{ ...manifest.files[0], sha256: hash }, manifest.files[1]];
  saveManifest(root, { ...manifest, files: extraHash });
  assert.throws(() => verifyBuild(root), /Изменён файл: lesson\/task\.txt/);
  const extraByte = [{ ...manifest.files[0], size: manifest.files[0].size + 1 }, manifest.files[1]];
  saveManifest(root, { ...manifest, files: extraByte });
  assert.throws(() => verifyBuild(root), /Изменён файл: lesson\/task\.txt/);
});

test('структурная проверка отклоняет неоднозначные пути и повреждённые записи', t => {
  const { root, manifest } = fixture(t);
  for (const path of ['../package.json', '/package.json', 'C:/package.json', 'lesson\\task.txt',
    'lesson//task.txt', 'lesson/./task.txt', 'lesson/../task.txt', manifestName]) {
    saveManifest(root, { ...manifest, files: [{ ...manifest.files[0], path }] });
    assert.throws(() => readBuildIdentity(root), /Некорректная запись файла/, path);
    assert.throws(() => verifyBuild(root), /Некорректная запись файла/, path);
  }
  for (const files of [manifest.files.toReversed(), [manifest.files[0], manifest.files[0]],
    [{ ...manifest.files[0], size: -1 }], [{ ...manifest.files[0], sha256: 'abc' }]]) {
    saveManifest(root, { ...manifest, files });
    assert.throws(() => readBuildIdentity(root), /Некорректная запись файла/);
  }
  saveManifest(root, { ...manifest, formatVersion: 999 });
  assert.throws(() => readBuildIdentity(root), /Некорректная структура/);
  saveManifest(root, { ...manifest, version: 'C:/some/path' });
  assert.throws(() => readBuildIdentity(root), /Некорректная структура/);
  saveManifest(root, { ...manifest, buildId: `${manifest.buildId}\n` });
  assert.throws(() => readBuildIdentity(root), /Некорректная структура/);
  saveManifest(root, { ...manifest, files: manifest.files.slice(0, 1) });
  assert.throws(() => readBuildIdentity(root), /отсутствует запись package\.json/);
  writeFileSync(join(root, manifestName), 'invalid json');
  assert.throws(() => readBuildIdentity(root), /^Error: Некорректный JSON в build-manifest\.json\.$/);
  unlinkSync(join(root, manifestName));
  assert.equal(readBuildIdentity(root), null);
  assert.throws(() => verifyBuild(root), /отсутствует build-manifest\.json/);
});

test('проверка отклоняет ссылку в сборке и ссылку на её корень', t => {
  const root = workspace(t);
  const target = join(root, 'dist');
  const outside = join(root, 'outside');
  populate(target, [['package.json', packageBytes]]);
  populate(outside, [['external.txt', 'данные вне сборки']]);
  saveManifest(target, createBuildManifest(target));
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(outside, join(target, 'link'), linkType);
  symlinkSync(target, join(root, 'linked-dist'), linkType);
  assert.throws(() => verifyBuild(target), /без символической ссылки: link/);
  assert.throws(() => verifyBuild(join(root, 'linked-dist')), /каталог без символической ссылки/);
});

test('подготовка сборки сохраняет занятый каталог и резервирует безопасный соседний', t => {
  const root = workspace(t);
  const target = join(root, 'dist');
  const staleFile = join(target, '.local', 'profile.sqlite');
  populate(target, [['.local/profile.sqlite', 'старые данные']]);
  assert.throws(() => reserveBuildTarget(target), /нужен пустой отдельный каталог/);
  assert.equal(readFileSync(staleFile, 'utf8'), 'старые данные');
  assert.equal(existsSync(join(target, manifestName)), false);

  const sibling = reserveBuildTarget(target, { allowSibling: true });
  closeSync(sibling.manifestFd);
  assert.equal(dirname(sibling.target), root);
  assert.ok(sibling.target.startsWith(`${target}-`));
  assert.deepEqual(readdirSync(sibling.target), [manifestName]);
  assert.equal(readFileSync(staleFile, 'utf8'), 'старые данные');

  const fresh = join(root, 'fresh');
  mkdirSync(fresh);
  const reserved = reserveBuildTarget(fresh);
  closeSync(reserved.manifestFd);
  assert.equal(reserved.target, fresh);
  assert.throws(() => reserveBuildTarget(fresh), /нужен пустой отдельный каталог/);
});

test('CLI пишет идентификатор проверенной сборки и завершает отрицательную проверку с кодом 1', t => {
  const { root, manifest } = fixture(t);
  const success = spawnSync(process.execPath, [cli, root], { encoding: 'utf8' });
  assert.equal(success.status, 0, success.stderr);
  assert.match(success.stdout, new RegExp(manifest.buildId));

  writeFileSync(join(root, 'extra.txt'), 'extra');
  const failure = spawnSync(process.execPath, [cli, root], { encoding: 'utf8' });
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /Лишний файл: extra\.txt/);
  assert.equal(readFileSync(join(root, 'extra.txt'), 'utf8'), 'extra');
});

test('CLI без аргументов проверяет dist из исходников и собственный каталог из дистрибутива', t => {
  const root = workspace(t);
  const dist = join(root, 'dist');
  const scripts = [
    ['scripts/verify-build.mjs', readFileSync(cli)],
    ['lib/build-identity.mjs', readFileSync(resolve(import.meta.dirname, '../lib/build-identity.mjs'))],
  ];
  populate(root, [...scripts, ['scripts/build.mjs', '']]);
  populate(dist, [...scripts, ['package.json', packageBytes]]);
  const manifest = createBuildManifest(dist);
  saveManifest(dist, manifest);

  for (const directory of [root, dist]) {
    const result = spawnSync(process.execPath, [join(directory, 'scripts', 'verify-build.mjs')], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(manifest.buildId));
  }
});
