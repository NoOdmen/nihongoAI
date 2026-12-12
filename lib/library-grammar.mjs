import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { findSourceFragment } from './source-registry.mjs';
import { japaneseRangeFor, readingGuideFor } from '../public/library-reading-guide.js';

const locator = 'knowledge/library-grammar.json';
const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const digestPattern = /^[0-9a-f]{64}$/u;
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const russian = /\p{Script=Cyrillic}/u;
const isText = (value, limit) => typeof value === 'string' && value.isWellFormed() &&
  value.length <= limit && Boolean(value.trim()) && !/[\r\n]/u.test(value);
const digest = value => typeof value === 'string' && value.length === 64 && digestPattern.test(value);
const key = (sourceSha256, index, fragmentSha256) => JSON.stringify([sourceSha256, index, fragmentSha256]);
const searchWords = text => text.normalize('NFKC').toLowerCase().replaceAll('ё', 'е')
  .match(/[\p{Letter}\p{Mark}\p{Number}]+/gu) ?? [];

export function loadLibraryGrammar(file, catalogFile, coverage, registry) {
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const { version, notes } = manifest ?? {};
  const match = findSourceFragment(registry, {
    sourceId: 'nihongoai-library-grammar', version, chapterId: 'explanations', fragmentId: 'notes',
  });
  const rights = match?.edition.rights;
  if (version !== 'library-grammar-v1' || !Array.isArray(notes) || !notes.length || rights?.status !== 'approved' ||
      !rights.study || !rights.redistribution || match.edition.locator !== locator ||
      match.chapter.status !== 'reviewed' || match.fragment.status !== 'verified' ||
      match.fragment.position.kind !== 'json-pointer' || match.fragment.position.pointer !== '/notes' ||
      match.edition.sha256 !== assessmentContentHash(manifest) || match.fragment.sha256 !== assessmentContentHash(notes)) {
    throw new Error('Грамматика библиотеки. Требуется сверенный выпуск пояснений.');
  }

  const catalog = JSON.parse(readFileSync(catalogFile, 'utf8'));
  if (catalog?.formatVersion !== 1 || catalog.scope !== 'local-study' || !Array.isArray(catalog.sources)) {
    throw new Error('Грамматика библиотеки. Требуется каталог локальной подборки Word.');
  }
  const topics = new Map(coverage.levels.flatMap(({ id: level, topics }) => topics.map(({ id, title, skills }) =>
    [id, { id, title, level, hasGrammar: skills.some(skill => skill.id === 'grammar') }])));
  const byAnchor = new Map();
  const readingReferences = new Map();
  const searchIndex = [];
  const ids = new Set();
  for (const note of notes) {
    const { id, sourceSha256, paragraph, fragmentSha256, topicId, title, explanation, example, readingGuide, selectionRange } = note ?? {};
    const topic = topics.get(topicId);
    const editorial = readingGuideFor(readingGuide);
    const selection = japaneseRangeFor(selectionRange);
    const document = catalog.sources.find(source => source.sha256 === sourceSha256);
    const chapter = document?.chapters?.find(({ link }) => link.topicId === topicId &&
      link.position.kind === 'docx-paragraph' && link.position.index === paragraph && link.fragmentSha256 === fragmentSha256);
    if (typeof id !== 'string' || !idPattern.test(id) || ids.has(id) || !topic?.hasGrammar || !chapter ||
        !digest(sourceSha256) || !digest(fragmentSha256) || !Number.isSafeInteger(paragraph) || paragraph < 1 ||
        !isText(title, 100) || !isText(explanation, 600) || !russian.test(explanation) ||
        !isText(example?.ja, 200) || !japanese.test(example.ja) || !isText(example?.ru, 240) || !russian.test(example.ru) ||
        (readingGuide !== undefined && !editorial) || (selectionRange !== undefined && !selection)) {
      throw new Error('Грамматика библиотеки. Проверьте пояснение и позицию Word ' + id + '.');
    }
    ids.add(id);
    const anchor = key(sourceSha256, paragraph, fragmentSha256);
    const explanations = byAnchor.get(anchor) ?? [];
    const publicNote = { id, title, explanation, example: { ja: example.ja, ru: example.ru },
      topic: { id: topic.id, title: topic.title, level: topic.level } };
    explanations.push({ ...publicNote, ...(editorial ? { readingGuide: editorial } : {}),
      ...(selection ? { selectionRange: selection } : {}) });
    byAnchor.set(anchor, explanations);
    const position = { kind: 'docx-paragraph', index: paragraph };
    if (editorial) readingReferences.set(id, { sourceSha256, fragmentSha256, position, range: editorial.range });
    const searchable = searchWords([title, explanation, example.ja, example.ru, topic.title].join(' ')).join(' ');
    searchIndex.push({ searchable, reference: { sourceSha256, fragmentSha256, position, note: publicNote } });
  }

  function annotate({ format, sha256 }, fragments) {
    if (format !== 'docx') return fragments;
    return fragments.map(fragment => {
      const { position } = fragment;
      const grammar = position.kind === 'docx-paragraph' && byAnchor.get(key(sha256, position.index, fragment.sha256));
      if (!grammar) return fragment;
      return { ...fragment, grammar: grammar.map(({ readingGuide, selectionRange, ...note }) => {
        const editorial = readingGuideFor(readingGuide, fragment.text);
        const selection = japaneseRangeFor(selectionRange, fragment.text);
        return { ...note, ...(editorial ? { readingGuide: editorial } : {}),
          ...(selection ? { selectionRange: selection } : {}) };
      }) };
    });
  }

  return {
    annotate,
    readingReferences,
    search(query, level) {
      const terms = searchWords(query);
      if (query.trim() && !terms.length) return [];
      return searchIndex.filter(({ searchable, reference }) => (!level || reference.note.topic.level === level) &&
        terms.every(term => searchable.includes(term))).map(({ reference }) => reference);
    },
    offline(snapshot) {
      const fragments = annotate(snapshot.source, snapshot.fragments);
      const bindings = fragments.flatMap(({ position, sha256, grammar }) => grammar ? [[position, sha256, grammar]] : []);
      if (!bindings.length) return snapshot;
      const parts = snapshot.version.split('.');
      const grammar = 'g' + assessmentContentHash(bindings);
      parts.splice(parts.at(-1).startsWith('t') ? parts.length - 1 : parts.length, 0, grammar);
      return { ...snapshot, fragments, version: parts.join('.') };
    },
  };
}
