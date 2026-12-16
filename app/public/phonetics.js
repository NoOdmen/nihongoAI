import { mountSenseiVoice } from './sensei-voice.js';

const speedKey = 'nihongo-phonetics-speed';
const speeds = [0.75, 1, 1.15];
const speedText = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const timeText = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
const paceText = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percentage = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 });
const isText = value => typeof value === 'string' && Boolean(value.trim());
const samplePath = /^\/audio\/phonetics-[a-z0-9][a-z0-9-]*\.wav$/u;
const sections = [
  ['duration', 'Долгота звуков'],
  ['word-accent', 'Словесное ударение'],
  ['phrase-intonation', 'Интонация фразы'],
  ['phrase-rhythm', 'Фразы из диалогов'],
];
const directions = { rise: 'повышение', fall: 'понижение' };

export function validPhoneticsId(value) {
  return typeof value === 'string' && value.length <= 120 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(value);
}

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

function validSpokenSample(word) {
  return isText(word?.id) && isText(word.surface) && isText(word.reading) &&
    isText(word.meaning) && isText(word.source?.title) &&
    samplePath.test(word.audio?.url ?? '') && isText(word.audio.label) &&
    Number.isFinite(word.audio.durationMs) && word.audio.durationMs > 0;
}

function validPitchExercise(exercise) {
  return isText(exercise?.id) && isText(exercise.title) && isText(exercise.description) &&
    Array.isArray(exercise.words) && exercise.words.length > 0 &&
    exercise.words.every(word => validSpokenSample(word) && ['rise', 'fall'].includes(word.direction)) &&
    new Set(exercise.words.map(word => word.id)).size === exercise.words.length;
}

function validRhythmExercise(exercise) {
  return exercise?.kind === 'phrase-rhythm' && validPhoneticsId(exercise.id) && isText(exercise.title) &&
    isText(exercise.focus) && isText(exercise.instructions) && Array.isArray(exercise.words) && exercise.words.length > 0 &&
    exercise.words.every(word => validSpokenSample(word) && validPhoneticsId(word.id) &&
      word.audio.url === '/audio/phonetics-sensei-' + word.id + '.wav') &&
    new Set(exercise.words.map(word => word.id)).size === exercise.words.length;
}

function normalizeSpokenSamples(exercise, instructions) {
  return { ...exercise, instructions, words: exercise.words.map(word => ({ ...word, ja: word.surface, ru: word.meaning })) };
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

function pitchFeedback(result, kind, example) {
  if (result.targetId !== example.id) throw new Error('Образец не найден.');
  if (result.status === 'unclear') {
    if (result.reason === 'flat') {
      return ['В записи не различилось изменение высоты.', `Образец — ${directions[example.direction]}.`];
    }
    const prompt = kind === 'word-accent' ? 'Повторите слово после образца.' : 'Повторите фразу после образца.';
    const messages = {
      quiet: 'Запись слишком тихая для сравнения.',
      clipped: 'Запись перегружена.',
      'too-short': 'Запись слишком короткая для сравнения.',
      'too-long': 'Запись слишком длинная для сравнения.',
      'reference-echo': 'В записи слышен образец. Попробуйте в наушниках.',
    };
    return [`${messages[result.reason] ?? 'Не удалось надёжно определить направление высоты.'} ${prompt}`];
  }
  if (result.status !== 'measured' || result.kind !== kind || result.targetSurface !== example.ja ||
      result.targetDirection !== example.direction || !['rise', 'fall'].includes(result.direction) ||
      result.matchesTarget !== (result.direction === result.targetDirection)) {
    throw new Error('Сервер не подтвердил сравнение.');
  }
  const message = result.matchesTarget ? 'Направление совпало с образцом.' : 'Направление отличается от образца.';
  return [message, `Образец — ${directions[result.targetDirection]}. Ваша запись — ${directions[result.direction]}.`];
}

function validRhythmLine(line) {
  return Number.isFinite(line?.durationMs) && line.durationMs > 0 &&
    Number.isSafeInteger(line.pauseCount) && line.pauseCount >= 0 &&
    Number.isFinite(line.pauseMs) && line.pauseMs >= 0 && line.pauseMs <= line.durationMs &&
    (line.pauseCount === 0) === (line.pauseMs === 0);
}

function phraseRhythm(result) {
  const rhythm = result.rhythm;
  return !['reference-echo', 'unaligned'].includes(result.reason) &&
    validRhythmLine(rhythm?.recorded) && validRhythmLine(rhythm?.reference) &&
    Number.isFinite(rhythm.relativePace) && rhythm.relativePace > 0 ? rhythm : null;
}

function unclearRhythmFeedback(reason) {
  if (reason === 'reference-echo') return 'В записи слышен образец. Попробуйте в наушниках.';
  if (reason === 'background-noise') return 'Фоновый шум мешает измерить темп и паузы. Попробуйте записать фразу в более тихом месте.';
  if (reason === 'ambiguous-phrase' || reason === 'unaligned') return 'Не удалось надёжно сопоставить фразы. Повторите выбранный образец.';
  return 'Не удалось надёжно сравнить темп и паузы. Попробуйте произнести всю фразу ещё раз.';
}

export function mountPhonetics(root, { profileId, request, escape, selection }) {
  const lifecycle = new AbortController();
  const events = { signal: lifecycle.signal };
  const current = () => !lifecycle.signal.aborted && root.isConnected;
  let data;
  let groups;
  let section = 'duration';
  let pairIndex = 0;
  let wordIndex = 0;
  let speed = readSpeed();
  const repetitionModes = { duration: 'after', 'phrase-intonation': 'after', 'phrase-rhythm': 'after' };
  let heard = false;
  let reference;
  let finishTail = null;
  let recorder;
  let controls;
  let error = '';
  let unavailableSelection = false;

  const pair = () => groups.get(section)[pairIndex];
  const word = () => pair().words[wordIndex];
  const durationPractice = () => section === 'duration';
  const intonationPractice = () => section === 'phrase-intonation';
  const phrase = () => section === 'phrase-intonation' || section === 'phrase-rhythm';
  const simultaneousMode = () => repetitionModes[section] === 'simultaneous';
  const usesPreparedSample = () => phrase() || simultaneousMode();

  function updateReference() {
    if (!controls) return;
    const preparedMissing = usesPreparedSample() && !playbackAt(word(), speed);
    controls.whole.disabled = Boolean(reference) || preparedMissing;
    if (controls.segment) controls.segment.disabled = Boolean(reference);
    controls.stop.hidden = !reference;
    if (reference) controls.status.textContent = reference.text;
    else if (finishTail !== null) controls.status.textContent = 'Образец закончился. Завершаем запись…';
    else if (preparedMissing) controls.status.textContent = 'Для этой скорости нет подготовленного образца.';
    else if (simultaneousMode()) controls.status.textContent = phrase()
      ? 'Запустите запись, чтобы произнести фразу одновременно с образцом.'
      : 'Запустите запись, чтобы произнести слово одновременно с образцом.';
    else controls.status.textContent = heard ? 'Можно записать своё произношение.'
      : phrase() ? 'Прослушайте фразу целиком, затем повторите её.' : 'Прослушайте слово целиком, затем повторите его.';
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
    const prepared = !segment && usesPreparedSample();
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
      text: segment ? 'Загружаем фрагмент…' : phrase() ? 'Воспроизводится фраза.' : 'Воспроизводится слово.' };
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
      } else if (!segment && !simultaneousMode()) {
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
      if (!prepared && durationPractice()) {
        media.defaultPlaybackRate = speed;
        media.playbackRate = speed;
      }
      updateReference();
      await media.play();
    } catch {
      failSample(job);
    }
  }

  function showResult(result, selectedPair, selectedWord) {
    if (result?.profileId !== profileId) {
      throw new Error('Сервер не подтвердил сравнение.');
    }
    if (selectedPair.kind === 'phrase-rhythm') {
      if (result.targetId !== selectedWord.id) throw new Error('Образец не найден.');
      if (result.status === 'unclear') {
        controls.result.innerHTML = `<p><strong>${escape(unclearRhythmFeedback(result.reason))}</strong></p>`;
        return;
      }
      const rhythm = phraseRhythm(result);
      if (result.status !== 'measured' || result.kind !== selectedPair.kind || result.targetSurface !== selectedWord.ja || !rhythm) {
        throw new Error('Сервер не подтвердил сравнение.');
      }
      showRhythm(rhythm);
      return;
    }
    if (selectedPair.kind) {
      const [message, detail] = pitchFeedback(result, selectedPair.kind, selectedWord);
      controls.result.innerHTML = `<p><strong>${escape(message)}</strong></p>${detail ? `<p>${escape(detail)}</p>` : ''}`;
      if (selectedPair.kind === 'phrase-intonation') showRhythm(phraseRhythm(result));
      return;
    }
    if (!['matched', 'unclear'].includes(result.status)) throw new Error('Сервер не подтвердил сравнение.');
    const closest = selectedPair.words.find(example => example.id === result.closest);
    if (result.status === 'matched' && !closest) throw new Error('Образец не найден.');
    const message = result.status === 'matched'
      ? `По этому признаку запись ближе к образцу «${closest.ja}».`
      : explanations[result.reason] ?? 'Не удалось надёжно сравнить выделенный звук. ' + repeatPrompt;
    const ratio = Number.isFinite(result.ratio) && result.ratio >= 0 && result.ratio <= 1
      ? `<p class="meta">Доля фрагмента в активной части слова ${escape(percentage.format(result.ratio))}.</p>` : '';
    controls.result.innerHTML = `<p><strong>${escape(message)}</strong></p><p class="meta">${escape(selectedPair.focus)}</p>${ratio}`;
  }

  function showRhythm(rhythm) {
    if (!rhythm) {
      controls.rhythm.hidden = true;
      controls.rhythm.replaceChildren();
      return;
    }
    const seconds = value => escape(timeText.format(value / 1000)) + ' с';
    const summary = ({ durationMs, pauseCount, pauseMs }) =>
      `${seconds(durationMs)}. Пауз — ${pauseCount}, всего ${seconds(pauseMs)}.`;
    controls.rhythm.innerHTML = `<h3 id="phonetics-rhythm-title">Темп и паузы</h3>
      <p><strong>Ваша запись</strong> — ${summary(rhythm.recorded)}</p>
      <p><strong>Образец</strong> — ${summary(rhythm.reference)}</p>
      <p>Темп относительно образца — ${escape(paceText.format(rhythm.relativePace))}×.</p>
      <p class="meta">Темп рассчитывается по звучащим участкам. 1,00× означает одинаковый темп. Тихие паузы внутри фразы от 250 мс показаны отдельно.</p>`;
    controls.rhythm.hidden = false;
  }

  function renderSelection(focus) {
    recorder?.close();
    recorder = null;
    stopFollowing();
    heard = false;
    error = '';
    const selectedPair = pair();
    const selectedWord = word();
    const simultaneous = simultaneousMode();
    const isDuration = durationPractice();
    const isIntonation = intonationPractice();
    const isPitch = section === 'word-accent' || isIntonation;
    const isPhrase = phrase();
    const recordingSpeed = speed;
    const range = selectedWord.segment?.map(ms => timeText.format(ms / 1000)).join('–');
    const availableSections = sections.filter(([key]) => groups.has(key));
    const title = availableSections.find(([key]) => key === section)[1];
    root.innerHTML = `<section class="phonetics-panel narrow" aria-labelledby="phonetics-section-title">
      ${availableSections.length > 1 ? `<div class="phonetics-actions" role="group" aria-label="Раздел произношения">
        ${availableSections.map(([key, label]) => `<button type="button" class="button ${section === key ? 'primary' : 'outline'}"
          aria-pressed="${section === key}" data-phonetics-section="${key}">${label}</button>`).join('')}
      </div>` : ''}
      <h2 id="phonetics-section-title">${title}</h2>
      ${unavailableSelection ? '<p role="status">Этот образец недоступен. Выберите упражнение в тренажёре.</p>' : ''}
      <div class="phonetics-settings">
        <label for="phonetics-pair">Упражнение</label>
        <select id="phonetics-pair">${groups.get(section).map((item, index) =>
          `<option value="${index}"${index === pairIndex ? ' selected' : ''}>${escape(item.title)}</option>`).join('')}</select>
        <label for="phonetics-word">${isPhrase ? 'Фраза-образец' : 'Слово-образец'}</label>
        <select id="phonetics-word">${selectedPair.words.map((item, index) =>
          `<option value="${index}"${index === wordIndex ? ' selected' : ''}>${escape(item.ja)} · ${escape(item.ru)}</option>`).join('')}</select>
        ${!(isDuration || isPhrase) ? '' : `<label for="phonetics-speed">Скорость образца</label>
        <select id="phonetics-speed">${speeds.map(value =>
          `<option value="${value}"${value === speed ? ' selected' : ''}>${escape(speedText.format(value))}×</option>`).join('')}</select>
        <label for="phonetics-mode">Режим повторения</label>
        <select id="phonetics-mode">
          <option value="after"${!simultaneous ? ' selected' : ''}>После образца</option>
          <option value="simultaneous"${simultaneous ? ' selected' : ''}>Одновременно</option>
        </select>`}
      </div>
      <h3 id="phonetics-pair-title">${escape(selectedPair.title)}</h3>
      <p>${escape(selectedPair.instructions)}</p>
      <article class="phonetics-sample" aria-label="Образец произношения">
        <p class="utterance-ja" lang="ja">${escape(selectedWord.ja)}</p>
        ${!isDuration && selectedWord.reading !== selectedWord.ja ? `<p lang="ja">${escape(selectedWord.reading)}</p>` : ''}
        <p>${escape(selectedWord.ru)}</p>
        ${!isDuration && isText(selectedPair.focus) ? `<p class="meta">${escape(selectedPair.focus)}</p>` : ''}
        ${isPitch ? `<p class="meta">Направление в образце — ${directions[selectedWord.direction]}.</p>` : ''}
        ${isDuration ? `<p class="meta">${escape(selectedPair.focus)} · ${escape(range)} с</p>` : ''}
        <div class="phonetics-actions">
          <button class="button outline" type="button" data-phonetics-action="whole">${isPhrase ? 'Прослушать фразу' : 'Прослушать слово'}</button>
          ${isDuration ? '<button class="button outline" type="button" data-phonetics-action="segment">Прослушать фрагмент</button>' : ''}
          <button class="button outline" type="button" data-phonetics-action="stop" hidden>Остановить образец</button>
        </div>
        <p class="meta phonetics-source">${escape(selectedWord.audio.label)} · ${safeSourceLink(selectedWord.source, escape)}</p>
      </article>
      <p class="phonetics-reference-status" role="status"></p>
      <p class="form-error phonetics-reference-error" role="alert" tabindex="-1"></p>
      ${data.voice.analysis ? '' : '<p class="meta">Сравнение записи сейчас недоступно. Записать и прослушать себя можно локально.</p>'}
      <div class="phonetics-recorder"></div>
      <div class="phonetics-result" role="status"></div>
      <section aria-labelledby="phonetics-rhythm-title" data-phonetics-rhythm hidden></section>
    </section>`;
    const find = selector => root.querySelector(selector);
    controls = {
      whole: find('[data-phonetics-action="whole"]'), segment: find('[data-phonetics-action="segment"]'),
      stop: find('[data-phonetics-action="stop"]'), sample: find('.phonetics-sample'),
      status: find('.phonetics-reference-status'), error: find('.phonetics-reference-error'), result: find('.phonetics-result'),
      rhythm: find('[data-phonetics-rhythm]'),
    };
    recorder = mountSenseiVoice(find('.phonetics-recorder'), {
      profileId, limits: data.voice, beforeRecording: stopFollowing, beforePlayback: stopSample,
      ...(isPhrase ? { capture: { unprocessedAudio: true } } : {}),
      ...(simultaneous ? { capture: {
        requireEchoCancellation: true,
        onStarted: capture => void playSample(false, capture, recordingSpeed),
        onStopped: stopFollowing,
      } } : {}),
      comparison: {
        clear() {
          controls.result.replaceChildren();
          showRhythm(null);
        },
        show(result) { showResult(result, selectedPair, selectedWord); },
        compare(blob, signal) {
          const version = selectedPair.kind === 'phrase-rhythm' ? data.rhythmVersion : data.version;
          return request('phonetics/compare', {
            method: 'POST',
            headers: {
              'Content-Type': blob.type, 'X-Nihongo-Profile-Id': profileId, 'X-Nihongo-Version': version,
              'X-Nihongo-Pair-Id': selectedPair.id, 'X-Nihongo-Word-Id': selectedWord.id,
              ...(isPhrase || simultaneous ? {
                'X-Nihongo-Playback': simultaneous ? 'simultaneous' : 'after',
                'X-Nihongo-Speed': String(recordingSpeed),
              } : {}),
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
          !Array.isArray(response.pairs) || !response.pairs.every(validPair) ||
          new Set(response.pairs.map(item => item.id)).size !== response.pairs.length) {
        throw new Error('Не удалось загрузить образцы произношения.');
      }
      data = response;
      groups = new Map();
      if (response.pairs.length) groups.set('duration', response.pairs);
      const exercises = Array.isArray(response.pitchExercises) ? response.pitchExercises.filter(validPitchExercise) : [];
      for (const kind of ['word-accent', 'phrase-intonation']) {
        const matching = exercises.filter(exercise => exercise.kind === kind)
          .map(exercise => normalizeSpokenSamples(exercise, exercise.description));
        if (matching.length) groups.set(kind, matching);
      }
      const rhythms = Array.isArray(response.rhythmExercises) && isText(response.rhythmVersion)
        ? response.rhythmExercises.filter(validRhythmExercise).map(exercise => normalizeSpokenSamples(exercise, exercise.instructions)) : [];
      if (rhythms.length) groups.set('phrase-rhythm', rhythms);
      if (!groups.size) throw new Error('Пока нет доступных образцов произношения.');
      section = groups.keys().next().value;
      pairIndex = 0;
      wordIndex = 0;
      unavailableSelection = false;
      if (selection) {
        const exercise = rhythms.findIndex(item => item.id === selection.exerciseId);
        const sample = rhythms[exercise]?.words.findIndex(item => item.id === selection.wordId);
        if (sample >= 0) {
          section = 'phrase-rhythm';
          pairIndex = exercise;
          wordIndex = sample;
        } else {
          unavailableSelection = true;
        }
      }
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
    if (event.target.id === 'phonetics-pair' && groups.get(section)[value]) {
      unavailableSelection = false;
      pairIndex = value;
      wordIndex = 0;
      renderSelection('#phonetics-pair');
    } else if (event.target.id === 'phonetics-word' && pair().words[value]) {
      unavailableSelection = false;
      wordIndex = value;
      renderSelection('#phonetics-word');
    } else if (event.target.id === 'phonetics-mode' && Object.hasOwn(repetitionModes, section) &&
        ['after', 'simultaneous'].includes(event.target.value)) {
      repetitionModes[section] = event.target.value;
      renderSelection('#phonetics-mode');
    } else if (event.target.id === 'phonetics-speed' && speeds.includes(value)) {
      speed = value;
      saveSpeed(speed);
      if (usesPreparedSample()) renderSelection('#phonetics-speed');
      else if (reference) reference.media.playbackRate = speed;
    }
  }, events);
  root.addEventListener('click', event => {
    const selectedSection = event.target.closest('[data-phonetics-section]')?.dataset.phoneticsSection;
    if (selectedSection && groups.has(selectedSection) && selectedSection !== section) {
      unavailableSelection = false;
      section = selectedSection;
      pairIndex = 0;
      wordIndex = 0;
      renderSelection(`[data-phonetics-section="${section}"]`);
      return;
    }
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
