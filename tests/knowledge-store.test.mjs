import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';

const start = Date.parse('2026-03-01T10:00:00.000Z');
const at = ms => new Date(start + ms);
const digest = value => createHash('sha256').update(value).digest('hex');
const bytes = Buffer.from('架空の教材\n第二段落です。', 'utf8');
const payload = { sha256: digest(bytes), format: 'txt', displayName: 'C:\\private\\library\\synthetic.txt', bytes };
const extracted = {
  extractorVersion: 'knowledge-text-v1',
  status: 'extracted',
  fragments: [
    { text: '架空の教材', position: { kind: 'lines', startLine: 1, endLine: 1 } },
    { text: '第二段落です。', position: { kind: 'lines', startLine: 2, endLine: 2 } },
  ],
  issues: [{ code: 'synthetic_note', line: 2 }],
};
const result = (status, code) => ({ extractorVersion: 'knowledge-text-v1', status,
  fragments: [], issues: [{ code }] });

function diskFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-knowledge-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return join(dir, 'knowledge.sqlite');
}

function open(path) {
  const store = openKnowledgeStore(path);
  return { ...store, [Symbol.dispose]: () => store.close() };
}

test('один оригинал и одна задача на формат, повтор и аренда переживают перезапуск', t => {
  const path = diskFixture(t);
  let receipt;
  let stale;
  {
    using first = open(path);
    using peer = open(path);
    receipt = first.stage(payload, at(0));
    assert.equal(receipt.status, 'queued');
    assert.equal(receipt.alreadyStaged, false);
    assert.deepEqual(peer.stage({ ...payload, bytes: Uint8Array.from(bytes), displayName: '/different/copy.txt' }, at(1)),
      { ...receipt, alreadyStaged: true });
    const snapshot = peer.list();
    assert.deepEqual(snapshot.sources, [{
      id: receipt.sourceId, sha256: payload.sha256, displayName: 'synthetic.txt',
      format: 'txt', size: bytes.byteLength, status: 'quarantined', rights: 'unknown',
    }]);
    assert.equal(snapshot.jobs.length, 1);
    assert.equal(snapshot.jobs[0].status, 'queued');
    assert.equal(snapshot.jobs[0].attempts, 0);
    stale = first.claim(at(10), 100);
    assert.equal(stale.jobId, receipt.jobId);
    assert.deepEqual(stale.bytes, bytes);
    assert.equal(peer.claim(at(109)), null);
    assert.equal(peer.finish(stale, extracted, at(110)), false);
  }

  using reopened = open(path);
  using peer = open(path);
  assert.equal(reopened.list().jobs[0].status, 'running');
  const current = reopened.claim(at(110), 100);
  assert.equal(current.jobId, stale.jobId);
  assert.notEqual(current.leaseId, stale.leaseId);
  assert.equal(current.attempts, 2);
  assert.equal(peer.finish(stale, extracted, at(111)), false);
  assert.equal(reopened.finish(current, extracted, at(112)), true);
  assert.equal(peer.finish(current, extracted, at(113)), false);
  assert.deepEqual(peer.stage(payload, at(114)), { ...receipt, status: 'completed', alreadyStaged: true });
  const alternate = peer.stage({ ...payload, format: 'md' }, at(115));
  assert.notEqual(alternate.sourceId, receipt.sourceId);
  assert.notEqual(alternate.jobId, receipt.jobId);
  const snapshot = peer.list();
  const completed = snapshot.jobs.find(job => job.id === receipt.jobId);
  assert.deepEqual(completed.report, {
    extractorVersion: 'knowledge-text-v1', status: 'extracted', fragmentCount: 2,
    issues: [{ code: 'synthetic_note', line: 2 }],
  });
  assert.equal(completed.attempts, 2);
  assert.doesNotMatch(JSON.stringify(snapshot), /架空の教材|private|leaseId/u);

  using inspect = new DatabaseSync(path);
  assert.equal(inspect.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  assert.deepEqual(inspect.prepare('PRAGMA foreign_key_check').all(), []);
  const originals = inspect.prepare('SELECT sha256, bytes FROM knowledge_originals').all();
  assert.equal(originals.length, 1);
  assert.equal(originals[0].sha256, payload.sha256);
  assert.deepEqual(Buffer.from(originals[0].bytes), bytes);
  const fragments = inspect.prepare('SELECT text, position_json, sha256 FROM knowledge_fragments ORDER BY fragment_index').all();
  assert.deepEqual(fragments.map(({ text, position_json, sha256 }) => ({
    text, position: JSON.parse(position_json), sha256,
  })), extracted.fragments.map(fragment => ({ ...fragment, sha256: digest(fragment.text) })));
});

test('отмена, неудача и неподдерживаемый формат имеют точные статусы и условия повтора', t => {
  const path = diskFixture(t);
  let receipt;
  let fenced;
  {
    using store = open(path);
    receipt = store.stage(payload, at(0));
    assert.equal(store.retry(receipt.jobId, at(1)), false);
    assert.equal(store.cancel(receipt.jobId, at(2)), true);
    assert.equal(store.cancel(receipt.jobId, at(3)), false);
    assert.equal(store.list().jobs[0].status, 'cancelled');
    assert.equal(store.claim(at(4)), null);
    assert.equal(store.retry(receipt.jobId, at(5)), true);
    fenced = store.claim(at(6));
    assert.equal(store.cancel(receipt.jobId, at(7)), true);
    assert.equal(store.finish(fenced, extracted, at(8)), false);
  }
  using reopened = open(path);
  assert.equal(reopened.list().jobs[0].status, 'cancelled');
  assert.equal(reopened.retry(receipt.jobId, at(9)), true);
  const claimed = reopened.claim(at(10));
  assert.equal(reopened.finish(fenced, extracted, at(11)), false);
  assert.equal(reopened.finish(claimed, result('failed', 'invalid_encoding'), at(12)), true);
  const failed = reopened.list().jobs[0];
  assert.equal(failed.status, 'failed');
  assert.equal(failed.report.status, 'failed');
  assert.equal(failed.attempts, 2);
  assert.equal(reopened.cancel(receipt.jobId, at(13)), false);
  assert.equal(reopened.retry(receipt.jobId, at(14)), true);
  assert.equal(reopened.list().jobs[0].report, null);
  const retried = reopened.claim(at(15));
  assert.equal(reopened.finish(retried, result('unsupported', 'unsupported_format'), at(16)), true);
  const unsupported = reopened.list().jobs[0];
  assert.equal(unsupported.status, 'completed');
  assert.equal(unsupported.report.status, 'unsupported');
  assert.equal(unsupported.report.fragmentCount, 0);
  assert.equal(unsupported.attempts, 3);
  assert.equal(reopened.retry(receipt.jobId, at(17)), false);
  assert.equal(reopened.cancel(receipt.jobId, at(18)), false);
});

test('сбой записи откатывает оригинал, задачу и частично сохранённые фрагменты', t => {
  const path = diskFixture(t);
  using store = open(path);
  using inspect = new DatabaseSync(path);
  inspect.exec(`
    CREATE TRIGGER reject_job BEFORE INSERT ON knowledge_jobs
    BEGIN SELECT RAISE(ABORT, 'synthetic job error'); END;
  `);
  assert.throws(() => store.stage(payload, at(0)), /synthetic job error/u);
  assert.deepEqual(store.list(), { sources: [], jobs: [] });
  assert.equal(inspect.prepare('SELECT count(*) AS total FROM knowledge_originals').get().total, 0);
  inspect.exec('DROP TRIGGER reject_job');
  assert.throws(() => store.stage({ ...payload, sha256: '0'.repeat(64) }, at(1)), /SHA-256 не совпадает/u);
  const first = store.stage(payload, at(2));
  const otherBytes = Buffer.from('Следующий источник', 'utf8');
  const next = store.stage({ ...payload, sha256: digest(otherBytes), bytes: otherBytes }, at(3));
  const changeOriginal = inspect.prepare('UPDATE knowledge_originals SET bytes = ? WHERE sha256 = ?');
  changeOriginal.run(Buffer.from('corrupt'), payload.sha256);
  assert.throws(() => store.stage(payload, at(3)), /не совпадает с исходными байтами/u);
  const corrupt = store.claim(at(4));
  assert.deepEqual(corrupt, {
    jobId: first.jobId, sourceId: first.sourceId,
    report: { extractorVersion: 'knowledge-integrity-v1', status: 'failed', fragmentCount: 0,
      issues: [{ code: 'original_hash_mismatch' }] },
  });
  assert.equal(store.list().jobs[0].attempts, 1);
  assert.equal(store.list().jobs[0].status, 'failed');
  assert.deepEqual(store.list().jobs[0].report, corrupt.report);
  const nextClaim = store.claim(at(5));
  assert.equal(nextClaim.jobId, next.jobId);
  assert.deepEqual(nextClaim.bytes, otherBytes);
  assert.equal(store.finish(nextClaim, result('unsupported', 'unsupported_format'), at(6)), true);
  changeOriginal.run(bytes, payload.sha256);
  assert.equal(store.retry(first.jobId, at(7)), true);
  const claim = store.claim(at(8));

  inspect.exec(`
    CREATE TRIGGER reject_fragment BEFORE INSERT ON knowledge_fragments WHEN NEW.fragment_index = 1
    BEGIN SELECT RAISE(ABORT, 'synthetic fragment error'); END;
  `);
  assert.throws(() => store.finish(claim, extracted, at(9)), /synthetic fragment error/u);
  assert.equal(inspect.prepare('SELECT count(*) AS total FROM knowledge_fragments').get().total, 0);
  const running = store.list().jobs.find(job => job.id === first.jobId);
  assert.equal(running.status, 'running');
  assert.equal(running.report, null);
  inspect.exec('DROP TRIGGER reject_fragment');
  assert.equal(store.finish(claim, extracted, at(10)), true);
});

test('открытие чужой базы не меняет чужую схему или режим журнала', t => {
  const path = diskFixture(t);
  {
    using original = new DatabaseSync(path);
    original.exec('CREATE TABLE other (id TEXT PRIMARY KEY); PRAGMA user_version = 1;');
  }
  assert.throws(() => openKnowledgeStore(path), /не является поддерживаемым хранилищем/u);
  using original = new DatabaseSync(path);
  assert.equal(original.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
  assert.equal(original.prepare('PRAGMA application_id').get().application_id, 0);
  assert.deepEqual(original.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => row.name),
    ['other']);
});
