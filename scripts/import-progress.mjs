import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadCourse } from '../lib/course.mjs';
import { normalizedHistory, openPostgresProgress } from '../lib/postgres-progress.mjs';

const source = process.argv[2];
const databaseUrl = process.env.DATABASE_URL;
if (!source || !/^postgres(?:ql)?:\/\//u.test(databaseUrl ?? '')) {
  throw new Error('Задайте DATABASE_URL и укажите файл выгрузки или - для чтения из stdin.');
}

const input = JSON.parse(readFileSync(source === '-' ? 0 : source, 'utf8'));
normalizedHistory(input);
const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
const progress = await openPostgresProgress(databaseUrl, course);
try {
  const count = await progress.importHistory(input);
  console.log('Импортировано попыток: ' + count);
} finally {
  await progress.close();
}
