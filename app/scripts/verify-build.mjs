import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { verifyBuild } from '../lib/build-identity.mjs';

const root = resolve(import.meta.dirname, '..');
const defaultTarget = existsSync(join(root, 'scripts', 'build.mjs')) ? join(root, 'dist') : root;
const target = resolve(process.argv[2] ?? defaultTarget);

try {
  const { version, buildId } = verifyBuild(target);
  console.log(`Сборка проверена: ${target}`);
  console.log(`Версия ${version}, SHA-256 ${buildId}`);
} catch (error) {
  console.error(`Проверка сборки не пройдена: ${error.message}`);
  process.exitCode = 1;
}
