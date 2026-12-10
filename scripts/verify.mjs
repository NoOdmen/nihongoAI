import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-verify-'));
try {
  const options = { cwd: root, stdio: 'inherit' };
  execFileSync(process.execPath, ['--test'], options);
  execFileSync(process.execPath, ['scripts/build.mjs', join(workspace, 'dist')], options);
} finally {
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
