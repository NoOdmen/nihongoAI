import { mountSenseiVoice } from './sensei-voice.js';
import { mountSenseiStream } from './sensei-stream.js';

const endpoint = 'sensei-conversation';
const draftKey = 'nihongo-sensei-conversation-draft';
const audioPath = /^\/audio\/cafe-(?:opening|closing|conversation-[a-z0-9][a-z0-9-]*)\.mp3$/u;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const isText = value => typeof value === 'string' && Boolean(value.trim());
const answerLimit = 240;

function readDraft() {
  try {
    return JSON.parse(sessionStorage.getItem(draftKey));
  } catch {
    return null;
  }
}

function writeDraft(draft) {
  try {
    if (draft) sessionStorage.setItem(draftKey, JSON.stringify(draft));
    else sessionStorage.removeItem(draftKey);
  } catch {
    // The form still holds the draft when the browser blocks storage.
  }
}

export function syncConversationDraftProfile(profileId) {
  const saved = readDraft();
  if (saved && saved.profileId !== profileId) writeDraft(null);
}

function validLine(line) {
  return isText(line?.ja) && isText(line.ru) && audioPath.test(line.audio?.url ?? '') && isText(line.audio.label);
}

function control(action, label, style = 'outline') {
  return `<button class="button ${style}" type="button" data-conversation-action="${action}">${label}</button>`;
}

export function mountSenseiConversation(root, { profileId, request, escape, profileChanged }) {
  const lifecycle = new AbortController();
  const events = { signal: lifecycle.signal };
  const current = () => !lifecycle.signal.aborted && root.isConnected;
  const network = () => ({ cache: 'no-store', signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(8000)]) });
  let state;
  let controls;
  let voice;
  let stream;
  let streamBusy = false;
  let playback;
  let paused = false;
  let assisted = false;
  let hint = '';
  let hintRequest;
  let loading = false;
  let draft;
  let sending = false;
  let pending = null;
  let needsReload = false;

  function verify(data) {
    if (isText(data?.profileId) && data.profileId !== profileId) {
      syncConversationDraftProfile(data.profileId);
      void profileChanged();
      throw Object.assign(new Error('Открыт другой профиль.'), { status: 409, profileMismatch: true });
    }
    const { scene, session, step, context, voice: limits } = data ?? {};
    if (data?.profileId !== profileId || !isText(scene?.id) || !isText(scene.version) || !isText(scene.title) ||
        !Number.isSafeInteger(scene.stepCount) || scene.stepCount < 1 || !validLine(scene.closing) ||
        (session !== null && (!isText(session?.id) || !['active', 'completed'].includes(session.status) ||
          !Number.isSafeInteger(session.stepIndex) || session.stepIndex < 0)) ||
        (session?.status === 'active' ? session.stepIndex >= scene.stepCount ||
          !isText(step?.id) || !validLine(step.line) || !isText(step.instruction) : step !== null) ||
        !Array.isArray(context) || !context.every(item => isText(item?.stepId) && isText(item.label)) ||
        typeof limits?.transcription !== 'boolean') {
      throw new Error('Сервер вернул неполные данные разговора.');
    }
    return data;
  }

  function scope() {
    return { profileId, version: state.scene.version, sessionId: state.session?.id, stepId: state.step?.id };
  }

  function persistDraft() {
    if (!controls?.answer || !state.step) return;
    const text = controls.answer.value;
    const requestId = pending?.action === 'submit' ? pending.requestId : undefined;
    draft = text || assisted ? { ...scope(), text, assisted, requestId } : null;
    writeDraft(draft);
  }

  function restoreDraft() {
    const saved = draft ?? readDraft();
    const binding = scope();
    if (!state.step || !saved || !Object.keys(binding).every(key => saved[key] === binding[key])) {
      if (saved) writeDraft(null);
      draft = null;
      return;
    }
    if (typeof saved.text === 'string' && saved.text.length <= answerLimit) controls.answer.value = saved.text;
    assisted = saved.assisted === true;
    const answer = controls.answer.value;
    if (answer.trim() && typeof saved.requestId === 'string' && uuid.test(saved.requestId)) {
      pending = { ...binding, action: 'submit', requestId: saved.requestId, answer, assisted };
    }
  }

  function stopReply() {
    if (!playback) return;
    const job = playback;
    playback = null;
    job.button.textContent = 'Прослушать Sensei';
    job.audio.pause();
    job.audio.removeAttribute('src');
    job.audio.load();
  }

  function closeMedia() {
    stopReply();
    const activeStream = stream;
    stream = null;
    streamBusy = false;
    activeStream?.close();
    voice?.close();
    voice = null;
    hintRequest?.abort();
    hintRequest = null;
  }

  async function playReply() {
    if (paused || pending || needsReload || streamBusy) return;
    if (playback) {
      stopReply();
      return;
    }
    if (voice?.captureActive()) {
      controls.replyStatus.textContent = 'Остановите запись, чтобы прослушать реплику.';
      return;
    }
    voice?.stopPlayback();
    controls.replyStatus.textContent = '';
    const line = state.step?.line ?? state.scene.closing;
    const job = { button: controls.play, audio: controls.audio };
    playback = job;
    job.button.textContent = 'Остановить озвучивание';
    job.audio.src = line.audio.url;
    try {
      await job.audio.play();
    } catch {
      if (current() && playback === job) {
        stopReply();
        controls.replyStatus.textContent = 'Не удалось воспроизвести реплику. Попробуйте ещё раз.';
      }
    }
  }

  function updateControls() {
    if (!controls) return;
    const locked = Boolean(pending) || needsReload;
    if (controls.play) controls.play.disabled = paused || locked || streamBusy;
    if (controls.start) controls.start.disabled = locked;
    if (controls.form) {
      controls.answer.readOnly = paused || locked;
      controls.actions.hidden = paused;
      controls.submit.disabled = locked || paused || streamBusy;
      controls.pause.disabled = locked;
      controls.pausePanel.hidden = !paused;
      controls.hintButton.disabled = Boolean(hintRequest);
      voice?.setDisabled(paused || locked || streamBusy);
      stream?.setDisabled(paused || locked);
    }
    controls.status.textContent = sending ? pending?.action === 'start' ? 'Открываем разговор…' : 'Проверяем ответ…' : '';
  }

  function renderFeedback(feedback) {
    if (!feedback) return '';
    const title = { accepted: 'Ответ принят', retry: 'Попробуйте ещё раз', review: 'Ответ требует разбора' }[feedback.outcome];
    if (!title) return '';
    const style = { accepted: '', retry: 'incorrect', review: 'sensei-conversation-review' }[feedback.outcome];
    return `<section class="sensei-cafe-feedback" aria-label="Результат ответа" tabindex="-1">
      <div class="feedback ${style}">
        <p class="feedback-title">${title}</p>
        ${feedback.explanation ? `<p>${escape(feedback.explanation)}</p>` : ''}
        ${feedback.assisted ? '<p class="meta">Ответ с подсказкой</p>' : ''}
      </div>
    </section>`;
  }

  function renderLine(line) {
    return `<article class="sensei-cafe-line" aria-label="Реплика Sensei">
      <p class="meta">Sensei</p>
      <p class="utterance-ja" lang="ja">${escape(line.ja)}</p>
      <p class="translation">${escape(line.ru)}</p>
      <div class="actions">${control('play', 'Прослушать Sensei')}</div>
      <p class="meta">${escape(line.audio.label)}</p>
      <audio preload="none" hidden></audio>
      <p class="sensei-cafe-reply-status" role="status"></p>
    </article>`;
  }

  function renderForm(instruction) {
    return `<form class="sensei-cafe-form" aria-labelledby="sensei-conversation-prompt">
      <h3 id="sensei-conversation-prompt" tabindex="-1">${escape(instruction)}</h3>
      <label for="sensei-conversation-answer">Ваш ответ на японском</label>
      <textarea id="sensei-conversation-answer" lang="ja" maxlength="${answerLimit}" rows="3" required></textarea>
      ${state.voice.transcription
        ? '<p class="meta">Голос распознаётся локально. Проверьте текст перед отправкой.</p>'
        : state.voice.streaming !== true
          ? '<p class="meta">Локальное распознавание сейчас недоступно. Можно ответить текстом.</p>' : ''}
      <div class="sensei-conversation-voice"></div>
      ${state.voice.streaming === true ? '<div class="sensei-conversation-stream"></div>' : ''}
      <div class="actions sensei-cafe-actions">
        <button type="submit" class="button primary">Отправить ответ</button>
        ${control('pause', 'Дай подумать')}
      </div>
    </form>
    <section class="sensei-cafe-pause" aria-labelledby="sensei-conversation-pause" hidden>
      <h3 id="sensei-conversation-pause" tabindex="-1">Пауза</h3>
      <p>Sensei ждёт. Продолжите, когда будете готовы.</p>
      <div class="actions">
        ${control('continue', 'Продолжить', 'primary')}
        ${control('text', 'Ответить текстом')}
        ${control('hint', 'Подсказка')}
      </div>
      <p class="sensei-cafe-hint-status" role="status"></p>
      <p class="sensei-cafe-hint" tabindex="-1" hidden></p>
      <p class="form-error sensei-cafe-hint-error" role="alert"></p>
    </section>`;
  }

  function insertTranscript(text) {
    if (!current() || paused || pending || needsReload || streamBusy) return;
    controls.answer.value = text.slice(0, answerLimit);
    persistDraft();
    controls.answer.focus();
  }

  function render(focus) {
    closeMedia();
    paused = false;
    assisted = false;
    hint = '';
    const { scene, session, step, context, feedback } = state;
    const completed = session?.status === 'completed';
    root.innerHTML = `<section class="sensei-cafe-scene" aria-labelledby="sensei-conversation-title">
      <h2 id="sensei-conversation-title" tabindex="-1">${escape(scene.title)}</h2>
      ${step ? `<p class="meta">Шаг ${session.stepIndex + 1} из ${scene.stepCount}</p>` : ''}
      ${context.length ? `<section aria-label="Что уже обсудили">
        <h3>Что уже обсудили</h3>
        <ul class="sensei-conversation-context">${context.map(item => `<li>${escape(item.label)}</li>`).join('')}</ul>
      </section>` : ''}
      ${renderFeedback(feedback)}
      ${step ? renderLine(step.line) + renderForm(step.instruction) : completed
        ? '<h3 id="sensei-conversation-complete" tabindex="-1">Разговор завершён</h3>' + renderLine(scene.closing) +
          '<div class="actions">' + control('start', 'Начать заново', 'primary') + '</div>'
        : '<p>Ответьте на реплики Sensei голосом или текстом. Во время ответа можно сделать паузу.</p>' +
          '<div class="actions">' + control('start', 'Начать разговор', 'primary') + '</div>'}
      <p class="sensei-cafe-sending" role="status"></p>
      <p class="form-error sensei-conversation-error" role="alert" tabindex="-1" hidden></p>
      <div class="actions sensei-cafe-actions" data-conversation-retry hidden>${control('retry', 'Повторить отправку')}</div>
      <div class="actions sensei-cafe-actions" data-conversation-reload hidden>${control('reload', 'Загрузить текущий шаг')}</div>
    </section>`;
    const find = selector => root.querySelector(selector);
    controls = {
      form: find('form'), answer: find('textarea'), pause: find('[data-conversation-action="pause"]'),
      actions: find('form .sensei-cafe-actions'), start: find('[data-conversation-action="start"]'),
      play: find('[data-conversation-action="play"]'), audio: find('audio'), replyStatus: find('.sensei-cafe-reply-status'),
      submit: find('[type="submit"]'), pausePanel: find('.sensei-cafe-pause'), hint: find('.sensei-cafe-hint'),
      hintStatus: find('.sensei-cafe-hint-status'), hintError: find('.sensei-cafe-hint-error'),
      hintButton: find('[data-conversation-action="hint"]'), status: find('.sensei-cafe-sending'),
      error: find('.sensei-conversation-error'), retry: find('[data-conversation-retry]'), reload: find('[data-conversation-reload]'),
    };
    controls.audio?.addEventListener('ended', stopReply);
    restoreDraft();
    if (step && state.voice.transcription) {
      voice = mountSenseiVoice(find('.sensei-conversation-voice'), {
        profileId,
        limits: state.voice,
        beforeRecording: stopReply,
        beforePlayback: stopReply,
        async request(_path, options) {
          try {
            const data = await request(endpoint + '/transcribe', { ...options, cache: 'no-store', headers: {
              ...options.headers,
              'X-Nihongo-Version': scene.version,
              'X-Nihongo-Session-Id': session.id,
              'X-Nihongo-Step-Id': step.id,
            } });
            options.signal.throwIfAborted();
            if (isText(data?.profileId) && data.profileId !== profileId) {
              syncConversationDraftProfile(data.profileId);
              void profileChanged();
              throw Object.assign(new Error('Открыт другой профиль.'), { status: 409, profileMismatch: true });
            }
            if (data?.sessionId !== session.id || data?.stepId !== step.id || data.profileId !== profileId) {
              throw Object.assign(new Error('Разговор изменился. Загрузите текущий шаг.'), { status: 409 });
            }
            return data;
          } catch (error) {
            if (error.status === 409 && current() && state.session?.id === session.id && state.step?.id === step.id) {
              stale(error.message, error.profileMismatch);
              if (!error.profileMismatch) void profileChanged();
            }
            throw error;
          }
        },
        onTranscript: insertTranscript,
      });
    }
    if (step && state.voice.streaming === true) {
      stream = mountSenseiStream(find('.sensei-conversation-stream'), {
        request, binding: scope(),
        beforeStart() {
          if (!current() || paused || pending || needsReload || voice?.captureActive()) return false;
          stopReply();
          controls.replyStatus.textContent = '';
          return true;
        },
        onActive(active) {
          streamBusy = active;
          if (current() && stream) updateControls();
        },
        onText: insertTranscript,
        onStale(error) {
          if (!current()) return;
          stale(error.message, error.otherProfile || [401, 403].includes(error.status));
          if (error.status === 409) void profileChanged();
        },
      });
    }
    updateControls();
    if (pending) showError('Можно повторить отправку сохранённого ответа.', 'retry');
    else if (focus) find(focus)?.focus();
  }

  function showError(message, recovery) {
    controls.error.textContent = message;
    controls.error.hidden = !message;
    controls.retry.hidden = recovery !== 'retry';
    controls.reload.hidden = recovery !== 'reload';
    if (message) controls.error.focus();
  }

  function stale(message, discardDraft = false) {
    stopReply();
    paused = false;
    hintRequest?.abort();
    hintRequest = null;
    pending = null;
    needsReload = true;
    if (discardDraft) {
      draft = null;
      writeDraft(null);
      if (controls.answer) controls.answer.value = '';
    } else {
      persistDraft();
    }
    showError(message || 'Разговор изменился. Загрузите текущий шаг.', 'reload');
    updateControls();
  }

  async function load(focus = false) {
    if (!current() || loading || sending) return;
    loading = true;
    closeMedia();
    controls = null;
    root.innerHTML = '<p role="status">Загружаем разговор…</p>';
    try {
      if (!profileId) throw Object.assign(new Error('Разговор доступен в локальном профиле.'), { status: 403 });
      const data = await request(endpoint, network());
      if (!current()) return;
      state = verify(data);
      pending = null;
      needsReload = false;
      render(focus ? '#sensei-conversation-title' : undefined);
    } catch (error) {
      if (!current()) return;
      root.innerHTML = `<p class="form-error" id="sensei-conversation-load-error" role="alert" tabindex="-1">
        ${escape(error.status ? error.message : 'Не удалось загрузить разговор. Проверьте подключение.')}</p>
        ${profileId ? control('reload', 'Загрузить ещё раз') : ''}`;
      if (focus) root.querySelector('#sensei-conversation-load-error').focus();
    } finally {
      loading = false;
    }
  }

  function setPaused(next, focus) {
    if (!state?.step || !controls || pending || needsReload) return;
    paused = next;
    if (next) {
      stopReply();
      controls.replyStatus.textContent = '';
    } else {
      hintRequest?.abort();
      hintRequest = null;
    }
    controls.hint.hidden = true;
    controls.hintStatus.textContent = '';
    controls.hintError.textContent = '';
    updateControls();
    root.querySelector(focus)?.focus();
  }

  function revealHint() {
    assisted = true;
    persistDraft();
    controls.hint.textContent = hint;
    controls.hint.hidden = false;
    controls.hint.focus();
  }

  async function showHint() {
    if (!paused || hintRequest || pending || needsReload) return;
    if (hint) {
      revealHint();
      return;
    }
    const task = new AbortController();
    const { sessionId, stepId } = scope();
    hintRequest = task;
    const active = () => current() && hintRequest === task && paused;
    controls.hintStatus.textContent = 'Загружаем подсказку…';
    controls.hintError.textContent = '';
    updateControls();
    try {
      const query = new URLSearchParams({ hint: '1', sessionId, stepId });
      const settings = network();
      const response = await request(endpoint + '?' + query, {
        ...settings, signal: AbortSignal.any([settings.signal, task.signal]),
      });
      if (!active()) return;
      const data = verify(response);
      if (data.session?.id !== sessionId || data.step?.id !== stepId || data.scene.version !== state.scene.version) {
        stale('Разговор изменился. Загрузите текущий шаг.');
        return;
      }
      if (!isText(data.hint)) throw new Error('Сервер не вернул подсказку.');
      hint = data.hint;
      revealHint();
    } catch (error) {
      if (active() && [401, 403, 409].includes(error.status)) {
        stale(error.message, error.profileMismatch || error.status !== 409);
      }
      else if (active()) controls.hintError.textContent = 'Не удалось получить подсказку. Попробуйте ещё раз.';
    } finally {
      if (active()) {
        hintRequest = null;
        controls.hintStatus.textContent = '';
        updateControls();
      }
    }
  }

  async function send(action) {
    if (!current() || !controls || sending || paused || needsReload || streamBusy) return;
    if (!pending) {
      const base = { profileId, version: state.scene.version, action, requestId: crypto.randomUUID() };
      if (action === 'start') pending = { ...base, previousId: state.session?.id ?? null };
      else {
        const answer = controls.answer.value;
        if (!answer.trim() || answer.length > answerLimit) {
          showError('Введите ответ длиной до 240 знаков.');
          return;
        }
        pending = { ...base, sessionId: state.session.id, stepId: state.step.id, answer, assisted };
      }
    }
    const submitted = pending;
    if (submitted.action === 'submit') persistDraft();
    sending = true;
    stopReply();
    showError('');
    updateControls();
    try {
      const response = await request(endpoint, { ...network(), method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(submitted) });
      if (!current()) return;
      const data = verify(response);
      if (data.scene.version !== submitted.version || (submitted.action === 'start'
        ? data.session?.id !== submitted.requestId
        : data.session?.id !== submitted.sessionId || data.feedback?.stepId !== submitted.stepId ||
          !['accepted', 'retry', 'review'].includes(data.feedback.outcome))) {
        throw new Error('Сервер не подтвердил действие.');
      }
      pending = null;
      if (submitted.action === 'submit') persistDraft();
      state = data;
      const next = data.session.status === 'completed' ? '#sensei-conversation-complete'
        : ['retry', 'review'].includes(data.feedback?.outcome) ? '.sensei-cafe-feedback' : '#sensei-conversation-prompt';
      render(next);
    } catch (error) {
      if (!current()) return;
      if ([401, 403, 404, 409].includes(error.status)) {
        stale(error.message, error.profileMismatch || [401, 403].includes(error.status));
        if (error.status === 409 && !error.profileMismatch) void profileChanged();
      } else if (error.status === 400) {
        pending = null;
        if (submitted.action === 'submit') persistDraft();
        showError(error.message);
      } else {
        showError('Подтверждение потеряно. Можно повторить отправку.', 'retry');
      }
    } finally {
      sending = false;
      if (current()) updateControls();
    }
  }

  root.addEventListener('click', event => {
    const action = event.target.closest('[data-conversation-action]')?.dataset.conversationAction;
    if (action === 'reload') void load(true);
    else if (action === 'start') void send('start');
    else if (action === 'retry' && pending) void send(pending.action);
    else if (action === 'play') void playReply();
    else if (action === 'pause') setPaused(true, '#sensei-conversation-pause');
    else if (action === 'continue') setPaused(false, '#sensei-conversation-prompt');
    else if (action === 'text') setPaused(false, '#sensei-conversation-answer');
    else if (action === 'hint') void showHint();
  }, events);
  root.addEventListener('input', event => {
    if (event.target === controls?.answer) persistDraft();
  }, events);
  root.addEventListener('submit', event => {
    if (event.target !== controls?.form) return;
    event.preventDefault();
    if (!pending) void send('submit');
  }, events);
  void load();
  return () => {
    lifecycle.abort();
    closeMedia();
  };
}
