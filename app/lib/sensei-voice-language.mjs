import { pcmSampleRate, pcmSampleWidth } from './lesson-audio.mjs';

export const senseiRecognitionLanguages = Object.freeze(['ja', 'ru', 'mixed']);

const bytesPerSecond = pcmSampleRate * pcmSampleWidth;
const frameBytes = bytesPerSecond / 100;
const frameSamples = frameBytes / pcmSampleWidth;
const minimumSideFrames = 65;
const minimumPauseFrames = 8;
const compactSideFrames = 40;
const compactPauseFrames = 4;
const alternatePauseFrames = 14;
const alternateScore = 0.60;
const alternatePaddingFrames = 2;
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
const latinLetter = /\p{Script=Latin}/u;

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
    if (end - start >= compactPauseFrames) {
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

function spectralChange(before, after) {
  if (!before || !after) return null;
  const vector = before.map((value, band) => value - after[band]);
  return { vector, distance: Math.hypot(...vector) };
}

function compactScore(wide, near, depth) {
  if (!wide || !near || wide.distance < 0.46 || near.distance < 0.32 ||
      near.distance > wide.distance * 1.05 || depth > 0.50) return 0;
  // A brief trough alone can be a consonant. Require the spectral change to persist.
  const direction = near.vector.reduce((sum, value, band) => sum + value * wide.vector[band], 0);
  if (direction < near.distance * wide.distance * 0.50) return 0;
  return 0.22 + Math.min(wide.distance, near.distance);
}

function candidatePauses(pcm, levels, limit, pauses) {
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

  return pauses.map(pause => {
    const length = pause.end - pause.start;
    const wide = spectralChange(averageSpectrum(Math.max(0, pause.start - 55), pause.start),
      averageSpectrum(pause.end, Math.min(levels.length, pause.end + 55)));
    const regular = length >= minimumPauseFrames ? (0.15 + (wide?.distance ?? 0)) * Math.min(1, length / 18) : 0;
    const near = spectralChange(averageSpectrum(Math.max(0, pause.start - 22), pause.start),
      averageSpectrum(pause.end, Math.min(levels.length, pause.end + 22)));
    const depth = levels.slice(pause.start, pause.end).reduce((sum, level) => sum + level, 0) / length / limit;
    return { ...pause, regular, compact: compactScore(wide, near, depth) };
  });
}

function selectCut(candidates, cuts, minimumSpeech, first, last) {
  let best;
  for (const pause of candidates) {
    if (cuts.some(cut => cut.start === pause.start)) continue;
    const before = Math.max(first, ...cuts.filter(cut => cut.end <= pause.start).map(cut => cut.end));
    const after = Math.min(last, ...cuts.filter(cut => cut.start >= pause.end).map(cut => cut.start));
    const regular = pause.regular && minimumSpeech(before, pause.start, minimumSideFrames) &&
      minimumSpeech(pause.end, after, minimumSideFrames);
    const compact = pause.compact && minimumSpeech(before, pause.start, compactSideFrames) &&
      minimumSpeech(pause.end, after, compactSideFrames);
    const useCompact = compact && (!regular || (pause.end - pause.start < 16 && pause.compact > pause.regular));
    const score = useCompact ? pause.compact : regular ? pause.regular : 0;
    const initial = cuts[0];
    const threshold = initial && initial.compact !== Boolean(useCompact) ? 0.90 : 0.80;
    if (!score || (initial && score < initial.score * threshold)) continue;
    if (!best || score > best.score) best = { start: pause.start, end: pause.end, score, compact: Boolean(useCompact) };
  }
  return best;
}

function splitAtCuts(pcm, cuts, first, last, frameCount, padding = 8) {
  const starts = [Math.max(0, first - padding),
    ...cuts.map(cut => Math.max(cut.end - padding, Math.floor((cut.start + cut.end) / 2)))];
  const ends = [...cuts.map(cut => Math.min(cut.start + padding, Math.floor((cut.start + cut.end) / 2))),
    Math.min(frameCount, last + padding)];
  return starts.map((start, index) =>
    pcm.subarray(start * frameBytes, ends[index] === frameCount ? pcm.length : ends[index] * frameBytes));
}

function speechSegments(pcm, unanchored) {
  const levels = [];
  for (let offset = 0; offset + frameBytes <= pcm.length; offset += frameBytes) {
    levels.push(rms(pcm.subarray(offset, offset + frameBytes)));
  }
  if (levels.length < 2 * compactSideFrames + compactPauseFrames) return null;

  const active = levels.filter(level => level > 45).sort((a, b) => a - b);
  if (active.length < 2 * minimumVoicedFrames) return null;
  const limit = Math.max(50, active[Math.floor(active.length * 0.75)] * 0.15);
  const first = levels.findIndex(level => level > limit);
  const last = levels.findLastIndex(level => level > limit) + 1;
  if (first === -1) return null;
  const minimumSpeech = (from, to, length) => to - from >= length &&
    levels.slice(from, to).filter(level => level > limit).length >= minimumVoicedFrames;
  const pauses = quietSections(levels, limit);
  function balancedSplit() {
    const midpoint = (first + last) / 2;
    const minimumSide = Math.max(100, Math.ceil((last - first) * 0.28));
    const fromMiddle = pause => Math.abs((pause.start + pause.end) / 2 - midpoint);
    const balanced = pauses.filter(pause => pause.end - pause.start >= alternatePauseFrames &&
      minimumSpeech(first, pause.start, minimumSide) && minimumSpeech(pause.end, last, minimumSide))
      .sort((left, right) => fromMiddle(left) - fromMiddle(right))[0];
    return balanced ? { audio: splitAtCuts(pcm, [balanced], first, last, levels.length) } : null;
  }
  if (unanchored) return balancedSplit();

  const cuts = [];
  const candidates = candidatePauses(pcm, levels, limit, pauses);
  while (cuts.length < maximumCuts) {
    const cut = selectCut(candidates, cuts, minimumSpeech, first, last);
    if (!cut) break;
    cuts.push(cut);
  }
  if (!cuts.length) return null;

  // An isolated sound at the edge can win on spectral contrast but carry too little speech.
  if (cuts.length === 1 && Math.min(cuts[0].start - first, last - cuts[0].end) < minimumSideFrames) {
    const balanced = balancedSplit();
    if (balanced) return balanced;
  }

  const strongestBoundary = cuts[0].score;
  cuts.sort((a, b) => a.start - b.start);
  const audio = splitAtCuts(pcm, cuts, first, last, levels.length);
  function alternateAudio() {
    const alternate = candidates.filter(pause => pause.start !== cuts[0].start &&
      pause.end - pause.start >= alternatePauseFrames && pause.regular >= alternateScore &&
      minimumSpeech(first, pause.start, compactSideFrames) && minimumSpeech(pause.end, last, compactSideFrames))
      .sort((left, right) => right.regular - left.regular)[0];
    return alternate ? splitAtCuts(pcm, [alternate], first, last, levels.length, alternatePaddingFrames) : null;
  }
  return { audio, strongestBoundary, compact: cuts.some(cut => cut.compact), alternateAudio };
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

function preservesAnchor(whole, part) {
  if (part === whole) return true;
  if (Math.min(part.length, whole.length) < 4) return false;
  if (part.includes(whole)) return true;
  if (whole.includes(part)) return part.length >= Math.ceil(whole.length * 0.75);
  const expected = bigrams(whole);
  const actual = bigrams(part);
  const shared = [...expected].filter(gram => actual.has(gram)).length;
  return shared >= Math.max(3, Math.ceil(expected.size * 0.70));
}

function preservesAlternateAnchor(whole, part) {
  if (preservesAnchor(whole, part)) return true;
  if (whole.length < 8 || whole.length % 2 !== 0) return false;
  const half = whole.slice(0, whole.length / 2);
  return whole === half.repeat(2) && preservesAnchor(half, part);
}

function repeatsOneWord(text) {
  const words = text.toLowerCase().match(/\p{Letter}+/gu) ?? [];
  return words.length >= 5 && new Set(words).size === 1;
}

export function onlyLatinLetters(text) {
  const characters = text.normalize('NFKC').match(letters) ?? [];
  return characters.length >= 3 && characters.every(letter => latinLetter.test(letter));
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
  if (!anchor && !onlyLatinLetters(original)) return original;
  const segments = speechSegments(pcm, !anchor);
  if (!segments) return original;

  const alternateBoundary = Symbol('alternate');
  async function recognizeParts(audio, compact, allowAlternate) {
    const decoded = [];
    for (const part of audio) {
      const text = await recognize('auto', part);
      const counts = signatures(text);
      const script = strongestScript(counts);
      if (!script) {
        if (allowAlternate && !decoded.length && onlyLatinLetters(text)) return alternateBoundary;
        return null;
      }
      const seconds = part.length / bytesPerSecond;
      if (compact && seconds < 0.9 && counts.letters > 6 + Math.ceil(seconds * 22)) return null;
      decoded.push({ text, script, signature: counts[script] });
    }
    return decoded;
  }

  let decoded;
  let usedAlternate = false;
  try {
    decoded = await recognizeParts(segments.audio, segments.compact, Boolean(segments.alternateAudio));
    if (decoded === alternateBoundary) {
      // Only the whole clip and the first part were decoded so far. The two
      // parts of this independent split consume the remaining two calls.
      const alternate = segments.alternateAudio();
      if (!alternate) return original;
      usedAlternate = true;
      decoded = await recognizeParts(alternate, true, false);
    }
  } catch {
    signal?.throwIfAborted();
    return original;
  }

  if (!decoded || new Set(decoded.map(part => part.script)).size < 2) return original;
  const strict = usedAlternate || segments.compact;
  if (anchor) {
    const matched = decoded.filter(part => part.script === anchor).map(part => part.signature).join('');
    const repetitiveDecode = !strict && segments.strongestBoundary >= 0.45 && repeatsOneWord(original);
    const compareAnchor = usedAlternate ? preservesAlternateAnchor : strict ? preservesAnchor : agrees;
    if (!compareAnchor(whole[anchor], matched) && !repetitiveDecode) return original;
  } else if (decoded.some(part => part.signature.length < (part.script === 'ru' ? 5 : 3))) {
    return original;
  }
  // A second pass on an isolated part can lose words or repeat them. For two
  // compact parts it confirms the anchor and tells us where to place it.
  const combined = decoded.map(part => strict && decoded.length === 2 && part.script === anchor
    ? original : part.text).join(' ');
  return combined.length <= maximumText ? combined : original;
}
