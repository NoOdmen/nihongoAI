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

export function createAnswerDraft(binding, request, legacyText = '', { onStale } = {}) {
  const { profileId, version, mode, exerciseId } = binding;
  const { attemptContext, questionRound, ...query } = binding;
  const practice = mode === 'practice';
  const draftScope = practice && Number.isSafeInteger(questionRound) ? { questionRound } : {};
  const identity = ['nihongo-answer-draft', profileId, mode, ...(practice ? [binding.lessonId] : []), exerciseId];
  // The unversioned practice key points to a copy-only fallback. Active writes use the full scope.
  const latestKey = JSON.stringify(identity);
  const practiceKey = (version, attemptContext, round) => JSON.stringify([...identity, version, attemptContext,
    ...(Number.isSafeInteger(round) ? [round] : [])]);
  const samePracticeScope = value => value?.version === version && value.attemptContext === attemptContext &&
    value.questionRound === questionRound;
  const key = practice ? practiceKey(version, attemptContext, questionRound) : latestKey;
  const cached = storageGet(key);
  const previous = practice && !cached ? storageGet(latestKey) : undefined;
  const previousDraft = previous && typeof previous.version === 'string' && typeof previous.attemptContext === 'string'
    ? storageGet(practiceKey(previous.version, previous.attemptContext, previous.questionRound)) : undefined;
  const sameBinding = cached?.version === version && typeof cached.text === 'string';
  const endpoint = 'answer-draft?' + new URLSearchParams(practice ? { ...query, attemptContext, ...draftScope } : query);
  const cacheBinding = practice ? { version, attemptContext, questionRound } : { version };
  let text = sameBinding ? cached.text : legacyText;
  let revision = sameBinding ? cached.revision : null;
  let generation = sameBinding ? cached.generation : null;
  let dirty = sameBinding ? cached.dirty : Boolean(text);
  let archived = sameBinding ? cached.archived : cached?.text || cached?.archived || previousDraft?.text || previousDraft?.archived;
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
  let accepted = false;
  let timer;
  let elements;
  let fieldEvents;
  const events = new AbortController();

  function cache() {
    const item = text || archived || dirty ? { ...cacheBinding, text, revision, generation, dirty, archived } : null;
    local = storageSet(key, item);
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
      practice && available === false ? 'Задание изменилось. Откройте текущий шаг.' :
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
    use.hidden = !conflict || answeredElsewhere;
    reload.hidden = !answeredElsewhere;
    if (answeredElsewhere) elements.field.readOnly = true;
    if (conflict || answeredElsewhere) details.open = true;
  }

  function apply(value) {
    text = value || '';
    if (elements?.field.isConnected && !composing && elements.field.value !== text) elements.field.value = text;
  }

  function retireQuestion(reopen = false) {
    if (practice && composing) {
      retireAfterComposition = { reopen };
      return;
    }
    retireAfterComposition = undefined;
    clearTimeout(timer);
    answeredElsewhere = true;
    if (dirty || practice) archived = text || archived;
    apply('');
    dirty = false;
    cache();
    if (!closed && (reopen ? !reportedReopen : !reportedStale)) {
      reportedStale = true;
      reportedReopen ||= reopen;
      onStale?.({ reopen });
    }
  }

  function schedule() {
    clearTimeout(timer);
    if (!conflict && !answeredElsewhere && dirty && revision !== null && writer) {
      if (closed) void save();
      else timer = setTimeout(save, delay);
    }
  }

  async function refresh() {
    if (!writer || accepted || closed || loading || composing) return;
    if (saving) {
      refreshAfterSave = practice;
      return;
    }
    loading = true;
    try {
      const { draft, available: writable } = await request(endpoint, { signal: AbortSignal.timeout(6000) });
      if (accepted || composing || (closed && (!practice || !dirty || storageGet(key)?.text !== text))) return;
      if (!Number.isSafeInteger(draft?.revision) || !Number.isSafeInteger(draft.generation) ||
          !(draft.text === null || typeof draft.text === 'string')) return;
      const receivedAfterAnswer = (remote || practice) && generation !== null && draft.generation > generation;
      if (remote && draft.revision < remote.revision && !(practice && writable === false)) return;
      remote = draft;
      available = writable;
      disconnected = false;
      archived ||= draft.previousText;
      const reopen = practice && writable === true && (receivedAfterAnswer || answeredElsewhere);
      if (receivedAfterAnswer || reopen || (practice && writable === false)) {
        if (reopen) {
          revision = draft.revision;
          generation = draft.generation;
        }
        retireQuestion(reopen);
        return;
      }
      if (!dirty || text === (draft.text ?? '') && (generation === draft.generation || generation === null)) {
        if (practice && text && text !== draft.text) archived = text;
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
      if (practice && !closed && ['stale_session', 'profile_changed'].includes(error.code)) {
        stale = true;
        retireQuestion();
      }
      disconnected = true;
    } finally {
      loading = false;
      render();
    }
  }

  async function save() {
    clearTimeout(timer);
    if (stale || (practice && composing) || !dirty || saving || conflict || answeredElsewhere || accepted || revision === null) return;
    saving = true;
    const sent = text;
    render();
    let reread = false;
    try {
      const { draft } = await request('answer-draft', {
        method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...query, ...draftScope, attemptContext, revision, text: sent || null, writer }),
        ...(practice ? { signal: AbortSignal.timeout(6000) } : {}),
      });
      if (accepted || answeredElsewhere) return;
      if (remote && draft.revision < remote.revision) {
        reread = true;
        return;
      }
      revision = draft.revision;
      generation = draft.generation;
      remote = draft;
      dirty = text !== sent;
      disconnected = false;
      const current = storageGet(key);
      if (!closed || (current?.text === text && (!practice || samePracticeScope(current)))) cache();
    } catch (error) {
      stale = error.code === 'stale_session';
      if (practice && !closed && (stale || error.code === 'profile_changed' || error.code === 'stale_question')) {
        stale ||= error.code === 'profile_changed';
        available = false;
        retireQuestion();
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
    cache();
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
      if (retireAfterComposition) retireQuestion(retireAfterComposition.reopen);
    }, options);
    field.addEventListener('input', event => {
      if (!composing && !event.isComposing && (!practice || !answeredElsewhere)) changed(field);
    }, options);
    elements.copy.addEventListener('click', () => {
      const { previous, status } = elements;
      previous.focus();
      previous.select();
      void navigator.clipboard?.writeText(previous.value).then(() => { status.textContent = 'Текст скопирован.'; }).catch(() => {});
    }, options);
    elements.keep.addEventListener('click', () => {
      if (!conflict || !remote || !available) return;
      archived = remote.text || archived;
      revision = remote.revision;
      generation = remote.generation;
      conflict = false;
      cache();
      schedule();
      render();
    }, options);
    elements.use.addEventListener('click', () => {
      if (!conflict || !remote) return;
      archived = text || archived;
      apply(remote.text);
      revision = remote.revision;
      generation = remote.generation;
      conflict = false;
      dirty = false;
      cache();
      render();
    }, options);
    elements.reload.addEventListener('click', () => location.reload(), options);
    render();
  }

  if (!practice) window.addEventListener('focus', refresh, { signal: events.signal });
  window.addEventListener('online', refresh, { signal: events.signal });
  window.addEventListener('pagehide', () => void save(), { signal: events.signal });
  void refresh();

  return {
    attach,
    blocksSubmit: () => composing || answeredElsewhere,
    isComposing: () => composing,
    unavailable: () => answeredElsewhere,
    textForCopy: () => text || archived,
    receipt: () => writer ? { profileId, revision, generation, writer, ...draftScope } : undefined,
    refresh,
    accepted(answer) {
      accepted = true;
      clearTimeout(timer);
      const current = storageGet(key);
      if (current?.version !== version || (practice && !samePracticeScope(current))) return;
      const clearText = current.text === answer;
      const remainingArchive = practice && current.archived === answer ? undefined : current.archived;
      if (!clearText && remainingArchive === current.archived) return;
      const remaining = clearText
        ? { ...cacheBinding, text: '', revision: null, generation: null, dirty: false, archived: remainingArchive }
        : { ...current, archived: remainingArchive };
      const keep = remaining.text || remaining.archived || remaining.dirty;
      storageSet(key, keep ? remaining : null);
      const latest = practice && storageGet(latestKey);
      if (practice && samePracticeScope(latest) && !keep) storageSet(latestKey, null);
    },
    close() {
      closed = true;
      events.abort();
      fieldEvents?.abort();
      void save();
    },
  };
}
