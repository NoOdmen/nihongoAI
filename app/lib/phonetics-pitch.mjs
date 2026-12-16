const inputRate = 16000;
const pitchRate = inputRate / 2;
const maximumSeconds = 8;
const minimumWindowMs = 30;
const maximumFrame = Math.round(pitchRate * 0.040);
const shortFrame = Math.round(pitchRate * 0.0275);
const minimumLag = pitchRate / 430;
const maximumLag = pitchRate / 65;
const minimumRms = 0.0018;
const yinThreshold = 0.20;
const unclear = reason => ({ status: 'unclear', reason });

function extract(samples, start, end) {
  const first = Math.ceil(start * pitchRate / 1000);
  const last = Math.floor(end * pitchRate / 1000);
  const values = new Float64Array(last - first);
  let filtered = 0;
  let clipped = 0;
  for (let i = 0; i < values.length; i++) {
    const offset = (first + i) * 4;
    const a = samples.readInt16LE(offset);
    const b = samples.readInt16LE(offset + 2);
    if (Math.max(Math.abs(a), Math.abs(b)) >= 32720) clipped += 1;
    // Keep low harmonics and suppress variation above the pitch band.
    filtered += 0.62 * ((a + b) / 65536 - filtered);
    values[i] = filtered;
  }
  return { values, clipped: clipped > values.length * 0.03 };
}

function periodicPitch(values, start, length) {
  let sum = 0;
  let squares = 0;
  for (let i = start; i < start + length; i++) {
    const value = values[i];
    sum += value;
    squares += value * value;
  }
  if (squares / length - (sum / length) ** 2 < minimumRms ** 2) return null;

  const searchLimit = Math.min(Math.ceil(maximumLag + 12), Math.floor(length * 0.57));
  const range = length - searchLimit;
  const normalized = new Float64Array(searchLimit + 1);
  let running = 0;
  // YIN's first well-defined trough tracks the nearest plausible period.
  for (let lag = 1; lag <= searchLimit; lag++) {
    let difference = 0;
    for (let i = start; i < start + range; i++) {
      const sampleDifference = values[i] - values[i + lag];
      difference += sampleDifference * sampleDifference;
    }
    running += difference;
    normalized[lag] = running > 0 ? difference * lag / running : 1;
  }

  for (let lag = 9; lag < searchLimit; lag++) {
    const left = normalized[lag - 1];
    const center = normalized[lag];
    const right = normalized[lag + 1];
    if (center > yinThreshold || center > left || center > right) continue;
    const curvature = left - 2 * center + right;
    const shift = curvature > 0 ? Math.max(-0.5, Math.min(0.5, (left - right) / (2 * curvature))) : 0;
    const period = lag + shift;
    if (period < minimumLag || period > maximumLag) return null;
    return 12 * Math.log2(pitchRate / period);
  }
  return null;
}

function midpoint(values) {
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function voicedFrames(values, length) {
  const travel = values.length - length;
  const count = Math.max(3, Math.min(13, 1 + Math.ceil(travel / (pitchRate * 0.010))));
  const estimates = [];
  for (let index = 0; index < count; index++) {
    const pitch = periodicPitch(values, Math.round(travel * index / (count - 1)), length);
    if (pitch !== null) estimates.push(pitch);
  }
  return estimates.length >= Math.ceil(count * 0.60) ? estimates : null;
}

function measureWindow(samples, [start, end]) {
  const { values, clipped } = extract(samples, start, end);
  if (clipped) return { reason: 'clipped' };
  const length = Math.min(maximumFrame, Math.floor(values.length * 0.86));
  // A fast rise or fall can obscure the period over a full-length frame.
  const estimates = voicedFrames(values, length) ?? (length > shortFrame ? voicedFrames(values, shortFrame) : null);
  if (!estimates) return { reason: 'insufficient-voicing' };
  return summarizePitches(estimates);
}

function summarizePitches(estimates) {
  estimates.sort((a, b) => a - b);
  const middle = midpoint(estimates);
  const cluster = estimates.filter(pitch => Math.abs(pitch - middle) <= 2.35);
  if (cluster.length < Math.ceil(estimates.length * 0.70)) return { reason: 'unstable-pitch' };
  const center = midpoint(cluster);
  const deviations = cluster.map(pitch => Math.abs(pitch - center)).sort((a, b) => a - b);
  return { center, spread: midpoint(deviations) };
}

function validWindows(windows, durationMs) {
  if (!Array.isArray(windows) || windows.length !== 2) return false;
  const [first, second] = windows;
  const valid = pair => Array.isArray(pair) && pair.length === 2 &&
    Number.isFinite(pair[0]) && Number.isFinite(pair[1]) &&
    pair[0] >= 0 && pair[1] <= durationMs && pair[1] - pair[0] >= minimumWindowMs;
  return valid(first) && valid(second) && first[1] <= second[0];
}

// Windows are already aligned to the same nuclei in the learner's and reference's PCM.
// Compare the relation within each recording, independently of the speaker's register.
export function measurePitchDirection(samples, windows) {
  if (!Buffer.isBuffer(samples) || !samples.length || samples.length % 2 !== 0 ||
      (samples.toString('ascii', 0, 4) === 'RIFF' && samples.toString('ascii', 8, 12) === 'WAVE')) {
    return unclear('invalid-audio');
  }
  const durationMs = samples.length * 500 / inputRate;
  if (durationMs > maximumSeconds * 1000) return unclear('too-long');
  if (!validWindows(windows, durationMs)) return unclear('invalid-windows');
  const [first, second] = windows.map(window => measureWindow(samples, window));
  return directionBetween(first, second);
}

function directionBetween(first, second) {
  if (first.reason || second.reason) return unclear(first.reason ?? second.reason);
  const change = second.center - first.center;
  const magnitude = Math.abs(change);
  if (magnitude >= 10.5) return unclear('octave-jump');
  if (magnitude < Math.max(1.45, 0.70 + 1.5 * (first.spread + second.spread))) return unclear('flat');
  return { status: 'measured', direction: change > 0 ? 'rise' : 'fall' };
}

function terminalTrack(samples, estimatedEnd) {
  const start = Math.max(0, estimatedEnd - 530);
  const end = Math.min(samples.length * 500 / inputRate, estimatedEnd + 400);
  const { values } = extract(samples, start, end);
  const frames = [];
  for (let center = maximumFrame / 2; center + maximumFrame / 2 <= values.length; center += pitchRate * 0.008) {
    const pitch = periodicPitch(values, center - maximumFrame / 2, maximumFrame) ??
      periodicPitch(values, center - shortFrame / 2, shortFrame);
    if (pitch !== null) frames.push({ time: start + 1000 * center / pitchRate, pitch });
  }
  return frames.filter(frame => frames.filter(other => Math.abs(frame.time - other.time) <= 25 &&
    Math.abs(frame.pitch - other.pitch) <= 4).length >= 3);
}

function measureTerminalWindow(track, [start, end], lead) {
  const within = (from, to) => track.filter(frame => frame.time >= from && frame.time <= to).map(frame => frame.pitch);
  const expected = within(start, end);
  if (expected.length >= 3) return summarizePitches(expected);
  // A slow voiceless closure can move the preceding pitched section earlier in the phrase.
  for (let offset = 8; offset <= lead; offset += 8) {
    const earlier = within(start - offset, end - offset);
    if (earlier.length >= 3) {
      return summarizePitches(earlier);
    }
  }
  return { reason: 'insufficient-voicing' };
}

export function measureTerminalPitch(samples, targetEnd, reference, referenceEnd, windows) {
  const track = terminalTrack(samples, targetEnd);
  const original = terminalTrack(reference, referenceEnd);
  if (!track.length || !original.length) return unclear('insufficient-voicing');
  const shift = track.at(-1).time - original.at(-1).time;
  const [first, second] = windows.map(window => window.map(time => time + shift));
  // The earlier window can move back across a closure. The later one stays close to the terminal anchor.
  const earlier = measureTerminalWindow(track, first, 144);
  const later = measureTerminalWindow(track, second, Math.min(24, second[0] - first[1]));
  return directionBetween(earlier, later);
}
