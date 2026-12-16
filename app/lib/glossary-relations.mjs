import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { normalizeGlossaryQuery } from './course-glossary.mjs';
import { findSourceFragment } from './source-registry.mjs';

const sourceId = 'nihongoai-glossary-relations';
const locator = 'knowledge/glossary-relations.json';
const title = 'Словарь NihongoAI';
const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const isText = value => typeof value === 'string' && value.isWellFormed() && Boolean(value.trim()) && value.length <= 400;

function requireRelations(condition, message) {
  if (!condition) throw new Error('Связи словаря. ' + message);
}

function identity({ term, reading, source = {} }) {
  const { kind, lessonId, conversationId, blockId, version } = source;
  return JSON.stringify([term, reading, kind, lessonId, conversationId, blockId, version]);
}

export function loadGlossaryRelations(file, registry, lookups) {
  const manifest = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  const { version, articles, groups } = manifest;
  for (const [fragmentId, contents] of Object.entries({ articles, groups })) {
    const match = findSourceFragment(registry, { sourceId, version, chapterId: 'comparisons', fragmentId });
    const rights = match?.edition.rights;
    requireRelations(version === 'glossary-relations-v1' && Array.isArray(contents) && contents.length > 0 &&
      rights?.status === 'approved' && rights.study && rights.redistribution && match.edition.locator === locator &&
      match.edition.sha256 === assessmentContentHash(manifest) && match.chapter.status === 'reviewed' &&
      match.fragment.status === 'verified' && match.fragment.position.kind === 'json-pointer' &&
      match.fragment.position.pointer === '/' + fragmentId && match.fragment.sha256 === assessmentContentHash(contents),
    'Проверьте допуск и контрольные суммы выпуска.');
  }

  const index = articles.map(({ term, reading, meaning, partOfSpeech, definitionJa, aliases, form, example }, index) => {
    requireRelations([term, reading, meaning, partOfSpeech, definitionJa, form?.text, form?.reading,
      example?.ja, example?.ru].every(isText) && kana.test(reading) && kana.test(form.reading) &&
      Array.isArray(aliases) && aliases.every(isText) && example.ja.includes(form.text), 'Проверьте статью ' + term + '.');
    const source = { kind: 'glossary-comparison', title, version, position: '/articles/' + index, example };
    const entry = { term, reading, partOfSpeech, meaning, definitionJa, source };
    return { entry, form, keys: new Set([term, reading, ...aliases].map(normalizeGlossaryQuery)),
      formKeys: new Set([form.text, form.reading].map(normalizeGlossaryQuery)) };
  });

  function lookup(query, limit) {
    return index.filter(({ keys, formKeys }) => keys.has(query) || formKeys.has(query)).slice(0, limit)
      .map(({ entry, form, formKeys }) => formKeys.has(query) ?
        { ...entry, matchedForm: form.text, matchedReading: form.reading } : entry);
  }

  const byEntry = new Map();
  const ids = new Set();
  for (const [index, { id, title: groupTitle, note, members }] of groups.entries()) {
    requireRelations(typeof id === 'string' && /^[a-z][a-z0-9-]*$/u.test(id) && !ids.has(id) &&
      isText(groupTitle) && isText(note) && Array.isArray(members) && members.length >= 2,
    'Проверьте группу ' + id + '.');
    ids.add(id);
    const keys = new Set();
    for (const member of members) {
      const { term, reading, source } = member;
      const key = identity(member);
      requireRelations(isText(term) && isText(reading) && isText(source?.position) && !keys.has(key),
        'Проверьте участника группы ' + id + '.');
      const query = normalizeGlossaryQuery(term);
      const candidates = [...lookups, lookup].flatMap(find => find(query, 8));
      requireRelations(candidates.some(entry => identity(entry) === key && entry.source.position === source.position),
        'Статья или её источник недоступны: ' + term + ' (' + id + ').');
      keys.add(key);
    }

    const source = { title, version, position: '/groups/' + index };
    const targets = members.map(({ term, reading }) => ({ term, reading }));
    for (const [index, key] of [...keys].entries()) {
      const relations = byEntry.get(key) ?? [];
      relations.push({ id, title: groupTitle, note, source, targets: targets.filter((_, position) => position !== index) });
      byEntry.set(key, relations);
    }
  }

  return {
    lookup,
    annotate(entry) {
      const relations = byEntry.get(identity(entry));
      return relations ? { ...entry, relations } : entry;
    },
  };
}
