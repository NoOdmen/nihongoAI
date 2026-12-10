import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { loadCourse } from '../lib/course.mjs';
import { defaultProfileDir, progressFilename } from '../lib/profile.mjs';
import { openProgress } from '../lib/progress.mjs';
import { validAnkiProjection } from '../lib/anki-activation.mjs';

const [source, ...rest] = process.argv.slice(2);
const reject = code => ({ formatVersion: 1, status: 'rejected', code });

function prepareProjection(profile, sha) {
  const child = spawnSync(process.env.NIHONGO_PYTHON || 'python',
    [join(import.meta.dirname, 'anki_project.py'), profile, sha],
    { windowsHide: true, timeout: 120_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  if (child.error) {
    switch (child.error.code) {
      case 'ENOENT': return reject('python_unavailable');
      case 'ENOBUFS': return reject('projection_size_limit');
      case 'ETIMEDOUT': return reject('projection_timeout');
      default: return reject('projection_failed');
    }
  }
  let projection;
  try {
    projection = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(child.stdout));
  } catch {
    return reject('projection_failed');
  }
  if (child.status !== 0) {
    return projection?.status === 'rejected' && typeof projection.code === 'string' &&
      /^[a-z][a-z0-9_]{0,63}$/u.test(projection.code) ? reject(projection.code) : reject('projection_failed');
  }
  return validAnkiProjection(projection, sha) ? projection : reject('invalid_projection');
}

function run() {
  if (rest.length || !source || source.length !== 64 || !/^[0-9a-f]{64}$/iu.test(source)) {
    return reject('invalid_arguments');
  }
  if (process.env.DATABASE_URL?.trim()) return reject('unsupported_profile');
  const profile = defaultProfileDir();
  const projection = prepareProjection(profile, source.toLowerCase());
  if (projection.status === 'rejected') return projection;
  try {
    const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
    const progress = openProgress(join(profile, progressFilename), course);
    try {
      return progress.activateAnki(projection);
    } finally {
      progress.close();
    }
  } catch {
    return reject('activation_failed');
  }
}

if (rest.length === 0 && (source === '--help' || source === '-h')) {
  console.log('node scripts/anki-activate.mjs <sha256>');
} else {
  const result = run();
  console.log(JSON.stringify(result, null, 2));
  if (result.status === 'rejected') process.exitCode = result.code === 'invalid_arguments' ? 2 : 1;
}
