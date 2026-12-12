import { mountSenseiListening } from './sensei-listening.js';
import { mountSenseiVoice } from './sensei-voice.js';

const path = 'sensei-cafe';
const timeoutMs = 8000;

export function mountSenseiCafe(root, { profileId, request, escape, feedbackSource, profileChanged, listeningMode }) {
  const controller = new AbortController();
  const events = { signal: controller.signal };
  const current = () => !controller.signal.aborted && root.isConnected;
  const networkOptions = () => ({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]) });
  let scene, attemptContext, attemptRevision, conflictDraft;
  let feedback;
  let playback;
  let replyPlayback;
  let voiceLimits;
  let voice;
  let listening;
  let initialListeningMode = listeningMode;
  let controls;
  let paused = false;
  let hint = '';
  let askingHint = false;
  let pending = null;
  let sending = false;
  let loading = false;

  function button(action, label, style = 'outline') {
    return `<button class="button ${style}" type="button" data-sensei-cafe-action="${action}">${label}</button>`;
  }

  function line(reply, id, key) {
    const audio = playback?.[key];
    const label = key === 'opening' ? 'Прослушать приветствие' : 'Прослушать ответ Sensei';
    return `<article class="sensei-cafe-line" id="${id}" tabindex="-1">
      <p class="meta">Sensei</p>
      <p class="utterance-ja" lang="ja">${escape(reply.ja)}</p>
      <p class="translation">${escape(reply.ru)}</p>
      ${audio?.url === '/audio/cafe-' + key + '.mp3' ? `<button class="button outline" type="button"
        data-sensei-reply="${key}" aria-describedby="${id}-audio-credit">${label}</button>
        <p id="${id}-audio-credit" class="meta">${escape(audio.label)}</p>` : ''}
    </article>`;
  }

  function verify(data) {
    if (data?.profileId !== profileId) {
      void profileChanged();
      throw Object.assign(new Error('Открыт другой профиль.'), { status: 409, profileMismatch: true });
    }
    const reply = value => typeof value?.ja === 'string' && typeof value.ru === 'string';
    const next = data.scene;
    if (!data.attemptContext || !Number.isSafeInteger(data.attemptRevision) || !next || typeof next.id !== 'string' || typeof next.version !== 'string' || typeof next.title !== 'string' ||
        typeof next.exercise?.id !== 'string' || typeof next.exercise.prompt !== 'string' ||
        !reply(next.opening) || !reply(next.closing) ||
        (data.feedback !== null && typeof data.feedback?.correct !== 'boolean')) {
      throw new Error('Сервер вернул неполные данные диалога.');
    }
    if (scene && (next.id !== scene.id || next.version !== scene.version || next.exercise.id !== scene.exercise.id)) {
      throw Object.assign(new Error('Сценарий обновился. Загрузите диалог ещё раз.'), { status: 409 });
    }
    return data;
  }

  function updateControls() {
    const complete = feedback?.correct === true;
    controls.form.hidden = complete;
    controls.answer.readOnly = paused || pending !== null;
    controls.actions.hidden = paused;
    controls.submit.disabled = paused || pending !== null;
    controls.pause.disabled = pending !== null;
    controls.pausePanel.hidden = !paused || complete;
    controls.hintButton.disabled = askingHint;
    controls.sending.textContent = sending ? 'Проверяем ответ…' : '';
    for (const button of root.querySelectorAll('[data-sensei-reply]')) button.disabled = paused;
    voice?.setDisabled(paused || complete || pending !== null);
    controls.listening.hidden = paused;
  }

  function stopReply() {
    if (!replyPlayback) return;
    const { audio, button } = replyPlayback;
    replyPlayback = null;
    button.textContent = button.dataset.senseiReply === 'opening'
      ? 'Прослушать приветствие' : 'Прослушать ответ Sensei';
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  async function playReply(button) {
    if (paused) return;
    if (voice?.captureActive()) {
      controls.replyStatus.textContent = 'Остановите запись, чтобы прослушать реплику.';
      return;
    }
    const alreadyPlaying = replyPlayback?.button === button;
    stopReply();
    if (alreadyPlaying) return;
    listening?.stopPlayback();
    voice?.stopPlayback();
    controls.replyStatus.textContent = '';
    const audio = controls.replyAudio;
    const job = { audio, button };
    replyPlayback = job;
    button.textContent = 'Остановить озвучивание';
    audio.src = playback[button.dataset.senseiReply].url;
    try {
      await audio.play();
    } catch {
      if (replyPlayback === job) {
        stopReply();
        controls.replyStatus.textContent = 'Не удалось воспроизвести реплику. Попробуйте ещё раз.';
      }
    }
  }

  function closeMedia() {
    stopReply();
    voice?.close();
    listening?.close();
    voice = null;
    listening = null;
  }

  function setPaused(next, focus) {
    if (!controls || pending || feedback?.correct) return;
    paused = next;
    if (paused) {
      stopReply();
      listening?.stopPlayback();
      controls.replyStatus.textContent = '';
    }
    controls.hint.hidden = true;
    controls.hintError.textContent = '';
    updateControls();
    controls[focus].focus();
  }

  function showFeedback() {
    controls.feedback.hidden = !feedback;
    controls.feedback.innerHTML = feedback ? `<div class="feedback${feedback.correct ? '' : ' incorrect'}">
      <p class="feedback-title">${feedback.correct ? 'Заказ принят' : 'Разберём ответ'}</p>
      ${feedback.expected ? `<p class="prompt-ja" lang="ja">${escape(feedback.expected)}</p>` : ''}
      ${feedback.explanation ? `<p>${escape(feedback.explanation)}</p>` : ''}
      ${feedbackSource(feedback.source)}
    </div>` : '';
    controls.closing.innerHTML = feedback?.correct ? line(scene.closing, 'sensei-cafe-response', 'closing') : '';
  }

  function renderScene(focus) {
    closeMedia();
    root.innerHTML = `<section class="sensei-cafe-scene" aria-labelledby="sensei-cafe-title">
      <h2 id="sensei-cafe-title" tabindex="-1">${escape(scene.title)}</h2>
      ${line(scene.opening, 'sensei-cafe-opening', 'opening')}
      <audio preload="none" hidden></audio>
      <div class="sensei-cafe-reply-status" role="status"></div>
      <form class="sensei-cafe-form" aria-labelledby="sensei-cafe-prompt">
        <p id="sensei-cafe-prompt" tabindex="-1">${escape(scene.exercise.prompt)}</p>
        <label for="sensei-cafe-answer">Ваш ответ на японском</label>
        <textarea id="sensei-cafe-answer" lang="ja" maxlength="240" rows="3" required></textarea>
        <div class="sensei-cafe-voice"></div>
        <div class="actions sensei-cafe-actions">
          <button type="submit" class="button primary">Отправить ответ</button>
          ${button('pause', 'Дай подумать')}
        </div>
      </form>
      <section class="sensei-cafe-pause" aria-labelledby="sensei-cafe-pause-title" hidden>
        <h3 id="sensei-cafe-pause-title" tabindex="-1">Пауза</h3>
        <p>Sensei ждёт. Продолжите, когда будете готовы.</p>
        <div class="actions">
          ${button('continue', 'Продолжить', 'primary')}
          ${button('text', 'Ответить текстом')}
          ${button('hint', 'Подсказка')}
        </div>
        <p class="sensei-cafe-hint-status" role="status"></p>
        <p id="sensei-cafe-hint" class="sensei-cafe-hint" tabindex="-1" hidden></p>
        <p class="form-error sensei-cafe-hint-error" role="alert"></p>
      </section>
      <p class="sensei-cafe-sending" role="status"></p>
      <p class="form-error sensei-cafe-error" role="alert" tabindex="-1" hidden></p>
      <div class="sensei-cafe-retry" hidden>${button('retry', 'Повторить отправку')}</div>
      <section class="sensei-cafe-feedback" aria-label="Результат ответа" tabindex="-1" hidden></section>
      <div class="sensei-cafe-closing"></div>
      <div data-sensei-listening></div>
    </section>`;
    const find = selector => root.querySelector(selector);
    controls = {
      form: find('form'), answer: find('textarea'), actions: find('.sensei-cafe-actions'),
      submit: find('[type="submit"]'), pause: find('[data-sensei-cafe-action="pause"]'),
      pausePanel: find('.sensei-cafe-pause'), pauseTitle: find('#sensei-cafe-pause-title'),
      prompt: find('#sensei-cafe-prompt'), hint: find('#sensei-cafe-hint'),
      hintStatus: find('.sensei-cafe-hint-status'), hintError: find('.sensei-cafe-hint-error'),
      hintButton: find('[data-sensei-cafe-action="hint"]'), sending: find('.sensei-cafe-sending'),
      error: find('.sensei-cafe-error'), retry: find('.sensei-cafe-retry'),
      feedback: find('.sensei-cafe-feedback'), closing: find('.sensei-cafe-closing'),
      replyAudio: find('.sensei-cafe-scene > audio'), replyStatus: find('.sensei-cafe-reply-status'),
      listening: find('[data-sensei-listening]'),
    };
    controls.replyAudio.addEventListener('ended', stopReply, events);
    voice = mountSenseiVoice(find('.sensei-cafe-voice'), {
      profileId, request, limits: voiceLimits,
      beforeRecording() {
        stopReply();
        listening?.stopPlayback();
      },
      beforePlayback() {
        stopReply();
        listening?.stopPlayback();
      },
      onTranscript(text) {
        if (!current() || paused || pending || feedback?.correct) return;
        controls.answer.value = text;
        controls.answer.focus();
      },
    });
    if (playback) {
      listening = mountSenseiListening(controls.listening, {
        profileId, request, escape, profileChanged, feedbackSource, initialMode: initialListeningMode,
        beforePlayback() {
          if (paused || voice?.captureActive()) return false;
          stopReply();
          voice?.stopPlayback();
          return true;
        },
      });
      initialListeningMode = undefined;
    }
    showFeedback();
    updateControls();
    if (focus) find('#sensei-cafe-title').focus();
  }

  function loadError(message, focus) {
    closeMedia();
    root.innerHTML = `<p class="form-error" id="sensei-cafe-load-error" role="alert" tabindex="-1">${escape(message)}</p>
      ${profileId ? button('reload', 'Загрузить ещё раз') : ''}`;
    if (focus) root.querySelector('#sensei-cafe-load-error').focus();
  }

  async function load(focus = false) {
    if (!current() || loading) return;
    if (!profileId) {
      loadError('Диалог с Sensei доступен в локальном профиле.', focus);
      return;
    }
    loading = true;
    root.innerHTML = '<p role="status">Загружаем диалог…</p>';
    try {
      const data = await request(path, networkOptions());
      if (!current()) return;
      ({ scene, feedback, playback, voice: voiceLimits, attemptContext, attemptRevision } = verify(data));
      paused = false;
      hint = '';
      askingHint = false;
      renderScene(focus);
      if (conflictDraft?.context === attemptContext && !feedback?.correct) {
        controls.answer.value = conflictDraft.answer;
      }
      conflictDraft = null;
    } catch (error) {
      if (current()) loadError(error.status ? error.message : 'Не удалось загрузить диалог. Проверьте подключение.', focus);
    } finally {
      loading = false;
    }
  }

  async function showHint() {
    if (!controls || !paused || askingHint) return;
    if (hint) {
      controls.hint.hidden = false;
      controls.hint.focus();
      return;
    }
    const active = controls;
    const hintCurrent = () => current() && controls === active;
    askingHint = true;
    controls.hintError.textContent = '';
    controls.hintStatus.textContent = 'Загружаем подсказку…';
    updateControls();
    try {
      const response = await request(path + '?hint=1', networkOptions());
      if (!hintCurrent()) return;
      const data = verify(response);
      if (typeof data.hint !== 'string' || !data.hint.trim()) throw new Error('Сервер не вернул подсказку.');
      hint = data.hint;
      controls.hint.textContent = hint;
      if (paused) {
        controls.hint.hidden = false;
        controls.hint.focus();
      }
    } catch (error) {
      if (hintCurrent() && paused) {
        controls.hintError.textContent = error.status ? error.message : 'Не удалось получить подсказку. Попробуйте ещё раз.';
      }
    } finally {
      if (hintCurrent()) {
        askingHint = false;
        controls.hintStatus.textContent = '';
        updateControls();
      }
    }
  }

  function submissionError(message, retry) {
    controls.error.textContent = message;
    controls.error.hidden = !message;
    controls.retry.hidden = !retry;
    if (retry) controls.retry.querySelector('button').focus();
    else if (message) controls.error.focus();
  }

  async function send() {
    if (!current() || !controls || sending || paused || feedback?.correct) return;
    if (!pending) {
      const answer = controls.answer.value;
      if (!answer.trim() || answer.length > 240) {
        submissionError('Введите ответ длиной до 240 знаков.', false);
        return;
      }
      pending = { profileId, attemptContext, attemptRevision, sceneId: scene.id, version: scene.version,
        exerciseId: scene.exercise.id, answer, requestId: crypto.randomUUID() };
    }
    sending = true;
    stopReply();
    submissionError('', false);
    updateControls();
    try {
      const response = await request(path, { ...networkOptions(), method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pending) });
      if (!current()) return;
      const data = verify(response);
      if (!data.feedback) throw new Error('Сервер не подтвердил результат.');
      pending = null;
      attemptRevision = data.attemptRevision;
      feedback = data.feedback;
      showFeedback();
      controls.feedback.focus();
    } catch (error) {
      if (!current()) return;
      if ([401, 403, 404, 409].includes(error.status)) {
        if (error.code === 'cafe_changed') conflictDraft = { context: attemptContext, answer: controls.answer.value };
        controls.answer.value = '';
        closeMedia();
        scene = null;
        feedback = null;
        controls = null;
        pending = null;
        if (error.status === 409 && !error.profileMismatch) void profileChanged();
        loadError(error.message, true);
      } else if (error.status === 400) {
        pending = null;
        submissionError(error.message, false);
      } else {
        submissionError('Подтверждение потеряно. Можно повторить отправку.', true);
      }
    } finally {
      sending = false;
      if (current() && controls) updateControls();
    }
  }

  root.addEventListener('click', event => {
    const reply = event.target.closest('[data-sensei-reply]');
    if (reply) {
      void playReply(reply);
      return;
    }
    const action = event.target.closest('[data-sensei-cafe-action]')?.dataset.senseiCafeAction;
    if (action === 'reload') void load(true);
    else if (action === 'retry') void send();
    else if (action === 'pause') setPaused(true, 'pauseTitle');
    else if (action === 'continue') setPaused(false, 'prompt');
    else if (action === 'text') setPaused(false, 'answer');
    else if (action === 'hint') void showHint();
  }, events);
  root.addEventListener('submit', event => {
    if (event.target !== controls?.form) return;
    event.preventDefault();
    if (!pending) void send();
  }, events);
  void load();
  return () => {
    controller.abort();
    closeMedia();
  };
}
