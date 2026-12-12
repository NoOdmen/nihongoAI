import { spawnSync } from 'node:child_process';
import { chmod, link, lstat, mkdir, mkdtemp, open, rm } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { readAnkiExport, writeAnkiCsv } from '../lib/anki-export.mjs';
import { defaultProfileDir } from '../lib/profile.mjs';
import { assertProfilePublished } from '../lib/backup.mjs';

const omittedFields = [
  'original_card_ids', 'card_content_versions', 'paused_status', 'editor_provenance',
  'fsrs_state', 'review_history', 'review_corrections', 'review_undos',
  'lesson_exercise_links', 'anki_source_links', 'anki_memory_restorations', 'source_snapshots', 'source_scheduling', 'source_decks',
  'source_tags', 'source_note_models', 'source_note_fields', 'source_media',
  'card_type', 'card_direction', 'structured_card_details', 'card_collections',
];
const reject = code => ({ formatVersion: 1, status: 'rejected', code });
const knownCodes = new Set([
  'profile_publication_incomplete',
  'no_cards', 'unsupported_schema', 'invalid_profile', 'projection_too_large',
]);

function exportApkg(path, cards) {
  const child = spawnSync(process.env.NIHONGO_PYTHON || 'python',
    [join(import.meta.dirname, 'anki_write_apkg.py'), path], {
      input: JSON.stringify({ formatVersion: 1, cards }), windowsHide: true,
      timeout: 120_000, maxBuffer: 128 * 1024, stdio: ['pipe', 'pipe', 'ignore'],
    });
  if (child.error) {
    if (child.error.code === 'ENOENT') return 'python_unavailable';
    if (child.error.code === 'ETIMEDOUT') return 'apkg_timeout';
    return 'apkg_writer_failed';
  }
  try {
    const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(child.stdout));
    if (child.status === 0 && result.formatVersion === 1 && result.status === 'written' &&
        result.cards === cards.length) return null;
    if (child.status !== 0 && result.status === 'rejected' && typeof result.code === 'string' &&
        /^[a-z][a-z0-9_]{0,63}$/u.test(result.code)) return result.code;
  } catch { /* Missing or malformed receipt. */ }
  return 'apkg_writer_failed';
}

async function alreadyExists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function publishNewFile(candidate, destination) {
  const info = await lstat(candidate);
  if (!info.isFile() || !info.size || info.nlink !== 1) throw new Error('Invalid export file');
  await chmod(candidate, 0o600);
  const file = await open(candidate, 'r+');
  try {
    await file.sync();
  } finally {
    await file.close();
  }
  await link(candidate, destination);
}

async function run([format, requestedPath, ...rest]) {
  if (!['csv', 'apkg'].includes(format) || !requestedPath || rest.length ||
      extname(requestedPath).toLowerCase() !== '.' + format) return reject('invalid_arguments');
  if (process.env.DATABASE_URL?.trim()) return reject('unsupported_profile');
  const destination = resolve(requestedPath);
  let workspace;
  try {
    if (await alreadyExists(destination)) return reject('output_exists');
    const profile = defaultProfileDir();
    assertProfilePublished(profile);
    const { cards, omitted } = readAnkiExport(profile);
    assertProfilePublished(profile);
    const parent = dirname(destination);
    await mkdir(parent, { recursive: true });
    workspace = await mkdtemp(join(parent, '.nihongo-anki-export-'));
    const candidate = join(workspace, 'cards.' + format);
    if (format === 'csv') {
      await writeAnkiCsv(cards, candidate);
    } else {
      const error = exportApkg(candidate, cards);
      if (error) return reject(error);
    }
    await publishNewFile(candidate, destination);
    return { formatVersion: 1, status: 'exported', format, exportedCards: cards.length, omitted, omittedFields };
  } catch (error) {
    if (knownCodes.has(error.code)) return reject(error.code);
    if (error.code === 'EEXIST') return reject('output_exists');
    return reject('output_io_error');
  } finally {
    if (workspace) await rm(workspace, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
  console.log('node scripts/anki-export.mjs <csv|apkg> <new-file>');
} else {
  const result = await run(args);
  console.log(JSON.stringify(result, null, 2));
  if (result.status === 'rejected') process.exitCode = result.code === 'invalid_arguments' ? 2 : 1;
}
