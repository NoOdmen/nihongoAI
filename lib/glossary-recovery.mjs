import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { normalizeGlossaryQuery } from './course-glossary.mjs';
import { findSourceFragment } from './source-registry.mjs';

const locator = 'knowledge/glossary-recovery.json';
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const isText = value => typeof value === 'string' && value.isWellFormed() && Boolean(value.trim()) && value.length <= 400;

function requireGlossary(condition, message) {
  if (!condition) throw new Error('Словарь восстановления. ' + message);
}

function referenceUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  if (url.host === 'kotobank.jp' && /^\/(?:word|jazhword)\/[^/]+$/u.test(url.pathname) ||
      url.host === 'ind.nihongodecarenavi.jp' && /^\/sp\/jpn\/entry_\d+\.html$/u.test(url.pathname)) return url.href;
  return null;
}

export function loadRecoveryGlossary(file, practice, registry) {
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const { version, entries } = manifest;
  const match = findSourceFragment(registry, { sourceId: 'nihongoai-glossary-recovery', version,
    chapterId: 'examples', fragmentId: 'entries' });
  const rights = match?.edition.rights;
  requireGlossary(version === 'recovery-glossary-v1' && Array.isArray(entries) && entries.length > 0 &&
    rights?.status === 'approved' && rights.study && rights.redistribution && match.edition.locator === locator &&
    match.chapter.status === 'reviewed' && match.fragment.status === 'verified' &&
    match.fragment.position.kind === 'json-pointer' && match.fragment.position.pointer === '/entries' &&
    match.fragment.sha256 === assessmentContentHash(entries) && match.edition.sha256 === assessmentContentHash(manifest),
  'Нет сверенного выпуска словаря.');

  const articles = [];
  const byBlock = new Map();
  const seen = new Set();
  for (const { term, reading, partOfSpeech, meaning, definitionJa, aliases, form, reference, verificationUrl } of entries) {
    const checkedUrl = referenceUrl(verificationUrl);
    requireGlossary([term, reading, partOfSpeech, meaning, definitionJa].every(isText) && japanese.test(term) &&
      japanese.test(definitionJa) && kana.test(reading) && Array.isArray(aliases) && aliases.every(isText) && checkedUrl &&
      (form === undefined || [form?.text, form?.reading].every(isText) && japanese.test(form.text) && kana.test(form.reading)),
    'Некорректная статья ' + term + '.');

    const block = practice.blocks.get(reference?.blockId);
    const position = block ? block.source.position.pointer + '/example/ja' : null;
    requireGlossary(block && ['N4', 'N3'].includes(block.level) && reference.version === block.version &&
      reference.position === position && reference.exampleSha256 === assessmentContentHash(block.example),
    'Проверьте ссылку на учебный пример ' + term + '.');

    const text = form?.text ?? term;
    const start = block.example.ja.indexOf(text);
    const end = start + text.length;
    const key = JSON.stringify([term, reading, block.id]);
    const spans = byBlock.get(block.id) ?? [];
    requireGlossary(start >= 0 && start === block.example.ja.lastIndexOf(text) && !seen.has(key) &&
      spans.every(span => end <= span.start || start >= span.end), 'Проверьте написание в примере ' + term + '.');
    seen.add(key);
    spans.push({ start, end, text });
    byBlock.set(block.id, spans);
    const entry = { term, reading, partOfSpeech, meaning, definitionJa, verificationUrl: checkedUrl,
      source: { kind: 'recovery-practice', blockId: block.id, level: block.level, title: block.title,
        version: block.version, position, example: block.example } };
    const formKeys = form ? new Set([form.text, form.reading].map(normalizeGlossaryQuery)) : new Set();
    articles.push({ entry, form, formKeys, keys: new Set([term, reading, ...aliases].map(normalizeGlossaryQuery)) });
  }
  for (const spans of byBlock.values()) spans.sort((first, second) => first.start - second.start);

  return {
    forBlock: id => byBlock.get(id) ?? [],
    lookup(query, limit) {
      return articles.filter(article => article.keys.has(query) || article.formKeys.has(query)).slice(0, limit)
        .map(({ entry, form, formKeys }) => formKeys.has(query) ?
          { ...entry, matchedForm: form.text, matchedReading: form.reading } : entry);
    },
  };
}
