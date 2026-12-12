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

export function createAnswerDraft(binding, request, legacyText = '') {
  const { profileId, version, mode, exerciseId } = binding;
  const key = JSON.stringify(['nihongo-answer-draft', profileId, mode, exerciseId]);
  const cached = storageGet(key);
  const sameVersion = cached?.version === version && typeof cached.text === 'string';
  const { attemptContext, ...query } = binding;
  const endpoint = 'answer-draft?' + new URLSearchParams(query);
  let text = sameVersion ? cached.text : legacyText;
  let revision = sameVersion ? cached.revision : null;
  let generation = sameVersion ? cached.generation : null;
  let dirty = sameVersion ? cached.dirty : Boolean(text);
  let archived = sameVersion ? cached.archived : cached?.text || cached?.archived;
  let local = Boolean(cached);
  let remote;
  let available = true;
  let conflict = false;
  let answeredElsewhere = false;
  let disconnected = false;
  let stale = false;
  let saving = false;
  let loading = false;
  let composing = false;
  let closed = false;
  let accepted = false;
  let timer;
  let elements;
  let fieldEvents;
  const events = new AbortController();

  function cache() {
    local = storageSet(key, text || archived || dirty ? { version, text, revision, generation, dirty, archived } : null);
  }

  function render() {
    if (!elements?.field.isConnected || accepted) return;
    const { status, details, previous, keep, use, reload } = elements;
    const message = stale ? 'Профиль обновился. Скопируйте ответ и обновите страницу.' : answeredElsewhere ? 'Ответ уже принят в другом окне. Откройте текущий шаг.' :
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

  function schedule() {
    clearTimeout(timer);
    if (!conflict && !answeredElsewhere && dirty && revision !== null && writer) {
      if (closed) void save();
      else timer = setTimeout(save, delay);
    }
  }

  async function refresh() {
    if (!writer || accepted || closed || loading || saving || composing) return;
    loading = true;
    try {
      const { draft, available: writable } = await request(endpoint, { signal: AbortSignal.timeout(6000) });
      if (accepted || closed || composing) return;
      if (!Number.isSafeInteger(draft?.revision) || !Number.isSafeInteger(draft.generation) ||
          !(draft.text === null || typeof draft.text === 'string')) return;
      if (remote && draft.revision < remote.revision) return;
      const receivedAfterAnswer = remote && generation !== null && draft.generation > generation;
      remote = draft;
      available = writable;
      disconnected = false;
      archived ||= draft.previousText;
      if (receivedAfterAnswer) {
        answeredElsewhere = true;
        if (dirty) archived = text || archived;
        apply('');
        dirty = false;
        cache();
        return;
      }
      if (!dirty || text === (draft.text ?? '') && (generation === draft.generation || generation === null)) {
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
    } catch {
      disconnected = true;
    } finally {
      loading = false;
      render();
    }
  }

  async function save() {
    clearTimeout(timer);
    if (stale || !dirty || saving || conflict || answeredElsewhere || accepted || revision === null) return;
    saving = true;
    const sent = text;
    render();
    let reread = false;
    try {
      const { draft } = await request('answer-draft', {
        method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...query, attemptContext, revision, text: sent || null, writer }),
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
      if (!closed || storageGet(key)?.text === text) cache();
    } catch (error) {
      stale = error.code === 'stale_session';
      reread = !stale && error.status === 409;
      disconnected = true;
    } finally {
      saving = false;
      if (reread && !closed) void refresh();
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
    field.addEventListener('compositionend', () => { composing = false; changed(field); }, options);
    field.addEventListener('input', event => { if (!composing && !event.isComposing) changed(field); }, options);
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

  window.addEventListener('focus', refresh, { signal: events.signal });
  window.addEventListener('online', refresh, { signal: events.signal });
  window.addEventListener('pagehide', () => void save(), { signal: events.signal });
  void refresh();

  return {
    attach,
    blocksSubmit: () => composing || answeredElsewhere,
    receipt: () => writer ? { profileId, revision, generation, writer } : undefined,
    refresh,
    accepted(answer) {
      accepted = true;
      clearTimeout(timer);
      const current = storageGet(key);
      if (current?.version === version && current.text === answer) {
        storageSet(key, current.archived ? { version, text: '', revision: null, generation: null, dirty: false, archived: current.archived } : null);
      }
    },
    close() {
      closed = true;
      events.abort();
      fieldEvents?.abort();
      void save();
    },
  };
}
