import { relative } from 'node:path';

export default async function* slow(source) {
  const rows = [];
  for await (const { type, data } of source) {
    if (!['test:pass', 'test:fail'].includes(type) || typeof data.file !== 'string' || data.details.type === 'suite') continue;
    const file = relative(process.cwd(), data.file).replaceAll('\\', '/');
    if (!/^tests\/[\w.-]+\.test\.mjs$/u.test(file)) continue;
    const line = Number.isSafeInteger(data.line) && data.line > 0 ? data.line : null;
    const ms = Number.isFinite(data.details.duration_ms) ? Math.round(data.details.duration_ms) : null;
    rows.push({ file, line, ms, ...(type === 'test:fail' && { failed: true }) });
  }
  // An early failure may be much faster than the slowest twenty tests.
  // Never include test titles, paths outside tests/, error messages or values.
  const sorted = rows.sort((a, b) => b.ms - a.ms);
  yield JSON.stringify(sorted.filter((row, i) => i < 20 || row.failed), null, 2);
}
