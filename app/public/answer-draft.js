const maxLength = 240;
const writer = globalThis.crypto?.randomUUID?.();
const delay = 350;

function storageGet(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function storageSet(key, value) {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}

const practiceIdentity = ({ profileId, lessonId }) => ['nihongo-answer-draft', profileId, 'practice', lessonId];
const copyableText = value => typeof value === 'string' && value.trim() && value.length <= maxLength ? value : '';
const pendingLocalText = item => (item?.dirty === true && copyableText(item.text)) ||
  (item?.archivedLocal === true && copyableText(item.archived)) || '';

export function previousPracticeDraft(binding) {
  const prefix = JSON.stringify(practiceIdentity(binding)).slice(0, -1) + ',';
  let latest;
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      let scope;
      try { scope = JSON.parse(key); } catch { continue; }
      if (scope.length !== 7 && scope.length !== 8) continue;
      const [, , , , exerciseId, version, attemptContext, questionRound] = scope;
      if (typeof exerciseId !== 'string' || exerciseId === binding.exerciseId ||
          typeof version !== 'string' || typeof attemptContext !== 'string' ||
          (scope.length === 8 && (!Number.isSafeInteger(questionRound) || questionRound < 1))) continue;
      const item = storageGet(key);
      if (item?.version !== version || item.attemptContext !== attemptContext || item.questionRound !== questionRound) continue;
      const text = pendingLocalText(item);
      if (!text) continue;
      const editedAt = Number.isSafeInteger(item.editedAt) ? item.editedAt : 0;
      const round = Number.isSafeInteger(questionRound) ? questionRound : 0;
      if (!latest || editedAt > latest.editedAt || (editedAt === latest.editedAt && round > latest.round)) {
        latest = { text, editedAt, round };
      }
    }
  } catch { /* Local storage may be unavailable. */ }
  return latest?.text ?? '';
}

export function createAnswerDraft(binding, request, legacyText = '', { onStale, localStore, copyOnlyRemote = '' } = {}) {
  const { profileId, version, mode, exerciseId } = binding;
  const { attemptContext, questionRound, ...query } = binding;
  const practice = mode === 'practice';
  const preparation = mode === 'preparation';
  const scoped = practice || preparation;
  const draftScope = practice && Number.isSafeInteger(questionRound) ? { questionRound } : {};
  const identity = practice ? [...practiceIdentity(binding), exerciseId] : ['nihongo-answer-draft', profileId, mode, exerciseId];
  // The unversioned practice key points to a copy-only fallback. Active writes use the full scope.
  const latestKey = JSON.stringify(identity);
  const practiceKey = (version, attemptContext, round) => JSON.stringify([...identity, version, attemptContext,
    ...(Number.isSafeInteger(round) ? [round] : [])]);
  const sameScope = value => value?.version === version && value.attemptContext === attemptContext &&
    (!practice || value.questionRound === questionRound);
  const key = practice ? practiceKey(version, attemptContext, questionRound) : latestKey;
  const readCurrent = () => localStore ? localStore.read() : storageGet(key);
  const writeCurrent = (item, edit) => localStore ? localStore.write(item, edit) : storageSet(key, item);
  const cached = readCurrent();
  const previous = practice && !cached ? storageGet(latestKey) : undefined;
  const previousDraft = previous && typeof previous.version === 'string' && typeof previous.attemptContext === 'string'
    ? storageGet(practiceKey(previous.version, previous.attemptContext, previous.questionRound)) : undefined;
  const sameBinding = cached?.version === version && typeof cached.text === 'string';
  const endpoint = 'answer-draft?' + new URLSearchParams(scoped ? { ...query, attemptContext, ...draftScope } : query);
  const cacheBinding = scoped ? { version, attemptContext, ...draftScope } : { version };
  let text = sameBinding ? cached.text : legacyText;
  let revision = sameBinding ? cached.revision : null;
  let generation = sameBinding ? cached.generation : null;
  let dirty = sameBinding ? cached.dirty : Boolean(text || copyOnlyRemote);
  const copy = cached ?? previousDraft;
  let archived = sameBinding ? cached.archived : copy?.text || copy?.archived;
  let archivedLocal = sameBinding ? cached.archivedLocal === true : Boolean(copy?.text ? copy.dirty : copy?.archivedLocal);
  let editedAt = copy?.editedAt;
  const localWriter = scoped ? globalThis.crypto?.randomUUID?.() : undefined;
  let cacheWriter = cached?.cacheWriter;
  let lastStored = JSON.stringify(cached);
  let local = Boolean(cached);
  let remote;
  let available = true;
  let conflict = false;
  let answeredElsewhere = false;
  let disconnected = false;
  let stale = false;
  let reportedStale = false;
  let reportedReopen = false;
  let retireAfterComposition;
  let saving = false;
  let refreshAfterSave = false;
  let loading = false;
  let composing = false;
  let closed = false;
  let suspended = false;
  let draftUnsupported = false;
  let accepted = false;
  let timer;
  let elements;
  let fieldEvents;
  const events = new AbortController();
  const remoteIsCopyOnly = () => Boolean(copyOnlyRemote && remote?.text === copyOnlyRemote);

  function cache(edit = false) {
    if (scoped) {
      const stored = readCurrent();
      if (JSON.stringify(stored) !== lastStored) {
        // Passive work in this window must not replace another window's newer input.
        if (!edit) return;
        const otherText = pendingLocalText(stored);
        const otherLocal = otherText !== text ? otherText : stored?.archivedLocal && copyableText(stored.archived);
        if (otherLocal && otherLocal !== text) {
          archived = otherLocal;
          archivedLocal = true;
        }
      }
    }
    const localDetails = scoped ? { cacheWriter, editedAt, ...(archivedLocal && { archivedLocal }) } : {};
    const item = text || archived || dirty ? { ...cacheBinding, text, revision, generation, dirty, archived, ...localDetails } : null;
    local = writeCurrent(item, edit);
    if (local) lastStored = JSON.stringify(item);
    if (practice && local && item) {
      const latest = storageGet(latestKey);
      if (latest?.version === version && latest.attemptContext === attemptContext && latest.questionRound > questionRound) return;
      storageSet(latestKey, cacheBinding);
    }
  }

  function render() {
    if (!elements?.field.isConnected || accepted) return;
    const { status, details, previous, keep, use, reload } = elements;
    const message = stale ? 'Профиль обновился. Скопируйте ответ и обновите страницу.' :
      scoped && available === false ? 'Задание изменилось. Откройте текущий шаг.' :
      answeredElsewhere ? 'Ответ уже принят в другом окне. Откройте текущий шаг.' :
      conflict ? 'Черновик изменился в другом окне или задании.' : saving ? 'Сохраняем черновик…' :
      text ? dirty || disconnected ? local ? 'Черновик сохранён в этом браузере.' : 'Черновик находится в этом окне.'
        : 'Черновик сохранён в общем профиле.' : '';
    if (status.textContent !== message) status.textContent = message;
    const otherText = answeredElsewhere ? archived : conflict ? remote?.text || archived || text : archived;
    previous.value = otherText ?? '';
    details.hidden = !otherText && !conflict && !answeredElsewhere;
    previous.hidden = !otherText;
    elements.copy.hidden = !otherText;
    keep.hidden = !conflict || !available || answeredElsewhere;
    use.hidden = !conflict || answeredElsewhere || remoteIsCopyOnly();
    reload.hidden = !answeredElsewhere;
    if (answeredElsewhere) elements.field.readOnly = true;
    if (conflict || answeredElsewhere) details.open = true;
  }

  function apply(value) {
    text = value || '';
    if (elements?.field.isConnected && !composing && elements.field.value !== text) elements.field.value = text;
  }

  function retireQuestion(reopen = false, code) {
    if (scoped && composing) {
      retireAfterComposition = { reopen, code };
      return;
    }
    retireAfterComposition = undefined;
    clearTimeout(timer);
    answeredElsewhere = true;
    const keepLocalPair = scoped && dirty && copyableText(text) && archivedLocal && archived !== text;
    if ((dirty || scoped && !archivedLocal) && (scoped ? copyableText(text) : text)) {
      archived = text;
      archivedLocal = scoped && dirty;
    }
    apply('');
    dirty = false;
    if (!keepLocalPair) cache();
    if (!closed && (reopen ? !reportedReopen : !reportedStale)) {
      reportedStale = true;
      reportedReopen ||= reopen;
      onStale?.({ reopen, ...(code && { code }) });
    }
  }

  function schedule() {
    clearTimeout(timer);
    if (!suspended && !conflict && !answeredElsewhere && dirty && revision !== null && writer) {
      if (closed) void save();
      else timer = setTimeout(save, delay);
    }
  }

  async function refresh() {
    if (!writer || accepted || closed || suspended || loading || composing) return;
    if (saving) {
      refreshAfterSave = scoped;
      return;
    }
    loading = true;
    try {
      const { draft, available: writable } = await request(endpoint, { signal: AbortSignal.timeout(6000) });
      if (accepted || suspended || composing || (closed && (!scoped || !dirty || readCurrent()?.text !== text))) return;
      if (!Number.isSafeInteger(draft?.revision) || !Number.isSafeInteger(draft.generation) ||
          !(draft.text === null || typeof draft.text === 'string')) return;
      const receivedAfterAnswer = (remote || scoped) && generation !== null && draft.generation > generation;
      if (remote && draft.revision < remote.revision && !(scoped && writable === false)) return;
      remote = draft;
      available = writable;
      draftUnsupported = false;
      disconnected = false;
      archived ||= draft.previousText;
      const reopen = practice && writable === true && (receivedAfterAnswer || answeredElsewhere);
      if (receivedAfterAnswer || reopen || (scoped && writable === false)) {
        if (reopen) {
          revision = draft.revision;
          generation = draft.generation;
        }
        retireQuestion(reopen);
        return;
      }
      if (!dirty || text === (draft.text ?? '') && (generation === draft.generation || generation === null)) {
        if (scoped && text && text !== draft.text && !archivedLocal) archived = text;
        apply(draft.text);
        revision = draft.revision;
        generation = draft.generation;
        dirty = false;
        conflict = false;
      } else if (available && (revision === draft.revision || (revision === null && draft.revision === 0))) {
        revision = draft.revision;
        generation = draft.generation;
        conflict = false;
      } else {
        conflict = true;
      }
      cache();
      schedule();
    } catch (error) {
      if (preparation && [404, 501].includes(error.status)) draftUnsupported = true;
      if (scoped && !closed && !suspended && ['stale_session', 'profile_changed'].includes(error.code)) {
        stale = true;
        retireQuestion(false, error.code);
      }
      disconnected = true;
    } finally {
      loading = false;
      render();
    }
  }

  async function save() {
    clearTimeout(timer);
    if (stale || suspended || (scoped && composing) || !dirty || saving || conflict || answeredElsewhere || accepted || revision === null) return;
    saving = true;
    const sent = text;
    render();
    let reread = false;
    try {
      const { draft } = await request('answer-draft', {
        method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...query, ...draftScope, attemptContext, revision, text: sent || null, writer }),
        ...(scoped ? { signal: AbortSignal.timeout(6000) } : {}),
      });
      if (accepted || suspended || answeredElsewhere) return;
      if (remote && draft.revision < remote.revision) {
        reread = true;
        return;
      }
      revision = draft.revision;
      generation = draft.generation;
      remote = draft;
      dirty = text !== sent;
      disconnected = false;
      const current = readCurrent();
      if (!closed || (current?.text === text && (!scoped || sameScope(current)))) cache();
    } catch (error) {
      stale = error.code === 'stale_session';
      if (scoped && !closed && !suspended && (stale || error.code === 'profile_changed' || error.code === 'stale_question')) {
        stale ||= error.code === 'profile_changed';
        available = false;
        retireQuestion(false, error.code);
      }
      reread = !stale && error.status === 409;
      disconnected = true;
    } finally {
      saving = false;
      const readAgain = reread || refreshAfterSave;
      refreshAfterSave = false;
      if (readAgain && !answeredElsewhere && !closed) void refresh();
      else if (!disconnected) schedule();
      render();
    }
  }

  function changed(field) {
    text = field.value.slice(0, maxLength);
    dirty = true;
    if (scoped) {
      editedAt = Date.now();
      cacheWriter = localWriter;
    }
    cache(true);
    schedule();
    if (revision === null) void refresh();
    render();
  }

  function attach(field, panel) {
    composing = false;
    if (elements?.field === field) return;
    fieldEvents?.abort();
    fieldEvents = new AbortController();
    panel.innerHTML = `<p class="meta" role="status" data-draft-status></p>
      <details class="feedback-source" hidden data-draft-conflict>
        <summary>Другой вариант черновика</summary>
        <textarea rows="2" lang="ja" readonly aria-label="Другой вариант черновика"></textarea>
        <div class="actions">
          <button type="button" class="button outline" data-draft-copy>Скопировать другой вариант</button>
          <button type="button" class="button outline" data-draft-keep>Сохранить текст из поля ответа</button>
          <button type="button" class="button outline" data-draft-use>Вернуть текст из общего профиля</button>
          <button type="button" class="button outline" data-draft-reload>Открыть текущий шаг</button>
        </div>
      </details>`;
    const options = { signal: fieldEvents.signal };
    elements = { field, status: panel.querySelector('[data-draft-status]'), details: panel.querySelector('details'),
      previous: panel.querySelector('textarea'), copy: panel.querySelector('[data-draft-copy]'),
      keep: panel.querySelector('[data-draft-keep]'), use: panel.querySelector('[data-draft-use]'),
      reload: panel.querySelector('[data-draft-reload]') };
    field.value = text;
    field.addEventListener('compositionstart', () => { composing = true; }, options);
    field.addEventListener('compositionend', () => {
      composing = false;
      changed(field);
      if (retireAfterComposition) retireQuestion(retireAfterComposition.reopen, retireAfterComposition.code);
    }, options);
    field.addEventListener('input', event => {
      if (!composing && !event.isComposing && !suspended && (!scoped || !answeredElsewhere)) changed(field);
    }, options);
    elements.copy.addEventListener('click', () => {
      const { previous, status } = elements;
      previous.focus();
      previous.select();
      void navigator.clipboard?.writeText(previous.value).then(() => { status.textContent = 'Текст скопирован.'; }).catch(() => {});
    }, options);
    elements.keep.addEventListener('click', () => {
      if (!conflict || !remote || !available) return;
      if (remote.text && !archivedLocal) {
        archived = remote.text;
        archivedLocal = false;
      }
      revision = remote.revision;
      generation = remote.generation;
      conflict = false;
      cache(preparation);
      schedule();
      render();
    }, options);
    elements.use.addEventListener('click', () => {
      if (!conflict || !remote || remoteIsCopyOnly()) return;
      if (scoped ? copyableText(text) : text) {
        archived = text;
        archivedLocal = scoped && dirty;
      }
      apply(remote.text);
      revision = remote.revision;
      generation = remote.generation;
      conflict = false;
      dirty = false;
      cache(preparation);
      render();
    }, options);
    elements.reload.addEventListener('click', () => location.reload(), options);
    render();
  }

  if (!scoped) window.addEventListener('focus', refresh, { signal: events.signal });
  window.addEventListener('online', refresh, { signal: events.signal });
  window.addEventListener('pagehide', () => void save(), { signal: events.signal });
  void refresh();

  return {
    attach,
    blocksSubmit: () => composing || answeredElsewhere || preparation && conflict,
    isComposing: () => composing,
    unavailable: () => answeredElsewhere,
    textForCopy: () => text || archived,
    localArchive: () => archivedLocal ? archived : '',
    receipt: () => writer && (!preparation || !draftUnsupported && Number.isSafeInteger(generation))
      ? { profileId, revision, generation, writer, ...draftScope } : undefined,
    refresh,
    pause() {
      suspended = true;
      clearTimeout(timer);
    },
    resume() {
      suspended = false;
      void refresh();
    },
    accepted(answer) {
      accepted = true;
      clearTimeout(timer);
      const current = readCurrent();
      if (current?.version !== version || (scoped && (!sameScope(current) ||
          current.cacheWriter !== cacheWriter || current.editedAt !== editedAt))) return;
      const clearText = current.text === answer;
      const remainingArchive = scoped && current.archived === answer ? undefined : current.archived;
      if (!clearText && remainingArchive === current.archived) return;
      const remaining = clearText
        ? { ...cacheBinding, text: '', revision: null, generation: null, dirty: false, archived: remainingArchive }
        : { ...current, archived: remainingArchive };
      if (scoped && remainingArchive) {
        remaining.cacheWriter = current.cacheWriter;
        remaining.editedAt = current.editedAt;
        if (current.archivedLocal) remaining.archivedLocal = true;
      }
      const keep = remaining.text || remaining.archived || remaining.dirty;
      writeCurrent(keep ? remaining : null);
      const latest = practice && storageGet(latestKey);
      if (practice && sameScope(latest) && !keep) storageSet(latestKey, null);
    },
    close({ flush = true } = {}) {
      closed = true;
      events.abort();
      fieldEvents?.abort();
      if (flush) void save();
      else {
        accepted = true;
        clearTimeout(timer);
      }
    },
  };
}
