export const librarySearchKinds = ['materials', 'notes', 'lessons'];

function normalizeSearch(text) {
  return text.normalize('NFKC').toLowerCase();
}

export function librarySearchTerms(query) {
  return normalizeSearch(query).trim().split(/\s+/u).filter(Boolean);
}

export function matchesLibrarySearch(terms, ...fields) {
  const normalized = fields.map(normalizeSearch);
  return terms.every(term => normalized.some(field => field.includes(term)));
}

const excerptLimit = 220;
const graphemes = new Intl.Segmenter('ja', { granularity: 'grapheme' });

export function librarySearchExcerpt(original, terms) {
  const text = original.replace(/\s+/gu, ' ').trim();
  const characters = [...text];
  if (characters.length <= excerptLimit) return text;
  const normalized = normalizeSearch(text);
  let first = normalized.length;
  let length = 0;
  for (const term of terms) {
    const index = normalized.indexOf(term);
    if (index >= 0 && index < first) {
      first = index;
      length = [...term].length;
    }
  }
  if (first === normalized.length) return characters.slice(0, excerptLimit).join('') + '…';
  let offset = 0;
  let position = 0;
  for (const { segment } of graphemes.segment(text)) {
    offset += normalizeSearch(segment).length;
    if (offset > first) break;
    position += [...segment].length;
  }
  const context = Math.min(42, Math.max(0, excerptLimit - length));
  const start = Math.max(0, Math.min(position - context, characters.length - excerptLimit));
  const end = start + excerptLimit;
  return (start > 0 ? '…' : '') + characters.slice(start, end).join('') + (end < characters.length ? '…' : '');
}

export function librarySearchPage(matches, { offset, limit }) {
  let skipped = 0;
  const items = [];
  for (const item of matches) {
    if (skipped < offset) {
      skipped++;
      continue;
    }
    if (items.length === limit) return { items, hasMore: true };
    items.push(item);
  }
  return { items, hasMore: false };
}
