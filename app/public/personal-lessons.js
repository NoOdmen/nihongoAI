import {
  saveOfflinePersonalLesson, listOfflinePersonalLessons, loadOfflinePersonalLesson, removeOfflinePersonalLesson,
} from './offline-store.js';

const endpoint = 'library/personal-lessons';
const routePath = '#/library/personal-lessons';
const offlineRoutePath = routePath + '/offline';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const pageSize = 30;
const referenceLimit = 20;
const folderLimit = 80;
const tagLimit = 12;
const tagLength = 40;
const kindLabels = { original: 'Оригинал', adaptation: 'Адаптация', exercise: 'Задание' };
const savedDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const drafts = new Map();
const contextPattern = /^[a-f0-9]{64}$/u;

export const personalLessonId = value => typeof value === 'string' && uuid.test(value);

function lessonLink(id, revision) {
  return routePath + (id ? '/' + id : '') + (revision ? '?revision=' + revision : '');
}

function offlineLessonLink(id) {
  return id ? offlineRoutePath + '/' + id : offlineRoutePath;
}

function organisation(entry, escape) {
  return `${entry.folder ? `<p class="meta library-fragment-text">Папка · ${escape(entry.folder)}</p>` : ''}
    ${entry.tags?.length ? `<p class="meta library-fragment-text">Метки · ${escape(entry.tags.join(', '))}</p>` : ''}`;
}

function lessonRevision(lesson) {
  return `Редакция ${lesson.revision}${lesson.archived ? ' · В архиве' : ''}`;
}

function offlineLessonDate(value, escape) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? `<time datetime="${escape(value)}">${escape(savedDate.format(date))}</time>` : '';
}

function lessonDraft(profileId, id, ...replacement) {
  const key = 'nihongo-personal-lesson:' + profileId + ':' + id;
  if (replacement.length) {
    const [draft] = replacement;
    drafts.set(key, draft);
    try {
      if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
      else sessionStorage.removeItem(key);
    } catch { /* The in-memory draft still works when storage is disabled. */ }
    return draft;
  }
  if (drafts.has(key)) return drafts.get(key);
  try {
    const stored = JSON.parse(sessionStorage.getItem(key));
    if (stored?.id === id && Number.isSafeInteger(stored.revision) && Array.isArray(stored.references)) return stored;
  } catch { /* A missing or unreadable draft does not affect the saved lesson. */ }
  return null;
}

function visibleDrafts(profileId) {
  const prefix = 'nihongo-personal-lesson:' + profileId + ':';
  const keys = new Set(drafts.keys());
  try {
    for (let index = 0; index < sessionStorage.length; index++) keys.add(sessionStorage.key(index));
  } catch { /* Use the drafts still in memory. */ }
  const items = [];
  for (const key of keys) {
    if (!key?.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    if (!personalLessonId(id)) continue;
    const item = lessonDraft(profileId, id);
    if (item && typeof item.title === 'string' && typeof item.text === 'string' &&
        typeof (item.folder ?? '') === 'string') items.push(item);
  }
  return items;
}

function draftLabel(item) {
  return [item.title.trim() || 'Без названия', item.folder?.trim() || 'Без папки', 'Черновик'].join(' · ');
}

function draftLinks(profileId, escape) {
  const items = visibleDrafts(profileId);
  if (!items.length) return '';
  return `<section aria-label="Черновики этой вкладки"><h2>Черновики этой вкладки</h2>
    <p>Останутся после обновления страницы, пока открыта вкладка и доступно хранилище браузера.</p>
    <ul>${items.map(item => `<li><a class="text-link" href="${lessonLink(item.id)}">${escape(draftLabel(item))}</a></li>`).join('')}</ul></section>`;
}

function draftFrom(lesson, attemptContext) {
  const { id, revision, title, text, references, archived, folder = '', tags = [] } = lesson;
  return { id, revision, attemptContext, title, text, references: [...references], archived, folder, tags: [...tags] };
}

function newDraft(attemptContext) {
  return {
    id: crypto.randomUUID(), revision: 0, attemptContext, title: '', text: '', references: [], archived: false, folder: '', tags: [],
  };
}

function draftTags(draft) {
  return draft.tagsInput === undefined ? (draft.tags ?? [])
    : draft.tagsInput.split(/\r?\n/u).map(tag => tag.trim()).filter(Boolean);
}

function tagsError(draft) {
  const tags = draftTags(draft);
  if (tags.length > tagLimit) return `Можно указать до ${tagLimit} меток.`;
  if (tags.some(tag => tag.length > tagLength)) return `В каждой метке должно быть не больше ${tagLength} знаков.`;
  return '';
}

function referencePayload(reference) {
  const { sourceId, fragmentSha256, position, kind, adaptationRevision, adaptationSha256, exerciseId, exerciseVersion } = reference;
  return {
    sourceId, fragmentSha256, position, kind,
    ...(kind === 'adaptation' ? { adaptationRevision, adaptationSha256 } : {}),
    ...(kind === 'exercise' ? { exerciseId, exerciseVersion } : {}),
  };
}

function referenceKey(reference) {
  const { position, ...identity } = referencePayload(reference);
  return JSON.stringify([identity, position.kind, position.index, position.startLine, position.endLine,
    position.startMs, position.endMs, position.page, position.fragment]);
}

function checkedProfile(data, profileId) {
  if (data?.profileId !== profileId) {
    throw Object.assign(new Error('Локальный профиль изменился. Откройте библиотеку заново.'), { profileChanged: true });
  }
  return data;
}

function checkedLessonSession(data, profileId) {
  checkedProfile(data, profileId);
  if (typeof data.attemptContext !== 'string' || !contextPattern.test(data.attemptContext)) {
    throw Object.assign(new Error('Не удалось проверить контекст личных уроков. Повторите загрузку.'), { status: 502 });
  }
  return data;
}

function failedMessage(error, fallback) {
  return error.status || error.profileChanged ? error.message : fallback;
}

export function mountPersonalLessons(root, { profileId, id, revision, invalid, request, escape, referenceLink, positionLabel }) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const current = () => !signal.aborted && root.isConnected;
  let lessons = [];
  let lesson;
  let attemptContext;
  let history = [];
  let hasMore = false;
  let includeArchived = false;
  let folders = [];
  let tags = [];
  let folderFilter = null;
  let tagFilter = null;
  let draft = profileId && id && !revision ? lessonDraft(profileId, id) : null;
  let error = '';
  let busy = false;
  let conflict = false;
  let reviewed;
  let savingOffline = false;
  let offlineNotice = '';
  const action = (name, label, disabled = false) => `<button class="button outline" type="button" data-personal-action="${name}"${disabled ? ' disabled' : ''}>${label}</button>`;

  function referenceList(references, editing = false) {
    if (!references.length) return '<p>В этом уроке пока нет ссылок.</p>';
    return `<ol class="library-fragments" aria-label="Материалы урока">${references.map((reference, index) => {
      const label = kindLabels[reference.kind] ?? 'Материал';
      const title = reference.displayName ? `${reference.displayName} · ${label}` : label;
      const place = positionLabel(reference.position);
      const href = reference.available ? referenceLink(reference) : '';
      return `<li class="memory-card" data-personal-reference="${index}">
        <p>${href ? `<a class="text-link" href="${escape(href)}">${escape(title)}</a>` : escape(title)}</p>
        <p class="meta">${escape(place)}${reference.kind === 'adaptation' ? ` · редакция ${escape(String(reference.adaptationRevision))}` : ''}
          ${href ? '' : ' · Материал недоступен'}</p>
        ${editing ? `<div class="actions">
          ${action('up', 'Выше', index === 0 || busy || Boolean(draft.pending))}
          ${action('down', 'Ниже', index === references.length - 1 || busy || Boolean(draft.pending))}
          ${action('remove', 'Убрать', busy || Boolean(draft.pending))}
        </div>` : ''}
      </li>`;
    }).join('')}</ol>`;
  }

  function reviewDraft() {
    const saved = reviewed?.lesson;
    const comparison = saved ? `<section aria-labelledby="personal-lesson-current">
      <h2 tabindex="-1" id="personal-lesson-current">Текущая сохранённая редакция</h2>
      <h3>${escape(saved.title)}</h3>
      <p class="meta">${lessonRevision(saved)}</p>
      ${organisation(saved, escape)}
      ${saved.text ? `<p class="annotation-text">${escape(saved.text)}</p>` : '<p>В сохранённой редакции нет текста.</p>'}
      ${referenceList(saved.references)}
      <p>Сверьте черновик с сохранённой редакцией. При следующем сохранении черновик станет новой редакцией урока.</p>
    </section>` : reviewed ? '<p>В этом профиле нет сохранённой редакции этого урока.</p>' : '';
    const canContinue = reviewed && (saved || draft.revision === 0);
    return `${comparison}<div class="actions">
      ${!reviewed ? action('reload', 'Сверить с сохранённой редакцией', busy) : ''}
      ${canContinue ? action('continue', saved ? 'Продолжить в этом уроке' : 'Продолжить создание урока', busy) : ''}
      ${action('copy', 'Сохранить черновик как новый урок', busy)}
    </div>`;
  }

  function editor() {
    return `<form data-personal-editor>
      <fieldset class="managed-card-form"${busy || draft.pending ? ' disabled' : ''}>
        <legend>${draft.revision ? 'Редактирование урока' : 'Новый личный урок'}</legend>
        <label for="personal-lesson-title">Название</label>
        <input id="personal-lesson-title" name="title" maxlength="160" value="${escape(draft.title)}" required>
        <label for="personal-lesson-text">Свой текст</label>
        <textarea id="personal-lesson-text" name="text" rows="5" maxlength="8000">${escape(draft.text)}</textarea>
        <label for="personal-lesson-folder">Папка</label>
        <input id="personal-lesson-folder" name="folder" maxlength="${folderLimit}" value="${escape(draft.folder ?? '')}"
          aria-describedby="personal-lesson-folder-hint">
        <p id="personal-lesson-folder-hint" class="meta">По желанию. До ${folderLimit} знаков.</p>
        <label for="personal-lesson-tags">Метки</label>
        <textarea id="personal-lesson-tags" name="tagsInput" rows="3" maxlength="520" aria-describedby="personal-lesson-tags-hint"
          >${escape(draft.tagsInput ?? (draft.tags ?? []).join('\n'))}</textarea>
        <p id="personal-lesson-tags-hint" class="meta">По одной метке на строку. До ${tagLimit} меток по ${tagLength} знаков.</p>
        ${referenceList(draft.references, true)}
        <div class="actions">
          <button type="submit" class="button primary"${conflict || !attemptContext ? ' disabled' : ''}>Сохранить урок</button>
          ${action('discard', 'Отменить редактирование')}
          <a class="text-link" href="#/library">Добавить материал из библиотеки</a>
        </div>
      </fieldset>
      ${draft.pending && !busy && attemptContext ? action('retry', 'Повторить отправку') : ''}
      ${!attemptContext && !busy && !conflict ? action('reload', 'Повторить загрузку') : ''}
    </form>
    ${conflict ? reviewDraft() : ''}`;
  }

  function readLesson() {
    if (!lesson) return busy ? '' : action('reload', 'Повторить загрузку');
    return `<h2 tabindex="-1">${escape(lesson.title)}</h2>
      <p class="meta">${lessonRevision(lesson)}</p>
      ${organisation(lesson, escape)}
      ${lesson.text ? `<p class="annotation-text">${escape(lesson.text)}</p>` : ''}
      ${referenceList(lesson.references)}
      <div class="actions">
        ${revision ? `<a class="text-link" href="${lessonLink(id)}">К текущему уроку</a>`
          : action('edit', 'Редактировать', busy) + action('archive', lesson.archived ? 'Восстановить' : 'В архив', busy)}
        ${action('export', 'Скачать JSON', busy)}
        ${action('save-offline', 'Сохранить для офлайна', busy || savingOffline)}
      </div>`;
  }

  function filters() {
    const option = (value, label, selected) => `<option value="${escape(value)}"${selected ? ' selected' : ''}>${escape(label)}</option>`;
    const folderOptions = folderFilter && !folders.includes(folderFilter) ? [...folders, folderFilter] : folders;
    const tagOptions = tagFilter && !tags.includes(tagFilter) ? [...tags, tagFilter] : tags;
    const filtering = folderFilter !== null || tagFilter !== null;
    if (!folderOptions.length && !tagOptions.length && !filtering) return '';
    return `<div class="managed-card-form">
      ${folderOptions.length || folderFilter !== null ? `<label for="personal-folder-filter">По папке</label>
        <select id="personal-folder-filter"${busy ? ' disabled' : ''}>
          ${option('all', 'Все папки', folderFilter === null)}
          ${option('folder:', 'Без папки', folderFilter === '')}
          ${folderOptions.map(folder => option('folder:' + folder, folder, folder === folderFilter)).join('')}
        </select>` : ''}
      ${tagOptions.length ? `<label for="personal-tag-filter">По метке</label>
        <select id="personal-tag-filter"${busy ? ' disabled' : ''}>
          ${option('all', 'Все метки', tagFilter === null)}
          ${tagOptions.map(tag => option('tag:' + tag, tag, tag === tagFilter)).join('')}
        </select>` : ''}
      ${filtering ? `<div class="actions">${action('clear-filters', 'Сбросить фильтры', busy)}</div>` : ''}
    </div>`;
  }

  function list() {
    return `<div class="actions">
      ${action('new', 'Создать урок', busy || !attemptContext)}
      <a class="button outline" href="${offlineLessonLink()}">Сохранённые уроки</a>
      <label><input type="checkbox" data-personal-archived${includeArchived ? ' checked' : ''}${busy ? ' disabled' : ''}> Показать архивные</label>
    </div>
    ${draftLinks(profileId, escape)}
    ${filters()}
    ${lessons.length ? `<ul class="library-sources">${lessons.map(item =>
      `<li class="memory-card"><h2><a class="text-link" href="${lessonLink(item.id)}">${escape(item.title)}</a></h2>
      <p class="meta">${lessonRevision(item)}</p>${organisation(item, escape)}</li>`).join('')}</ul>`
      : busy || error ? '' : folderFilter !== null || tagFilter !== null ? '<p>По выбранным фильтрам уроков нет.</p>' : '<p>Сохранённых личных уроков пока нет.</p>'}
    ${hasMore ? action('more', 'Ещё уроки', busy) : ''}
    ${error ? action('reload', 'Обновить список', busy) : ''}`;
  }

  function render(focus) {
    if (!current()) return;
    root.setAttribute('aria-busy', String(busy));
    root.innerHTML = `<p class="form-error" id="personal-lesson-error" role="alert" tabindex="-1">${escape(error)}</p>
      <p class="card-notice" id="personal-offline-notice" role="status">${escape(offlineNotice)}</p>
      ${busy ? '<p role="status">Работаем с личными уроками…</p>' : ''}
      ${!profileId ? '<p>Личные уроки доступны в локальном профиле.</p>' : invalid ? '<p>Ссылка на урок недействительна.</p>'
        : id ? draft ? editor() : readLesson() : list()}
      ${id && history.length ? `<section aria-label="Редакции">
        <h2>Редакции</h2><ul>${history.map(entry => `<li>
          <a class="text-link" href="${lessonLink(id, entry.revision)}"${revision === entry.revision ? ' aria-current="page"' : ''}
          >Редакция ${entry.revision}${entry.title ? ' · ' + escape(entry.title) : ''}</a>${organisation(entry, escape)}
        </li>`).join('')}</ul>
        ${hasMore ? action('older', 'Ещё редакции', busy) : ''}
      </section>` : ''}`;
    if (focus) {
      const targets = Array.isArray(focus) ? focus : [focus];
      targets.map(selector => root.querySelector(selector)).find(Boolean)?.focus();
    }
  }

  function remember() {
    lessonDraft(profileId, id, draft);
  }

  function preserveConflict(message) {
    conflict = true;
    reviewed = undefined;
    delete draft.pending;
    remember();
    error = message + ' Ваш черновик сохранён.';
  }

  async function load(append = false, focus) {
    if (!profileId || busy || invalid) return;
    busy = true;
    reviewed = undefined;
    if (!conflict) error = '';
    render();
    try {
      const params = new URLSearchParams({ offset: append ? (id ? history : lessons).length : 0, limit: pageSize });
      if (id) {
        params.set('id', id);
        if (revision) params.set('revision', revision);
        if (draft) params.set('forEdit', '1');
      } else {
        params.set('facets', '1');
        if (includeArchived) params.set('includeArchived', '1');
        if (folderFilter !== null) params.set('folder', folderFilter);
        if (tagFilter !== null) params.set('tag', tagFilter);
      }
      const data = checkedLessonSession(await request(endpoint + '?' + params, { signal }), profileId);
      if (!current()) return;
      if (draft && data.lesson !== null && (data.lesson?.id !== id ||
          !Number.isSafeInteger(data.lesson.revision) || data.lesson.revision < 1 || !Array.isArray(data.lesson.references))) {
        throw Object.assign(new Error('Не удалось проверить сохранённую редакцию урока.'), { status: 502 });
      }
      attemptContext = data.attemptContext;
      hasMore = data.hasMore;
      if (id) {
        lesson = data.lesson;
        history = append ? [...history, ...data.history] : data.history;
        if (draft) {
          const staleContext = draft.attemptContext !== attemptContext ||
            draft.pending && draft.pending.attemptContext !== attemptContext;
          if (!conflict && staleContext) preserveConflict('Профиль обновился.');
          if (!conflict && !draft.pending && draft.revision !== (lesson?.revision ?? 0)) {
            preserveConflict('Сохранённая редакция урока изменилась.');
          }
          if (conflict) reviewed = { attemptContext, lesson };
        }
      } else {
        lessons = append ? [...lessons, ...data.lessons] : data.lessons;
        folders = data.folders ?? [];
        tags = data.tags ?? [];
      }
    } catch (reason) {
      if (!current()) return;
      error = failedMessage(reason, 'Не удалось загрузить личные уроки.') +
        (conflict ? ' Ваш черновик сохранён.' : '');
    } finally {
      busy = false;
      render(error ? '#personal-lesson-error' : append ? '[data-personal-action="older"], [data-personal-action="more"]' : focus);
    }
  }

  async function save() {
    if (!draft || busy || conflict || !attemptContext) return;
    draft.pending ??= {
      profileId, id, attemptContext: draft.attemptContext, revision: draft.revision, requestId: crypto.randomUUID(),
      title: draft.title.trim(), text: draft.text, references: draft.references.map(referencePayload), archived: draft.archived,
      folder: (draft.folder ?? '').trim(), tags: draftTags(draft),
    };
    remember();
    busy = true;
    error = '';
    render();
    let update = false;
    try {
      const data = checkedProfile(await request(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft.pending), signal,
      }), profileId);
      if (!current()) return;
      lesson = data.lesson;
      draft = null;
      remember();
      update = true;
    } catch (reason) {
      if (!current()) return;
      if (reason.status === 409) {
        preserveConflict(reason.message);
        update = true;
      } else {
        if (reason.status && reason.status < 500) {
          delete draft.pending;
          remember();
        }
        error = failedMessage(reason, 'Подтверждение потеряно. Можно повторить отправку.');
      }
    } finally {
      busy = false;
      render(error ? '#personal-lesson-error' : 'h2');
    }
    if (update && current()) void load();
  }

  async function manifestFor(selectedRevision) {
    const params = new URLSearchParams({ id, revision: selectedRevision, export: '1' });
    const { document: manifest } = checkedProfile(await request(endpoint + '?' + params, { signal }), profileId);
    if (manifest?.formatVersion !== 1 || manifest.kind !== 'personal-lesson' ||
        manifest.lesson?.id !== id || manifest.lesson.revision !== selectedRevision) {
      throw new Error('Выгрузка не соответствует выбранной редакции.');
    }
    return manifest;
  }

  async function exportLesson() {
    if (!lesson || busy) return;
    const selectedRevision = lesson.revision;
    try {
      const manifest = await manifestFor(selectedRevision);
      if (!current()) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(manifest, null, 2) + '\n'], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `personal-lesson-${id}-${selectedRevision}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      if (!current()) return;
      error = failedMessage(reason, 'Не удалось скачать личный урок.');
      render('#personal-lesson-error');
    }
  }

  async function saveLessonOffline(control) {
    if (!lesson || busy || savingOffline) return;
    if (!navigator.serviceWorker?.controller) {
      offlineNotice = '';
      error = 'Офлайн-загрузка приложения пока недоступна.';
      render('#personal-lesson-error');
      return;
    }
    const selectedRevision = lesson.revision;
    const restoreFocus = document.activeElement === control;
    savingOffline = true;
    offlineNotice = 'Сохраняем редакцию…';
    error = '';
    render();
    try {
      const manifest = await manifestFor(selectedRevision);
      if (!current()) return;
      const previous = await loadOfflinePersonalLesson(profileId, id);
      if (!current()) return;
      if (previous && previous.lesson.revision !== selectedRevision &&
          !window.confirm(`Для офлайна сохранена редакция ${previous.lesson.revision}. Заменить её на редакцию ${selectedRevision}? На сервере останутся обе редакции.`)) {
        offlineNotice = 'Замена отменена.';
        return;
      }
      const saved = await saveOfflinePersonalLesson(profileId, { ...manifest, savedAt: new Date().toISOString() }, previous);
      if (current()) offlineNotice = saved ? `Редакция ${selectedRevision} сохранена для офлайна.`
        : 'Копия или профиль могли измениться в другой вкладке. Проверьте сохранённую редакцию и повторите.';
    } catch (reason) {
      if (current()) {
        offlineNotice = '';
        error = failedMessage(reason, 'Не удалось сохранить урок для офлайна.');
      }
    } finally {
      savingOffline = false;
      const restore = restoreFocus && document.activeElement === document.body;
      render(error ? '#personal-lesson-error' : restore ? '[data-personal-action="save-offline"]' : undefined);
    }
  }

  async function copyDraft() {
    busy = true;
    render();
    try {
      const data = checkedLessonSession(await request(endpoint + '?limit=1', { signal }), profileId);
      if (!current()) return;
      const next = Object.assign(newDraft(data.attemptContext), {
        title: draft.title, text: draft.text, folder: draft.folder, tags: draft.tags, tagsInput: draft.tagsInput,
        references: [...draft.references],
      });
      lessonDraft(profileId, next.id, next);
      location.hash = lessonLink(next.id);
    } catch (reason) {
      if (current()) error = failedMessage(reason, 'Не удалось открыть новый урок. Черновик сохранён.');
    } finally {
      busy = false;
      render('#personal-lesson-error');
    }
  }

  function continueDraft() {
    if (!conflict || !reviewed || !reviewed.lesson && draft.revision !== 0) return;
    const { lesson: saved, attemptContext } = reviewed;
    if (saved) {
      draft.archived = saved.archived;
      const references = new Map(saved.references.map(ref => [referenceKey(ref), ref]));
      draft.references = draft.references.map(ref => references.get(referenceKey(ref)) ?? ref);
    }
    draft.revision = saved?.revision ?? 0;
    draft.attemptContext = attemptContext;
    remember();
    reviewed = undefined;
    conflict = false;
    error = '';
    render('#personal-lesson-title');
  }

  root.addEventListener('input', event => {
    if (!draft || !['title', 'text', 'folder', 'tagsInput'].includes(event.target.name)) return;
    draft[event.target.name] = event.target.value;
    if (event.target.name === 'tagsInput') event.target.setCustomValidity(tagsError(draft));
    remember();
  }, { signal });
  root.addEventListener('change', event => {
    const input = event.target;
    if (input.matches('[data-personal-archived]')) {
      includeArchived = input.checked;
      void load(false, '[data-personal-archived]');
    } else if (input.id === 'personal-folder-filter') {
      folderFilter = input.value === 'all' ? null : input.value.slice('folder:'.length);
      void load(false, ['#personal-folder-filter', '[data-personal-archived]']);
    } else if (input.id === 'personal-tag-filter') {
      tagFilter = input.value === 'all' ? null : input.value.slice('tag:'.length);
      void load(false, ['#personal-tag-filter', '[data-personal-archived]']);
    }
  }, { signal });
  root.addEventListener('submit', event => {
    if (!event.target.matches('[data-personal-editor]')) return;
    event.preventDefault();
    const tagsInput = event.target.elements.tagsInput;
    tagsInput.setCustomValidity(tagsError(draft));
    if (!tagsInput.reportValidity()) return;
    if (draft.title.trim()) void save();
  }, { signal });
  root.addEventListener('click', event => {
    const control = event.target.closest('[data-personal-action]');
    if (!control || busy) return;
    const { personalAction: name } = control.dataset;
    if (name === 'reload' || name === 'more' || name === 'older') void load(name !== 'reload');
    else if (name === 'clear-filters') {
      folderFilter = null;
      tagFilter = null;
      void load(false, ['#personal-folder-filter', '#personal-tag-filter', '[data-personal-archived]']);
    } else if (name === 'new' && attemptContext) {
      const next = newDraft(attemptContext);
      lessonDraft(profileId, next.id, next);
      location.hash = lessonLink(next.id);
    } else if (name === 'copy') void copyDraft();
    else if (name === 'continue') continueDraft();
    else if (name === 'edit' || name === 'archive') {
      draft = draftFrom(lesson, attemptContext);
      remember();
      if (name === 'archive') {
        draft.archived = !draft.archived;
        void save();
      } else render('#personal-lesson-title');
    } else if (name === 'discard') {
      draft = null;
      conflict = false;
      reviewed = undefined;
      error = '';
      remember();
      if (!lesson) location.hash = routePath;
      else render('[data-personal-action="edit"]');
    } else if (name === 'retry') void save();
    else if (name === 'export') void exportLesson();
    else if (name === 'save-offline') void saveLessonOffline(control);
    else if (draft && ['up', 'down', 'remove'].includes(name)) {
      const index = Number(control.closest('[data-personal-reference]').dataset.personalReference);
      const [reference] = draft.references.splice(index, 1);
      const target = index + (name === 'up' ? -1 : 1);
      if (name !== 'remove') draft.references.splice(target, 0, reference);
      remember();
      const next = name === 'remove' ? Math.min(index, draft.references.length - 1) : target;
      const row = `[data-personal-reference="${next}"]`;
      render(next < 0 ? '#personal-lesson-title' : `${row} [data-personal-action="${name}"]:enabled, ${row} [data-personal-action="remove"]`);
    }
  }, { signal });
  render(draft ? '#personal-lesson-title' : undefined);
  void load();
  return () => lifecycle.abort();
}

export function mountOfflinePersonalLessons(root, { id, invalid, authorize, escape, positionLabel }) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const current = () => !signal.aborted && root.isConnected;
  let profileId;
  let copies = [];
  let copy = null;
  let busy = false;
  let error = '';
  let notice = '';

  function readCopy() {
    const { lesson, savedAt } = copy;
    return `<h2 tabindex="-1">${escape(lesson.title)}</h2>
      <p class="meta">${lessonRevision(lesson)} · Сохранено ${offlineLessonDate(savedAt, escape)}</p>
      ${organisation(lesson, escape)}
      ${lesson.text ? `<p class="annotation-text library-fragment-text">${escape(lesson.text)}</p>` : ''}
      ${lesson.references.length ? `<ol class="library-fragments" aria-label="Координаты материалов">
        ${lesson.references.map(reference => {
          const label = kindLabels[reference.kind] ?? 'Материал';
          const position = positionLabel(reference.position);
          const revision = reference.kind === 'adaptation' ? `редакция ${reference.adaptationRevision}` : '';
          return `<li class="memory-card"><p class="library-fragment-text"
            >${escape([label, position, revision].filter(Boolean).join(' · '))}</p></li>`;
        }).join('')}
      </ol>
      <p class="meta">Чтобы проверить доступ к материалам, откройте библиотеку после подключения.</p>` : ''}
      <div class="actions">
        <button class="button outline" type="button" data-personal-offline-action="remove"${busy ? ' disabled' : ''}>Удалить копию</button>
      </div>`;
  }

  function listCopies() {
    return copies.length ? `<ul class="library-sources" aria-label="Сохранённые уроки">
      ${copies.map(({ lesson, savedAt }) => `<li class="memory-card">
        <h2><a class="text-link" href="${offlineLessonLink(lesson.id)}">${escape(lesson.title)}</a></h2>
        <p class="meta">${lessonRevision(lesson)} · Сохранено ${offlineLessonDate(savedAt, escape)}</p>
        ${organisation(lesson, escape)}
      </li>`).join('')}
    </ul>` : '<p>Сохранённых уроков пока нет.</p>';
  }

  function render(focus) {
    if (!current()) return;
    root.setAttribute('aria-busy', String(busy));
    root.innerHTML = `<p class="form-error" id="offline-personal-error" role="alert" tabindex="-1">${escape(error)}</p>
      ${notice ? `<p class="card-notice" id="offline-personal-notice" role="status" tabindex="-1">${escape(notice)}</p>` : ''}
      ${invalid ? '<p>Ссылка на сохранённый урок недействительна.</p>'
        : copy ? readCopy()
          : busy ? '<p role="status">Загружаем сохранённые уроки…</p>'
            : error || notice && id ? ''
              : id ? '<p>Эта копия урока не сохранена в браузере.</p>' : listCopies()}`;
    if (focus) root.querySelector(focus)?.focus();
  }

  async function load() {
    if (invalid) {
      render();
      return;
    }
    busy = true;
    error = '';
    render();
    try {
      const verified = await authorize();
      if (!current()) return;
      if (typeof verified !== 'string' || !verified) {
        error = 'Войдите в локальный профиль, чтобы открыть сохранённые уроки.';
        return;
      }
      const items = id ? await loadOfflinePersonalLesson(verified, id) : await listOfflinePersonalLessons(verified);
      if (!current()) return;
      profileId = verified;
      if (id) copy = items;
      else copies = items;
    } catch (reason) {
      if (current()) error = reason.message || 'Не удалось прочитать сохранённые уроки.';
    } finally {
      busy = false;
      render(error ? '#offline-personal-error' : undefined);
    }
  }

  async function remove() {
    if (!copy || busy) return;
    const { savedAt, lesson: { revision } } = copy;
    busy = true;
    error = '';
    notice = '';
    render();
    try {
      const verified = await authorize();
      if (!current()) return;
      if (!verified || verified !== profileId) {
        copy = null;
        error = 'Локальный профиль изменился. Откройте сохранённые уроки заново.';
        return;
      }
      const removed = await removeOfflinePersonalLesson(verified, id, savedAt, revision);
      if (!current()) return;
      copy = null;
      if (removed) notice = 'Копия удалена из браузера.';
      else {
        const latest = await loadOfflinePersonalLesson(verified, id);
        if (!current()) return;
        copy = latest;
        notice = 'Копия изменилась в другой вкладке. Попробуйте ещё раз.';
      }
    } catch (reason) {
      if (current()) {
        copy = null;
        error = reason.message || 'Не удалось удалить копию из браузера.';
      }
    } finally {
      busy = false;
      render(error ? '#offline-personal-error' : '#offline-personal-notice');
    }
  }

  root.addEventListener('click', event => {
    if (event.target.closest('[data-personal-offline-action="remove"]')) void remove();
  }, { signal });
  void load();
  return () => lifecycle.abort();
}

export function openPersonalLessonPicker(trigger, reference, { profileId, request, escape, returnHref }) {
  if (!profileId) return () => {};
  const controller = new AbortController();
  const { signal } = controller;
  const dialog = document.createElement('dialog');
  dialog.className = 'glossary-dialog';
  dialog.setAttribute('aria-labelledby', 'personal-picker-title');
  dialog.innerHTML = `<header class="glossary-header"><h2 id="personal-picker-title">В личный урок</h2>
      <button type="button" class="button outline" data-personal-picker="close">Закрыть</button></header>
    <form class="managed-card-form"><label for="personal-picker-select">Урок</label>
      <select id="personal-picker-select" name="lesson" autofocus><option value="">Новый урок</option></select>
      <div class="actions"><button type="submit" class="button primary">Открыть редактор</button>
        <button type="button" class="button outline" data-personal-picker="more" hidden>Ещё уроки</button></div>
    </form><p class="form-error" role="alert"></p>`;
  const select = dialog.querySelector('select');
  const local = visibleDrafts(profileId);
  const localIds = new Set(local.map(item => item.id));
  for (const item of local) select.add(new Option(draftLabel(item), item.id));
  const more = dialog.querySelector('[data-personal-picker="more"]');
  const submit = dialog.querySelector('[type="submit"]');
  const errorOutput = dialog.querySelector('[role="alert"]');
  let offset = 0;
  let loading = false;
  let selecting = false;

  function close(restoreFocus = false) {
    if (signal.aborted) return;
    controller.abort();
    dialog.close();
    dialog.remove();
    if (restoreFocus && trigger.isConnected) trigger.focus();
  }

  async function load() {
    if (loading) return;
    loading = true;
    more.disabled = true;
    try {
      const data = checkedProfile(await request(endpoint + '?' + new URLSearchParams({ offset, limit: pageSize }), { signal }), profileId);
      if (signal.aborted) return;
      select.insertAdjacentHTML('beforeend', data.lessons.filter(item => !localIds.has(item.id)).map(item =>
        `<option value="${escape(item.id)}">${escape(item.title)} · ${escape(item.folder || 'Без папки')}</option>`).join(''));
      offset += data.lessons.length;
      more.hidden = !data.hasMore;
    } catch (reason) {
      if (!signal.aborted) {
        errorOutput.textContent = failedMessage(reason, 'Не удалось загрузить список уроков.');
        more.hidden = false;
      }
    } finally {
      loading = false;
      more.disabled = false;
    }
  }

  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close(true);
  }, { signal });
  dialog.addEventListener('click', event => {
    const name = event.target.closest('[data-personal-picker]')?.dataset.personalPicker;
    if (name === 'close') close(true);
    if (name === 'more') void load();
  }, { signal });
  dialog.addEventListener('submit', async event => {
    event.preventDefault();
    if (selecting) return;
    selecting = true;
    submit.disabled = true;
    errorOutput.textContent = '';
    try {
      const lessonId = select.value;
      let next = lessonId ? lessonDraft(profileId, lessonId) : null;
      if (!lessonId) {
        const data = checkedLessonSession(await request(endpoint + '?limit=1', { signal }), profileId);
        if (signal.aborted) return;
        next = newDraft(data.attemptContext);
      }
      if (!next) {
        const { lesson, attemptContext } = checkedLessonSession(await request(endpoint + '?' + new URLSearchParams({ id: lessonId }), { signal }), profileId);
        if (signal.aborted) return;
        if (lesson.archived) {
          errorOutput.textContent = 'Урок в архиве. Выберите другой урок.';
          return;
        }
        next = draftFrom(lesson, attemptContext);
      }
      if (next.pending) {
        errorOutput.textContent = 'Сначала подтвердите ожидающую отправку в этом уроке.';
        return;
      }
      if (!next.references.some(existing => referenceKey(existing) === referenceKey(reference))) {
        if (next.references.length >= referenceLimit) {
          errorOutput.textContent = 'В уроке уже 20 материалов. Выберите другой урок.';
          return;
        }
        next.references.push(reference);
      }
      lessonDraft(profileId, next.id, next);
      close();
      if (returnHref) history.replaceState(history.state, "", returnHref);
      location.hash = lessonLink(next.id);
    } catch (reason) {
      if (!signal.aborted) errorOutput.textContent = failedMessage(reason, 'Не удалось открыть выбранный урок.');
    } finally {
      selecting = false;
      submit.disabled = false;
    }
  }, { signal });
  trigger.closest('main').append(dialog);
  dialog.showModal();
  void load();
  return close;
}
