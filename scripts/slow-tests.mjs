import { relative } from 'node:path';
export default async function* slow(source) {
  const rows = [];
  for await (const { type, data } of source) {
    if (!['test:pass','test:fail'].includes(type) || !data.file || data.details.type === 'suite') continue;
    const file = relative(process.cwd(), data.file).replaceAll('\\', '/');
    if (!/^tests\/[\w.-]+\.test\.mjs$/.test(file)) continue;
    rows.push({file, line:data.line, ms: Math.round(data.details.duration_ms)});
  }
  yield JSON.stringify(rows.sort((a,b) => b.ms-a.ms).slice(0,20), null, 2);
}
