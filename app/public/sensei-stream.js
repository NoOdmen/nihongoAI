import { openSenseiStreamCapture, supportsSenseiStreamCapture } from './sensei-stream-capture.js';
import { mountSpeechObservation } from './speech-observations.js';

const endpoint = 'sensei-conversation/stream';
const cleanupKey = 'nihongo-sensei-stream-cleanup';
const maximumQueuedChunks = 24;
const pollIntervalMs = 700;
const requestTimeoutMs = 2500;
const finishTimeoutMs = 75000;
const mixedFinishTimeoutMs = 95000;
const transient = error => !error.status || [408, 429, 500, 502, 503, 504].includes(error.status);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const voiceLanguages = new Set(['ja', 'ru', 'mixed']);
const validLanguage = value => voiceLanguages.has(value) ? value : 'ja';

function readCleanup() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(cleanupKey));
    if (uuid.test(saved?.streamId ?? '') && uuid.test(saved.sessionId) &&
        ['profileId', 'version', 'stepId'].every(key => typeof saved[key] === 'string' && saved[key])) {
      return { ...saved, language: validLanguage(saved.language) };
    }
  } catch {
    // A blocked or empty storage does not prevent immediate cancellation.
  }
  return null;
}

function writeCleanup(value) {
  try {
    if (value) sessionStorage.setItem(cleanupKey, JSON.stringify(value));
    else sessionStorage.removeItem(cleanupKey);
  } catch {
    // In this case only the immediate request can clean up the server stream.
  }
}

export function mountSenseiStream(root, {
  request, binding, recognitionLanguage, recognitionAudioConstraints, beforeStart, onActive, onText, onStale,
}) {
  const lifecycle = new AbortController();
  const supported = supportsSenseiStreamCapture();
  let disabled = false;
  let job = null;
  const savedCleanup = readCleanup();
  if (savedCleanup && savedCleanup.profileId !== binding.profileId) writeCleanup(null);
  let cleanup = savedCleanup?.profileId === binding.profileId ? cancelRemote(savedCleanup) : Promise.resolve();
  let problem = '';

  root.innerHTML = `<section class="sensei-voice-panel sensei-stream-panel" aria-label="Потоковая запись">
    <p class="sensei-voice-title">Потоковая запись</p>
    <p class="meta">После запуска аудио сразу передаётся локальному серверу NihongoAI для распознавания.</p>
    <p class="sensei-voice-status" role="status" tabindex="-1"></p>
    <p class="sensei-voice-error form-error" role="alert" tabindex="-1"></p>
    <div class="sensei-stream-preview" data-stream-draft hidden>
      <p class="sensei-voice-title">Предварительный текст</p>
      <p lang="ja" data-stream-partial></p>
    </div>
    <div class="sensei-stream-preview" data-stream-final hidden>
      <p class="sensei-voice-title">Распознанный текст</p>
      <p lang="ja" data-stream-text></p>
      <div data-stream-observation hidden></div>
    </div>
    <div class="sensei-voice-actions">
      <button class="button outline" type="button" data-stream="start">Говорить в потоке</button>
      <button class="button primary" type="button" data-stream="finish" hidden>Закончить реплику</button>
      <button class="button outline" type="button" data-stream="cancel" hidden>Отменить поток</button>
      <button class="button primary" type="button" data-stream="insert" hidden>Вставить текст</button>
    </div>
  </section>`;
  const find = selector => root.querySelector(selector);
  const panel = find('.sensei-stream-panel');
  const status = find('[role="status"]');
  const errorLine = find('[role="alert"]');
  const draft = find('[data-stream-draft]');
  const partial = find('[data-stream-partial]');
  const preview = find('[data-stream-final]');
  const text = find('[data-stream-text]');
  const updateObservation = mountSpeechObservation(find('[data-stream-observation]'));
  const start = find('[data-stream="start"]');
  const finish = find('[data-stream="finish"]');
  const cancel = find('[data-stream="cancel"]');
  const insert = find('[data-stream="insert"]');
  const current = active => job === active && !active.controller.signal.aborted && root.isConnected;
  const setText = (node, value) => {
    if (node.textContent !== value) node.textContent = value;
  };

  function render() {
    panel.hidden = disabled;
    const phase = job?.phase;
    start.hidden = !supported || Boolean(job);
    finish.hidden = !['listening', 'limit'].includes(phase);
    cancel.hidden = !job;
    insert.hidden = phase !== 'done';
    draft.hidden = !['listening', 'limit', 'finishing'].includes(phase);
    const language = job?.language === 'mixed' ? 'mul' : job?.language ?? 'ja';
    partial.lang = job?.partial ? language : 'ru';
    text.lang = language;
    setText(partial, job?.partial || 'Текст появится по мере распознавания.');
    preview.hidden = phase !== 'done';
    setText(text, job?.text ?? '');
    updateObservation(phase === 'done' ? job.observation : null);
    setText(status, !supported ? 'Потоковая запись недоступна в этом браузере.' : {
      opening: 'Подключаем микрофон…',
      listening: 'Говорите. Закончив, нажмите «Закончить реплику».',
      limit: 'Достигнут предел записи. Нажмите «Закончить реплику», чтобы получить текст.',
      finishing: 'Получаем окончательный текст…',
      done: 'Проверьте текст перед вставкой в поле ответа.',
    }[phase] ?? '');
    setText(errorLine, problem);
  }

  function signalFor(active) {
    return AbortSignal.any([active.controller.signal, AbortSignal.timeout(requestTimeoutMs)]);
  }

  function post(active, action) {
    return request(endpoint, {
      method: 'POST', cache: 'no-store', signal: signalFor(active),
      headers: { 'Content-Type': 'application/json', 'X-Nihongo-Voice-Language': active.language },
      body: JSON.stringify({ ...binding, action, streamId: active.id, language: active.language,
        ...(action === 'finish' ? { sequence: active.sequence } : {}) }),
    });
  }

  function cancelRemote({ streamId, profileId, version, sessionId, stepId, language }) {
    return request(endpoint, {
      method: 'POST', cache: 'no-store', keepalive: true, signal: AbortSignal.timeout(requestTimeoutMs),
      headers: { 'Content-Type': 'application/json', 'X-Nihongo-Voice-Language': language },
      body: JSON.stringify({ action: 'cancel', streamId, profileId, version, sessionId, stepId, language }),
    }).then(data => {
      if (data?.profileId === profileId && data.sessionId === sessionId && data.stepId === stepId && data.stream === null &&
          readCleanup()?.streamId === streamId) writeCleanup(null);
    }).catch(() => {});
  }

  async function replayOnce(active, attempt) {
    try {
      return await attempt();
    } catch (error) {
      if (!current(active) || !transient(error)) throw error;
      return attempt();
    }
  }

  function release(active, tellServer) {
    active.controller.abort();
    clearInterval(active.poll);
    clearTimeout(active.finishTimer);
    active.capture?.close();
    active.capture = null;
    active.queue.length = 0;
    if (tellServer && active.startSent) {
      // The cancellation is independent of the aborted uploads and carries no audio.
      active.startSent = false;
      const record = { ...binding, streamId: active.id, language: active.language };
      writeCleanup(record);
      cleanup = cancelRemote(record);
    }
  }

  function discard() {
    const active = job;
    job = null;
    problem = '';
    if (active) {
      active.observation = null;
      release(active, true);
      onActive(false);
    }
    render();
  }

  function fail(active, error) {
    if (!current(active)) return;
    const hadFocus = panel.contains(document.activeElement);
    discard();
    if ([401, 403, 409].includes(error.status)) {
      onStale(error);
      return;
    }
    problem = error.status || error.local
      ? error.message : 'Поток прервался. Можно попробовать ещё раз или ответить текстом.';
    render();
    if (hadFocus) errorLine.focus();
  }

  function localError(message) {
    return Object.assign(new Error(message), { local: true });
  }

  function accept(active, data, expected) {
    if (data?.profileId !== binding.profileId || data.sessionId !== binding.sessionId || data.stepId !== binding.stepId) {
      throw Object.assign(new Error('Реплика разговора изменилась. Загрузите текущий шаг.'), {
        status: 409, otherProfile: typeof data?.profileId === 'string' && data.profileId !== binding.profileId,
      });
    }
    const stream = data.stream;
    if (stream?.id !== active.id || stream.nextSequence !== expected || typeof stream.partial !== 'string' ||
        !['listening', 'finishing', 'done', 'error'].includes(stream.status)) {
      throw localError('Не удалось подтвердить потоковую запись. Попробуйте ещё раз или ответьте текстом.');
    }
    if ((data.language !== undefined && data.language !== active.language) ||
        (stream.language !== undefined && stream.language !== active.language)) {
      throw localError('Сервер вернул поток с другим языком распознавания.');
    }
    if (stream.status === 'error') {
      throw localError(stream.message || 'Распознавание прервалось. Попробуйте ещё раз или ответьте текстом.');
    }
    if (['done', 'finishing'].includes(stream.status) && !active.finishSent) {
      throw localError('Поток завершился раньше времени. Попробуйте ещё раз или ответьте текстом.');
    }
    active.partial = stream.partial;
    if (stream.status === 'done') {
      if (typeof stream.text !== 'string' || !stream.text.trim()) {
        throw localError('Не удалось распознать речь. Попробуйте ещё раз или ответьте текстом.');
      }
      const focused = panel.contains(document.activeElement) || document.activeElement === document.body;
      active.phase = 'done';
      active.text = stream.text.trim();
      active.observation = stream.observation ?? null;
      active.partial = '';
      release(active, false);
      render();
      if (focused) insert.focus();
      return;
    }
    render();
  }

  function pushChunk(active, chunk) {
    const sequence = active.sequence;
    return replayOnce(active, () => request(endpoint + '/chunk', {
      method: 'POST', cache: 'no-store', signal: signalFor(active), body: chunk,
      headers: {
        'Content-Type': 'audio/pcm',
        'X-Nihongo-Profile-Id': binding.profileId,
        'X-Nihongo-Version': binding.version,
        'X-Nihongo-Session-Id': binding.sessionId,
        'X-Nihongo-Step-Id': binding.stepId,
        'X-Nihongo-Voice-Language': active.language,
        'X-Nihongo-Voice-Stream': active.id,
        'X-Nihongo-Chunk-Sequence': String(sequence),
      },
    }));
  }

  function reachLimit(active) {
    active.captureLimited = true;
    active.capture?.close();
    active.capture = null;
    active.queue.length = 0;
    if (active.phase === 'finishing') active.readyToFinish = true;
    else active.phase = 'limit';
    render();
  }

  async function pump(active) {
    if (!current(active) || !active.started || active.pumping) return;
    active.pumping = true;
    try {
      while (current(active)) {
        if (active.readyToFinish && !active.queue.length && !active.finishSent) {
          active.finishSent = true;
          const response = await replayOnce(active, () => post(active, 'finish'));
          if (current(active)) accept(active, response, active.sequence);
        } else if (active.pollDue) {
          active.pollDue = false;
          let response;
          try {
            response = await post(active, 'status');
          } catch (error) {
            if (!transient(error) || error.status === 503) throw error;
            continue;
          } finally {
            active.pollDue = false;
          }
          if (current(active)) accept(active, response, active.sequence);
        } else if (active.queue.length) {
          let response;
          try {
            response = await pushChunk(active, active.queue[0]);
          } catch (error) {
            if (error.status !== 413) throw error;
            if (current(active)) reachLimit(active);
            continue;
          }
          if (current(active)) {
            accept(active, response, active.sequence + 1);
            active.sequence += 1;
            active.queue.shift();
          }
        } else {
          break;
        }
      }
    } catch (error) {
      fail(active, error);
    } finally {
      active.pumping = false;
    }
  }

  function receiveChunk(active, chunk) {
    if (!current(active) || active.captureLimited) return;
    if (!(chunk instanceof ArrayBuffer) || !chunk.byteLength || chunk.byteLength > 16000 || chunk.byteLength % 2) {
      fail(active, localError('Не удалось подготовить звук. Попробуйте ещё раз или ответьте текстом.'));
      return;
    }
    if (active.queue.length >= maximumQueuedChunks) {
      fail(active, localError('Связь с локальным сервером слишком медленная. Попробуйте ещё раз или ответьте текстом.'));
      return;
    }
    active.queue.push(chunk);
    void pump(active);
  }

  async function open() {
    if (disabled || job || !supported) return;
    if (!beforeStart()) {
      problem = 'Остановите ручную запись, чтобы начать поток.';
      render();
      errorLine.focus();
      return;
    }
    const active = {
      id: crypto.randomUUID(), controller: new AbortController(), phase: 'opening', sequence: 0,
      language: validLanguage(recognitionLanguage?.()), partial: '', queue: [],
    };
    problem = '';
    job = active;
    onActive(true);
    render();
    cancel.focus();
    try {
      const handshake = cleanup.then(async () => {
        const stopped = readCleanup();
        if (stopped?.profileId === binding.profileId && current(active)) await cancelRemote(stopped);
        if (!current(active)) return;
        active.startSent = true;
        const response = await replayOnce(active, () => post(active, 'start'));
        if (!current(active)) return;
        accept(active, response, 0);
        active.started = true;
        active.poll = setInterval(() => {
          active.pollDue = true;
          void pump(active);
        }, pollIntervalMs);
        void pump(active);
      });
      const microphone = openSenseiStreamCapture({
        signal: active.controller.signal,
        audioConstraints: recognitionAudioConstraints?.(active.language),
        onChunk: chunk => receiveChunk(active, chunk),
        onError: () => fail(active, localError('Запись прервалась. Попробуйте ещё раз или ответьте текстом.')),
      }).then(capture => {
        if (!current(active) || active.captureLimited) capture.close();
        else active.capture = capture;
      });
      await Promise.all([handshake, microphone]);
      if (!current(active)) return;
      const focused = document.activeElement === cancel;
      if (!active.captureLimited) active.phase = 'listening';
      render();
      if (focused) finish.focus();
    } catch (error) {
      const messages = {
        NotAllowedError: 'Не удалось получить разрешение на микрофон.',
        NotFoundError: 'Микрофон не найден.',
      };
      fail(active, messages[error.name] ? localError(messages[error.name]) : error);
    }
  }

  async function end() {
    const active = job;
    if (disabled || !['listening', 'limit'].includes(active?.phase)) return;
    active.phase = 'finishing';
    render();
    cancel.focus();
    active.finishTimer = setTimeout(() => {
      fail(active, localError('Не удалось вовремя получить окончательный текст. Попробуйте ещё раз или ответьте текстом.'));
    }, active.language === 'mixed' ? mixedFinishTimeoutMs : finishTimeoutMs);
    try {
      await active.capture?.stop();
      if (!current(active)) return;
      active.capture = null;
      active.readyToFinish = true;
      void pump(active);
    } catch (error) {
      if (!active.captureLimited) fail(active, error);
    }
  }

  panel.addEventListener('click', event => {
    const action = event.target.closest('[data-stream]')?.dataset.stream;
    if (disabled) return;
    if (action === 'start') void open();
    else if (action === 'finish') void end();
    else if (action === 'cancel') {
      discard();
      start.focus();
    } else if (action === 'insert' && job?.phase === 'done') {
      const recognized = job.text;
      discard();
      onText(recognized);
    }
  }, { signal: lifecycle.signal });
  window.addEventListener('pagehide', discard, { signal: lifecycle.signal });
  render();
  return {
    setDisabled(next) {
      if (disabled === next) return;
      disabled = next;
      if (disabled) discard();
      else render();
    },
    close() {
      lifecycle.abort();
      discard();
      panel.remove();
    },
  };
}
