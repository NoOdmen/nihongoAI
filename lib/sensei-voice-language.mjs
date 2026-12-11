import { pcmSampleRate, pcmSampleWidth } from './lesson-audio.mjs';

export const senseiRecognitionLanguages = Object.freeze(['ja', 'ru', 'mixed']);

const bytesPerSecond = pcmSampleRate * pcmSampleWidth;
const frameBytes = bytesPerSecond / 100;
const frameSamples = frameBytes / pcmSampleWidth;
const minimumSideFrames = 65;
const minimumPauseFrames = 8;
const minimumVoicedFrames = 18;
const maximumCuts = 2;
const maximumText = 240;
const spectrumBands = [125, 250, 375, 500, 700, 950, 1250, 1700, 2200, 3000, 4000, 5000]
  .map(frequency => 2 * Math.cos(2 * Math.PI * frequency / pcmSampleRate));
const taper = Array.from({ length: frameSamples }, (_, index) =>
  0.5 - 0.5 * Math.cos(2 * Math.PI * index / (frameSamples - 1)));
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/gu;
const cyrillic = /\p{Script=Cyrillic}/gu;
const letters = /\p{Letter}/gu;

function transcript(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.length > maximumText ||
      /[\x00-\x1f\x7f]/u.test(value) || !/[\p{Letter}\p{Number}]/u.test(value)) {
    throw Object.assign(new Error('Распознанный текст пуст или превышает ограничение длины.'), { status: 422 });
  }
  return value.trim();
}

function rms(frame) {
  const samples = frame.length / pcmSampleWidth;
  let sum = 0;
  let power = 0;
  for (let offset = 0; offset < frame.length; offset += pcmSampleWidth) {
    const sample = frame.readInt16LE(offset);
    sum += sample;
    power += sample * sample;
  }
  return Math.sqrt(Math.max(0, power / samples - (sum / samples) ** 2));
}

function quietSections(levels, limit) {
  const pauses = [];
  let start = 0;
  while (start < levels.length) {
    if (levels[start] > limit) {
      start += 1;
      continue;
    }
    let end = start + 1;
    while (end < levels.length && levels[end] <= limit) end += 1;
    if (end - start >= minimumPauseFrames) {
      const before = levels.slice(Math.max(start - 20, 0), start);
      const after = levels.slice(end, end + 20);
      if (before.some(value => value >= limit * 2) && after.some(value => value >= limit * 2)) {
        pauses.push({ start, end });
      }
    }
    start = end;
  }
  return pauses;
}

function frameSpectrum(pcm, frameIndex) {
  const start = frameIndex * frameBytes;
  let prior = 0;
  const samples = taper.map((weight, index) => {
    const sample = pcm.readInt16LE(start + index * pcmSampleWidth);
    const weighted = (sample - 0.65 * prior) * weight;
    prior = sample;
    return weighted;
  });
  const powers = spectrumBands.map(coefficient => {
    let previous = 0;
    let older = 0;
    for (const sample of samples) {
      const current = sample + coefficient * previous - older;
      older = previous;
      previous = current;
    }
    return Math.max(0, previous ** 2 + older ** 2 - coefficient * previous * older);
  });
  const total = powers.reduce((sum, power) => sum + power, 0);
  return powers.map(power => power / Math.max(1, total));
}

function rankedPauses(pcm, levels, limit) {
  const spectra = new Map();
  function averageSpectrum(start, end) {
    const sum = Array(spectrumBands.length).fill(0);
    let frames = 0;
    for (let index = start; index < end; index++) {
      if (levels[index] < 2 * limit) continue;
      if (!spectra.has(index)) spectra.set(index, frameSpectrum(pcm, index));
      spectra.get(index).forEach((value, band) => { sum[band] += value; });
      frames += 1;
    }
    return frames >= 6 ? sum.map(value => Math.sqrt(value / frames)) : null;
  }

  // Spectral change distinguishes plausible boundaries from long pauses inside a phrase.
  return quietSections(levels, limit).map(pause => {
    const before = averageSpectrum(Math.max(0, pause.start - 55), pause.start);
    const after = averageSpectrum(pause.end, Math.min(levels.length, pause.end + 55));
    const change = before && after ? Math.hypot(...before.map((value, band) => value - after[band])) : 0;
    return { ...pause, score: (0.15 + change) * Math.min(1, (pause.end - pause.start) / 18) };
  }).sort((a, b) => b.score - a.score);
}

function speechSegments(pcm) {
  const levels = [];
  for (let offset = 0; offset + frameBytes <= pcm.length; offset += frameBytes) {
    levels.push(rms(pcm.subarray(offset, offset + frameBytes)));
  }
  if (levels.length < 2 * minimumSideFrames + minimumPauseFrames) return null;

  const active = levels.filter(level => level > 45).sort((a, b) => a - b);
  if (active.length < 2 * minimumVoicedFrames) return null;
  const limit = Math.max(50, active[Math.floor(active.length * 0.75)] * 0.15);
  const first = levels.findIndex(level => level > limit);
  const last = levels.findLastIndex(level => level > limit) + 1;
  if (first === -1) return null;
  const enoughSpeech = (from, to) => to - from >= minimumSideFrames &&
    levels.slice(from, to).filter(level => level > limit).length >= minimumVoicedFrames;

  const cuts = [];
  for (const pause of rankedPauses(pcm, levels, limit)) {
    if (cuts.length && pause.score < cuts[0].score * 0.80) break;
    const before = Math.max(first, ...cuts.filter(cut => cut.end <= pause.start).map(cut => cut.end));
    const after = Math.min(last, ...cuts.filter(cut => cut.start >= pause.end).map(cut => cut.start));
    if (!enoughSpeech(before, pause.start) || !enoughSpeech(pause.end, after)) continue;
    cuts.push(pause);
    if (cuts.length === maximumCuts) break;
  }
  if (!cuts.length) return null;

  const strongestBoundary = cuts[0].score;
  cuts.sort((a, b) => a.start - b.start);
  const starts = [Math.max(0, first - 8), ...cuts.map(cut => Math.max(cut.end - 8, Math.floor((cut.start + cut.end) / 2)))];
  const ends = [...cuts.map(cut => Math.min(cut.start + 8, Math.floor((cut.start + cut.end) / 2))),
    Math.min(levels.length, last + 8)];
  const audio = starts.map((start, index) =>
    pcm.subarray(start * frameBytes, ends[index] === levels.length ? pcm.length : ends[index] * frameBytes));
  return { audio, strongestBoundary };
}

function signatures(text) {
  const normalized = text.normalize('NFKC').toLowerCase();
  return { ja: normalized.match(japanese)?.join('') ?? '', ru: normalized.match(cyrillic)?.join('') ?? '',
    letters: normalized.match(letters)?.length ?? 0 };
}

function strongestScript({ ja, ru, letters: total }) {
  if (ja.length >= 2 && !ru.length && ja.length >= total * 0.75) return 'ja';
  if (ru.length >= 3 && !ja.length && ru.length >= total * 0.75) return 'ru';
  return null;
}

function bigrams(text) {
  const grams = new Set();
  for (let index = 0; index + 1 < text.length; index += 1) grams.add(text.slice(index, index + 2));
  return grams;
}

function agrees(whole, part) {
  if (whole.includes(part) || part.includes(whole)) return true;
  const left = bigrams(whole);
  const right = bigrams(part);
  const shared = [...left].filter(gram => right.has(gram)).length;
  return shared >= Math.max(2, Math.ceil(Math.min(left.size, right.size) * 0.45));
}

function repeatsOneWord(text) {
  const words = text.toLowerCase().match(/\p{Letter}+/gu) ?? [];
  return words.length >= 5 && new Set(words).size === 1;
}

export async function recognizeSenseiLanguage({ language = 'ja', final = true, pcm, signal, decode }) {
  if (!senseiRecognitionLanguages.includes(language) || typeof decode !== 'function') {
    throw new TypeError('Неподдерживаемый режим распознавания речи.');
  }
  if (!Buffer.isBuffer(pcm) || !pcm.length || pcm.length % pcmSampleWidth !== 0 || pcm.length > bytesPerSecond * 20) {
    throw new TypeError('Некорректный звук для распознавания речи.');
  }

  async function recognize(mode, audio) {
    signal?.throwIfAborted();
    const text = await decode(mode, audio, { signal });
    signal?.throwIfAborted();
    return transcript(text);
  }

  const original = await recognize(language === 'mixed' ? 'auto' : language, pcm);
  if (language !== 'mixed' || !final) return original;
  const whole = signatures(original);
  const anchor = strongestScript(whole);
  if (!anchor) return original;
  const segments = speechSegments(pcm);
  if (!segments) return original;

  const decoded = [];
  try {
    for (const part of segments.audio) {
      const text = await recognize('auto', part);
      const counts = signatures(text);
      const script = strongestScript(counts);
      if (!script) return original;
      decoded.push({ text, script, signature: counts[script] });
    }
  } catch {
    signal?.throwIfAborted();
    return original;
  }

  if (new Set(decoded.map(part => part.script)).size < 2) return original;
  const matched = decoded.filter(part => part.script === anchor).map(part => part.signature).join('');
  const repetitiveDecode = segments.strongestBoundary >= 0.45 && repeatsOneWord(original);
  if (!agrees(whole[anchor], matched) && !repetitiveDecode) return original;
  const combined = decoded.map(part => part.text).join(' ');
  return combined.length <= maximumText ? combined : original;
}
