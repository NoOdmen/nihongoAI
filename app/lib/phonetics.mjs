import { measurePitchDirection, measureTerminalPitch } from './phonetics-pitch.mjs';

const sampleRate = 16000;
const maximumInputSamples = 8 * sampleRate;
const maximumActiveSamples = 4 * sampleRate;
const activityWindow = sampleRate / 200;
const activityWindowMs = 5;
const analysisWindow = sampleRate / 40;
const hopSamples = sampleRate / 100;
const hopMs = 10;
const fftSize = 512;
const melBands = 24;
const cepstrumOrder = 10;
const warpPenalty = 0.045;
const minimumPauseMs = 250;
const pauseBurstFrames = 3;
const pauseFlankFrames = 30;
const minimumSoundFrames = 4;
const spectralMotionSpan = 4;
const phraseChoiceMargin = 0.008;

const hann = Float64Array.from({ length: analysisWindow }, (_, i) =>
  0.5 - 0.5 * Math.cos(2 * Math.PI * i / (analysisWindow - 1)));
const reverseBits = new Uint16Array(fftSize);
for (let i = 1; i < fftSize; i++) {
  reverseBits[i] = (reverseBits[i >> 1] >> 1) | ((i & 1) * (fftSize >> 1));
}
const twiddleReal = Float64Array.from({ length: fftSize / 2 }, (_, i) => Math.cos(-2 * Math.PI * i / fftSize));
const twiddleImaginary = Float64Array.from({ length: fftSize / 2 }, (_, i) => Math.sin(-2 * Math.PI * i / fftSize));

const toMel = hz => 1127 * Math.log1p(hz / 700);
const toHz = mel => 700 * Math.expm1(mel / 1127);
const melStart = toMel(100);
const melEnd = toMel(6200);
const melEdges = Array.from({ length: melBands + 2 }, (_, i) => toHz(melStart + (melEnd - melStart) * i / (melBands + 1)));
const filters = Array.from({ length: melBands }, (_, i) => {
  const [left, center, right] = melEdges.slice(i, i + 3);
  const weights = [];
  for (let bin = 1; bin < fftSize / 2; bin++) {
    const hz = bin * sampleRate / fftSize;
    if (hz <= left || hz >= right) continue;
    const weight = hz <= center ? (hz - left) / (center - left) : (right - hz) / (right - center);
    weights.push([bin, weight]);
  }
  return weights;
});
const cepstrumWeights = Array.from({ length: cepstrumOrder }, (_, order) =>
  Float64Array.from({ length: melBands }, (_, band) => Math.cos(Math.PI * (order + 1) * (band + 0.5) / melBands) / melBands));

const unclear = reason => ({ status: 'unclear', reason });
const clamp = (value, limit) => Math.min(limit, Math.max(0, value));
const activityThreshold = peak => Math.max(0.008, peak * 0.10);

function activity(pcm) {
  const levels = [];
  let peak = 0;
  for (let start = 0; start + activityWindow <= pcm.length; start += activityWindow) {
    let sum = 0;
    let power = 0;
    for (let i = start; i < start + activityWindow; i++) {
      sum += pcm[i];
      power += pcm[i] * pcm[i];
    }
    const rms = Math.sqrt(Math.max(0, power / activityWindow - (sum / activityWindow) ** 2));
    levels.push(rms);
    peak = Math.max(peak, rms);
  }
  const threshold = activityThreshold(peak);
  let first = -1;
  let last = -1;
  let run = 0;
  for (let i = 0; i < levels.length; i++) {
    run = levels[i] >= threshold ? run + 1 : 0;
    if (run < 3) continue;
    if (first < 0) first = i - 2;
    last = i;
  }
  if (first < 0) return { reason: 'quiet' };
  const start = first * activityWindow;
  const end = (last + 1) * activityWindow;
  if (end - start > maximumActiveSamples) return { reason: 'too-long' };
  const voiced = levels.slice(first, last + 1).filter(value => value >= threshold).length;
  if (end - start < 0.14 * sampleRate || voiced * activityWindow < 0.09 * sampleRate) {
    return { reason: 'too-short' };
  }
  if (voiced / (last - first + 1) < 0.30) return { reason: 'unaligned' };
  let clipped = 0;
  for (let i = start; i < end; i++) if (Math.abs(pcm[i]) >= 0.997) clipped += 1;
  if (clipped > 0.01 * (end - start)) return { reason: 'clipped' };
  return { start, end, peak, levels: levels.slice(first, last + 1) };
}

function fft(real, imaginary) {
  for (let size = 2; size <= fftSize; size *= 2) {
    const half = size / 2;
    const stride = fftSize / size;
    for (let start = 0; start < fftSize; start += size) {
      for (let offset = 0; offset < half; offset++) {
        const a = start + offset;
        const b = a + half;
        const angle = offset * stride;
        const re = real[b] * twiddleReal[angle] - imaginary[b] * twiddleImaginary[angle];
        const im = real[b] * twiddleImaginary[angle] + imaginary[b] * twiddleReal[angle];
        real[b] = real[a] - re;
        imaginary[b] = imaginary[a] - im;
        real[a] += re;
        imaginary[a] += im;
      }
    }
  }
}

function frameFeatures(pcm, span, center, real, imaginary) {
  real.fill(0);
  imaginary.fill(0);
  let sum = 0;
  let squares = 0;
  for (let i = 0; i < analysisWindow; i++) {
    const index = center - analysisWindow / 2 + i;
    if (index < span.start || index >= span.end) continue;
    const sample = pcm[index];
    const prior = index === span.start ? 0 : pcm[index - 1];
    real[reverseBits[i]] = (sample - 0.94 * prior) * hann[i];
    sum += sample;
    squares += sample * sample;
  }
  const rms = Math.sqrt(Math.max(0, squares / analysisWindow - (sum / analysisWindow) ** 2));
  const energy = clamp(1 + 20 * Math.log10(Math.max(rms, 1e-8) / span.peak) / 48, 1);
  if (energy <= 0.08) return { energy, cepstrum: null };
  fft(real, imaginary);
  const energies = filters.map(weights => weights.reduce((sum, [bin, weight]) =>
    sum + weight * (real[bin] ** 2 + imaginary[bin] ** 2), 0));
  const floor = Math.max(1e-10, Math.max(...energies) * 0.0001);
  const logged = energies.map(power => Math.log(Math.max(floor, power)));
  const cepstrum = cepstrumWeights.map(weights => weights.reduce((sum, weight, i) => sum + weight * logged[i], 0));
  return { energy, cepstrum };
}

function analyze(samples) {
  if (!Buffer.isBuffer(samples) || samples.length % 2 !== 0) return { reason: 'invalid-samples' };
  const length = samples.length / 2;
  if (length > maximumInputSamples) return { reason: 'too-long' };
  if (length < 0.14 * sampleRate) return { reason: 'too-short' };
  const pcm = Float64Array.from({ length }, (_, i) => samples.readInt16LE(i * 2) / 32768);
  const span = activity(pcm);
  if (span.reason) return span;
  const real = new Float64Array(fftSize);
  const imaginary = new Float64Array(fftSize);
  const frames = Array.from({ length: 1 + Math.round((span.end - span.start) / hopSamples) }, (_, i) =>
    frameFeatures(pcm, span, span.start + i * hopSamples, real, imaginary));
  return {
    frames, levels: span.levels, peak: span.peak,
    startMs: 1000 * span.start / sampleRate, durationMs: 1000 * (span.end - span.start) / sampleRate,
  };
}

function featureDistance(a, b) {
  const energy = Math.abs(a.energy - b.energy);
  if (!a.cepstrum || !b.cepstrum) return 0.72 * energy;
  const squares = a.cepstrum.reduce((sum, value, i) => sum + (value - b.cepstrum[i]) ** 2, 0);
  const spectrum = Math.sqrt(squares / cepstrumOrder);
  return 0.45 * energy + 0.55 * clamp(spectrum / 1.6, 1);
}

function align(target, reference) {
  const rows = target.length;
  const columns = reference.length;
  const radius = Math.max(5, Math.ceil(columns * 0.30));
  const moves = new Uint8Array(rows * columns);
  let previous = new Float64Array(columns + 1).fill(Infinity);
  let current = new Float64Array(columns + 1);
  previous[0] = 0;

  for (let row = 1; row <= rows; row++) {
    current.fill(Infinity);
    const center = 1 + (row - 1) * (columns - 1) / (rows - 1);
    const from = Math.max(1, Math.floor(center - radius));
    const to = Math.min(columns, Math.ceil(center + radius));
    for (let col = from; col <= to; col++) {
      let cost = previous[col - 1];
      let move = 1;
      if (previous[col] + warpPenalty < cost) {
        cost = previous[col] + warpPenalty;
        move = 2;
      }
      if (current[col - 1] + warpPenalty < cost) {
        cost = current[col - 1] + warpPenalty;
        move = 3;
      }
      current[col] = cost + featureDistance(target[row - 1], reference[col - 1]);
      moves[(row - 1) * columns + col - 1] = move;
    }
    [previous, current] = [current, previous];
  }
  if (!Number.isFinite(previous[columns])) return null;

  const first = new Uint16Array(columns);
  const last = new Uint16Array(columns);
  first.fill(rows);
  let row = rows - 1;
  let col = columns - 1;
  let steps = 0;
  while (row >= 0 && col >= 0) {
    steps += 1;
    first[col] = Math.min(first[col], row);
    last[col] = Math.max(last[col], row);
    const move = moves[row * columns + col];
    if (!move) return null;
    if (move !== 3) row -= 1;
    if (move !== 2) col -= 1;
  }
  const centers = Float64Array.from(first, (value, i) => (value + last[i]) / 2);
  return { centers, cost: previous[columns] / steps };
}

function atTime(centers, ms) {
  const frame = clamp(ms / hopMs, centers.length - 1);
  const left = Math.floor(frame);
  const right = Math.min(left + 1, centers.length - 1);
  return centers[left] + (frame - left) * (centers[right] - centers[left]);
}

function transition(frames, point) {
  const index = Math.round(point);
  const at = offset => frames[clamp(index + offset, frames.length - 1)];
  return (featureDistance(at(-3), at(2)) + featureDistance(at(-2), at(3))) / 2;
}

function coreLevel(sound, start, end) {
  const margin = (end - start) / 4;
  const last = sound.levels.length - 1;
  const from = Math.floor(clamp((start + margin) / activityWindowMs, last));
  const to = Math.floor(clamp((end - margin) / activityWindowMs, last));
  return sound.levels.slice(from, to + 1).reduce((sum, level) => sum + level, 0) / ((to - from + 1) * sound.peak);
}

function prepareReference(reference) {
  const { id, samples, segment } = reference ?? {};
  if (typeof id !== 'string' || !id.trim() || !Array.isArray(segment) || segment.length !== 2) return null;
  const [start, end] = segment;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 20) return null;
  const sound = analyze(samples);
  if (sound.reason || end > samples.length * 500 / sampleRate) return null;
  const bounds = [start - sound.startMs, end - sound.startMs];
  if (bounds[0] < -5 || bounds[1] > sound.durationMs + 5) return null;
  return { id, sound, bounds, ratio: (end - start) / sound.durationMs };
}

function alignedDistance(target, reference, centers, start, end) {
  const margin = (end - start) / 4;
  const from = Math.round(clamp((start + margin) / hopMs, centers.length - 1));
  const to = Math.round(clamp((end - margin) / hopMs, centers.length - 1));
  let distance = 0;
  for (let frame = from; frame <= to; frame++) {
    distance += featureDistance(target.frames[Math.round(centers[frame])], reference.frames[frame]);
  }
  return distance / (to - from + 1);
}

function alignPhoneticSounds(target, reference) {
  if (reference.reason) return { reason: 'invalid-references' };
  const pace = target.durationMs / reference.durationMs;
  if (pace < 0.5 || pace > 2) return { reason: 'unaligned' };

  const alignment = align(target.frames, reference.frames);
  if (!alignment || alignment.cost > 0.24) return { reason: 'unaligned' };
  return { target, reference, alignment };
}

function matchPhoneticAudio(samples, referenceSamples) {
  const target = analyze(samples);
  return target.reason ? { reason: target.reason } : alignPhoneticSounds(target, analyze(referenceSamples));
}

function measureAlignedIntonation(samples, referenceSamples, windows, { target, reference, alignment, reason }) {
  if (reason) return unclear(reason);
  const terminal = measureTerminalPitch(samples, target.startMs + target.durationMs,
    referenceSamples, reference.startMs + reference.durationMs, windows);
  const mapped = mapAlignedWindows(target, reference, alignment, windows);
  if (!mapped.windows) return terminal;
  const projected = measurePitchDirection(samples, mapped.windows);
  if (terminal.status === 'measured' && projected.status === 'measured' && terminal.direction !== projected.direction) {
    return unclear('unstable-pitch');
  }
  if (projected.status === 'measured') return projected;
  return terminal.reason === 'insufficient-voicing' && projected.reason === 'flat' ? projected : terminal;
}

export function comparePhoneticIntonation(samples, referenceSamples, windows) {
  return measureAlignedIntonation(samples, referenceSamples, windows, matchPhoneticAudio(samples, referenceSamples));
}

function supportsPhraseRhythm({ target, reference, alignment }) {
  let referenceMotion = 0;
  let matchingMotion = 0;
  let comparisons = 0;
  const audible = frame => frame.cepstrum && frame.energy >= 0.37;

  // An unrelated phrase may have similar overall timing and vowels.
  // Compare changes in the spectrum along the existing alignment over local 80-ms spans.
  for (let frame = spectralMotionSpan; frame < reference.frames.length - spectralMotionSpan; frame++) {
    const from = frame - spectralMotionSpan;
    const to = frame + spectralMotionSpan;
    const before = reference.frames[from];
    const after = reference.frames[to];
    if (!audible(before) || !audible(after)) continue;
    const expected = after.cepstrum.map((value, i) => value - before.cepstrum[i]);
    const strength = Math.hypot(...expected);
    if (strength < 0.22) continue;
    referenceMotion += strength;

    const recordedBefore = target.frames[Math.round(alignment.centers[from])];
    const recordedAfter = target.frames[Math.round(alignment.centers[to])];
    if (!audible(recordedBefore) || !audible(recordedAfter)) continue;
    const observed = recordedAfter.cepstrum.map((value, i) => value - recordedBefore.cepstrum[i]);
    const recordedStrength = Math.hypot(...observed);
    if (recordedStrength < 0.10) continue;
    matchingMotion += expected.reduce((sum, value, i) => sum + value * observed[i], 0) / recordedStrength;
    comparisons++;
  }
  return comparisons >= 8 && matchingMotion >= referenceMotion * 0.38;
}

function measurePhraseRhythm(sound) {
  const { levels, durationMs } = sound;
  const threshold = activityThreshold(sound.peak);
  const quietThreshold = threshold * 0.65;
  const hasSpeech = (from, to) => levels.slice(Math.max(0, from), Math.min(levels.length, to))
    .filter(level => level >= threshold).length * activityWindowMs >= 25;

  let pauseCount = 0;
  let pauseMs = 0;
  let first = -1;
  let last = -1;
  let quietFrames = 0;
  for (let index = 0; index <= levels.length; index++) {
    if (levels[index] < quietThreshold) {
      if (first === -1) first = index;
      last = index;
      quietFrames++;
    } else if (first !== -1 && (index === levels.length || index - last > pauseBurstFrames)) {
      const span = last - first + 1;
      // Isolated clicks do not split a quiet run. Sustained activity is required on both sides.
      if (span * activityWindowMs >= minimumPauseMs && quietFrames >= span * 0.90 &&
          hasSpeech(first - pauseFlankFrames, first) && hasSpeech(last + 1, last + 1 + pauseFlankFrames)) {
        pauseCount++;
        pauseMs += span * activityWindowMs;
      }
      first = -1;
      quietFrames = 0;
    }
  }
  return { durationMs, pauseCount, pauseMs };
}

function soundingDuration({ levels, peak }) {
  const threshold = activityThreshold(peak);
  let activeFrames = 0;
  let run = 0;
  // Use sustained audible activity for pace regardless of the displayed pause threshold.
  for (let index = 0; index <= levels.length; index++) {
    if (levels[index] >= threshold) {
      run++;
    } else {
      if (run >= minimumSoundFrames) activeFrames += run;
      run = 0;
    }
  }
  return activeFrames * activityWindowMs;
}

function backgroundMasksTiming({ levels, peak }) {
  const edgeFrames = 100 / activityWindowMs;
  const cutoff = activityThreshold(peak) * 0.8;
  if (levels.length < 2 * edgeFrames || levels.filter(level => level < cutoff).length > levels.length * 0.1) {
    return false;
  }
  // A steady floor at both edges near the activity threshold can be counted as speech.
  const edges = [...levels.slice(0, edgeFrames), ...levels.slice(-edgeFrames)].sort((a, b) => a - b);
  const floor = edges[Math.floor(edges.length * 0.1)];
  const ceiling = edges[Math.ceil(edges.length * 0.9) - 1];
  return floor >= cutoff && ceiling <= floor * 1.5;
}

function measuredPhraseRhythm({ target, reference }) {
  const recordedSoundMs = soundingDuration(target);
  const referenceSoundMs = soundingDuration(reference);
  if (Math.min(recordedSoundMs, referenceSoundMs) < 90) return undefined;
  return {
    recorded: measurePhraseRhythm(target),
    reference: measurePhraseRhythm(reference),
    relativePace: referenceSoundMs / recordedSoundMs,
  };
}

export function comparePhoneticPhrase(samples, referenceSamples, windows) {
  const match = matchPhoneticAudio(samples, referenceSamples);
  if (match.reason) return { pitch: unclear(match.reason) };
  if (!supportsPhraseRhythm(match)) return { pitch: unclear('unaligned') };
  const pitch = measureAlignedIntonation(samples, referenceSamples, windows, match);
  const rhythm = backgroundMasksTiming(match.target) ? undefined : measuredPhraseRhythm(match);
  return rhythm ? { pitch, rhythm } : { pitch };
}

export function comparePhoneticRhythm(samples, referenceSamples, alternatives) {
  const match = matchPhoneticAudio(samples, referenceSamples);
  if (match.reason) return unclear(match.reason);
  if (backgroundMasksTiming(match.target)) return unclear('background-noise');
  if (!supportsPhraseRhythm(match)) return unclear('unaligned');
  // Nearby variants can share most of their words. Require separation from the other options.
  const competing = alternatives.some(alternative => {
    const candidate = alignPhoneticSounds(match.target, analyze(alternative));
    return candidate.alignment && candidate.alignment.cost <= match.alignment.cost + phraseChoiceMargin;
  });
  if (competing) return unclear('ambiguous-phrase');
  const rhythm = measuredPhraseRhythm(match);
  return rhythm ? { status: 'measured', rhythm } : unclear('too-short');
}

export function alignPhoneticWindows(samples, referenceSamples, windows) {
  const { target, reference, alignment, reason } = matchPhoneticAudio(samples, referenceSamples);
  if (reason) return { reason };
  return mapAlignedWindows(target, reference, alignment, windows);
}

function mapAlignedWindows(target, reference, alignment, windows) {
  const bounds = windows.map(window => window.map(ms => ms - reference.startMs));
  const mapped = [];
  for (const [start, end] of bounds) {
    if (start < -5 || end > reference.durationMs + 5 ||
        alignedDistance(target, reference, alignment.centers, start, end) > 0.25) return { reason: 'unaligned' };
    const [from, to] = [start, end].map(ms => target.startMs + atTime(alignment.centers, ms) * hopMs);
    if (to - from < Math.max(30, (end - start) / 3)) return { reason: 'unaligned' };
    mapped.push([Math.round(from), Math.round(to)]);
  }
  if (mapped[0][1] > mapped[1][0]) return { reason: 'unaligned' };
  return { windows: mapped };
}

function measure(target, reference) {
  const pace = target.durationMs / reference.sound.durationMs;
  if (pace < 0.5 || pace > 2) return null;
  const alignment = align(target.frames, reference.sound.frames);
  if (!alignment || alignment.cost > 0.21) return null;
  const [referenceStart, referenceEnd] = reference.bounds;
  const [start, end] = reference.bounds.map(ms => atTime(alignment.centers, ms));
  // A segment of the right length can still belong to a different word.
  const before = alignedDistance(target, reference.sound, alignment.centers, 0, referenceStart);
  const after = alignedDistance(target, reference.sound, alignment.centers, referenceEnd, reference.sound.durationMs);
  if (before > 0.20 || after > 0.20) return null;
  // Check a sustained sound by its spectrum and a closure by its short-window energy.
  if (coreLevel(reference.sound, referenceStart, referenceEnd) < 0.18) {
    if (coreLevel(target, start * hopMs, end * hopMs) > 0.22) return null;
  } else if (alignedDistance(target, reference.sound, alignment.centers, referenceStart, referenceEnd) > 0.20) {
    return null;
  }
  const durationMs = (end - start) * hopMs;
  const transitions = [start, end].map(point => transition(target.frames, point));
  return { durationMs, ratio: durationMs / target.durationMs, transitions };
}

// Compare the duration of a hand-marked sound against two versions of the same word.
// The alignment uses spectrum and energy, then the active word span supplies the rate reference.
export function comparePhoneticTiming(samples, references) {
  if (!Array.isArray(references) || references.length !== 2) return unclear('invalid-references');
  const referenceSounds = Array.from(references, prepareReference);
  const [first, second] = referenceSounds;
  if (!first || !second || first.id === second.id) return unclear('invalid-references');
  const separation = Math.abs(first.ratio - second.ratio);
  if (separation < 0.075) return unclear('unseparated-references');

  const target = analyze(samples);
  if (target.reason) return unclear(target.reason);
  const [a, b] = referenceSounds.map(reference => measure(target, reference));
  if (!a || !b) return unclear('unaligned');
  if (Math.abs(a.ratio - b.ratio) > Math.max(0.045, separation * 0.38) ||
      Math.min(a.durationMs, b.durationMs) < 15) return unclear('unstable-timing');
  const startTransition = Math.max(a.transitions[0], b.transitions[0]);
  const endTransition = Math.max(a.transitions[1], b.transitions[1]);
  if (Math.min(startTransition, endTransition) < 0.075 || Math.max(startTransition, endTransition) < 0.14) {
    return unclear('unstable-timing');
  }

  const ratio = (a.ratio + b.ratio) / 2;
  const firstDifference = Math.abs(ratio - first.ratio);
  const secondDifference = Math.abs(ratio - second.ratio);
  if (Math.abs(firstDifference - secondDifference) < Math.max(0.035, separation * 0.35) ||
      Math.min(firstDifference, secondDifference) > Math.max(0.065, separation * 0.45)) return unclear('ambiguous');
  return {
    status: 'matched',
    closest: firstDifference < secondDifference ? first.id : second.id,
    ratio: Number(ratio.toFixed(3)),
    durationMs: Math.round((a.durationMs + b.durationMs) / 2),
  };
}
