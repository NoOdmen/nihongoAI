import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { verifyBuild } from '../lib/build-identity.mjs';
import { launch } from './qa-server.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-verify-'));
try {
  const options = { cwd: root, stdio: 'inherit' };
  execFileSync(process.execPath, ['--test'], options);
  const dist = join(workspace, 'dist');
  execFileSync(process.execPath, ['scripts/build.mjs', dist], options);
  const { version, buildId } = verifyBuild(dist);
  const server = await launch(dist, join(workspace, 'test-profile'));
  try {
    for (const route of ['health', 'session']) {
      const response = await fetch(server.url + '/api/' + route, { signal: AbortSignal.timeout(10000) });
      assert.equal(response.status, 200);
      const data = await response.json();
      if (route === 'health') assert.deepEqual(data, { status: 'ready', version, buildId });
      else assert.deepEqual(data.build, { version, buildId });
    }
  } finally {
    await server.stop();
  }
  assert.equal(verifyBuild(dist).buildId, buildId);
  console.log('Verified build SHA-256 ' + buildId);
} finally {
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
