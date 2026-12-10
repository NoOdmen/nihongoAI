import { readFileSync } from 'node:fs';

const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const rightsStatuses = new Set(['approved', 'unknown', 'denied']);
const chapterStatuses = new Set(['quarantined', 'reviewed']);
const fragmentStatuses = new Set(['verified', 'unverified']);
const permissionFields = ['study', 'assessment', 'redistribution'];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = value => typeof value === 'string' && value.trim() === value && idPattern.test(value);
const isText = value => typeof value === 'string' && value.isWellFormed() && value.trim().length > 0;
const isDigest = value => typeof value === 'string' && value.length === 64 && /^[0-9a-f]+$/u.test(value);
const isIntegerAtLeast = (value, minimum) => Number.isSafeInteger(value) && value >= minimum;

function isPosition(position) {
  if (!isObject(position)) return false;
  switch (position.kind) {
    case 'json-pointer': {
      const { pointer } = position;
      return typeof pointer === 'string' && pointer.isWellFormed() &&
        (pointer === '' || (pointer.startsWith('/') && !/~(?![01])/u.test(pointer)));
    }
    case 'page':
      return isIntegerAtLeast(position.page, 1) && isText(position.fragment);
    case 'lines':
      return isIntegerAtLeast(position.startLine, 1) && isIntegerAtLeast(position.endLine, position.startLine);
    case 'docx-paragraph':
      return isIntegerAtLeast(position.index, 1);
    case 'time':
      return isIntegerAtLeast(position.startMs, 0) && Number.isSafeInteger(position.endMs) &&
        position.endMs > position.startMs;
    default:
      return false;
  }
}

function requireField(condition, path, message) {
  if (!condition) throw new Error(`Некорректный реестр источников (${path}). ${message}`);
}

function validateDigest(digest, path) {
  requireField(digest === null || isDigest(digest), path, 'Укажите SHA-256 в нижнем регистре или null.');
}

function validateRights(rights, path) {
  requireField(isObject(rights) && rightsStatuses.has(rights.status), path, 'Укажите статус прав.');
  requireField(permissionFields.every(field => typeof rights[field] === 'boolean'), path, 'Укажите все флаги прав.');
  const approved = rights.status === 'approved';
  requireField(isText(rights.evidence) || (!approved && rights.evidence === null), path + '.evidence',
    'Для подтверждённых прав обязательно непустое основание.');
  requireField(approved || permissionFields.every(field => !rights[field]), path,
    'Права разрешают использование только со статусом approved.');
}

function validateItems(items, path, key, validateItem) {
  requireField(Array.isArray(items), path, 'Ожидается список.');
  const ids = new Set();
  for (const [index, item] of items.entries()) {
    const itemPath = `${path}[${index}]`;
    requireField(isObject(item) && isId(item[key]), `${itemPath}.${key}`, 'Некорректный идентификатор.');
    requireField(!ids.has(item[key]), `${itemPath}.${key}`, 'Повторный идентификатор.');
    ids.add(item[key]);
    validateItem(item, itemPath);
  }
}

function validateEdition(edition, path) {
  requireField(isText(edition.locator), path + '.locator', 'Укажите местоположение издания.');
  validateDigest(edition.sha256, path + '.sha256');
  validateRights(edition.rights, path + '.rights');
  validateItems(edition.chapters, path + '.chapters', 'id', (chapter, chapterPath) => {
    requireField(isText(chapter.title), chapterPath + '.title', 'Укажите название главы.');
    requireField(chapterStatuses.has(chapter.status), chapterPath + '.status', 'Укажите статус главы.');
    validateItems(chapter.fragments, chapterPath + '.fragments', 'id', (fragment, fragmentPath) => {
      requireField(fragmentStatuses.has(fragment.status), fragmentPath + '.status', 'Укажите статус фрагмента.');
      requireField(isPosition(fragment.position), fragmentPath + '.position', 'Укажите точную позицию фрагмента.');
      validateDigest(fragment.sha256, fragmentPath + '.sha256');
      requireField(fragment.status !== 'verified' || (isDigest(edition.sha256) && isDigest(fragment.sha256)),
        fragmentPath + '.sha256', 'Для сверенного фрагмента нужны хеши фрагмента и издания.');
    });
  });
}

export function validateSourceRegistry(raw) {
  requireField(isObject(raw) && raw.formatVersion === 1, 'formatVersion', 'Поддерживается версия 1.');
  validateItems(raw.sources, 'sources', 'id', (source, path) => {
    for (const field of ['title', 'owner', 'format']) {
      requireField(isText(source[field]), path + '.' + field, 'Ожидается непустая строка.');
    }
    validateItems(source.editions, path + '.editions', 'version', validateEdition);
  });
  return raw;
}

export function loadSourceRegistry(file) {
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  return validateSourceRegistry(raw);
}

function findItem(items, key, value) {
  return Array.isArray(items) ? items.find(item => item?.[key] === value) : undefined;
}

export function findSourceFragment(registry, reference) {
  const { sourceId, version, chapterId, fragmentId } = reference ?? {};
  if (registry?.formatVersion !== 1 || ![sourceId, version, chapterId, fragmentId].every(isId)) return null;
  const source = findItem(registry.sources, 'id', sourceId);
  const edition = findItem(source?.editions, 'version', version);
  const chapter = findItem(edition?.chapters, 'id', chapterId);
  const fragment = findItem(chapter?.fragments, 'id', fragmentId);
  return fragment ? { source, edition, chapter, fragment } : null;
}

function contains(items, item) {
  return isObject(item) && Array.isArray(items) && items.includes(item);
}

export function allowsSourceAssessment(match, options = {}) {
  if (!isObject(options)) return false;
  const { bundled = false } = options;
  const { source, edition, chapter, fragment } = match ?? {};
  const rights = edition?.rights;
  return contains(source?.editions, edition) &&
    contains(edition.chapters, chapter) &&
    contains(chapter.fragments, fragment) &&
    rights?.status === 'approved' && isText(rights.evidence) &&
    rights.study === true && rights.assessment === true && typeof rights.redistribution === 'boolean' &&
    typeof bundled === 'boolean' && (!bundled || rights.redistribution === true) &&
    chapter.status === 'reviewed' && fragment.status === 'verified' &&
    isDigest(edition.sha256) && isDigest(fragment.sha256) && isPosition(fragment.position);
}
