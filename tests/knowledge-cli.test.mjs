import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const cli = join(root, 'scripts', 'knowledge.mjs');
const textMarker = '架空教材の秘密マーカー';
const pdfMarker = 'synthetic private pdf marker';
const textBytes = Buffer.from(`# 日本語を勉強する\n\n${textMarker}。\n\n第二段落です。\n`, 'utf8');
const pdfBytes = Buffer.from(`%PDF-1.6\n% ${pdfMarker}\n%%EOF\n`, 'utf8');

function subprocess(profile, ...args) {
  const child = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', ...args], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15_000,
    env: { SystemRoot: process.env.SystemRoot, NIHONGO_DATA_DIR: profile },
  });
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  return child;
}

function invoke(profile, ...args) {
  const child = subprocess(profile, cli, ...args);
  const output = child.status === 0 ? child.stdout : child.stderr;
  assert.equal(child.status === 0 ? child.stderr : child.stdout, '', args[0]);
  return { status: child.status, payload: JSON.parse(output) };
}

function run(profile, ...args) {
  const { status, payload } = invoke(profile, ...args);
  assert.equal(status, 0, `${args[0]} ${JSON.stringify(payload)}`);
  return payload;
}

function assertRedacted(payload, paths) {
  const serialized = JSON.stringify(payload);
  const pathVariants = paths.flatMap(path => [path, path.replaceAll('\\', '/')]);
  for (const privateValue of [textMarker, pdfMarker, textBytes.toString('base64'),
    pdfBytes.toString('base64'), ...pathVariants]) {
    const encoded = JSON.stringify(privateValue).slice(1, -1);
    assert.ok(!serialized.includes(encoded), 'Отчёт раскрывает содержимое или абсолютный путь.');
  }
  for (const bytes of [textBytes, pdfBytes]) {
    assert.ok(!serialized.includes(JSON.stringify(Array.from(bytes))), 'Отчёт раскрывает байты оригинала.');
  }
}

async function fixture(t) {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-knowledge-cli-'));
  t.after(() => rm(workspace, { recursive: true, force: true, maxRetries: 3 }));
  const profile = join(workspace, 'private profile');
  const textPath = join(workspace, 'учебный текст.TXT');
  const pdfPath = join(workspace, 'synthetic document.PdF');
  await Promise.all([writeFile(textPath, textBytes), writeFile(pdfPath, pdfBytes)]);
  return { workspace, profile, textPath, pdfPath };
}

const digest = value => createHash('sha256').update(value).digest('hex');
const byId = (rows, id) => rows.find(row => row.id === id);

test('локальный CLI сохраняет карантин и очередь между запусками без повторной обработки', async t => {
  const { workspace, profile, textPath, pdfPath } = await fixture(t);
  const formats = run(profile, 'formats');
  assert.equal(formats.formats.txt, 'supported');
  assert.equal(formats.formats.pdf, 'unsupported');
  assert.equal(formats.maxSourceBytes, 16 * 1024 * 1024);
  assert.deepEqual(run(profile, 'list'), { sources: [], jobs: [] });

  const text = run(profile, 'stage', textPath);
  assert.ok(text.sourceId && text.jobId);
  assert.equal(text.status, 'queued');
  assert.equal(text.alreadyStaged, false);
  const aliasPath = join(workspace, 'копия с другим именем.txt');
  await writeFile(aliasPath, textBytes);
  assert.deepEqual(run(profile, 'stage', aliasPath), { ...text, alreadyStaged: true });

  const pdf = run(profile, 'stage', pdfPath);
  assert.ok(pdf.sourceId && pdf.jobId);
  assert.equal(pdf.status, 'queued');
  assert.equal(pdf.alreadyStaged, false);
  assert.notEqual(pdf.jobId, text.jobId);
  assert.notEqual(pdf.sourceId, text.sourceId);
  const queued = run(profile, 'list');
  const paths = [profile, textPath, pdfPath, aliasPath];
  assertRedacted(queued, paths);
  assert.equal(queued.sources.length, 2);
  assert.equal(queued.jobs.length, 2);
  for (const [receipt, extension, bytes] of [[text, 'txt', textBytes], [pdf, 'pdf', pdfBytes]]) {
    const source = byId(queued.sources, receipt.sourceId);
    assert.equal(source.format, extension);
    assert.equal(source.size, bytes.length);
    assert.equal(source.sha256, digest(bytes));
    assert.equal(source.status, 'quarantined');
    assert.equal(source.rights, 'unknown');
    const job = byId(queued.jobs, receipt.jobId);
    assert.equal(job.sourceId, receipt.sourceId);
    assert.equal(job.status, 'queued');
    assert.equal(job.report, null);
  }

  assert.deepEqual(run(profile, 'cancel', String(text.jobId)), { jobId: text.jobId, status: 'cancelled' });
  const conflict = invoke(profile, 'cancel', String(text.jobId));
  assert.equal(conflict.status, 1);
  assert.equal(conflict.payload.error, 'job_state_conflict');
  assertRedacted(conflict.payload, paths);
  assert.equal(byId(run(profile, 'list').jobs, text.jobId).status, 'cancelled');

  const unsupported = run(profile, 'work');
  assert.equal(unsupported.jobId, pdf.jobId);
  assert.equal(unsupported.sourceId, pdf.sourceId);
  assert.equal(unsupported.status, 'completed');
  assert.equal(unsupported.report.status, 'unsupported');
  assert.equal(unsupported.report.fragmentCount, 0);
  assert.ok(unsupported.report.issues.some(issue => issue.code === 'unsupported_format'));
  assertRedacted(unsupported, paths);
  assert.deepEqual(run(profile, 'work'), { status: 'idle' });

  assert.deepEqual(run(profile, 'retry', String(text.jobId)), { jobId: text.jobId, status: 'queued' });
  assert.equal(byId(run(profile, 'list').jobs, text.jobId).status, 'queued');
  const extracted = run(profile, 'work');
  assert.equal(extracted.jobId, text.jobId);
  assert.equal(extracted.sourceId, text.sourceId);
  assert.equal(extracted.status, 'completed');
  assert.ok(extracted.report.extractorVersion);
  assert.equal(extracted.report.status, 'extracted');
  assert.ok(Number.isInteger(extracted.report.fragmentCount) && extracted.report.fragmentCount > 0);
  assert.deepEqual(extracted.report.issues, []);
  assertRedacted(extracted, paths);
  const repeated = run(profile, 'stage', textPath);
  assert.equal(repeated.alreadyStaged, true);
  assert.equal(repeated.sourceId, text.sourceId);
  assert.equal(repeated.jobId, text.jobId);
  assert.deepEqual(run(profile, 'work'), { status: 'idle' });

  const saved = run(profile, 'list');
  assert.equal(saved.sources.length, 2);
  assert.equal(saved.jobs.length, 2);
  for (const receipt of [extracted, unsupported]) {
    const job = byId(saved.jobs, receipt.jobId);
    assert.equal(job.status, 'completed');
    assert.equal(job.attempts, 1);
    assert.deepEqual(job.report, receipt.report);
  }
  assert.deepEqual(saved.sources, queued.sources);
  assertRedacted(saved, paths);
  assert.deepEqual(await readFile(textPath), textBytes);
  assert.deepEqual(await readFile(pdfPath), pdfBytes);
  {
    using database = new DatabaseSync(join(profile, 'knowledge.sqlite'), { readOnly: true });
    const originals = database.prepare('SELECT sha256, bytes FROM knowledge_originals').all();
    assert.deepEqual(new Map(originals.map(row => [row.sha256, Buffer.from(row.bytes)])),
      new Map([textBytes, pdfBytes].map(bytes => [digest(bytes), bytes])));
    const fragmentsFor = database.prepare('SELECT text, position_json, sha256 FROM knowledge_fragments WHERE job_id = ?');
    const fragments = fragmentsFor.all(text.jobId);
    assert.equal(fragments.length, extracted.report.fragmentCount);
    assert.ok(fragments.some(fragment => fragment.text.includes(textMarker)));
    assert.deepEqual(fragmentsFor.all(pdf.jobId), []);
    for (const fragment of fragments) {
      assert.equal(fragment.sha256, digest(fragment.text));
      const { kind, startLine, endLine } = JSON.parse(fragment.position_json);
      assert.equal(kind, 'lines');
      assert.equal(fragment.text, textBytes.toString('utf8').split('\n').slice(startLine - 1, endLine).join('\n'));
    }
  }
  await assert.rejects(access(join(profile, 'progress.sqlite')), { code: 'ENOENT' });

  const server = await launch(root, profile);
  try {
    for (const route of ['/api/session', '/api/progress/export']) {
      const response = await fetch(server.url + route, { signal: AbortSignal.timeout(10_000) });
      assert.equal(response.status, 200);
      assertRedacted(await response.json(), paths);
    }
    const originalDatabase = await fetch(server.url + '/knowledge.sqlite', { signal: AbortSignal.timeout(10_000) });
    assert.equal(originalDatabase.status, 404);
    await originalDatabase.arrayBuffer();
  } finally {
    await server.stop();
  }
});

test('локальный CLI отклоняет оригинал сверх 16 МиБ без добавления задания', async t => {
  const { workspace, profile } = await fixture(t);
  const oversized = join(workspace, 'synthetic large.txt');
  await writeFile(oversized, '');
  await truncate(oversized, 16 * 1024 * 1024 + 1);
  const result = invoke(profile, 'stage', oversized);
  assert.equal(result.status, 1);
  assert.equal(result.payload.error, 'source_size_limit');
  assertRedacted(result.payload, [profile, oversized]);
  assert.deepEqual(run(profile, 'list'), { sources: [], jobs: [] });
  await assert.rejects(access(join(profile, 'progress.sqlite')), { code: 'ENOENT' });
});

test('work подхватывает задачу с истёкшей арендой после остановки процесса', async t => {
  const { profile, textPath } = await fixture(t);
  const { jobId, sourceId } = run(profile, 'stage', textPath);
  const databasePath = join(profile, 'knowledge.sqlite');
  const interrupted = subprocess(profile, '--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { openKnowledgeStore } from './lib/knowledge-store.mjs';
    const [path, jobId] = process.argv.slice(1);
    const store = openKnowledgeStore(path);
    const past = new Date(Date.now() - 60_000);
    const lease = store.claim(past, 1_000);
    assert.equal(lease?.jobId, jobId);
    process.exit(77);
  `, '--', databasePath, jobId);
  assert.equal(interrupted.status, 77, interrupted.stderr);
  const running = run(profile, 'list').jobs;
  assert.equal(running.length, 1);
  assert.equal(running[0].status, 'running');
  assert.equal(running[0].attempts, 1);
  assert.equal(running[0].report, null);

  const resumed = run(profile, 'work');
  assert.equal(resumed.jobId, jobId);
  assert.equal(resumed.sourceId, sourceId);
  assert.equal(resumed.status, 'completed');
  assert.equal(resumed.report.status, 'extracted');
  assert.ok(resumed.report.fragmentCount > 0);
  assert.deepEqual(run(profile, 'work'), { status: 'idle' });
  const completed = run(profile, 'list').jobs;
  assert.equal(completed.length, 1);
  assert.equal(completed[0].attempts, 2);
  assert.deepEqual(completed[0].report, resumed.report);
  using database = new DatabaseSync(databasePath, { readOnly: true });
  const sets = database.prepare('SELECT job_id AS jobId, count(*) AS total FROM knowledge_fragments GROUP BY job_id').all();
  assert.deepEqual(sets.map(row => ({ ...row })), [{ jobId, total: resumed.report.fragmentCount }]);
});
