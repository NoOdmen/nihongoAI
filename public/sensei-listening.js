const path = 'sensei-cafe/listening';
const timeoutMs = 8000;
const isText = value => typeof value === 'string' && Boolean(value.trim());
const audioPath = /^\/audio\/[a-z0-9-]+\.mp3$/u;
const validFeedback = value => typeof value?.correct === 'boolean' &&
  isText(value.transcript) && isText(value.explanation);

export function mountSenseiListening(root, { profileId, request, escape, feedbackSource, profileChanged, beforePlayback }) {
  const controller = new AbortController();
  const events = { signal: controller.signal };
  const current = () => !controller.signal.aborted && root.isConnected;
  const network = () => ({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]) });
  const heard = new Set();
  const selected = new Map();
  let version;
  let items;
  let index = 0;
  let playback;
  let pending;
  let busy = false;
  let error = '';
  let mediaError = '';

  root.innerHTML = `<details class="sensei-listening">
    <summary>Аудирование</summary>
    <div class="sensei-listening-body"></div>
  </details>`;
  const panel = root.querySelector('details');
  const outlet = root.querySelector('.sensei-listening-body');
  const currentItem = () => items?.[index];
  const button = (action, label, style = 'outline') =>
    `<button class="button ${style}" type="button" data-listening-action="${action}">${label}</button>`;

  function verifyProfile(data) {
    if (data?.profileId !== profileId) {
      void profileChanged?.();
      throw Object.assign(new Error('Открыт другой профиль.'), { status: 409, profileMismatch: true });
    }
  }

  function validItem(item) {
    return isText(item?.id) && isText(item.prompt) && audioPath.test(item.audio?.url ?? '') &&
      Number.isFinite(item.audio.durationMs) && item.audio.durationMs > 0 && isText(item.audio.label) &&
      Array.isArray(item.options) && item.options.length >= 2 &&
      item.options.every(option => isText(option.id) && isText(option.label)) &&
      new Set(item.options.map(option => option.id)).size === item.options.length &&
      (item.feedback === null || validFeedback(item.feedback));
  }

  function feedbackContent(value) {
    const expected = typeof value.expected === 'string' ? value.expected : value.expected?.label;
    return `<div id="sensei-listening-result" class="feedback${value.correct ? '' : ' incorrect'}" tabindex="-1">
      <p class="feedback-title">${value.correct ? 'Верно' : 'Разберём ответ'}</p>
      ${expected ? `<p>${escape(expected)}</p>` : ''}
      <p class="sensei-listening-transcript" lang="ja">${escape(value.transcript)}</p>
      <p>${escape(value.explanation)}</p>
      ${feedbackSource ? feedbackSource(value.source) : value.source?.title ? `<details class="feedback-source">
        <summary>Источник задания</summary>
        <p>${escape(value.source.title)}</p>
      </details>` : ''}
    </div>`;
  }

  function buttonsState() {
    const item = currentItem();
    if (!item) return;
    const playing = Boolean(playback);
    const play = outlet.querySelector('[data-listening-action="play"]');
    const stop = outlet.querySelector('[data-listening-action="stop"]');
    play.hidden = playing;
    stop.hidden = !playing;
    play.textContent = heard.has(item.id) || item.feedback ? 'Прослушать ещё раз' : 'Прослушать';
    const status = outlet.querySelector('.sensei-listening-status');
    status.textContent = playing ? 'Воспроизводится аудио.' :
      item.feedback || heard.has(item.id) ? '' : 'Прослушайте запись до конца, чтобы отправить ответ.';
    outlet.querySelector('.sensei-listening-media-error').textContent = mediaError;
    const submit = outlet.querySelector('button[type="submit"]');
    if (submit) submit.disabled = Boolean(pending) || !heard.has(item.id) || !selected.has(item.id);
  }

  function render(focus) {
    if (!current()) return;
    const item = currentItem();
    const errorContent = error ? `<p class="form-error" id="sensei-listening-error" role="alert" tabindex="-1">${escape(error)}</p>` : '';
    if (item) {
      const afterFeedback = index + 1 < items.length ? 'Следующее задание' : 'Закрыть';
      outlet.innerHTML = `${items.length > 1 ? `<div class="sensei-listening-select">
        <label for="sensei-listening-item">Задание</label>
        <select id="sensei-listening-item"${pending ? ' disabled' : ''}>
          ${items.map((choice, position) => `<option value="${position}"${position === index ? ' selected' : ''}>Задание ${position + 1}${choice.feedback ? ' · отвечено' : ''}</option>`).join('')}
        </select>
      </div>` : ''}
      <p id="sensei-listening-prompt" tabindex="-1">${escape(item.prompt)}</p>
      <div class="sensei-listening-actions">
        ${button('play', 'Прослушать')}${button('stop', 'Остановить')}
        ${!pending ? button('skip', item.feedback ? afterFeedback : 'Пропустить') : ''}
      </div>
      <p class="meta">${escape(item.audio.label)}</p>
      <p class="sensei-listening-status" role="status"></p>
      <p class="sensei-listening-media-error form-error" role="alert" tabindex="-1"></p>
      ${item.feedback ? feedbackContent(item.feedback) : `
        <form aria-labelledby="sensei-listening-prompt">
          <fieldset class="choices"${pending ? ' disabled' : ''}>
            <legend class="sr-only">Вариант ответа</legend>
            ${item.options.map(option => `<label class="choice">
              <input type="radio" name="option" value="${escape(option.id)}"${selected.get(item.id) === option.id ? ' checked' : ''}>
              <span>${escape(option.label)}</span>
            </label>`).join('')}
          </fieldset>
          <div class="sensei-listening-actions">
            <button type="submit" class="button primary">Отправить вариант</button>
          </div>
        </form>`}
        ${busy && pending ? '<p role="status">Проверяем ответ…</p>' : ''}
        ${errorContent}
        ${pending && !busy ? button('retry', 'Повторить отправку') : ''}`;
      buttonsState();
    } else {
      outlet.innerHTML = busy ? '<p role="status">Загружаем задания…</p>' :
        errorContent + (error && profileId ? button('reload', 'Загрузить ещё раз') : '');
    }
    if (focus && panel.open) outlet.querySelector(focus)?.focus();
  }

  async function load() {
    if (!current() || busy || items) return;
    if (!profileId) {
      error = 'Аудирование доступно в локальном профиле.';
      render();
      return;
    }
    busy = true;
    error = '';
    render();
    try {
      const data = await request(path, network());
      if (!current()) return;
      verifyProfile(data);
      if (!isText(data.version) || !Array.isArray(data.items) || !data.items.every(validItem) ||
          new Set(data.items.map(item => item.id)).size !== data.items.length) {
        throw new Error('Сервер вернул неполные задания.');
      }
      if (data.items.length) {
        ({ version, items } = data);
        index = 0;
      } else {
        error = 'Пока нет доступных заданий.';
      }
    } catch (exception) {
      if (current()) error = exception.status ? exception.message : 'Не удалось загрузить задания аудирования.';
    } finally {
      busy = false;
      if (current()) render();
    }
  }

  function stopPlayback() {
    if (!playback) return;
    const job = playback;
    playback = null;
    job.controller.abort();
    job.audio.pause();
    job.audio.removeAttribute('src');
    job.audio.load();
    job.audio.remove();
    if (current()) buttonsState();
  }

  function playbackFailed(job) {
    if (playback !== job || !current()) return;
    const focus = outlet.querySelector('[data-listening-action="stop"]') === document.activeElement;
    mediaError = 'Не удалось воспроизвести запись. Попробуйте ещё раз или пропустите задание.';
    stopPlayback();
    if (focus) outlet.querySelector('.sensei-listening-media-error').focus();
  }

  async function play() {
    const item = currentItem();
    if (!current() || !item || !panel.open || playback) return;
    if (beforePlayback?.() === false) {
      mediaError = 'Остановите запись, чтобы прослушать задание.';
      buttonsState();
      return;
    }
    mediaError = '';
    const active = outlet.querySelector('[data-listening-action="play"]') === document.activeElement;
    const audio = document.createElement('audio');
    audio.preload = 'none';
    audio.hidden = true;
    audio.setAttribute('aria-label', item.audio.label);
    const job = { audio, controller: new AbortController() };
    const options = { signal: job.controller.signal };
    playback = job;
    audio.addEventListener('ended', () => {
      if (!current() || playback !== job || currentItem()?.id !== item.id) return;
      const focus = outlet.querySelector('[data-listening-action="stop"]') === document.activeElement;
      heard.add(item.id);
      stopPlayback();
      if (focus) outlet.querySelector('[data-listening-action="play"]').focus();
    }, options);
    audio.addEventListener('error', () => playbackFailed(job), options);
    audio.src = item.audio.url;
    panel.append(audio);
    buttonsState();
    if (active) outlet.querySelector('[data-listening-action="stop"]').focus();
    try {
      await audio.play();
    } catch {
      playbackFailed(job);
    }
  }

  function choose(position) {
    if (pending || !items?.[position]) return;
    stopPlayback();
    index = position;
    error = '';
    mediaError = '';
    render('#sensei-listening-prompt');
  }

  function skip() {
    if (pending || !items) return;
    if (index + 1 < items.length) choose(index + 1);
    else {
      stopPlayback();
      panel.open = false;
      panel.querySelector('summary').focus();
    }
  }

  async function send() {
    const item = currentItem();
    if (!current() || busy || !item || item.feedback || !heard.has(item.id) || !selected.has(item.id)) return;
    pending ??= { profileId, version, itemId: item.id, optionId: selected.get(item.id), requestId: crypto.randomUUID() };
    busy = true;
    error = '';
    stopPlayback();
    render();
    let focus = '#sensei-listening-result';
    try {
      const data = await request(path, { ...network(), method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pending) });
      if (!current()) return;
      verifyProfile(data);
      if (data.version !== version || data.itemId !== item.id || !validFeedback(data.feedback)) {
        throw new Error('Сервер не подтвердил результат.');
      }
      pending = null;
      item.feedback = data.feedback;
    } catch (exception) {
      if (!current()) return;
      if (exception.status && exception.status < 500) {
        pending = null;
        if (exception.status !== 400) {
          items = null;
          selected.clear();
          heard.clear();
          if (exception.status === 409 && !exception.profileMismatch) void profileChanged?.();
        }
        error = exception.message;
        focus = '#sensei-listening-error';
      } else {
        error = 'Подтверждение потеряно. Можно повторить отправку.';
        focus = '[data-listening-action="retry"]';
      }
    } finally {
      busy = false;
      if (current()) render(focus);
    }
  }

  panel.addEventListener('toggle', () => {
    if (panel.open) void load();
    else stopPlayback();
  }, events);
  panel.addEventListener('change', event => {
    if (event.target.id === 'sensei-listening-item') choose(Number(event.target.value));
    else if (event.target.name === 'option' && currentItem() && !pending) {
      selected.set(currentItem().id, event.target.value);
      buttonsState();
    }
  }, events);
  panel.addEventListener('click', event => {
    const action = event.target.closest('[data-listening-action]')?.dataset.listeningAction;
    if (action === 'play') void play();
    else if (action === 'stop') {
      stopPlayback();
      outlet.querySelector('[data-listening-action="play"]').focus();
    } else if (action === 'skip') skip();
    else if (action === 'reload') void load();
    else if (action === 'retry') void send();
  }, events);
  panel.addEventListener('submit', event => {
    if (event.target.closest('.sensei-listening') !== panel) return;
    event.preventDefault();
    if (!pending) void send();
  }, events);
  return {
    stopPlayback,
    close() {
      controller.abort();
      stopPlayback();
      panel.remove();
    },
  };
}
