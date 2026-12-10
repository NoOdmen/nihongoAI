import { join } from 'node:path';
import { loadCourse } from '../lib/course.mjs';
import { defaultProfileDir, progressFilename } from '../lib/profile.mjs';
import { openProgress } from '../lib/progress.mjs';
import { validAnkiProjection } from '../lib/anki-activation.mjs';
import { prepareAnkiProjection, rejectAnkiCommand as reject } from './anki-projection.mjs';

const [source, ...rest] = process.argv.slice(2);

function run() {
  if (rest.length || !source || source.length !== 64 || !/^[0-9a-f]{64}$/iu.test(source)) {
    return reject('invalid_arguments');
  }
  if (process.env.DATABASE_URL?.trim()) return reject('unsupported_profile');
  const profile = defaultProfileDir();
  const projection = prepareAnkiProjection('anki_project.py', profile, source.toLowerCase(), validAnkiProjection);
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
