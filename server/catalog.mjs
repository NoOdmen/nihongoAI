import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export async function readCatalog(dataRoot) {
  let snapshot;
  try { snapshot = JSON.parse(await readFile(resolve(dataRoot, 'catalog.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!snapshot || snapshot.schema !== 1 || !Array.isArray(snapshot.sources)) throw new Error('Invalid catalog');
  const ids = new Set();
  for (const source of snapshot.sources) {
    if (!source || !['source', 'source_id', 'hash', 'version'].every(key => typeof source[key] === 'string' && source[key]) || ids.has(source.source_id)) throw new Error('Invalid catalog source');
    ids.add(source.source_id);
  }
  return snapshot;
}

// Only displayable text and reading fields are exposed; links, XML and formulas are excluded.
function safePayload(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid record payload');
  const result = {};
  if (typeof value.text === 'string') result.text = value.text;
  if (Array.isArray(value.ruby)) result.ruby = value.ruby.filter(x => x && typeof x.base === 'string' && typeof x.reading === 'string').map(x => ({base:x.base, reading:x.reading}));
  if (typeof value.sheet === 'string') result.sheet = value.sheet;
  if (Array.isArray(value.cells)) result.cells = value.cells.filter(x => x && typeof x.address === 'string' && (typeof x.value === 'string' || typeof x.value === 'number' || typeof x.value === 'boolean')).map(x => ({address:x.address, value:x.value}));
  if (value.raw && typeof value.raw === 'object' && !Array.isArray(value.raw)) {
    const raw = {};
    for (const key of ['title','short_explanation','long_explanation','formation']) if (typeof value.raw[key] === 'string') raw[key] = value.raw[key];
    if (Array.isArray(value.raw.examples)) raw.examples = value.raw.examples.filter(x => x && typeof x.jp === 'string' && typeof x.en === 'string').map(x => ({jp:x.jp,en:x.en}));
    result.raw = raw;
  }
  return result;
}
const normalize = text => text.normalize('NFKC').toLocaleLowerCase('ru');
function searchable(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(searchable).join(' ');
  if (value && typeof value === 'object') return Object.values(value).map(searchable).join(' ');
  return '';
}
export async function readRecords(dataRoot, params) {
  const sourceId = params.get('source_id');
  const q = params.get('q') ?? '';
  const integer = (name, fallback, max) => {
    const raw = params.get(name);
    if (raw === null) return fallback;
    if (!/^(0|[1-9]\d*)$/.test(raw)) throw new RangeError('Invalid pagination');
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value > max || (name === 'limit' && value === 0)) throw new RangeError('Invalid pagination');
    return value;
  };
  if ([...params.keys()].some(key => !['source_id','q','offset','limit'].includes(key) || params.getAll(key).length !== 1) || !sourceId || sourceId.length > 256 || q.length > 200) throw new RangeError('Invalid query');
  const offset = integer('offset',0,10000000), limit = integer('limit',20,100);
  const snapshot = await readCatalog(dataRoot);
  const source = snapshot?.sources.find(item => item.source_id === sourceId);
  if (!source) return {records:[],total:0,offset,limit};
  const db = new DatabaseSync(resolve(dataRoot,'content.sqlite'), {readOnly:true});
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
    const rows = db.prepare('SELECT locator,payload,quality,license FROM staged WHERE source=? AND hash=? AND version=? ORDER BY locator COLLATE BINARY').iterate(source.source,source.hash,source.version);
    const needle = normalize(q), records = [];
    let total = 0;
    for (const row of rows) {
      const original = JSON.parse(row.payload);
      const payload = safePayload(original);
      if (needle && !normalize(searchable(payload)).includes(needle)) continue;
      if (total >= offset && records.length < limit) records.push({source:source.source,source_id:source.source_id,source_hash:source.hash,adapter_version:source.version,locator:row.locator,payload,quality:row.quality,license:row.license,translation_language:typeof original.translation_language === 'string' ? original.translation_language : 'und'});
      total++;
    }
    return {records,total,offset,limit};
  } finally { db.close(); }
}
