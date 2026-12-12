import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { knowledgeApplicationId, knowledgeSchemaVersion, openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { recreateLegacyPractice } from './fixtures/knowledge-practice-legacy.mjs';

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
  assert.equal(reopened.cancel(receipt.jobId, at(17)), false);
  assert.equal(reopened.retry(receipt.jobId, at(18)), true);
  assert.equal(reopened.finish(reopened.claim(at(19)), extracted, at(20)), true);
  assert.equal(reopened.retry(receipt.jobId, at(21)), false);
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

test('миграция v1 сохраняет задания и позволяет повторить старый unsupported DOCX', t => {
  const path = diskFixture(t);
  const docxBytes = Buffer.from('synthetic Word input');
  let docx;
  let text;
  let original;
  {
    using store = open(path);
    docx = store.stage({ format: 'docx', bytes: docxBytes, sha256: digest(docxBytes), displayName: 'specimen.docx' }, at(0));
    const claim = store.claim(at(1));
    assert.equal(store.finish(claim, result('unsupported', 'unsupported_format'), at(2)), true);
    text = store.stage(payload, at(3));
    assert.equal(store.finish(store.claim(at(4)), extracted, at(5)), true);
    original = store.list();
  }
  {
    using legacy = new DatabaseSync(path);
    legacy.exec(`DROP TABLE knowledge_voice_drafts; DROP TABLE knowledge_fragment_audio_revisions; DROP TABLE knowledge_translation_revisions;
      DROP TABLE knowledge_reading_revisions; DROP TABLE knowledge_personal_lesson_refs; DROP TABLE knowledge_personal_lesson_revisions;
      DROP TABLE knowledge_adaptation_revisions; DROP TABLE knowledge_coverage_links;
      DROP TABLE knowledge_practice_attempts; DROP TABLE knowledge_practice_exercises;
      DROP TABLE knowledge_annotations; DROP TABLE knowledge_reviews; PRAGMA user_version = 1;`);
  }

  using store = open(path);
  using db = new DatabaseSync(path);
  assert.equal(db.prepare('PRAGMA application_id').get().application_id, knowledgeApplicationId);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, knowledgeSchemaVersion);
  assert.deepEqual(store.list(), original);
  assert.equal(store.inspect(docx.sourceId), null);
  assert.equal(store.inspect(text.sourceId).fragments.length, 2);
  assert.equal(store.retry(docx.jobId, at(6)), true);
  const claimed = store.claim(at(7));
  assert.equal(claimed.jobId, docx.jobId);
  assert.equal(claimed.attempts, 2);
  assert.deepEqual(claimed.bytes, docxBytes);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('токен подтверждает исходный текст, координаты и поколение локальной сверки', t => {
  const path = diskFixture(t);
  using store = open(path);
  using peer = open(path);
  const { sourceId, jobId } = store.stage(payload, at(0));
  assert.equal(store.inspect(sourceId), null);
  assert.equal(store.review({ sourceId, reviewToken: '0'.repeat(64), evidence: 'Авторское разрешение' }), null);
  assert.equal(store.quarantine('missing', at(0)), null);
  assert.equal(store.finish(store.claim(at(1)), extracted, at(2)), true);
  const snapshot = store.inspect(sourceId);
  assert.equal(snapshot.sha256, payload.sha256);
  assert.match(snapshot.reviewToken, /^[a-f0-9]{64}$/u);
  const request = { sourceId, reviewToken: snapshot.reviewToken, evidence: ' Ручная сверка и локальное разрешение ' };
  assert.equal(store.review({ ...request, evidence: ' ' }), null);
  assert.equal(store.review({ ...request, evidence: 'а'.repeat(2001) }), null);
  assert.equal(store.review({ ...request, evidence: 'abc\u0000def' }), null);

  using db = new DatabaseSync(path);
  const changePosition = db.prepare('UPDATE knowledge_fragments SET position_json = ? WHERE job_id = ? AND fragment_index = 0');
  changePosition.run(JSON.stringify({ kind: 'lines', startLine: 3, endLine: 3 }), jobId);
  assert.equal(peer.review(request, at(3)), null);
  assert.notEqual(peer.inspect(sourceId).reviewToken, request.reviewToken);
  changePosition.run(JSON.stringify(extracted.fragments[0].position), jobId);

  const changeText = db.prepare('UPDATE knowledge_fragments SET text = ? WHERE job_id = ? AND fragment_index = 0');
  changeText.run('Изменённый текст', jobId);
  assert.equal(peer.inspect(sourceId), null);
  assert.equal(peer.review(request, at(4)), null);
  changeText.run(extracted.fragments[0].text, jobId);
  const changeBytes = db.prepare('UPDATE knowledge_originals SET bytes = ? WHERE sha256 = ?');
  changeBytes.run(Buffer.from('Изменённый оригинал'), payload.sha256);
  assert.equal(peer.inspect(sourceId), null);
  assert.equal(peer.review(request, at(5)), null);
  changeBytes.run(bytes, payload.sha256);

  db.exec(`CREATE TRIGGER reject_review BEFORE INSERT ON knowledge_reviews
    BEGIN SELECT RAISE(ABORT, 'synthetic review error'); END;`);
  assert.throws(() => store.review(request, at(6)), /synthetic review error/u);
  assert.equal(peer.list().sources[0].status, 'quarantined');
  db.exec('DROP TRIGGER reject_review');
  const receipt = store.review(request, at(7));
  assert.deepEqual(receipt, {
    sourceId, status: 'reviewed', rights: 'local', revision: 1, reviewedAt: at(7).toISOString(),
    evidence: request.evidence.trim(), alreadyReviewed: false,
  });
  assert.deepEqual(peer.review(request, at(8)), { ...receipt, alreadyReviewed: true });
  assert.equal(peer.review({ ...request, evidence: 'Другой текст основания' }, at(8)), null);
  const active = peer.list().sources[0];
  assert.equal(active.status, 'reviewed');
  assert.equal(active.rights, 'local');
  assert.equal(active.review.evidence, receipt.evidence);
  assert.doesNotMatch(JSON.stringify(active), /架空の教材|reviewToken/u);

  const revoked = peer.quarantine(sourceId, at(9));
  assert.equal(revoked.quarantinedAt, at(9).toISOString());
  assert.equal(revoked.alreadyQuarantined, false);
  assert.deepEqual(store.quarantine(sourceId, at(10)), { ...revoked, alreadyQuarantined: true });
  assert.equal(peer.list().sources[0].rights, 'unknown');
  assert.equal(peer.list().sources[0].review.quarantinedAt, revoked.quarantinedAt);
  assert.equal(store.review(request, at(11)), null);
  const renewed = peer.inspect(sourceId);
  assert.notEqual(renewed.reviewToken, request.reviewToken);
  assert.equal(store.review({ ...request, reviewToken: renewed.reviewToken }, at(12)).revision, 2);
  assert.equal(db.prepare('SELECT count(*) AS total FROM knowledge_reviews').get().total, 2);
});

test('частичная сверка PDF включает только извлечённые страницы и сохраняет причины пропуска', t => {
  const path = diskFixture(t);
  using store = open(path);
  const { sourceId, jobId } = store.stage({ ...payload, format: 'pdf' }, at(0));
  const pages = {
    extractorVersion: 'knowledge-pdf-v1',
    status: 'extracted',
    fragments: [1, 3].map(page => ({ text: `Синтетическая страница ${page}`,
      position: { kind: 'page', page, fragment: 'page-text' } })),
    issues: [{ code: 'pdf_page_no_text', page: 2 }],
  };
  const claim = store.claim(at(1));
  assert.throws(() => store.finish(claim, { ...pages, issues: [{ code: 'invalid', page: 1, line: 2 }] }, at(2)),
    /координата в отчёте/u);
  assert.throws(() => store.finish(claim, { ...pages, fragments: [pages.fragments[0], pages.fragments[0]] }, at(3)),
    /уникальной для PDF или DOCX/u);
  assert.equal(store.finish(claim, pages, at(4)), true);
  assert.equal(store.retry(jobId, at(5)), false);
  const snapshot = store.inspect(sourceId);
  assert.deepEqual(snapshot.report.issues, pages.issues);
  assert.deepEqual(snapshot.fragments.map(({ position }) => position.page), [1, 3]);
  const receipt = store.review({ sourceId, reviewToken: snapshot.reviewToken,
    evidence: 'Проверены только страницы 1 и 3. Есть право локального использования.' }, at(6));
  assert.equal(receipt.rights, 'local');
  assert.deepEqual(store.list().jobs[0].report.issues, pages.issues);
});

test('сверка DOCX сохраняет координаты абзацев и отчёт о пропусках', t => {
  using store = open(diskFixture(t));
  const { sourceId } = store.stage({ ...payload, format: 'docx' }, at(0));
  const output = {
    extractorVersion: 'knowledge-docx-v1',
    status: 'extracted',
    fragments: [1, 3].map(index => ({ text: `Синтетический абзац ${index}`,
      position: { kind: 'docx-paragraph', index } })),
    issues: [{ code: 'docx_paragraph_omitted', paragraph: 2 }],
  };
  const claim = store.claim(at(1));
  for (const issue of [{ code: 'invalid', paragraph: 0 }, { code: 'invalid', page: 1, paragraph: 2 }]) {
    assert.throws(() => store.finish(claim, { ...output, issues: [issue] }, at(2)), /координата в отчёте/u);
  }
  assert.throws(() => store.finish(claim, { ...output, fragments: [{ text: 'Текст',
    position: { kind: 'docx-paragraph', index: 0 } }] }, at(3)), /допустимой позиции/u);
  assert.equal(store.finish(claim, output, at(4)), true);
  const snapshot = store.inspect(sourceId);
  assert.deepEqual(snapshot.fragments.map(({ position }) => position.index), [1, 3]);
  assert.deepEqual(snapshot.report.issues, output.issues);
  assert.equal(store.review({ sourceId, reviewToken: snapshot.reviewToken,
    evidence: 'Сверены извлечённые абзацы, локальное использование разрешено.' }, at(5)).status, 'reviewed');
});

function libraryFixture(store, displayName, paragraphs) {
  const original = Buffer.from(JSON.stringify([displayName, paragraphs]));
  const staged = store.stage({ format: 'docx', displayName, bytes: original, sha256: digest(original) }, at(0));
  assert.equal(store.finish(store.claim(at(1)), {
    extractorVersion: 'knowledge-docx-v1',
    status: 'extracted',
    fragments: paragraphs.map(([index, text]) => ({ text, position: { kind: 'docx-paragraph', index } })),
    issues: [],
  }, at(2)), true);
  return staged;
}

function approveForLibrary(store, sourceId, when = at(3)) {
  const snapshot = store.inspect(sourceId);
  const approved = store.review({ sourceId, reviewToken: snapshot.reviewToken, evidence: 'Локальная сверка владельцем.' }, when);
  assert.equal(approved.status, 'reviewed');
}

test('локальная библиотека перечисляет только действующие допуски и скрывает сведения о решении', t => {
  const path = diskFixture(t);
  using store = open(path);
  using peer = open(path);
  const last = libraryFixture(store, 'Букварь.docx', [[1, '第二文']]);
  const pending = libraryFixture(store, 'Черновик.docx', [[3, '非公開']]);
  const first = libraryFixture(store, 'Азбука.docx', [[7, '最初の文']]);
  assert.deepEqual(store.librarySources(), { sources: [], hasMore: false });
  assert.equal(store.libraryPage(pending.sourceId), null);
  approveForLibrary(store, last.sourceId);
  approveForLibrary(store, first.sourceId, at(4));

  const metadata = {
    id: first.sourceId, format: 'docx', displayName: 'Азбука.docx', sha256: store.inspect(first.sourceId).sha256,
    reviewedAt: at(4).toISOString(),
  };
  assert.deepEqual(store.librarySources({ limit: 1 }), { sources: [metadata], hasMore: true });
  const secondPage = peer.librarySources({ offset: 1, limit: 1 });
  assert.equal(secondPage.hasMore, false);
  assert.deepEqual(secondPage.sources.map(({ id }) => id), [last.sourceId]);
  assert.equal(store.libraryPage('missing'), null);
  assert.deepEqual(store.libraryPage(first.sourceId), {
    source: metadata,
    reviewRevision: 1,
    fragments: [{ text: '最初の文', position: { kind: 'docx-paragraph', index: 7 }, sha256: digest('最初の文') }],
    hasMore: false,
    total: 1,
  });
  peer.quarantine(first.sourceId, at(5));
  assert.equal(store.libraryPage(first.sourceId), null);
  assert.deepEqual(store.librarySources().sources.map(({ id }) => id), [last.sourceId]);
  assert.ok(store.inspect(first.sourceId));
});

test('локальный поиск сопоставляет японский и русский в одном абзаце и сохраняет исходные номера', t => {
  using store = open(diskFixture(t));
  const { sourceId } = libraryFixture(store, 'Два языка.docx', [
    [1, 'ｶﾀｶﾅ: КОШКА'],
    [3, '猫 — кошка [пояснение]'],
    [7, 'カタカナ [пример]'],
    [9, 'カタカナ и КоШкА'],
  ]);
  approveForLibrary(store, sourceId);
  const search = { q: '  カタカナ\u3000кошка ', limit: 1 };
  const first = store.libraryPage(sourceId, search);
  assert.equal(first.total, 2);
  assert.equal(first.hasMore, true);
  assert.deepEqual(first.fragments.map(({ position }) => position.index), [1]);
  const last = store.libraryPage(sourceId, { ...search, offset: 1 });
  assert.equal(last.total, 2);
  assert.equal(last.hasMore, false);
  assert.deepEqual(last.fragments.map(({ position }) => position.index), [9]);
  const exhausted = store.libraryPage(sourceId, { ...search, offset: 2 });
  assert.equal(exhausted.hasMore, false);
  assert.deepEqual(exhausted.fragments, []);
  assert.equal(exhausted.total, 2);
  assert.equal(store.libraryPage(sourceId, { q: 'кошка [пример]' }).total, 0);
  assert.deepEqual(store.libraryPage(sourceId, { q: '[пример]' }).fragments.map(({ position }) => position.index), [7]);
  assert.equal(store.libraryPage(sourceId, { q: '  ' }).total, 4);
});

test('библиотека скрывает весь источник при изменении текста, координаты или оригинала после сверки', t => {
  const path = diskFixture(t);
  using store = open(path);
  const { sourceId, jobId } = libraryFixture(store, 'Проверяемый документ.docx', [[1, '一番'], [5, '第二文']]);
  approveForLibrary(store, sourceId);
  const captured = store.inspect(sourceId);
  const page = { limit: 1 };
  assert.equal(store.libraryPage(sourceId, page).fragments[0].text, '一番');

  using db = new DatabaseSync(path);
  const changeText = db.prepare('UPDATE knowledge_fragments SET text = ?, sha256 = ? WHERE job_id = ? AND fragment_index = 1');
  const replacement = '変更内容';
  changeText.run(replacement, digest(replacement), jobId);
  assert.notEqual(store.inspect(sourceId).reviewToken, captured.reviewToken);
  assert.equal(store.libraryPage(sourceId, page), null);
  changeText.run(captured.fragments[1].text, captured.fragments[1].sha256, jobId);
  assert.equal(store.libraryPage(sourceId, page).total, 2);

  db.prepare('UPDATE knowledge_fragments SET position_json = ? WHERE job_id = ? AND fragment_index = 1')
    .run(JSON.stringify({ kind: 'docx-paragraph', index: 8 }), jobId);
  assert.notEqual(store.inspect(sourceId).reviewToken, captured.reviewToken);
  assert.equal(store.libraryPage(sourceId, page), null);
  db.prepare('UPDATE knowledge_fragments SET position_json = ? WHERE job_id = ? AND fragment_index = 1')
    .run(JSON.stringify(captured.fragments[1].position), jobId);
  db.prepare('UPDATE knowledge_originals SET bytes = ? WHERE sha256 = ?').run(Buffer.from('corrupt'), captured.sha256);
  assert.equal(store.libraryPage(sourceId, page), null);
});

test('новая аннотация требует действующий допуск и точную пару хеша и координаты', t => {
  const path = diskFixture(t);
  using store = open(path);
  const { sourceId, jobId } = libraryFixture(store, 'Два одинаковых абзаца.docx', [[1, '同じ文'], [7, '同じ文']]);
  const position = { kind: 'docx-paragraph', index: 7 };
  const request = {
    sourceId, kind: 'note', fragmentSha256: digest('同じ文'), position, revision: 0,
    text: ' Личная заметка ', requestId: 'original-note',
  };
  assert.equal(store.saveAnnotation(request, at(3)), null);
  assert.deepEqual(store.annotationList(), { annotations: [], hasMore: false });
  approveForLibrary(store, sourceId);
  assert.equal(store.saveAnnotation({ ...request, position: { ...position, index: 2 } }, at(4)), null);
  assert.equal(store.saveAnnotation({ ...request, fragmentSha256: '0'.repeat(64) }, at(4)), null);
  assert.equal(store.saveAnnotation({ ...request, text: '  ' }, at(4)), null);
  assert.equal(store.saveAnnotation({ ...request, text: 'а'.repeat(2001) }, at(4)), null);
  assert.equal(store.saveAnnotation({ ...request, kind: 'bookmark' }, at(4)), null);
  const saved = store.saveAnnotation(request, at(5));
  assert.equal(saved.id, 'note-' + digest(JSON.stringify([sourceId, 'note', request.fragmentSha256, position])));
  assert.deepEqual(saved, { id: saved.id, revision: 1, archived: false });
  assert.equal(store.saveAnnotation({ ...request, requestId: 'alternate-request' }, at(6)), null);
  const bookmark = store.saveAnnotation({ ...request, kind: 'bookmark', text: '', requestId: 'bookmark' }, at(7));
  assert.notEqual(bookmark.id, saved.id);
  const second = store.annotationList({ sourceId, offset: 1, limit: 1 });
  assert.equal(second.hasMore, false);
  assert.deepEqual(second.annotations, [{
    id: saved.id, kind: 'note', sourceId, displayName: 'Два одинаковых абзаца.docx',
    fragmentSha256: request.fragmentSha256, position, offset: 1, text: 'Личная заметка',
    revision: 1, archived: false, changedAt: at(5).toISOString(), readable: true,
  }]);
  const top = store.annotationList({ limit: 1 });
  assert.equal(top.hasMore, true);
  assert.equal(top.annotations[0].id, bookmark.id);
  assert.equal(top.annotations[0].text, '');
  assert.doesNotMatch(JSON.stringify(top), /同じ文/u);

  using db = new DatabaseSync(path);
  const replacement = '更新済み';
  db.prepare('UPDATE knowledge_fragments SET text = ?, sha256 = ? WHERE job_id = ? AND fragment_index = 0')
    .run(replacement, digest(replacement), jobId);
  assert.equal(store.saveAnnotation({ ...request, position: { ...position, index: 1 },
    fragmentSha256: digest(replacement), requestId: 'tampered-anchor' }, at(8)), null);
  assert.equal(store.annotation(saved.id).annotation.readable, false);
});

test('личные изменения, архив и история сохраняются при отзыве, повторе запроса и конфликте вкладок', t => {
  const path = diskFixture(t);
  using store = open(path);
  using peer = open(path);
  const { sourceId } = libraryFixture(store, 'История.docx', [[1, '私の文']]);
  approveForLibrary(store, sourceId);
  const { sha256: fragmentSha256, position } = store.libraryPage(sourceId).fragments[0];
  const first = { sourceId, kind: 'note', fragmentSha256, position, revision: 0, text: 'Первая', requestId: 'first' };
  const { id } = store.saveAnnotation(first, at(4));
  const second = { ...first, revision: 1, text: 'Вторая', requestId: 'second' };
  assert.deepEqual(store.saveAnnotation(second, at(5)), { id, revision: 2, archived: false });
  assert.equal(peer.saveAnnotation({ ...second, text: 'Устаревшая', requestId: 'other-tab' }, at(6)), null);
  peer.quarantine(sourceId, at(7));
  assert.equal(store.libraryPage(sourceId), null);
  assert.equal(store.annotation(id).annotation.readable, false);
  const third = { ...second, revision: 2, text: 'Третья', requestId: 'third' };
  assert.deepEqual(peer.saveAnnotation(third, at(8)), { id, revision: 3, archived: false });
  assert.deepEqual(store.saveAnnotation(second, at(9)), { id, revision: 2, archived: false });
  assert.equal(store.saveAnnotation({ ...second, text: 'Другая' }, at(9)), null);
  assert.equal(store.archiveAnnotation({ id, revision: 1, requestId: second.requestId }, at(9)), null);

  const archive = { id, revision: 3, requestId: 'archive' };
  const archived = peer.archiveAnnotation(archive, at(10));
  assert.deepEqual(archived, { id, revision: 4, archived: true });
  assert.equal(store.archiveAnnotation({ ...archive, requestId: 'again' }, at(11)), null);
  assert.deepEqual(store.annotationList(), { annotations: [], hasMore: false });
  assert.deepEqual(store.annotationList({ sourceId }), { annotations: [], hasMore: false });
  const scoped = store.annotationList({ sourceId, includeArchived: true });
  assert.equal(scoped.annotations[0].archived, true);
  assert.equal(scoped.annotations[0].revision, 4);
  assert.equal(scoped.annotations[0].readable, false);
  assert.deepEqual(store.annotationList({ includeArchived: true }), scoped);
  const archivedDetail = store.annotation(id, { limit: 2 });
  assert.equal(archivedDetail.hasMore, true);
  assert.deepEqual(archivedDetail.history.map(({ revision, archived, text }) => [revision, archived, text]), [
    [4, true, 'Третья'], [3, false, 'Третья'],
  ]);
  const earlier = store.annotation(id, { offset: 2, limit: 2 });
  assert.equal(earlier.hasMore, false);
  assert.deepEqual(earlier.history.map(({ revision, text }) => [revision, text]), [[2, 'Вторая'], [1, 'Первая']]);
  const restored = store.saveAnnotation({ ...third, revision: 4, requestId: 'restore' }, at(12));
  assert.deepEqual(restored, { id, revision: 5, archived: false });
  assert.deepEqual(peer.archiveAnnotation(archive, at(13)), archived);
  assert.equal(peer.annotation(id).annotation.readable, false);
  approveForLibrary(peer, sourceId, at(14));
  assert.equal(store.annotation(id).annotation.readable, true);
});

test('миграция v2 сохраняет оригинал, извлечение и действующий допуск для новой аннотации', t => {
  const path = diskFixture(t);
  let sourceId;
  let before;
  {
    using store = open(path);
    ({ sourceId } = libraryFixture(store, 'Ранее проверенный.docx', [[2, '承認済み']]));
    approveForLibrary(store, sourceId);
    before = { info: store.list(), snapshot: store.inspect(sourceId), page: store.libraryPage(sourceId) };
  }
  {
    using v2 = new DatabaseSync(path);
    v2.exec(`DROP TABLE knowledge_voice_drafts; DROP TABLE knowledge_fragment_audio_revisions; DROP TABLE knowledge_translation_revisions;
      DROP TABLE knowledge_reading_revisions; DROP TABLE knowledge_personal_lesson_refs; DROP TABLE knowledge_personal_lesson_revisions;
      DROP TABLE knowledge_adaptation_revisions; DROP TABLE knowledge_coverage_links;
      DROP TABLE knowledge_practice_attempts; DROP TABLE knowledge_practice_exercises;
      DROP TABLE knowledge_annotations; ALTER TABLE knowledge_reviews DROP COLUMN scope_json; PRAGMA user_version = 2;`);
  }

  using reopened = open(path);
  using db = new DatabaseSync(path);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, knowledgeSchemaVersion);
  assert.deepEqual(reopened.list(), before.info);
  assert.deepEqual(reopened.inspect(sourceId), before.snapshot);
  assert.deepEqual(reopened.libraryPage(sourceId), before.page);
  assert.deepEqual(reopened.annotationList(), { annotations: [], hasMore: false });
  const fragment = before.page.fragments[0];
  const saved = reopened.saveAnnotation({ sourceId, kind: 'bookmark', fragmentSha256: fragment.sha256,
    position: fragment.position, revision: 0, text: '', requestId: 'migration-bookmark' }, at(10));
  assert.equal(reopened.annotation(saved.id).annotation.readable, true);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('офлайн-снимок выдаёт все утверждённые абзацы, а проверка версии ограничивается метаданными', t => {
  using store = open(diskFixture(t));
  const paragraphs = Array.from({ length: 34 }, (_, index) => [index * 3 + 1, `架空の段落 ${index + 1}`]);
  const { sourceId } = libraryFixture(store, 'Офлайн.docx', paragraphs);
  assert.equal(store.libraryOfflineSnapshot('missing'), null);
  assert.equal(store.libraryOfflineSnapshot(sourceId), null);
  assert.equal(store.libraryOfflineSnapshot(sourceId, { includeFragments: false }), null);
  const inspected = store.inspect(sourceId);
  const review = store.review({
    sourceId, reviewToken: inspected.reviewToken, evidence: 'Синтетическое внутреннее основание для проверки.',
  }, at(3));
  const { sha256, position } = inspected.fragments[0];
  store.saveAnnotation({ sourceId, kind: 'note', fragmentSha256: sha256, position, revision: 0,
    text: 'Частная заметка для этой позиции.', requestId: 'offline-annotation' }, at(4));

  const full = store.libraryOfflineSnapshot(sourceId);
  assert.equal(store.libraryPage(sourceId).fragments.length, 30);
  assert.deepEqual(Object.keys(full).sort(), ['fragments', 'source', 'version']);
  const source = { id: sourceId, format: 'docx', displayName: 'Офлайн.docx', sha256: inspected.sha256, reviewedAt: review.reviewedAt };
  assert.deepEqual(full.source, source);
  assert.deepEqual(full.fragments, paragraphs.map(([index, text]) => ({
    text, position: { kind: 'docx-paragraph', index }, sha256: digest(text),
  })));
  assert.match(full.version, /^[a-f0-9]{64}$/u);
  assert.notEqual(full.version, inspected.reviewToken);
  const metadata = store.libraryOfflineSnapshot(sourceId, { includeFragments: false });
  assert.deepEqual(metadata, { source, version: full.version });
  for (const hidden of [review.evidence, 'Частная заметка', inspected.reviewToken]) {
    assert.ok(!JSON.stringify(full).includes(hidden));
  }
  assert.ok(!JSON.stringify(metadata).includes(paragraphs[0][1]));
  assert.deepEqual(store.libraryOfflineSnapshot(sourceId), full);
});

test('офлайн-проверка блокирует отозванный или изменённый источник и меняет версию при повторном допуске', t => {
  const path = diskFixture(t);
  using store = open(path);
  using peer = open(path);
  const { sourceId, jobId } = libraryFixture(store, 'Допуск.docx', [[1, '最初'], [6, '続き']]);
  approveForLibrary(store, sourceId, at(3));
  const cached = store.libraryOfflineSnapshot(sourceId);
  peer.quarantine(sourceId, at(3));
  assert.equal(store.libraryOfflineSnapshot(sourceId), null);
  assert.equal(store.libraryOfflineSnapshot(sourceId, { includeFragments: false }), null);
  approveForLibrary(peer, sourceId, at(3));
  const reopened = store.libraryOfflineSnapshot(sourceId);
  assert.deepEqual(reopened.source, cached.source);
  assert.deepEqual(reopened.fragments, cached.fragments);
  assert.notEqual(reopened.version, cached.version);

  using db = new DatabaseSync(path);
  const position = db.prepare('UPDATE knowledge_fragments SET position_json = ? WHERE job_id = ? AND fragment_index = 1');
  position.run(JSON.stringify({ kind: 'docx-paragraph', index: 19 }), jobId);
  assert.equal(store.libraryOfflineSnapshot(sourceId), null);
  assert.equal(store.libraryOfflineSnapshot(sourceId, { includeFragments: false }), null);
  position.run(JSON.stringify(reopened.fragments[1].position), jobId);
  assert.equal(store.libraryOfflineSnapshot(sourceId, { includeFragments: false }).version, reopened.version);

  const changedText = '別の段落';
  db.prepare('UPDATE knowledge_fragments SET text = ?, sha256 = ? WHERE job_id = ? AND fragment_index = 1')
    .run(changedText, digest(changedText), jobId);
  assert.equal(store.libraryOfflineSnapshot(sourceId), null);
  assert.equal(store.libraryOfflineSnapshot(sourceId, { includeFragments: false }), null);
});

function practiceExample(sourceId, { sha256, position }) {
  return {
    sourceId, fragmentSha256: sha256, position, question: 'Кто пришёл?', options: ['Сато', 'Танака', 'Ямада'],
    expected: 'Танака', explanation: 'В этом фрагменте действие выполняет Танака.',
  };
}

test('задание появляется только для точного допущенного фрагмента и скрывает ключи до ответа', t => {
  using store = open(diskFixture(t));
  const { sourceId } = libraryFixture(store, 'Посетитель.docx', [[2, '田中さんが来た。'], [9, '田中さんが来た。']]);
  const snapshot = store.inspect(sourceId);
  const practice = practiceExample(sourceId, snapshot.fragments[1]);
  assert.deepEqual(store.importPracticeExercise(practice, at(3)), { status: 'unavailable' });
  assert.equal(store.practiceExercises(sourceId), null);
  approveForLibrary(store, sourceId);
  assert.deepEqual(store.practiceExercises(sourceId), { exercises: [], hasMore: false });
  for (const invalid of [
    { options: ['Сато'] }, { options: ['Танака', 'Танака'] }, { expected: ' Танака ' },
    { question: '' }, { explanation: 'а'.repeat(2001) }, { options: ['Танака', 'а'.repeat(241)] },
    { position: { kind: 'docx-paragraph', index: 0 } },
  ]) {
    assert.deepEqual(store.importPracticeExercise({ ...practice, ...invalid }, at(4)), { status: 'invalid' });
  }
  assert.deepEqual(store.importPracticeExercise({ ...practice, position: { kind: 'docx-paragraph', index: 5 } }, at(4)),
    { status: 'unavailable' });
  assert.deepEqual(store.importPracticeExercise({ ...practice, fragmentSha256: '0'.repeat(64) }, at(4)),
    { status: 'unavailable' });
  const imported = store.importPracticeExercise(practice, at(5));
  assert.match(imported.exerciseId, /^exercise-[a-f0-9]{64}$/u);
  assert.equal(imported.status, 'imported');
  assert.deepEqual(store.importPracticeExercise({ ...practice,
    position: { index: practice.position.index, kind: practice.position.kind } }, at(6)),
    { ...imported, status: 'unchanged' });
  const firstCopy = store.importPracticeExercise({ ...practice, position: snapshot.fragments[0].position }, at(7));
  assert.notEqual(firstCopy.exerciseId, imported.exerciseId);

  const { exercises, hasMore } = store.practiceExercises(sourceId, { limit: 1 });
  assert.equal(hasMore, true);
  const version = exercises[0].version;
  assert.match(version, /^[a-f0-9]{64}$/u);
  assert.deepEqual(exercises, [{
    id: imported.exerciseId, version, question: practice.question, options: practice.options,
    anchor: { fragmentSha256: practice.fragmentSha256, position: practice.position, offset: 1 },
  }]);
  const next = store.practiceExercises(sourceId, { offset: 1, limit: 1 });
  assert.equal(next.hasMore, false);
  assert.equal(next.exercises[0].id, firstCopy.exerciseId);
  assert.equal(next.exercises[0].anchor.offset, 0);
});

test('ответ и повтор запроса доступны только для неизменённого задания в текущем допуске', t => {
  const path = diskFixture(t);
  using store = open(path);
  using peer = open(path);
  const { sourceId, jobId } = libraryFixture(store, 'Проверка чтения.docx', [[1, '田中さんが来た。'], [7, '第二文']]);
  approveForLibrary(store, sourceId);
  const fragments = store.libraryPage(sourceId).fragments;
  const practice = practiceExample(sourceId, fragments[0]);
  const { exerciseId } = store.importPracticeExercise(practice, at(4));
  const { version } = peer.practiceExercises(sourceId).exercises[0];
  const request = { exerciseId, version, requestId: 'practice-first', answer: 'サト' };
  assert.deepEqual(store.checkPracticeExercise(request, at(5)), { status: 'invalid' });
  const wrongAnswer = { ...request, answer: 'Сато' };
  const response = store.checkPracticeExercise(wrongAnswer, at(6));
  assert.deepEqual(response, { status: 'ok', result: {
    exerciseId, version, correct: false, expected: practice.expected, explanation: practice.explanation,
    source: { id: sourceId, displayName: 'Проверка чтения.docx', fragmentSha256: practice.fragmentSha256,
      position: practice.position, offset: 0 },
  } });
  assert.deepEqual(peer.checkPracticeExercise(wrongAnswer, at(7)), response);
  assert.deepEqual(peer.checkPracticeExercise({ ...wrongAnswer, answer: 'Танака' }, at(8)), { status: 'conflict' });
  const rightAnswer = { ...request, requestId: 'practice-next', answer: 'Танака' };

  using db = new DatabaseSync(path);
  const attempts = db.prepare('SELECT count(*) AS total FROM knowledge_practice_attempts');
  db.exec(`CREATE TRIGGER reject_practice_attempt BEFORE INSERT ON knowledge_practice_attempts
    BEGIN SELECT RAISE(ABORT, 'synthetic attempt error'); END;`);
  assert.throws(() => peer.checkPracticeExercise(rightAnswer, at(9)), /synthetic attempt error/u);
  assert.equal(attempts.get().total, 1);
  db.exec('DROP TRIGGER reject_practice_attempt');
  assert.equal(peer.checkPracticeExercise(rightAnswer, at(9)).result.correct, true);
  assert.equal(attempts.get().total, 2);
  const position = db.prepare('UPDATE knowledge_fragments SET position_json = ? WHERE job_id = ? AND fragment_index = 1');
  position.run(JSON.stringify({ kind: 'docx-paragraph', index: 10 }), jobId);
  assert.equal(store.practiceExercises(sourceId), null);
  assert.deepEqual(store.checkPracticeExercise(wrongAnswer, at(10)), { status: 'unavailable' });
  position.run(JSON.stringify(fragments[1].position), jobId);
  const changeExplanation = db.prepare('UPDATE knowledge_practice_exercises SET explanation = ? WHERE id = ?');
  changeExplanation.run('Подменённое объяснение', exerciseId);
  assert.deepEqual(store.practiceExercises(sourceId), { exercises: [], hasMore: false });
  assert.deepEqual(store.checkPracticeExercise(wrongAnswer, at(11)), { status: 'unavailable' });
  changeExplanation.run(practice.explanation, exerciseId);
  peer.quarantine(sourceId, at(12));
  assert.equal(store.practiceExercises(sourceId), null);
  assert.deepEqual(store.importPracticeExercise(practice, at(13)), { status: 'unavailable' });
  assert.deepEqual(store.checkPracticeExercise(wrongAnswer, at(13)), { status: 'unavailable' });
  approveForLibrary(peer, sourceId, at(14));
  const latest = store.practiceExercises(sourceId).exercises[0];
  assert.equal(latest.id, exerciseId);
  assert.notEqual(latest.version, version);
  assert.deepEqual(store.checkPracticeExercise(wrongAnswer, at(15)), { status: 'conflict' });
  assert.deepEqual(store.checkPracticeExercise({ ...wrongAnswer, version: latest.version }, at(15)), { status: 'conflict' });
  assert.equal(attempts.get().total, 2);
  assert.equal(store.checkPracticeExercise({ ...rightAnswer, version: latest.version,
    requestId: 'practice-new-approval' }, at(16)).result.correct, true);
  assert.equal(attempts.get().total, 3);
});

test('миграция v3 сохраняет личную запись и разрешает добавить задание к проверенному документу', t => {
  const path = diskFixture(t);
  let practice;
  let recorded;
  {
    using store = open(path);
    const { sourceId } = libraryFixture(store, 'Ранее проверенный урок.docx', [[1, '田中さんが来た。']]);
    approveForLibrary(store, sourceId);
    practice = practiceExample(sourceId, store.libraryPage(sourceId).fragments[0]);
    const saved = store.saveAnnotation({ sourceId, kind: 'note', fragmentSha256: practice.fragmentSha256,
      position: practice.position, revision: 0, text: 'Полезная строка', requestId: 'old-annotation' }, at(4));
    recorded = store.annotation(saved.id);
  }
  {
    using v3 = new DatabaseSync(path);
    v3.exec(`DROP TABLE knowledge_voice_drafts; DROP TABLE knowledge_fragment_audio_revisions; DROP TABLE knowledge_translation_revisions;
      DROP TABLE knowledge_reading_revisions; DROP TABLE knowledge_personal_lesson_refs; DROP TABLE knowledge_personal_lesson_revisions;
      DROP TABLE knowledge_adaptation_revisions; DROP TABLE knowledge_coverage_links;
      DROP TABLE knowledge_practice_attempts; DROP TABLE knowledge_practice_exercises;
      ALTER TABLE knowledge_reviews DROP COLUMN scope_json; PRAGMA user_version = 3;`);
  }
  using migrated = open(path);
  using db = new DatabaseSync(path);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, knowledgeSchemaVersion);
  assert.deepEqual(migrated.annotation(recorded.annotation.id), recorded);
  assert.deepEqual(migrated.practiceExercises(practice.sourceId), { exercises: [], hasMore: false });
  assert.equal(migrated.importPracticeExercise(practice, at(5)).status, 'imported');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

function coverageExample(sourceId, { sha256, position }) {
  return {
    sourceId, topicId: 'topic-one', skillId: 'reading', chapterTitle: 'Глава для чтения',
    fragmentSha256: sha256, position, attribution: 'Автор синтетического материала',
  };
}

test('локальные привязки различают одинаковый текст по позиции и показывают только разрешённые темы и навыки', t => {
  using store = open(diskFixture(t));
  const { sourceId } = libraryFixture(store, 'Главы.docx', [[2, '同じ文'], [9, '同じ文']]);
  const snapshot = store.inspect(sourceId);
  const link = coverageExample(sourceId, snapshot.fragments[1]);
  const reading = new Map([['topic-one', new Set(['reading'])]]);
  assert.deepEqual(store.importCoverageLink(link, at(3)), { status: 'unavailable' });
  assert.deepEqual(store.coverageLinks(reading), { links: [], hasMore: false });
  approveForLibrary(store, sourceId, at(4));
  for (const invalid of [
    { sourceId: 'bad-source-id' }, { topicId: 'TopicOne' }, { skillId: 'read ing' },
    { chapterTitle: ' ' }, { attribution: 'а'.repeat(401) }, { position: { kind: 'docx-paragraph', index: 0 } },
  ]) {
    assert.deepEqual(store.importCoverageLink({ ...link, ...invalid }, at(5)), { status: 'invalid' });
  }
  assert.deepEqual(store.importCoverageLink({ ...link, fragmentSha256: '0'.repeat(64) }, at(5)), { status: 'unavailable' });
  assert.deepEqual(store.importCoverageLink({ ...link, position: { kind: 'docx-paragraph', index: 6 } }, at(5)),
    { status: 'unavailable' });
  const first = store.importCoverageLink(link, at(6));
  assert.equal(first.status, 'imported');
  assert.match(first.linkId, /^coverage-[0-9a-f]{64}$/u);
  assert.deepEqual(store.importCoverageLink({ ...link, position: { index: 9, kind: 'docx-paragraph' } }, at(7)),
    { ...first, status: 'unchanged' });
  const earlier = store.importCoverageLink({ ...link, position: snapshot.fragments[0].position }, at(8));
  assert.notEqual(earlier.linkId, first.linkId);
  assert.equal(store.importCoverageLink({ ...link, skillId: 'grammar' }, at(9)).status, 'imported');
  assert.equal(store.importCoverageLink({ ...link, topicId: 'different-level' }, at(10)).status, 'imported');

  const page = store.coverageLinks(reading, { limit: 1 });
  const rest = store.coverageLinks(reading, { offset: 1, limit: 1 });
  assert.equal(page.hasMore, true);
  assert.equal(rest.hasMore, false);
  const both = [...page.links, ...rest.links];
  assert.deepEqual(new Set(both.map(row => row.id)), new Set([first.linkId, earlier.linkId]));
  assert.deepEqual(both.find(row => row.id === first.linkId), {
    id: first.linkId, topicId: link.topicId, skillId: link.skillId, chapterTitle: link.chapterTitle,
    attribution: link.attribution,
    source: { id: sourceId, displayName: 'Главы.docx', format: 'docx', sha256: snapshot.sha256,
      rights: 'local', reviewedAt: at(4).toISOString() },
    anchor: { fragmentSha256: link.fragmentSha256, position: link.position, offset: 1 },
  });
  assert.deepEqual(store.coverageLinks(reading, { offset: 2 }), { links: [], hasMore: false });
  assert.doesNotMatch(JSON.stringify(both), /同じ文|Локальная сверка владельцем|reviewToken|reviewVersion/u);
});

test('подмена снимка или новое поколение допуска скрывают старую локальную привязку', t => {
  const path = diskFixture(t);
  using store = open(path);
  using peer = open(path);
  const { sourceId, jobId } = libraryFixture(store, 'Проверенная ссылка.docx', [[1, '最初'], [7, '続き']]);
  approveForLibrary(store, sourceId, at(3));
  const fragments = store.libraryPage(sourceId).fragments;
  const link = coverageExample(sourceId, fragments[0]);
  const selection = new Map([['topic-one', new Set(['reading'])]]);
  const imported = store.importCoverageLink(link, at(4));
  assert.deepEqual(peer.coverageLinks(selection).links.map(({ id }) => id), [imported.linkId]);

  using db = new DatabaseSync(path);
  const changePosition = db.prepare('UPDATE knowledge_fragments SET position_json = ? WHERE job_id = ? AND fragment_index = 1');
  changePosition.run(JSON.stringify({ kind: 'docx-paragraph', index: 10 }), jobId);
  assert.deepEqual(store.coverageLinks(selection), { links: [], hasMore: false });
  assert.deepEqual(store.importCoverageLink(link, at(5)), { status: 'unavailable' });
  changePosition.run(JSON.stringify(fragments[1].position), jobId);
  assert.equal(peer.coverageLinks(selection).links[0].id, imported.linkId);
  peer.quarantine(sourceId, at(6));
  assert.deepEqual(store.coverageLinks(selection), { links: [], hasMore: false });
  assert.deepEqual(store.importCoverageLink(link, at(6)), { status: 'unavailable' });
  approveForLibrary(peer, sourceId, at(3));
  assert.deepEqual(store.coverageLinks(selection), { links: [], hasMore: false });
  const renewed = peer.importCoverageLink(link, at(7));
  assert.equal(renewed.status, 'imported');
  assert.notEqual(renewed.linkId, imported.linkId);
  assert.deepEqual(store.coverageLinks(selection).links.map(({ id }) => id), [renewed.linkId]);
  assert.equal(db.prepare('SELECT count(*) AS total FROM knowledge_coverage_links').get().total, 2);
});

test('миграция v4 сохраняет проверенное задание и принятый ответ для источника новой привязки', t => {
  const path = diskFixture(t);
  let link;
  let request;
  let checked;
  {
    using store = open(path);
    const { sourceId } = libraryFixture(store, 'Связь с программой.docx', [[1, '田中さんが来た。']]);
    approveForLibrary(store, sourceId);
    const fragment = store.libraryPage(sourceId).fragments[0];
    link = coverageExample(sourceId, fragment);
    const practice = practiceExample(sourceId, fragment);
    const { exerciseId } = store.importPracticeExercise(practice, at(4));
    const { version } = store.practiceExercises(sourceId).exercises[0];
    request = { exerciseId, version, requestId: 'v4-answer', answer: practice.expected };
    checked = store.checkPracticeExercise(request, at(5));
  }
  {
    using v4 = new DatabaseSync(path);
    recreateLegacyPractice(v4);
    v4.exec(`DROP TABLE knowledge_voice_drafts; DROP TABLE knowledge_fragment_audio_revisions; DROP TABLE knowledge_translation_revisions;
      DROP TABLE knowledge_reading_revisions; DROP TABLE knowledge_personal_lesson_refs; DROP TABLE knowledge_personal_lesson_revisions;
      DROP TABLE knowledge_adaptation_revisions; DROP TABLE knowledge_coverage_links;
      ALTER TABLE knowledge_reviews DROP COLUMN scope_json; PRAGMA user_version = 4;`);
  }
  using migrated = open(path);
  using db = new DatabaseSync(path);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, knowledgeSchemaVersion);
  assert.deepEqual(migrated.checkPracticeExercise(request, at(6)), checked);
  assert.deepEqual(migrated.coverageLinks(new Map([[link.topicId, new Set([link.skillId])]])),
    { links: [], hasMore: false });
  assert.equal(migrated.importCoverageLink(link, at(7)).status, 'imported');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('ограниченный допуск Word принимает только канонические непересекающиеся области с извлечённым текстом', t => {
  const path = diskFixture(t);
  using store = open(path);
  using peer = open(path);
  const { sourceId } = libraryFixture(store, 'Контроль областей.docx', [[2, '第一章'], [5, '未確認'], [9, '第二章'], [13, '未確認の節']]);
  const inspected = store.inspect(sourceId);
  const request = { sourceId, reviewToken: inspected.reviewToken, evidence: 'Явно подтверждены только две главы.' };
  const first = { chapterTitle: 'Первая область', startParagraph: 1, endParagraph: 2 };
  const second = { chapterTitle: 'Вторая область', startParagraph: 9, endParagraph: 10 };
  for (const scope of [
    null, [],
    [{ ...first, startParagraph: 0 }],
    [{ ...first, endParagraph: 1.5 }],
    [{ ...first, startParagraph: 3, endParagraph: 4 }],
    [{ ...first, endParagraph: 5 }, { ...second, startParagraph: 5 }],
    [first, { ...second, chapterTitle: ' ' }],
  ]) {
    assert.equal(store.review({ ...request, scope }, at(3)), null);
  }
  assert.equal(store.libraryPage(sourceId), null);
  const text = store.stage(payload, at(3));
  assert.equal(store.finish(store.claim(at(4)), extracted, at(5)), true);
  const textInspection = store.inspect(text.sourceId);
  assert.equal(store.review({ ...request, sourceId: text.sourceId, reviewToken: textInspection.reviewToken,
    scope: [first] }, at(6)), null);

  const receipt = store.review({ ...request, scope: [second, { ...first, chapterTitle: ' Первая область ' }] }, at(7));
  assert.deepEqual(receipt.scope, [first, second]);
  assert.equal(receipt.alreadyReviewed, false);
  assert.deepEqual(peer.review({ ...request, scope: [first, second] }, at(8)), { ...receipt, alreadyReviewed: true });
  assert.equal(store.review({ ...request, scope: [first] }, at(9)), null);
  assert.equal(store.review(request, at(9)), null);
  assert.deepEqual(peer.inspect(sourceId), inspected);

  const page = store.libraryPage(sourceId);
  assert.deepEqual(page.fragments.map(({ position }) => position.index), [2, 9]);
  assert.deepEqual(store.libraryPage(sourceId, { q: '未確認' }).fragments, []);
  assert.doesNotMatch(JSON.stringify(store.list()), /Первая область|Вторая область|scope/u);
  assert.doesNotMatch(JSON.stringify(store.libraryOfflineSnapshot(sourceId)), /Первая область|Вторая область|scope|未確認/u);
  using db = new DatabaseSync(path);
  const saved = db.prepare('SELECT review_token, scope_json FROM knowledge_reviews WHERE source_id = ?').get(sourceId);
  assert.equal(saved.scope_json, JSON.stringify([first, second]));
  assert.notEqual(saved.review_token, inspected.reviewToken);
});

test('сужение допуска ограничивает библиотеку, офлайн-чтение, заметки, задания и привязки к программе', t => {
  const path = diskFixture(t);
  using store = open(path);
  const { sourceId, jobId } = libraryFixture(store, 'Одна проверенная глава.docx', [[2, '前章'], [7, '承認済み'], [10, '後章']]);
  approveForLibrary(store, sourceId, at(3));
  const [outside, inside] = store.libraryPage(sourceId).fragments;
  const complete = store.libraryOfflineSnapshot(sourceId);
  const draft = { sourceId, fragmentSha256: outside.sha256, position: outside.position };
  const note = store.saveAnnotation({ ...draft, kind: 'note', revision: 0, text: 'Собственная заметка', requestId: 'private' }, at(4));
  const outerExercise = store.importPracticeExercise(practiceExample(sourceId, outside), at(4));
  const innerExercise = store.importPracticeExercise(practiceExample(sourceId, inside), at(5));
  const given = store.practiceExercises(sourceId).exercises.find(({ id }) => id === outerExercise.exerciseId);
  const outerLink = coverageExample(sourceId, outside);
  const innerLink = coverageExample(sourceId, inside);
  assert.equal(store.importCoverageLink(outerLink, at(6)).status, 'imported');
  assert.equal(store.importCoverageLink(innerLink, at(6)).status, 'imported');
  const allowedTopics = new Map([[outerLink.topicId, new Set([outerLink.skillId])]]);
  assert.equal(store.coverageLinks(allowedTopics).links.length, 2);

  store.quarantine(sourceId, at(7));
  const scope = [{ chapterTitle: 'Разрешённая глава', startParagraph: 7, endParagraph: 9 }];
  const token = store.inspect(sourceId).reviewToken;
  assert.equal(store.review({ sourceId, reviewToken: token, evidence: 'Локально сверена глава.', scope }, at(3)).revision, 2);
  const scoped = store.libraryOfflineSnapshot(sourceId);
  assert.notEqual(scoped.version, complete.version);
  assert.deepEqual(scoped.fragments, [inside]);
  assert.deepEqual(store.libraryPage(sourceId).fragments, [inside]);
  assert.deepEqual(store.libraryPage(sourceId, { offset: 1 }).fragments, []);
  assert.deepEqual(store.librarySources().sources, [scoped.source]);
  assert.equal(store.annotation(note.id).annotation.readable, false);
  assert.equal(store.saveAnnotation({ ...draft, kind: 'bookmark', revision: 0, text: '', requestId: 'outside' }, at(8)), null);
  const bookmark = store.saveAnnotation({ sourceId, fragmentSha256: inside.sha256, position: inside.position,
    kind: 'bookmark', revision: 0, text: '', requestId: 'inside' }, at(8));
  assert.equal(store.annotation(bookmark.id).annotation.offset, 0);
  const exercises = store.practiceExercises(sourceId).exercises;
  assert.deepEqual(exercises.map(({ id }) => id), [innerExercise.exerciseId]);
  assert.equal(exercises[0].anchor.offset, 0);
  assert.deepEqual(store.checkPracticeExercise({ exerciseId: given.id, version: given.version, requestId: 'forbidden',
    answer: 'Танака' }, at(9)), { status: 'unavailable' });
  assert.deepEqual(store.coverageLinks(allowedTopics), { links: [], hasMore: false });
  assert.deepEqual(store.importCoverageLink(outerLink, at(9)), { status: 'unavailable' });
  const newLink = store.importCoverageLink(innerLink, at(9));
  assert.equal(newLink.status, 'imported');
  assert.equal(store.coverageLinks(allowedTopics).links[0].anchor.offset, 0);

  using db = new DatabaseSync(path);
  const editScope = db.prepare('UPDATE knowledge_reviews SET scope_json = ? WHERE source_id = ? AND revision = 2');
  for (const tampered of [null, JSON.stringify([{ ...scope[0], endParagraph: 10 }])]) {
    editScope.run(tampered, sourceId);
    assert.equal(store.libraryPage(sourceId), null);
    assert.equal(store.libraryOfflineSnapshot(sourceId, { includeFragments: false }), null);
    assert.equal(store.annotation(bookmark.id).annotation.readable, false);
    assert.equal(store.practiceExercises(sourceId), null);
    assert.deepEqual(store.coverageLinks(allowedTopics), { links: [], hasMore: false });
  }
  editScope.run(JSON.stringify(scope), sourceId);
  assert.equal(store.libraryOfflineSnapshot(sourceId).version, scoped.version);
  const changed = '変更された前章';
  db.prepare('UPDATE knowledge_fragments SET text = ?, sha256 = ? WHERE job_id = ? AND fragment_index = 0')
    .run(changed, digest(changed), jobId);
  assert.equal(store.libraryPage(sourceId), null);
  assert.equal(store.libraryOfflineSnapshot(sourceId), null);
  assert.deepEqual(store.coverageLinks(allowedTopics), { links: [], hasMore: false });
});

test('миграция v5 оставляет прежний полный допуск и версию офлайн-снимка', t => {
  const path = diskFixture(t);
  let sourceId;
  let original;
  {
    using store = open(path);
    ({ sourceId } = libraryFixture(store, 'Полный допуск.docx', [[2, '最初'], [7, '続き']]));
    approveForLibrary(store, sourceId);
    original = store.libraryOfflineSnapshot(sourceId);
  }
  {
    using v5 = new DatabaseSync(path);
    recreateLegacyPractice(v5);
    v5.exec(`DROP TABLE knowledge_voice_drafts; DROP TABLE knowledge_fragment_audio_revisions; DROP TABLE knowledge_translation_revisions;
      DROP TABLE knowledge_reading_revisions; DROP TABLE knowledge_personal_lesson_refs; DROP TABLE knowledge_personal_lesson_revisions;
      DROP TABLE knowledge_adaptation_revisions; ALTER TABLE knowledge_reviews DROP COLUMN scope_json; PRAGMA user_version = 5;`);
  }
  using migrated = open(path);
  using db = new DatabaseSync(path);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, knowledgeSchemaVersion);
  assert.equal(db.prepare('SELECT scope_json FROM knowledge_reviews').get().scope_json, null);
  assert.deepEqual(migrated.libraryOfflineSnapshot(sourceId), original);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('адаптация Word привязана к точному допущенному абзацу и проверяемой записи о разрешении', t => {
  const path = diskFixture(t);
  using store = open(path);
  const original = '荷物は机の上にあります。';
  const { sourceId } = libraryFixture(store, 'Авторский материал.docx', [[2, original], [7, original]]);
  const inspection = store.inspect(sourceId);
  const [outside, inside] = inspection.fragments;
  assert.equal(inside.sha256, outside.sha256);
  const scope = [{ chapterTitle: 'Упражнение автора', startParagraph: 7, endParagraph: 7 }];
  const review = store.review({ sourceId, reviewToken: inspection.reviewToken, evidence: 'Автор сверил один абзац.', scope }, at(3));
  const adapted = 'かばんは つくえの うえです。';
  const request = {
    sourceId, sourceSha256: inspection.sha256, reviewRevision: review.revision, fragmentSha256: inside.sha256,
    position: inside.position, expectedRevision: 0, requestId: 'adaptation-inside',
    author: 'Автор примера', text: adapted, rights: 'author-owned', rightsEvidence: 'Пробный текст автора.',
    offlineAllowed: false,
  };
  assert.deepEqual(store.publishAdaptation({ ...request, position: outside.position }), { status: 'unavailable' });
  assert.equal(store.publishAdaptation(request, at(4)).revision, 1);
  const [fragment] = store.libraryPage(sourceId).fragments;
  assert.deepEqual(fragment, { ...inside, adaptation: { revision: 1, sha256: digest(adapted), author: request.author, text: adapted } });
  assert.deepEqual(store.libraryOfflineSnapshot(sourceId, { includeAdaptations: true }).fragments, [inside]);
  assert.equal(store.exportAdaptation(request).text, adapted);

  using database = new DatabaseSync(path);
  database.prepare('UPDATE knowledge_adaptation_revisions SET offline_allowed = 1 WHERE request_id = ?').run(request.requestId);
  assert.deepEqual(store.libraryPage(sourceId).fragments, [inside]);
  assert.deepEqual(store.libraryOfflineSnapshot(sourceId, { includeAdaptations: true }).fragments, [inside]);
  assert.deepEqual(store.exportAdaptation(request), { status: 'unavailable' });
  assert.equal(store.adaptationStatus(request).active, false);

  const next = { ...request, expectedRevision: 1, requestId: 'adaptation-inside-offline', offlineAllowed: true };
  assert.equal(store.publishAdaptation(next, at(5)).revision, 2);
  const offline = store.libraryOfflineSnapshot(sourceId, { includeAdaptations: true });
  assert.match(offline.version, /^[a-f0-9]{64}\.[a-f0-9]{64}$/u);
  assert.deepEqual(offline.fragments.map(({ position }) => position.index), [7]);
  assert.equal(offline.fragments[0].adaptation.revision, 2);
  assert.deepEqual(store.libraryOfflineSnapshot(sourceId).fragments, [inside]);
});

test('перевод привязан к оригиналу и пропадает при смене допуска, офлайн учитывает разрешение', t => {
  const path = diskFixture(t);
  using store = open(path);
  const original = '梅の花が咲きました。';
  const { sourceId } = libraryFixture(store, 'Материал автора.docx', [[2, original], [7, original]]);
  const originalReview = store.inspect(sourceId);
  const [outside, inside] = originalReview.fragments;
  assert.equal(inside.sha256, outside.sha256);
  const scope = [{ chapterTitle: 'Глава автора', startParagraph: 7, endParagraph: 7 }];
  const review = () => store.review({ sourceId, reviewToken: store.inspect(sourceId).reviewToken,
    evidence: 'Авторская сверка.', scope }, at(3));
  assert.equal(review().revision, 1);
  const request = { sourceId, sourceSha256: originalReview.sha256, reviewRevision: 1, fragmentSha256: inside.sha256,
    position: inside.position, expectedRevision: 0, requestId: 'original-translation',
    author: 'NihongoAI', text: 'Зацвела слива.', rights: 'author-owned', rightsEvidence: 'Авторский материал.', offlineAllowed: false };
  assert.equal(store.publishTranslation({ ...request, position: outside.position }, at(4)).status, 'unavailable');
  assert.equal(store.publishTranslation(request, at(4)).revision, 1);
  assert.equal(store.libraryPage(sourceId).fragments[0].translation.text, request.text);
  const onlineOnly = store.libraryOfflineSnapshot(sourceId, { includeTranslations: true });
  assert.deepEqual(onlineOnly.fragments, [inside]);
  assert.match(onlineOnly.version, /^[a-f0-9]{64}$/u);

  const offline = { ...request, expectedRevision: 1, requestId: 'offline-translation', offlineAllowed: true };
  assert.equal(store.publishTranslation(offline, at(5)).revision, 2);
  assert.equal(store.libraryOfflineSnapshot(sourceId, { includeTranslations: true }).fragments[0].translation.revision, 2);
  assert.equal(store.quarantine(sourceId, at(6)).status, 'quarantined');
  assert.equal(store.libraryPage(sourceId), null);
  assert.equal(store.exportTranslation(offline).status, 'unavailable');
  assert.equal(review().revision, 2);
  assert.deepEqual(store.libraryPage(sourceId).fragments, [inside]);
  assert.deepEqual(store.libraryOfflineSnapshot(sourceId, { includeTranslations: true }).fragments, [inside]);
  assert.equal(store.translationStatus(offline).active, false);
  assert.equal(store.publishTranslation({ ...offline, expectedRevision: 2, requestId: 'obsolete-binding' }, at(7)).status, 'conflict');
});
