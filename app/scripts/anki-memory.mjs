import { statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { restoreAnkiMemory, validMemoryProjection } from '../lib/anki-memory.mjs';
import { defaultProfileDir, progressFilename } from '../lib/profile.mjs';
import { assertProfilePublished } from '../lib/backup.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';
import { prepareAnkiProjection, rejectAnkiCommand as reject } from './anki-projection.mjs';

const usage = 'node scripts/anki-memory.mjs <sha256> --anki-version 26.11 ' +
  '[--timezone <IANA>] [--rollover-hour <0-23>] [--apply]';

function readOptions(args) {
  const { values, positionals: [source, ...rest] } = parseArgs({ args, allowPositionals: true, options: {
    'anki-version': { type: 'string' }, timezone: { type: 'string' }, 'rollover-hour': { type: 'string' },
    apply: { type: 'boolean', default: false },
  } });
  if (rest.length || source?.length !== 64 || !/^[0-9a-f]{64}$/iu.test(source) || values['anki-version'] !== '26.11') {
    return null;
  }
  const rollover = values['rollover-hour'];
  if (rollover !== undefined && !/^(?:[0-9]|1[0-9]|2[0-3])$/u.test(rollover)) return null;
  const timeZone = values.timezone === undefined ? undefined :
    new Intl.DateTimeFormat('en', { timeZone: values.timezone }).resolvedOptions().timeZone;
  return { sha: source.toLowerCase(), options: { sourceVersion: values['anki-version'], timeZone,
    rolloverHour: rollover === undefined ? undefined : Number(rollover), apply: values.apply } };
}

function run(args) {
  let command;
  try { command = readOptions(args); } catch { return reject('invalid_arguments'); }
  if (!command) return reject('invalid_arguments');
  if (process.env.DATABASE_URL?.trim()) return reject('unsupported_profile');
  const { sha, options } = command;
  const profile = defaultProfileDir();
  const path = join(profile, progressFilename);
  let database;
  try {
    assertProfilePublished(profile);
    const projection = prepareAnkiProjection('anki_memory_projection.py', profile, sha, validMemoryProjection);
    if (projection.status === 'rejected') return projection;
    try {
      assertProfilePublished(profile);
      if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return reject('source_not_activated');
      database = new DatabaseSync(path, { readOnly: !options.apply, defensive: true, timeout: 5000 });
      const version = database.prepare('PRAGMA user_version').get().user_version;
      if (version < 7) return reject('source_not_activated');
      if (version > progressSchemaVersion) return reject('invalid_profile');
      if (!database.prepare('SELECT 1 FROM anki_imports WHERE source_sha256 = ?').get(sha)) {
        return reject('source_not_activated');
      }
      if (options.apply && version < progressSchemaVersion) migrateProgress(database);
    } catch (error) {
      return reject(error.code === 'profile_publication_incomplete' ? error.code : 'invalid_profile');
    }
    try {
      return restoreAnkiMemory(database, projection, options);
    } catch {
      return reject('restoration_failed');
    }
  } catch (error) {
    return reject(error.code === 'profile_publication_incomplete' ? error.code : 'invalid_profile');
  } finally {
    database?.close();
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
  console.log(usage);
} else {
  const receipt = run(args);
  console.log(JSON.stringify(receipt, null, 2));
  if (receipt.status === 'rejected') process.exitCode = receipt.code === 'invalid_arguments' ? 2 : 1;
}
