import { mountSenseiVoice } from './sensei-voice.js';

const speedKey = 'nihongo-phonetics-speed';
const speeds = [0.75, 1, 1.15];
const speedText = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const timeText = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
const percentage = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 });
const isText = value => typeof value === 'string' && Boolean(value.trim());
const samplePath = /^\/audio\/phonetics-[a-z0-9][a-z0-9-]*\.wav$/u;

function readSpeed() {
  try {
    const saved = Number(localStorage.getItem(speedKey));
    if (speeds.includes(saved)) return saved;
  } catch {
    // Continue with the normal speed when the browser blocks storage.
  }
  return 1;
}

function saveSpeed(speed) {
  try {
    localStorage.setItem(speedKey, String(speed));
  } catch {
    // The chosen speed stays available for this visit.
  }
}

function validWord(word) {
  return isText(word?.id) && isText(word.ja) && isText(word.ru) && isText(word.source?.title) &&
    samplePath.test(word.audio?.url ?? '') && isText(word.audio.label) &&
    Number.isFinite(word.audio.durationMs) && Array.isArray(word.segment) && word.segment.length === 2 &&
    word.segment.every(Number.isSafeInteger) && word.segment[0] >= 0 && word.segment[1] > word.segment[0] &&
    word.segment[1] <= word.audio.durationMs;
}

function validPair(pair) {
  return isText(pair?.id) && isText(pair.title) && isText(pair.focus) && isText(pair.instructions) &&
    Array.isArray(pair.words) && pair.words.length >= 2 && pair.words.every(validWord) &&
    new Set(pair.words.map(word => word.id)).size === pair.words.length;
}

function playbackAt(word, speed) {
  const playback = word.playback?.[String(speed)];
  return samplePath.test(playback?.url ?? '') && Number.isFinite(playback.durationMs) && playback.durationMs > 0
    ? playback : null;
}

function readSegment(buffer, [startMs, endMs]) {
  const bytes = new Uint8Array(buffer);
  const input = new DataView(buffer);
  const text = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (bytes.length < 44 || text(0) !== 'RIFF' || text(8) !== 'WAVE') throw new Error('Некорректный эталон.');
  let format;
  let data;
  for (let cursor = 12; cursor + 8 <= bytes.length;) {
    const length = input.getUint32(cursor + 4, true);
    const offset = cursor + 8;
    if (offset + length > bytes.length) throw new Error('Некорректный эталон.');
    if (text(cursor) === 'fmt ' && length >= 16) format = offset;
    if (text(cursor) === 'data') data = { offset, length };
    cursor = offset + length + (length % 2);
  }
  if (!format || !data || input.getUint16(format, true) !== 1 || input.getUint16(format + 2, true) !== 1 ||
      input.getUint32(format + 4, true) !== 16000 || input.getUint16(format + 12, true) !== 2 ||
      input.getUint16(format + 14, true) !== 16) throw new Error('Формат эталона не поддержан.');

  const start = startMs * 32;
  const end = Math.min(endMs * 32, data.length);
  if (end <= start) throw new Error('Пределы фрагмента некорректны.');
  const segment = new Uint8Array(44 + end - start);
  const header = new DataView(segment.buffer);
  const write = (value, position) => segment.set([...value].map(character => character.charCodeAt(0)), position);
  write('RIFF', 0);
  header.setUint32(4, segment.length - 8, true);
  write('WAVEfmt ', 8);
  header.setUint32(16, 16, true);
  segment.set(bytes.subarray(format, format + 16), 20);
  write('data', 36);
  header.setUint32(40, end - start, true);
  segment.set(bytes.subarray(data.offset + start, data.offset + end), 44);
  return new Blob([segment], { type: 'audio/wav' });
}

function safeSourceLink(source, escape) {
  try {
    const url = new URL(source.url);
    if (url.protocol === 'https:') {
      return `<a class="text-link" href="${escape(url.href)}" target="_blank" rel="noopener noreferrer">${escape(source.title)}</a>`;
    }
  } catch {
    return escape(source.title);
  }
  return escape(source.title);
}

const repeatPrompt = 'Произнесите одно слово ещё раз.';
const explanations = {
  quiet: 'Запись слишком тихая для сравнения. Попробуйте произнести слово ближе к микрофону.',
  clipped: 'Запись перегружена. Попробуйте произнести слово чуть дальше от микрофона.',
  'too-short': 'Запись слишком короткая для сравнения. Попробуйте произнести слово целиком.',
  'too-long': 'Запись слишком длинная для сравнения. ' + repeatPrompt,
  'invalid-references': 'Эталон для этой пары сейчас недоступен.',
  'unseparated-references': 'Для этой пары пока нет достаточно различимых эталонов.',
  'reference-echo': 'В микрофоне слышен образец. Попробуйте в наушниках или в режиме «После образца».',
};

export function mountPhonetics(root, { profileId, request, escape }) {
  const lifecycle = new AbortController();
  const events = { signal: lifecycle.signal };
  const current = () => !lifecycle.signal.aborted && root.isConnected;
  let data;
  let pairIndex = 0;
  let wordIndex = 0;
  let speed = readSpeed();
  let mode = 'after';
  let heard = false;
  let reference;
  let finishTail = null;
  let recorder;
  let controls;
  let error = '';

  const pair = () => data.pairs[pairIndex];
  const word = () => pair().words[wordIndex];

  function updateReference() {
    if (!controls) return;
    controls.whole.disabled = Boolean(reference);
    controls.segment.disabled = Boolean(reference);
    controls.stop.hidden = !reference;
    if (reference) controls.status.textContent = reference.text;
    else if (finishTail !== null) controls.status.textContent = 'Образец закончился. Завершаем запись…';
    else if (mode === 'simultaneous') {
      controls.status.textContent = playbackAt(word(), speed) ? 'Запустите запись, чтобы произнести слово одновременно с образцом.'
        : 'Для этой скорости нет подготовленного образца.';
    } else controls.status.textContent = heard ? 'Можно записать своё произношение.' : 'Прослушайте слово целиком, затем повторите его.';
    controls.error.textContent = error;
  }

  function stopSample() {
    if (!reference) return;
    const job = reference;
    reference = null;
    job.controller.abort();
    job.media.pause();
    job.media.removeAttribute('src');
    job.media.load();
    job.media.remove();
    if (job.url) URL.revokeObjectURL(job.url);
    if (current()) updateReference();
  }

  function stopFollowing() {
    clearTimeout(finishTail);
    finishTail = null;
    stopSample();
    if (current()) updateReference();
  }

  function failSample(job) {
    if (!current() || reference !== job) return;
    const focus = document.activeElement === controls.stop;
    if (job.capture) {
      job.capture.fail('Не удалось воспроизвести образец. Одновременная запись отменена.');
      return;
    }
    error = 'Не удалось прослушать образец. Попробуйте ещё раз.';
    stopSample();
    if (focus) controls.error.focus();
  }

  async function playSample(segment, capture, recordingSpeed = speed) {
    if (!current() || !data || reference) return;
    if (!capture && recorder.captureActive()) {
      error = 'Остановите запись, чтобы прослушать образец.';
      updateReference();
      return;
    }
    recorder.stopPlayback();
    error = '';
    const example = word();
    const prepared = !segment && mode === 'simultaneous';
    const choice = prepared ? playbackAt(example, recordingSpeed) : null;
    if (prepared && !choice) {
      if (capture) capture.fail('Для этой скорости нет подготовленного образца.');
      else {
        error = 'Для этой скорости нет подготовленного образца.';
        updateReference();
      }
      return;
    }
    const focused = document.activeElement === (segment ? controls.segment : controls.whole);
    const media = document.createElement('audio');
    media.preload = 'none';
    media.hidden = true;
    const job = { media, segment, capture, controller: new AbortController(),
      text: segment ? 'Загружаем фрагмент…' : 'Воспроизводится слово.' };
    const options = { signal: job.controller.signal };
    reference = job;
    controls.sample.append(media);
    media.addEventListener('ended', () => {
      if (!current() || reference !== job) return;
      const focus = document.activeElement === controls.stop;
      if (capture) {
        finishTail = setTimeout(() => {
          finishTail = null;
          capture.stop();
          updateReference();
        }, 300);
      } else if (!segment && mode === 'after') {
        heard = true;
        recorder.setDisabled(false);
      }
      stopSample();
      if (focus) (segment ? controls.segment : controls.whole).focus();
    }, options);
    media.addEventListener('error', () => failSample(job), options);
    updateReference();
    if (focused) controls.stop.focus();
    try {
      if (segment) {
        const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(8000)]);
        const response = await fetch(example.audio.url, { signal });
        if (!response.ok) throw new Error('Эталон недоступен.');
        const bytes = await response.arrayBuffer();
        if (!current() || reference !== job) return;
        job.url = URL.createObjectURL(readSegment(bytes, example.segment));
        job.text = 'Воспроизводится выделенный фрагмент.';
      }
      media.src = job.url ?? choice?.url ?? example.audio.url;
      if (!prepared) {
        media.defaultPlaybackRate = speed;
        media.playbackRate = speed;
      }
      updateReference();
      await media.play();
    } catch {
      failSample(job);
    }
  }

  function showResult(result, selectedPair) {
    if (result?.profileId !== profileId || !['matched', 'unclear'].includes(result.status)) {
      throw new Error('Сервер не подтвердил сравнение.');
    }
    const closest = selectedPair.words.find(example => example.id === result.closest);
    if (result.status === 'matched' && !closest) throw new Error('Образец не найден.');
    const message = result.status === 'matched'
      ? `По этому признаку запись ближе к образцу «${closest.ja}».`
      : explanations[result.reason] ?? 'Не удалось надёжно сравнить выделенный звук. ' + repeatPrompt;
    const ratio = Number.isFinite(result.ratio) && result.ratio >= 0 && result.ratio <= 1
      ? `<p class="meta">Доля фрагмента в активной части слова ${escape(percentage.format(result.ratio))}.</p>` : '';
    controls.result.innerHTML = `<p><strong>${escape(message)}</strong></p><p class="meta">${escape(selectedPair.focus)}</p>${ratio}`;
  }

  function renderSelection(focus) {
    recorder?.close();
    recorder = null;
    stopFollowing();
    heard = false;
    error = '';
    const selectedPair = pair();
    const selectedWord = word();
    const simultaneous = mode === 'simultaneous';
    const recordingSpeed = speed;
    const range = selectedWord.segment.map(ms => timeText.format(ms / 1000)).join('–');
    root.innerHTML = `<section class="phonetics-panel narrow" aria-labelledby="phonetics-pair-title">
      <div class="phonetics-settings">
        <label for="phonetics-pair">Упражнение</label>
        <select id="phonetics-pair">${data.pairs.map((item, index) =>
          `<option value="${index}"${index === pairIndex ? ' selected' : ''}>${escape(item.title)}</option>`).join('')}</select>
        <label for="phonetics-word">Слово-образец</label>
        <select id="phonetics-word">${selectedPair.words.map((item, index) =>
          `<option value="${index}"${index === wordIndex ? ' selected' : ''}>${escape(item.ja)} · ${escape(item.ru)}</option>`).join('')}</select>
        <label for="phonetics-speed">Скорость образца</label>
        <select id="phonetics-speed">${speeds.map(value =>
          `<option value="${value}"${value === speed ? ' selected' : ''}>${escape(speedText.format(value))}×</option>`).join('')}</select>
        <label for="phonetics-mode">Режим повторения</label>
        <select id="phonetics-mode">
          <option value="after"${!simultaneous ? ' selected' : ''}>После образца</option>
          <option value="simultaneous"${simultaneous ? ' selected' : ''}>Одновременно</option>
        </select>
      </div>
      <h2 id="phonetics-pair-title">${escape(selectedPair.title)}</h2>
      <p>${escape(selectedPair.instructions)}</p>
      <article class="phonetics-sample" aria-label="Образец произношения">
        <p class="utterance-ja" lang="ja">${escape(selectedWord.ja)}</p>
        <p>${escape(selectedWord.ru)}</p>
        <p class="meta">${escape(selectedPair.focus)} · ${escape(range)} с</p>
        <div class="phonetics-actions">
          <button class="button outline" type="button" data-phonetics-action="whole">Прослушать слово</button>
          <button class="button outline" type="button" data-phonetics-action="segment">Прослушать фрагмент</button>
          <button class="button outline" type="button" data-phonetics-action="stop" hidden>Остановить образец</button>
        </div>
        <p class="meta phonetics-source">${escape(selectedWord.audio.label)} · ${safeSourceLink(selectedWord.source, escape)}</p>
      </article>
      <p class="phonetics-reference-status" role="status"></p>
      <p class="form-error phonetics-reference-error" role="alert" tabindex="-1"></p>
      ${data.voice.analysis ? '' : '<p class="meta">Сравнение записи сейчас недоступно. Записать и прослушать себя можно локально.</p>'}
      <div class="phonetics-recorder"></div>
      <div class="phonetics-result" role="status"></div>
    </section>`;
    const find = selector => root.querySelector(selector);
    controls = {
      whole: find('[data-phonetics-action="whole"]'), segment: find('[data-phonetics-action="segment"]'),
      stop: find('[data-phonetics-action="stop"]'), sample: find('.phonetics-sample'),
      status: find('.phonetics-reference-status'), error: find('.phonetics-reference-error'), result: find('.phonetics-result'),
    };
    recorder = mountSenseiVoice(find('.phonetics-recorder'), {
      profileId, limits: data.voice, beforeRecording: stopFollowing, beforePlayback: stopSample,
      ...(simultaneous ? { capture: {
        requireEchoCancellation: true,
        onStarted: capture => void playSample(false, capture, recordingSpeed),
        onStopped: stopFollowing,
      } } : {}),
      comparison: {
        clear() { controls.result.replaceChildren(); },
        show(result) { showResult(result, selectedPair); },
        compare(blob, signal) {
          return request('phonetics/compare', {
            method: 'POST',
            headers: {
              'Content-Type': blob.type, 'X-Nihongo-Profile-Id': profileId, 'X-Nihongo-Version': data.version,
              'X-Nihongo-Pair-Id': selectedPair.id, 'X-Nihongo-Word-Id': selectedWord.id,
              ...(simultaneous ? { 'X-Nihongo-Playback': 'simultaneous', 'X-Nihongo-Speed': String(recordingSpeed) } : {}),
            },
            body: blob,
            signal,
          });
        },
      },
    });
    recorder.setDisabled(!simultaneous || !playbackAt(selectedWord, recordingSpeed));
    updateReference();
    if (focus) find(focus)?.focus();
  }

  async function load() {
    root.innerHTML = '<p role="status">Загружаем образцы…</p>';
    try {
      if (!profileId) throw new Error('Тренажёр доступен в локальном профиле.');
      const signal = AbortSignal.any([lifecycle.signal, AbortSignal.timeout(8000)]);
      const response = await request('phonetics', { signal });
      if (!current()) return;
      if (response?.profileId !== profileId || !isText(response.version) || typeof response.voice?.analysis !== 'boolean' ||
          !Array.isArray(response.pairs) || !response.pairs.length || !response.pairs.every(validPair) ||
          new Set(response.pairs.map(item => item.id)).size !== response.pairs.length) {
        throw new Error('Не удалось загрузить образцы произношения.');
      }
      data = response;
      renderSelection();
    } catch (exception) {
      if (current()) {
        const message = exception instanceof TypeError || exception.name === 'TimeoutError'
          ? 'Не удалось загрузить образцы. Проверьте подключение к серверу.' : exception.message;
        root.innerHTML = `<p class="form-error" role="alert">${escape(message)}</p>
          ${profileId ? '<button class="button outline" type="button" data-phonetics-action="reload">Загрузить ещё раз</button>' : ''}`;
      }
    }
  }

  root.addEventListener('change', event => {
    if (!data) return;
    const value = Number(event.target.value);
    if (event.target.id === 'phonetics-pair' && data.pairs[value]) {
      pairIndex = value;
      wordIndex = 0;
      renderSelection('#phonetics-pair');
    } else if (event.target.id === 'phonetics-word' && pair().words[value]) {
      wordIndex = value;
      renderSelection('#phonetics-word');
    } else if (event.target.id === 'phonetics-mode' && ['after', 'simultaneous'].includes(event.target.value)) {
      mode = event.target.value;
      renderSelection('#phonetics-mode');
    } else if (event.target.id === 'phonetics-speed' && speeds.includes(value)) {
      speed = value;
      saveSpeed(speed);
      if (mode === 'simultaneous') renderSelection('#phonetics-speed');
      else if (reference) reference.media.playbackRate = speed;
    }
  }, events);
  root.addEventListener('click', event => {
    const action = event.target.closest('[data-phonetics-action]')?.dataset.phoneticsAction;
    if (action === 'reload') void load();
    else if (action === 'whole') void playSample(false);
    else if (action === 'segment') void playSample(true);
    else if (action === 'stop') {
      const sample = reference;
      if (sample?.capture) sample.capture.stop();
      else stopSample();
      (sample?.segment ? controls.segment : controls.whole).focus();
    }
  }, events);
  void load();
  return () => {
    lifecycle.abort();
    stopFollowing();
    recorder?.close();
  };
}
