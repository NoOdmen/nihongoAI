import { existsSync, mkdirSync } from 'node:fs';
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
  const args = ['--test'];
  const jobs = process.env.NIHONGO_TEST_JOBS;
  if (jobs) {
    assert.match(jobs, /^[1-9]\d?$/);
    args.push('--test-concurrency=' + jobs);
  }
  if (existsSync(join(root, 'scripts/slow-tests.mjs'))) {
    mkdirSync(join(root, '.checkpoint'), { recursive: true });
    const output = '.checkpoint/slow-' + Date.now() + '-' + process.pid + '.json';
    args.push('--test-reporter=spec', '--test-reporter-destination=stdout',
      '--test-reporter=./scripts/slow-tests.mjs', '--test-reporter-destination=' + output);
    console.log('Slow tests: ' + output);
  }
  execFileSync(process.execPath, args, options);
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
