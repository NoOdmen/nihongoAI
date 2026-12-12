import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { verifyBuild } from '../lib/build-identity.mjs';

const root = resolve(import.meta.dirname, '..');
const queue = ['sensei-session', 'minna-listening', 'lesson-sound', 'minna-transition',
  'lesson-preparation', 'learning-entry'];
const jobs = Number(process.env.NIHONGO_BROWSER_JOBS ?? 2);
if (![1,2,3].includes(jobs)) throw Error('NIHONGO_BROWSER_JOBS: 1–3');
const started = performance.now();
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-course-qa-'));
const build = join(workspace, 'release');
async function worker() {
  while (queue.length) {
    const name = queue.shift();
    const start = performance.now();
    const ok = await new Promise(resolveExit => {
      const child = spawn(process.execPath, ['scripts/' + name + '-browser-qa.mjs', '--shared-release', build],
        { cwd: root, stdio: 'inherit', windowsHide: true });
      child.on('error', () => resolveExit(false));
      child.once('close', code => resolveExit(code === 0));
    });
    console.log(name, ok ? 'OK' : 'FAIL', Math.round(performance.now()-start), 'ms');
    if (!ok) process.exitCode = 1;
  }
}
try {
  execFileSync(process.execPath, ['scripts/build.mjs', build], {cwd: root, stdio:'inherit'});
  const { buildId } = verifyBuild(build);
  console.log('Shared build', buildId);
  const results = await Promise.allSettled(Array.from({length: jobs}, worker));
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  if (verifyBuild(build).buildId !== buildId) throw Error('Сборка изменилась во время проверки');
  console.log('Total', Math.round(performance.now()-started), 'ms');
} finally {
  await rm(workspace, {recursive:true, force:true, maxRetries:3});
}
