import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { allowsSourceAssessment, findSourceFragment, loadSourceRegistry, validateSourceRegistry } from '../lib/source-registry.mjs';

const reference = { sourceId: 'original', version: 'v1', chapterId: 'lesson', fragmentId: 'exercise' };
const approved = { status: 'approved', evidence: 'Авторское разрешение для тестового материала.',
  study: true, assessment: true, redistribution: true };
const unconfirmed = { status: 'unknown', evidence: null, study: false, assessment: false, redistribution: false };

function fixture() {
  const fragment = {
    id: 'exercise', status: 'verified', position: { kind: 'json-pointer', pointer: '/lessons/0/exercises/0' },
    sha256: 'a'.repeat(64),
  };
  const chapter = { id: 'lesson', title: 'Проверенная глава', status: 'reviewed', fragments: [fragment] };
  const edition = {
    version: 'v1', locator: './synthetic-original.json', sha256: 'b'.repeat(64),
    rights: { ...approved }, chapters: [chapter],
  };
  const source = { id: 'original', title: 'Учебный пример', owner: 'Автор тестового материала', format: 'json', editions: [edition] };
  const raw = { formatVersion: 1, sources: [source] };
  return { raw, source, edition, chapter, fragment };
}

test('локальный реестр загружается с BOM и находит фрагмент только по полному адресу', () => {
  const { raw, source, edition, chapter, fragment } = fixture();
  const quarantine = { ...chapter, id: 'held', status: 'quarantined', fragments: [structuredClone(fragment)] };
  edition.chapters.push(quarantine);
  source.editions.push({ ...edition, version: 'v2', chapters: [] });
  assert.equal(validateSourceRegistry(raw), raw);
  const match = findSourceFragment(raw, reference);
  assert.deepEqual(match, { source, edition, chapter, fragment });
  assert.equal(allowsSourceAssessment(match, { bundled: true }), true);
  assert.equal(allowsSourceAssessment(findSourceFragment(raw, { ...reference, chapterId: 'held' })), false);
  assert.equal(allowsSourceAssessment({ ...match, fragment: quarantine.fragments[0] }), false);
  assert.equal(findSourceFragment(raw, { ...reference, version: 'v2' }), null);
  assert.equal(findSourceFragment(raw, { ...reference, sourceId: 'ORIGINAL' }), null);
  assert.equal(findSourceFragment(raw, { ...reference, chapterId: 'missing' }), null);
  assert.equal(findSourceFragment(raw, { ...reference, fragmentId: 'missing' }), null);
  assert.equal(findSourceFragment(raw), null);
  assert.equal(allowsSourceAssessment(null), false);
  assert.equal(allowsSourceAssessment(match, null), false);
  assert.equal(allowsSourceAssessment(match, { bundled: 'true' }), false);

  const temp = mkdtempSync(join(tmpdir(), 'nihongo-registry-'));
  try {
    const file = join(temp, 'registry.json');
    writeFileSync(file, '\uFEFF' + JSON.stringify(raw), 'utf8');
    assert.deepEqual(loadSourceRegistry(file), raw);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('права на поставку требуются дополнительно, карантин и неполная сверка не допускают фрагмент', () => {
  const { raw, edition, chapter, fragment } = fixture();
  const match = () => findSourceFragment(validateSourceRegistry(raw), reference);
  edition.rights.redistribution = false;
  assert.equal(allowsSourceAssessment(match()), true);
  assert.equal(allowsSourceAssessment(match(), { bundled: true }), false);
  edition.rights.study = false;
  assert.equal(allowsSourceAssessment(match()), false);
  edition.rights.study = true;
  edition.rights.assessment = false;
  assert.equal(allowsSourceAssessment(match()), false);
  edition.rights = { ...approved, evidence: '  ' };
  assert.throws(() => validateSourceRegistry(raw), /rights\.evidence/u);
  for (const status of ['unknown', 'denied']) {
    edition.rights = { ...approved, status };
    assert.throws(() => validateSourceRegistry(raw), /только со статусом approved/u);
    edition.rights = { ...unconfirmed, status };
    assert.equal(allowsSourceAssessment(match()), false);
  }
  edition.rights = { ...approved };
  fragment.sha256 = 'A'.repeat(64);
  assert.throws(() => validateSourceRegistry(raw), /SHA-256 в нижнем регистре/u);
  fragment.sha256 = null;
  assert.throws(() => validateSourceRegistry(raw), /хеши фрагмента и издания/u);
  fragment.sha256 = 'a'.repeat(64);
  edition.sha256 = null;
  assert.throws(() => validateSourceRegistry(raw), /хеши фрагмента и издания/u);
  chapter.status = 'quarantined';
  fragment.status = 'unverified';
  fragment.sha256 = null;
  edition.rights = { ...unconfirmed };
  assert.equal(allowsSourceAssessment(match()), false);
});

test('идентификаторы уникальны в пределах соответствующей части реестра', () => {
  for (const duplicate of [
    ({ raw, source }) => raw.sources.push(source),
    ({ source, edition }) => source.editions.push(edition),
    ({ edition, chapter }) => edition.chapters.push(chapter),
    ({ chapter, fragment }) => chapter.fragments.push(fragment),
  ]) {
    const sample = fixture();
    duplicate(sample);
    assert.throws(() => validateSourceRegistry(sample.raw), /Повторный идентификатор/u);
  }
  const { raw, source } = fixture();
  source.id = 'bad-id\n';
  assert.throws(() => validateSourceRegistry(raw), /Некорректный идентификатор/u);
});

test('позиции проверяют синтаксис RFC 6901 и точные границы страниц, строк и интервалов', () => {
  const { raw, fragment } = fixture();
  for (const position of [
    { kind: 'json-pointer', pointer: '' },
    { kind: 'json-pointer', pointer: '/' },
    { kind: 'json-pointer', pointer: '/a~1b/m~0n/~01' },
    { kind: 'page', page: 1, fragment: 'Абзац 2' },
    { kind: 'lines', startLine: 3, endLine: 5 },
    { kind: 'docx-paragraph', index: 3 },
    { kind: 'time', startMs: 0, endMs: 1 },
  ]) {
    fragment.position = position;
    assert.equal(allowsSourceAssessment(findSourceFragment(validateSourceRegistry(raw), reference)), true);
  }
  for (const position of [
    { kind: 'json-pointer', pointer: '#/fragment' },
    { kind: 'json-pointer', pointer: '/bad~2escape' },
    { kind: 'json-pointer', pointer: '/bad~' },
    { kind: 'json-pointer', pointer: 'relative/path' },
    { kind: 'page', page: 0, fragment: 'Абзац' },
    { kind: 'page', page: 1.5, fragment: 'Абзац' },
    { kind: 'page', page: 1, fragment: ' ' },
    { kind: 'lines', startLine: 0, endLine: 1 },
    { kind: 'lines', startLine: 3, endLine: 2 },
    { kind: 'lines', startLine: 1, endLine: 1.5 },
    { kind: 'docx-paragraph', index: 0 },
    { kind: 'docx-paragraph', index: 1.5 },
    { kind: 'time', startMs: -1, endMs: 1 },
    { kind: 'time', startMs: 2, endMs: 2 },
    { kind: 'time', startMs: 0, endMs: Number.MAX_SAFE_INTEGER + 1 },
    { kind: 'text', section: 'Абзац' },
  ]) {
    fragment.position = position;
    assert.throws(() => validateSourceRegistry(raw), /fragments\[0\]\.position/u);
    assert.equal(allowsSourceAssessment(findSourceFragment(raw, reference)), false);
  }
});
