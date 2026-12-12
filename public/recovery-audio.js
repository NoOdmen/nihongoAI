const audioPath = /^\/audio\/recovery-[a-z0-9][a-z0-9-]*\.mp3$/u;
const maximumPlaybackMs = 900_000;

export function createRecoveryPlaybackMeasure() {
  let playing = false;
  let seconds = 0;
  return {
    start() {
      playing = true;
    },
    stop(media) {
      playing = false;
      const ranges = media.played;
      if (!ranges) {
        seconds = NaN;
        return;
      }
      for (let index = 0; index < ranges.length; index++) {
        seconds += ranges.end(index) - ranges.start(index);
      }
    },
    read() {
      if (playing) return undefined;
      const milliseconds = Math.floor(seconds * 1000);
      return milliseconds >= 1 && milliseconds <= maximumPlaybackMs ? milliseconds : undefined;
    },
  };
}

export function recoveryAudioTranscript(feedback, audio, escape) {
  if (!audio || feedback.status === 'skipped' || typeof feedback.transcript !== 'string' || !feedback.transcript.trim()) return '';
  return `<p class="recovery-audio-transcript" lang="ja">${escape(feedback.transcript)}</p>
    ${audio.label ? `<p class="meta recovery-audio-credit">${escape(audio.label)}</p>` : ''}`;
}

export function recoveryTextPractice(alternative) {
  const { blockId, skillId } = alternative ?? {};
  const skill = { reading: 'чтения', writing: 'письма' };
  if (typeof blockId !== 'string' || !Object.hasOwn(skill, skillId)) return '';
  return `<a class="text-link" href="#/recovery-practice/${encodeURIComponent(blockId)}">Перейти к практике ${skill[skillId]}</a>`;
}

export function mountRecoveryAudio(root, audio, { heard: initiallyHeard, onHeard, onPlaybackChange, playbackMeasure }) {
  const lifecycle = new AbortController();
  const current = () => !lifecycle.signal.aborted && root.isConnected;
  const valid = audioPath.test(audio?.url ?? '') && Number.isFinite(audio.durationMs) && audio.durationMs > 0;
  let heard = initiallyHeard;
  let playback;
  let error = valid ? '' : 'Запись недоступна. Можно пропустить задание.';
  root.innerHTML = `<div class="recovery-audio-actions">
      <button class="button outline" type="button" data-recovery-audio-action="play">Прослушать</button>
      <button class="button outline" type="button" data-recovery-audio-action="stop" hidden>Остановить</button>
    </div>
    <p class="meta recovery-audio-credit"></p>
    <p class="meta recovery-audio-status" role="status"></p>
    <p class="form-error recovery-audio-error" role="alert" tabindex="-1"></p>`;
  const playButton = root.querySelector('[data-recovery-audio-action="play"]');
  const stopButton = root.querySelector('[data-recovery-audio-action="stop"]');
  const credit = root.querySelector('.recovery-audio-credit');
  const status = root.querySelector('.recovery-audio-status');
  const alert = root.querySelector('.recovery-audio-error');
  credit.textContent = typeof audio?.label === 'string' ? audio.label : '';

  function refresh() {
    playButton.hidden = Boolean(playback);
    playButton.disabled = !valid;
    playButton.textContent = heard ? 'Прослушать ещё раз' : 'Прослушать';
    stopButton.hidden = !playback;
    status.textContent = playback ? 'Воспроизводится запись.' :
      heard ? 'Запись прослушана.' : 'Прослушайте запись до конца, чтобы отправить ответ.';
    alert.textContent = error;
  }

  function stop() {
    if (!playback) return;
    const active = playback;
    playback = null;
    active.events.abort();
    active.media.pause();
    playbackMeasure?.stop(active.media);
    active.media.removeAttribute('src');
    active.media.load();
    active.media.remove();
    if (current()) {
      refresh();
      onPlaybackChange?.(false);
    }
  }

  function fail(active) {
    if (!current() || playback !== active) return;
    const focus = document.activeElement === stopButton;
    error = 'Не удалось воспроизвести запись. Попробуйте ещё раз или пропустите задание.';
    stop();
    if (focus) alert.focus();
  }

  async function play() {
    if (!current() || playback || !valid) return;
    const focused = document.activeElement === playButton;
    const media = document.createElement('audio');
    media.preload = 'none';
    media.hidden = true;
    const active = { media, events: new AbortController() };
    const events = { signal: active.events.signal };
    playback = active;
    playbackMeasure?.start();
    onPlaybackChange?.(true);
    media.addEventListener('ended', () => {
      if (!current() || playback !== active) return;
      const focus = document.activeElement === stopButton;
      heard = true;
      stop();
      onHeard();
      if (focus) playButton.focus();
    }, events);
    media.addEventListener('error', () => fail(active), events);
    media.src = audio.url;
    root.append(media);
    error = '';
    refresh();
    if (focused) stopButton.focus();
    try {
      await media.play();
    } catch {
      fail(active);
    }
  }

  playButton.addEventListener('click', () => void play(), { signal: lifecycle.signal });
  stopButton.addEventListener('click', () => {
    stop();
    playButton.focus();
  }, { signal: lifecycle.signal });
  refresh();
  return () => {
    lifecycle.abort();
    stop();
  };
}
