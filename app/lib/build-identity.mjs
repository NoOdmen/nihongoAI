import { createHash } from 'node:crypto';
import {
  lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync,
} from 'node:fs';
import { join } from 'node:path';

const manifestName = 'build-manifest.json';
const formatVersion = 1;
const sha256Pattern = /^[0-9a-f]{64}$/;
const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[\da-z-]+(?:\.[\da-z-]+)*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i;

function isVersion(value) {
  return typeof value === 'string' && value.length <= 128 && value === value.trim() && versionPattern.test(value);
}

function isSha256(value) {
  return typeof value === 'string' && value.length === 64 && sha256Pattern.test(value);
}

function isFilePath(value) {
  return typeof value === 'string'
    && Buffer.from(value, 'utf8').toString('utf8') === value
    && !/[\\:\x00-\x1f]/.test(value)
    && value !== manifestName
    && value.split('/').every(part => part && part !== '.' && part !== '..');
}

function comparePaths(a, b) {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function hasKeys(value, keys) {
  return value !== null && typeof value === 'object'
    && Object.keys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}

function parseJson(bytes, name) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error(`Некорректный JSON в ${name}.`);
  }
}

function readManifest(root) {
  const path = join(root, manifestName);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new Error(`${manifestName} должен быть обычным файлом.`);

  const manifest = parseJson(readFileSync(path), manifestName);
  if (!hasKeys(manifest, ['formatVersion', 'version', 'buildId', 'files'])
      || manifest.formatVersion !== formatVersion || !isVersion(manifest.version)
      || !isSha256(manifest.buildId)
      || !Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error(`Некорректная структура ${manifestName}.`);
  }

  let previousPath;
  for (const file of manifest.files) {
    if (!hasKeys(file, ['path', 'size', 'sha256']) || !isFilePath(file.path)
        || !Number.isSafeInteger(file.size) || file.size < 0
        || !isSha256(file.sha256)
        || (previousPath !== undefined && comparePaths(previousPath, file.path) >= 0)) {
      throw new Error(`Некорректная запись файла в ${manifestName}.`);
    }
    previousPath = file.path;
  }
  if (!manifest.files.some(file => file.path === 'package.json')) {
    throw new Error(`В ${manifestName} отсутствует запись package.json.`);
  }
  return manifest;
}

export function readBuildIdentity(root) {
  const manifest = readManifest(root);
  if (!manifest) return null;
  return { version: manifest.version, buildId: manifest.buildId };
}

function listFiles(root, directory = '') {
  const files = [];
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const path = directory ? `${directory}/${entry.name}` : entry.name;
    if (path === manifestName && entry.isFile()) continue;
    if (!isFilePath(path)) throw new Error(`Недопустимый путь в сборке: ${path}`);

    if (entry.isDirectory()) files.push(...listFiles(root, path));
    else if (entry.isFile()) files.push(path);
    else throw new Error(`Ожидался файл или каталог без символической ссылки: ${path}`);
  }
  return files;
}

function byteLengthFrame(length) {
  const frame = Buffer.alloc(8);
  frame.writeBigUInt64BE(BigInt(length));
  return frame;
}

export function createBuildManifest(root) {
  if (!lstatSync(root).isDirectory()) {
    throw new Error('Путь сборки должен указывать на каталог без символической ссылки.');
  }
  const paths = listFiles(root).sort(comparePaths);
  if (!paths.includes('package.json')) throw new Error('В сборке отсутствует package.json.');

  const buildHash = createHash('sha256').update('NihongoAI build manifest v1\0');
  let version;
  const files = paths.map(path => {
    const pathBytes = Buffer.from(path, 'utf8');
    const bytes = readFileSync(join(root, path));
    // A record is the byte length and bytes of the UTF-8 path, then the length and bytes of the file.
    buildHash.update(byteLengthFrame(pathBytes.length)).update(pathBytes);
    buildHash.update(byteLengthFrame(bytes.length)).update(bytes);
    if (path === 'package.json') {
      version = parseJson(bytes, 'package.json')?.version;
      if (!isVersion(version)) throw new Error('Некорректная версия в package.json.');
    }
    return { path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  return { formatVersion, version, buildId: buildHash.digest('hex'), files };
}

export function verifyBuild(root) {
  if (!lstatSync(root).isDirectory()) {
    throw new Error('Путь сборки должен указывать на каталог без символической ссылки.');
  }
  const expected = readManifest(root);
  if (!expected) throw new Error(`В сборке отсутствует ${manifestName}.`);
  const actual = createBuildManifest(root);
  if (expected.version !== actual.version) {
    throw new Error(`Версия package.json не совпадает с ${manifestName}.`);
  }

  const actualFiles = new Map(actual.files.map(file => [file.path, file]));
  for (const file of expected.files) {
    const match = actualFiles.get(file.path);
    if (!match) throw new Error(`Отсутствует файл: ${file.path}`);
    if (file.size !== match.size || file.sha256 !== match.sha256) {
      throw new Error(`Изменён файл: ${file.path}`);
    }
    actualFiles.delete(file.path);
  }
  if (actualFiles.size) throw new Error(`Лишний файл: ${actualFiles.keys().next().value}`);
  if (expected.buildId !== actual.buildId) throw new Error('Идентификатор сборки не совпадает.');
  return { version: actual.version, buildId: actual.buildId };
}

export function reserveBuildTarget(target, { allowSibling = false } = {}) {
  if (!lstatSync(target, { throwIfNoEntry: false })) mkdirSync(target, { recursive: true });
  if (lstatSync(target).isDirectory() && readdirSync(target).length === 0) {
    try {
      // The exclusive placeholder reserves this directory for one builder.
      return { target, manifestFd: openSync(join(target, manifestName), 'wx') };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  if (!allowSibling) throw new Error(`Для сборки нужен пустой отдельный каталог: ${target}`);

  const sibling = mkdtempSync(`${target}-`);
  return { target: sibling, manifestFd: openSync(join(sibling, manifestName), 'wx') };
}
