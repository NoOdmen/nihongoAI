import { mountSpeechObservation } from './speech-observations.js';

const audioTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg', 'audio/mp4'];
const acceptedTypes = new Set(audioTypes.map(type => type.split(';')[0]));
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
function stopTracks(stream) {
  for (const track of stream.getTracks()) {
    if (track.readyState !== 'ended') track.stop();
  }
}

function openRecorder(stream) {
  for (const mimeType of audioTypes) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && !MediaRecorder.isTypeSupported(mimeType)) continue;
    try {
      return new MediaRecorder(stream, { mimeType });
    } catch (error) {
      if (error.name !== 'NotSupportedError') throw error;
    }
  }
  throw new DOMException('Нет поддерживаемого формата аудио.', 'NotSupportedError');
}

export function mountSenseiVoice(root, {
  profileId, request, limits, onTranscript, beforeRecording, beforePlayback, speaking, comparison, capture,
  recognitionTimeout = () => 60000,
}) {
  const { maximumBytes, maximumSeconds, transcription } = limits ?? {};
  const canReview = comparison ? limits?.analysis === true : transcription;
  const canReplace = Boolean(speaking || comparison);
  const reviewLabel = comparison ? 'Сравнить произношение' : speaking ? 'Распознать запись' : 'Распознать на этом устройстве';
  const supported = typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof globalThis.MediaRecorder === 'function' && Number.isSafeInteger(maximumBytes) && maximumBytes > 0 &&
    Number.isFinite(maximumSeconds) && maximumSeconds > 0;
  const canRecord = supported && (!speaking || transcription === true);
  const simultaneous = capture?.requireEchoCancellation === true;
  const noEchoCancellation = 'Не удалось включить эхоподавление. Попробуйте режим «После образца».';
  const interrupted = 'Запись прервалась. Проверьте микрофон и попробуйте ещё раз.';
  const events = new AbortController();
  let disabled = false;
  let opening = null;
  let recording = null;
  let clip = null;
  let lookup = null;
  let transcript = '';
  let observation = null;
  let reviewTicket = null;
  let reviewOnly = false;
  let reviewRejected = false;
  let status = '';
  let error = '';

  root.innerHTML = `<section class="sensei-voice-panel" aria-label="Запись голоса">
    <p class="sensei-voice-title">Запись голоса</p>
    <p class="sensei-voice-status" role="status" tabindex="-1"></p>
    <p class="sensei-voice-error form-error" role="alert" tabindex="-1"></p>
    <audio class="sensei-voice-audio" controls preload="metadata" aria-label="Локальная запись" hidden></audio>
    <div class="sensei-voice-preview" tabindex="-1" hidden>
      <p class="sensei-voice-title">Распознанный текст</p>
      <p class="sensei-voice-transcript" lang="ja"></p>
      <div data-voice-observation hidden></div>
      <p class="sensei-voice-unscored" hidden></p>
      ${speaking ? `<p class="sensei-voice-rejected" role="status" tabindex="-1" hidden>Расшифровка отклонена. Можно прослушать запись или распознать её повторно.</p>
        <button class="button outline" type="button" data-voice="reject" hidden>Распознано неверно</button>
        ${speaking.skipRejected ? '<button class="button outline" type="button" data-voice="skip-rejected" hidden>Пропустить из-за распознавания</button>' : ''}` : ''}
      <button class="button outline" type="button" data-voice="insert">${speaking ? 'Подтвердить распознавание' : 'Вставить текст'}</button>
    </div>
    <div class="sensei-voice-actions">
      <button class="button outline" type="button" data-voice="start">${simultaneous ? 'Начать одновременную запись' : 'Начать запись'}</button>
      <button class="button outline" type="button" data-voice="stop" hidden>Остановить запись</button>
      <button class="button outline" type="button" data-voice="cancel" hidden>Отменить запись</button>
      <button class="button outline" type="button" data-voice="remove" hidden>Удалить запись</button>
      ${canReplace ? '<button class="button outline" type="button" data-voice="replace" hidden>Записать заново</button>' : ''}
      <button class="button outline" type="button" data-voice="recognize" hidden>${reviewLabel}</button>
    </div>
  </section>`;
  const panel = root.querySelector('.sensei-voice-panel');
  const audio = root.querySelector('audio');
  const statusLine = root.querySelector('.sensei-voice-status');
  const errorLine = root.querySelector('.sensei-voice-error');
  const preview = root.querySelector('.sensei-voice-preview');
  const previewText = root.querySelector('.sensei-voice-transcript');
  const updateObservation = mountSpeechObservation(root.querySelector('[data-voice-observation]'));
  const unscored = root.querySelector('.sensei-voice-unscored');
  const rejected = root.querySelector('.sensei-voice-rejected');
  const buttons = new Map([...root.querySelectorAll('[data-voice]')].map(button => [button.dataset.voice, button]));
  const current = () => !events.signal.aborted && root.isConnected;

  function render() {
    if (events.signal.aborted) return;
    panel.hidden = disabled;
    const active = recording !== null && !recording.stopping;
    buttons.get('start').hidden = !canRecord || opening !== null || recording !== null || clip !== null;
    buttons.get('stop').hidden = !active;
    buttons.get('cancel').hidden = opening === null && (!recording || !recording.stopping);
    buttons.get('remove').hidden = clip === null;
    if (canReplace) buttons.get('replace').hidden = clip === null;
    buttons.get('recognize').hidden = !canReview || clip === null;
    buttons.get('recognize').disabled = lookup !== null;
    audio.hidden = clip === null;
    preview.hidden = !transcript;
    previewText.textContent = transcript;
    updateObservation(transcript ? observation : null);
    unscored.hidden = !speaking || !transcript || reviewTicket !== null && !reviewOnly || reviewRejected;
    if (speaking) {
      unscored.textContent = reviewOnly
        ? 'Если расшифровка верна, сохраните отметку для сверки. Она не влияет на оценку.'
        : 'Для этой формулировки пока нет автоматической оценки. Можно записать другой ответ или пропустить.';
      const confirm = buttons.get('insert');
      confirm.hidden = reviewTicket === null;
      confirm.textContent = reviewOnly ? 'Подтвердить и сохранить на сверку' : 'Подтвердить распознавание';
    }
    if (speaking) {
      rejected.hidden = !reviewRejected;
      buttons.get('reject').hidden = !transcript || reviewRejected;
      if (speaking.skipRejected) buttons.get('skip-rejected').hidden = !reviewRejected;
    }
    statusLine.textContent = speaking && transcription !== true
      ? 'Локальное распознавание речи недоступно. Задание можно пропустить.'
      : supported ? status : 'Запись голоса недоступна в этом браузере.';
    errorLine.textContent = error;
  }

  function disposeRecording() {
    if (!recording) return;
    const job = recording;
    recording = null;
    clearTimeout(job.timer);
    job.events.abort();
    job.chunks.length = 0;
    halt(job);
  }

  function halt(job) {
    try {
      if (job.recorder.state !== 'inactive') job.recorder.stop();
      return true;
    } catch {
      return false;
    } finally {
      stopTracks(job.stream);
      if (!job.stopped) {
        job.stopped = true;
        capture?.onStopped?.();
      }
    }
  }

  function clearPreview() {
    transcript = '';
    observation = null;
    reviewTicket = null;
    reviewOnly = false;
    reviewRejected = false;
  }

  function discard() {
    opening = null;
    disposeRecording();
    lookup?.abort();
    lookup = null;
    clearPreview();
    if (clip) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(clip.url);
      clip = null;
    }
    status = '';
    error = '';
    comparison?.clear();
    render();
  }

  function failRecording(message) {
    disposeRecording();
    error = message;
    status = '';
    render();
    if (panel.contains(document.activeElement) || document.activeElement === document.body) errorLine.focus();
  }

  function stopRecording(job, limited = false) {
    if (recording !== job || job.stopping) return;
    job.stopping = true;
    job.limited = limited;
    clearTimeout(job.timer);
    if (!halt(job)) {
      failRecording('Не удалось закончить запись.');
      return;
    }
    status = 'Подготавливаем запись…';
    const focus = document.activeElement === buttons.get('stop');
    render();
    if (focus) statusLine.focus();
  }

  function finishRecording(job) {
    if (recording !== job) return;
    if (!job.stopping) {
      failRecording(interrupted);
      return;
    }
    const focus = panel.contains(document.activeElement);
    const type = job.chunks.find(chunk => chunk.type)?.type || job.recorder.mimeType;
    if (!job.bytes || job.bytes > maximumBytes || !acceptedTypes.has(type.toLowerCase().split(';')[0])) {
      failRecording(job.bytes > maximumBytes ? 'Запись превышает допустимый размер.' : 'Запись пуста или её формат не поддержан.');
      return;
    }
    const blob = new Blob(job.chunks, { type });
    disposeRecording();
    clip = { blob, url: URL.createObjectURL(blob) };
    audio.src = clip.url;
    status = job.limited ? 'Достигнут предел времени. Запись можно прослушать.' : 'Запись можно прослушать.';
    render();
    if (focus) audio.focus();
  }

  function connectRecorder(stream, tracks) {
    const recorder = openRecorder(stream);
    const job = { stream, recorder, events: new AbortController(), chunks: [], bytes: 0 };
    const options = { signal: job.events.signal };
    recording = job;
    for (const track of tracks) {
      track.addEventListener('ended', () => {
        if (recording === job && !job.stopping) failRecording(interrupted);
      }, options);
    }
    recorder.addEventListener('dataavailable', event => {
      if (recording !== job || !event.data.size) return;
      job.bytes += event.data.size;
      if (job.bytes > maximumBytes) {
        failRecording('Запись превышает допустимый размер.');
      } else {
        job.chunks.push(event.data);
      }
    }, options);
    recorder.addEventListener('stop', () => finishRecording(job), options);
    recorder.addEventListener('error', () => failRecording('Не удалось закончить запись.'), options);
    if (capture?.onStarted) {
      recorder.addEventListener('start', () => {
        if (recording !== job || job.stopping || !current()) return;
        capture.onStarted({
          stop: () => stopRecording(job),
          fail(message) {
            if (recording === job && !job.stopping) failRecording(message);
          },
        });
      }, options);
    }
    recorder.start(250);
    if (recording === job) job.timer = setTimeout(() => stopRecording(job, true), maximumSeconds * 1000);
  }

  async function startRecording(focus = document.activeElement === buttons.get('start')) {
    if (!canRecord || !current() || disabled || opening || recording || clip) return;
    beforeRecording?.();
    const ticket = {};
    opening = ticket;
    status = 'Ожидаем доступ к микрофону…';
    error = '';
    render();
    if (focus) statusLine.focus();
    let stream;
    let inputReady = false;
    try {
      let constraints = capture?.audioConstraints?.() ?? true;
      if (simultaneous) constraints = { echoCancellation: { exact: true } };
      else if (capture?.unprocessedAudio) constraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      stream = await navigator.mediaDevices.getUserMedia({ audio: constraints, video: false });
      if (opening !== ticket || disabled || !current()) {
        stopTracks(stream);
        return;
      }
      const tracks = stream.getAudioTracks();
      if (!tracks.length || tracks.some(track => track.readyState !== 'live')) {
        opening = null;
        stopTracks(stream);
        failRecording(interrupted);
        return;
      }
      if (simultaneous && tracks.some(track => track.getSettings().echoCancellation !== true)) {
        opening = null;
        stopTracks(stream);
        failRecording(noEchoCancellation);
        return;
      }
      inputReady = true;
      connectRecorder(stream, tracks);
      opening = null;
      if (recording) status = 'Идёт запись.';
      render();
      if (recording && document.activeElement === statusLine) buttons.get('stop').focus();
    } catch (exception) {
      if (stream) stopTracks(stream);
      if (opening !== ticket) return;
      opening = null;
      const message = {
        NotAllowedError: 'Не удалось получить разрешение на микрофон.',
        NotFoundError: 'Микрофон не найден.',
        NotSupportedError: 'Поддерживаемый формат аудио недоступен.',
      }[exception.name] ?? 'Не удалось начать запись.';
      failRecording(simultaneous && !inputReady ? noEchoCancellation : message);
    }
  }

  async function recognize() {
    if (!current() || disabled || !canReview || !clip || lookup) return;
    const task = new AbortController();
    const focused = panel.contains(document.activeElement);
    lookup = task;
    clearPreview();
    status = comparison ? 'Сравниваем записи…' : 'Распознаём запись…';
    error = '';
    comparison?.clear();
    render();
    let focusError = false;
    try {
      const { blob } = clip;
      const signal = AbortSignal.any([task.signal, AbortSignal.timeout(recognitionTimeout())]);
      const preview = comparison?.compare ?? speaking?.preview;
      const data = preview ? await preview(blob, signal) : await request('sensei-cafe/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': blob.type, 'X-Nihongo-Profile-Id': profileId },
        body: blob,
        signal,
      });
      if (!current() || disabled || lookup !== task) return;
      if (comparison) {
        comparison.show(data);
        status = '';
        return;
      }
      if (data?.profileId !== profileId || typeof data.text !== 'string' || !data.text.isWellFormed() || !data.text.trim()) {
        throw new Error('Проверьте ответ распознавания.');
      }
      if (speaking) {
        const needsReview = data.reviewOnly === true;
        if (needsReview ? typeof data.ticket !== 'string' || !uuid.test(data.ticket) :
          data.ticket !== null && (typeof data.ticket !== 'string' || !data.ticket.trim())) {
          throw new Error('Сервер не подтвердил возможность оценки.');
        }
        reviewTicket = data.ticket;
        reviewOnly = needsReview;
      }
      transcript = data.text.trim();
      observation = data.observation ?? null;
      previewText.lang = data.language === 'ru' ? 'ru' : data.language === 'mixed' ? 'mul' : 'ja';
      status = '';
    } catch (exception) {
      if (!current() || disabled || lookup !== task) return;
      if (speaking && exception.status === 409) {
        speaking.onStale(exception.message);
        return;
      }
      status = '';
      const fallback = speaking ? 'Не удалось распознать запись. Попробуйте ещё раз, запишите другой ответ или пропустите задание.'
        : 'Не удалось распознать запись. Попробуйте ещё раз или продолжите текстом.';
      error = comparison ? 'Не удалось выполнить сравнение. Запись можно прослушать или попробовать сравнить ещё раз.'
        : exception.status && exception.message ? exception.message : fallback;
      focusError = true;
    } finally {
      if (lookup === task) {
        lookup = null;
        render();
        if (focused && (panel.contains(document.activeElement) || document.activeElement === document.body)) {
          if (focusError) errorLine.focus();
          else if (transcript) (speaking && reviewTicket === null ? preview : buttons.get('insert')).focus();
        }
      }
    }
  }

  audio.addEventListener('play', () => beforePlayback?.(), { signal: events.signal });
  panel.addEventListener('click', event => {
    const action = event.target.closest('[data-voice]')?.dataset.voice;
    if (disabled) return;
    if (action === 'start') void startRecording();
    else if (action === 'stop' && recording) stopRecording(recording);
    else if (action === 'cancel' || action === 'remove') {
      discard();
      buttons.get('start').focus();
    } else if (action === 'replace') {
      discard();
      void startRecording(true);
    } else if (action === 'recognize') void recognize();
    else if (action === 'reject' && transcript && !reviewRejected) {
      reviewRejected = true;
      reviewTicket = null;
      reviewOnly = false;
      observation = null;
      render();
      rejected.focus();
    } else if (action === 'skip-rejected' && reviewRejected) speaking.skipRejected();
    else if (action === 'insert' && transcript) {
      if (speaking) {
        const ticket = reviewTicket;
        if (ticket === null) return;
        discard();
        speaking.confirm(ticket);
        return;
      }
      observation = null;
      updateObservation(null);
      status = 'Текст вставлен в черновик. Его можно отредактировать.';
      onTranscript(transcript);
      render();
    }
  }, { signal: events.signal });
  render();
  return {
    setDisabled(next) {
      const value = Boolean(next);
      if (disabled === value) return;
      disabled = value;
      if (disabled) discard();
      else render();
    },
    discard,
    captureActive: () => opening !== null || recording !== null,
    stopPlayback: () => audio.pause(),
    close() {
      discard();
      events.abort();
      panel.remove();
    },
  };
}

export function mountRecoverySpeaking(root, { profileId, request, limits, version, exerciseId, revision, blockId,
  onConfirm, onSkipRejected, onStale }) {
  const binding = blockId ? { 'X-Nihongo-Block-Id': blockId } : { 'X-Nihongo-Revision': String(revision) };
  return mountSenseiVoice(root, {
    profileId, limits,
    speaking: {
      preview(blob, signal) {
        return request('recovery/speaking-preview', {
          method: 'POST',
          headers: {
            'Content-Type': blob.type,
            'X-Nihongo-Profile-Id': profileId,
            'X-Nihongo-Version': version,
            'X-Nihongo-Exercise-Id': exerciseId,
            ...binding,
          },
          body: blob,
          signal,
        });
      },
      confirm: onConfirm,
      skipRejected: onSkipRejected,
      onStale,
    },
  });
}
