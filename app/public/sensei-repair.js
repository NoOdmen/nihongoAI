const endpoint = 'sensei-repair';
const answerLimit = 240;
const safeId = /^[a-z0-9][a-z0-9-]{0,159}$/u;
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const isText = value => typeof value === 'string' && Boolean(value.trim());
const isRevision = value => Number.isSafeInteger(value) && value >= 0;

function verifyItems(items) {
  if (!Array.isArray(items) || items.some(item => !isText(item?.id) || !safeId.test(item.id) || !isText(item.lessonTitle) ||
      !isText(item.prompt) || typeof item.ja !== 'string' || !['input', 'choice'].includes(item.kind) ||
      (item.kind === 'choice' && (!Array.isArray(item.options) || !item.options.length || !item.options.every(isText))))) {
    throw new Error('Сервер вернул неполные задания.');
  }
  return items;
}

function validFollowup(followup) {
  return followup === null || (isText(followup?.exerciseId) && safeId.test(followup.exerciseId) &&
    ['waiting', 'due', 'complete'].includes(followup.status) && Number.isFinite(Date.parse(followup.dueAt)));
}

export function mountSenseiRepair(root, { profileId, exerciseId, request, escape, refreshProfile, isCurrentSnapshot, updateState }) {
  const lifetime = new AbortController();
  const events = { signal: lifetime.signal };
  const current = () => !lifetime.signal.aborted && root.isConnected;
  const network = (signal = lifetime.signal) => ({ cache: 'no-store',
    signal: AbortSignal.any([lifetime.signal, signal, AbortSignal.timeout(10000)]) });
  const answers = new Map();
  let items = null;
  let queueContext = null;
  let revisions = null;
  let selected = null;
  let hint = null;
  let hintRequest = null;
  let result = null;
  let pending = null;
  let loading = false;
  let sending = false;
  let stale = false;
  let error = '';

  function verifyScope(data, id) {
    if (data?.profileId !== profileId || !isRevision(data.stateRevision) || !isCurrentSnapshot(data)) {
      throw Object.assign(new Error('Профиль или очередь ошибок изменились.'), { status: 409 });
    }
    if (id && data.exerciseId !== id) throw new Error('Сервер вернул другой вопрос.');
  }

  function applyQueue(data) {
    const nextItems = verifyItems(data.items);
    if (!Array.isArray(data.state?.pending) || !Array.isArray(data.state.solved) || !Array.isArray(data.state.completed) ||
        !data.attemptRevisions || nextItems.some(item => !isRevision(data.attemptRevisions[item.id]))) {
      throw new Error('Сервер вернул неполную очередь ошибок.');
    }
    if (queueContext !== data.attemptContext) answers.clear();
    items = nextItems;
    queueContext = data.attemptContext;
    revisions = data.attemptRevisions;
    updateState(data);
  }

  function renderForm(item) {
    const answer = answers.get(item.id) ?? '';
    const locked = Boolean(pending);
    const controls = item.kind === 'choice'
      ? `<fieldset class="choices"${locked ? ' disabled' : ''}><legend class="sr-only">Варианты ответа</legend>
        ${item.options.map(option => `<label class="choice"><input type="radio" name="answer" required
          value="${escape(option)}"${option === answer ? ' checked' : ''}>
          <span${japanese.test(option) ? ' lang="ja"' : ''}>${escape(option)}</span></label>`).join('')}</fieldset>`
      : `<label class="answer-label" for="sensei-repair-answer">Ваш ответ</label>
        <input id="sensei-repair-answer" name="answer" type="text" lang="ja" maxlength="${answerLimit}" value="${escape(answer)}"
          autocomplete="off" autocapitalize="off" spellcheck="false" required${locked ? ' readonly' : ''}>`;
    return `<section class="sensei-workspace-panel" aria-labelledby="sensei-repair-question">
      <h2 id="sensei-repair-question" tabindex="-1">${escape(item.prompt)}</h2>
      ${item.ja ? `<p class="prompt-ja" lang="ja">${escape(item.ja)}</p>` : ''}
      <form class="sensei-repair-form" data-repair-form aria-labelledby="sensei-repair-question">
        ${controls}
        <div class="actions">
          ${sending ? '<p role="status" tabindex="-1" data-repair-busy>Проверяем ответ…</p>'
            : locked ? '<button type="button" class="button outline" data-repair-action="retry">Повторить отправку</button>'
              : '<button type="submit" class="button primary">Проверить ответ</button>'}
          ${!locked ? `<button type="button" class="button outline" data-repair-action="hint"${hintRequest ? ' disabled' : ''}>Объяснить иначе</button>` : ''}
        </div>
      </form>
      ${hintRequest ? '<p role="status" tabindex="-1" data-repair-busy>Загружаем объяснение…</p>' : ''}
      ${hint ? `<section class="sensei-workspace-panel" data-repair-hint aria-labelledby="sensei-repair-hint-title" tabindex="-1">
        <h3 id="sensei-repair-hint-title">${escape(hint.title)}</h3><p>${escape(hint.explanation)}</p>
        <p lang="ja">${escape(hint.example)}</p><p>${escape(hint.translation)}</p>
      </section>` : ''}
    </section>`;
  }

  function renderResult() {
    if (!result) return '';
    const { correct, explanation, followup } = result;
    const when = followup?.status === 'waiting' ? `Проверка появится в «Сегодня» ${dateFormat.format(new Date(followup.dueAt))}.`
      : followup?.status === 'due' ? 'Проверка уже доступна в «Сегодня».'
        : followup?.status === 'complete' ? 'Отложенная проверка уже выполнена.' : '';
    const href = '#/transfers' + (followup?.status === 'due' ? '/' + encodeURIComponent(followup.exerciseId) : '');
    return `<section class="feedback ${correct ? 'correct' : 'incorrect'}" data-repair-result tabindex="-1" aria-label="Результат ответа">
      <p class="feedback-title">${correct ? 'Ошибка исправлена' : 'Попробуйте ещё раз'}</p>
      <p>${escape(explanation)}</p>
      ${when ? `<p data-repair-followup>${escape(when)}</p><p><a class="text-link" href="${href}">Отложенные проверки</a></p>` : ''}
    </section>`;
  }

  function render(focus) {
    const item = items?.find(candidate => candidate.id === selected);
    const message = error ? `<p class="form-error" data-repair-error role="alert" tabindex="-1">${escape(error)}</p>` : '';
    if (loading) root.innerHTML = '<p role="status">Загружаем ошибки…</p>';
    else if (!profileId) root.innerHTML = '<p>Подключитесь к локальному серверу, чтобы разобрать ошибки.</p>';
    else if (!items || stale) root.innerHTML = `${message}<div class="actions">
      <button type="button" class="button outline" data-repair-action="reload">Обновить список ошибок</button></div>`;
    else root.innerHTML = `${message}${renderResult()}
      ${items.length ? `<div class="sensei-workspace-panel sensei-repair-picker">
        <label for="sensei-repair-exercise">Ошибка для разбора</label>
        <select id="sensei-repair-exercise"${pending ? ' disabled' : ''}>
          <option value=""${selected ? '' : ' selected'}>Выберите ошибку</option>
          ${items.map(candidate => `<option value="${escape(candidate.id)}"${candidate.id === selected ? ' selected' : ''}>
            ${escape(candidate.lessonTitle)} · ${escape(candidate.prompt)}</option>`).join('')}
        </select></div>${item ? renderForm(item) : ''}` : '<p>Сейчас нет открытых ошибок для разбора с Sensei.</p>'}`;
    if (focus) root.querySelector(focus)?.focus();
  }

  function closeHint() {
    hintRequest?.abort();
    hintRequest = null;
  }

  function needsRefresh(failure) {
    if (![401, 403, 404, 409].includes(failure.status)) return false;
    stale = true;
    error = 'Профиль или очередь ошибок изменились. Обновите список, чтобы продолжить.';
    return true;
  }

  async function load(refresh = false) {
    if (!current() || !profileId || loading || sending) return;
    loading = true;
    render();
    try {
      if (refresh) {
        await refreshProfile();
        if (!current()) return;
      }
      const data = await request(endpoint, network());
      if (!current()) return;
      verifyScope(data);
      applyQueue(data);
      const preferred = selected ?? exerciseId;
      selected = items.some(item => item.id === preferred) ? preferred : null;
      stale = false;
      pending = null;
      hint = null;
      result = null;
      error = '';
    } catch (failure) {
      if (!current()) return;
      if (!needsRefresh(failure)) error = 'Не удалось загрузить ошибки. Попробуйте ещё раз.';
    } finally {
      loading = false;
      if (current()) render(error ? '[data-repair-error]' : refresh ? '#sensei-repair-exercise' : undefined);
    }
  }

  async function showHint() {
    if (!current() || !selected || hintRequest || pending || stale) return;
    if (hint) {
      root.querySelector('[data-repair-hint]')?.focus();
      return;
    }
    const id = selected;
    const controller = new AbortController();
    hintRequest = controller;
    error = '';
    render('[data-repair-busy]');
    try {
      const data = await request(endpoint + '?' + new URLSearchParams({ exerciseId: id }), network(controller.signal));
      if (!current() || hintRequest !== controller || selected !== id) return;
      verifyScope(data, id);
      if (data.attemptContext !== queueContext || data.attemptRevision !== revisions[id]) {
        throw Object.assign(new Error('Очередь ошибок изменилась.'), { status: 409 });
      }
      if (!['title', 'explanation', 'example', 'translation'].every(key => isText(data.hint?.[key]))) {
        throw new Error('Сервер вернул неполное объяснение.');
      }
      hint = data.hint;
    } catch (failure) {
      if (!current() || hintRequest !== controller || selected !== id) return;
      if (!needsRefresh(failure)) error = 'Не удалось загрузить объяснение. Попробуйте ещё раз.';
    } finally {
      if (current() && hintRequest === controller && selected === id) {
        hintRequest = null;
        render(error ? '[data-repair-error]' : '[data-repair-hint]');
      }
    }
  }

  async function send() {
    if (!current() || !pending || sending || stale) return;
    const submitted = pending;
    closeHint();
    sending = true;
    error = '';
    result = null;
    render('[data-repair-busy]');
    try {
      const data = await request(endpoint, { ...network(), method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(submitted) });
      if (!current() || pending !== submitted) return;
      verifyScope(data, submitted.exerciseId);
      if (typeof data.result?.correct !== 'boolean' || !isText(data.result.explanation) || !validFollowup(data.followup)) {
        throw new Error('Сервер не подтвердил ответ.');
      }
      applyQueue(data);
      pending = null;
      result = { ...data.result, followup: data.followup };
      if (result.correct) {
        answers.delete(selected);
        hint = null;
      }
      if (!items.some(item => item.id === selected)) {
        selected = items[0]?.id ?? null;
        hint = null;
      }
    } catch (failure) {
      if (!current()) return;
      if (!needsRefresh(failure)) {
        if (failure.status === 400) {
          pending = null;
          error = 'Ответ не принят. Проверьте ввод и попробуйте ещё раз.';
        } else error = 'Не удалось подтвердить отправку. Можно повторить с тем же ответом.';
      }
    } finally {
      sending = false;
      if (current()) render(error ? '[data-repair-error]' : '[data-repair-result]');
    }
  }

  root.addEventListener('change', event => {
    const control = event.target;
    if (control.id !== 'sensei-repair-exercise' || pending) return;
    closeHint();
    selected = items?.find(item => item.id === control.value)?.id ?? null;
    hint = null;
    result = null;
    error = '';
    render(selected ? '#sensei-repair-question' : '#sensei-repair-exercise');
  }, events);
  root.addEventListener('input', event => {
    if (event.target.name === 'answer' && selected && !pending) answers.set(selected, event.target.value);
  }, events);
  root.addEventListener('submit', event => {
    if (!event.target.matches('[data-repair-form]')) return;
    event.preventDefault();
    if (!selected || pending || stale) return;
    const answer = new FormData(event.target).get('answer');
    if (!isText(answer) || answer.length > answerLimit) {
      error = 'Введите ответ длиной до 240 знаков.';
      render('[data-repair-error]');
      return;
    }
    answers.set(selected, answer);
    pending = { profileId, requestId: crypto.randomUUID(), exerciseId: selected, answer,
      attemptContext: queueContext, attemptRevision: revisions[selected] };
    void send();
  }, events);
  root.addEventListener('click', event => {
    const action = event.target.closest('[data-repair-action]')?.dataset.repairAction;
    if (action === 'hint') void showHint();
    else if (action === 'retry') void send();
    else if (action === 'reload') void load(stale);
  }, events);
  if (profileId) void load();
  else render();
  return () => lifetime.abort();
}
