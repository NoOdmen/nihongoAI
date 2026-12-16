import { join, resolve } from 'node:path';

export const progressFilename = 'progress.sqlite';
export const defaultProfileDir = () =>
  resolve(process.env.NIHONGO_DATA_DIR || join(import.meta.dirname, '..', '.local'));
