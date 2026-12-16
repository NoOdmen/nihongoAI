const inputRate = 16000;
const decimation = 4;
const rate = inputRate / decimation;
const standardWindow = Math.round(rate * 0.09);
const shortWindow = Math.round(rate * 0.06);
const compactWindow = Math.round(rate * 0.03);
const stride = Math.round(rate * 0.02);
const minimumPower = length => length * 0.0012 ** 2;
const minimumSpan = rate * 0.15;
const maximumAnchors = 6;

function signal(samples, maximumSeconds) {
  if (!Buffer.isBuffer(samples) || samples.length % 2 !== 0 ||
      samples.length > maximumSeconds * inputRate * 2 || samples.length < shortWindow * decimation * 2) return null;
  if (samples.toString('ascii', 0, 4) === 'RIFF' && samples.toString('ascii', 8, 12) === 'WAVE') return null;
  const length = Math.floor(samples.length / (2 * decimation));
  const values = new Float32Array(length);
  const sum = new Float64Array(length + 1);
  const power = new Float64Array(length + 1);
  let prior = 0;
  let filtered = 0;
  for (let i = 0; i < length; i++) {
    let mean = 0;
    for (let j = 0; j < decimation; j++) mean += samples.readInt16LE(2 * (i * decimation + j));
    mean /= decimation * 32768;
    // The box filter limits aliasing, and the difference filter removes DC and low rumble.
    filtered = mean - prior + 0.67 * filtered;
    prior = mean;
    values[i] = filtered;
    sum[i + 1] = sum[i] + values[i];
    power[i + 1] = power[i] + values[i] ** 2;
  }
  return { values, sum, power };
}

function energy(audio, start, end) {
  const total = audio.sum[end] - audio.sum[start];
  return Math.max(0, audio.power[end] - audio.power[start] - total ** 2 / (end - start));
}

function correlation(reference, start, referencePower, probe, offset, length) {
  const probePower = energy(probe, offset, offset + length);
  if (probePower < minimumPower(length) || referencePower < minimumPower(length)) return 0;
  const ref = reference.values;
  const rec = probe.values;
  let product = 0;
  for (let i = 0; i < length; i++) product += ref[start + i] * rec[offset + i];
  const referenceSum = reference.sum[start + length] - reference.sum[start];
  const probeSum = probe.sum[offset + length] - probe.sum[offset];
  return (product - referenceSum * probeSum / length) / Math.sqrt(referencePower * probePower);
}

function periodicity(reference, start, window) {
  let peak = 0;
  // A nearly periodic anchor can agree at many offsets, even for an unrelated tone.
  const maximumLag = Math.min(100, Math.floor(window * 0.6));
  for (let lag = 10; lag < maximumLag; lag++) {
    const length = window - lag;
    const power = energy(reference, start, start + length);
    const match = correlation(reference, start, power, reference, start + lag, length);
    peak = Math.max(peak, Math.abs(match));
  }
  return peak;
}

function anchors(reference, window) {
  const candidates = [];
  let peakPower = 0;
  const step = Math.min(stride, window / 3);
  for (let start = 0; start + window <= reference.values.length; start += step) {
    const power = energy(reference, start, start + window);
    candidates.push({ start, power });
    peakPower = Math.max(peakPower, power);
  }
  const active = candidates.filter(part => part.power >= Math.max(minimumPower(window), peakPower * 0.10));
  const balanced = active.filter(({ start, power }) => {
    for (let i = 0; i < 3; i++) {
      const from = start + i * (window / 3);
      if (energy(reference, from, from + window / 3) < power * 0.07) return false;
    }
    return true;
  });
  const ranked = balanced.map(part => {
    const repeated = periodicity(reference, part.start, window);
    const weight = Math.sqrt(part.power / peakPower) * (1.2 - repeated);
    return { ...part, repeated, weight };
  }).sort((a, b) => b.weight - a.weight);
  const first = ranked.find(part => part.repeated < 0.96);
  if (!first) return null;

  const parts = [first];
  for (const candidate of ranked) {
    if (parts.length === maximumAnchors) break;
    if (parts.every(part => Math.abs(part.start - candidate.start) >= window)) parts.push(candidate);
  }
  const span = Math.max(...parts.map(part => part.start)) - Math.min(...parts.map(part => part.start));
  if (parts.length < 3 || span < minimumSpan) return null;
  return { parts, window, start: active[0].start, end: active.at(-1).start + window, span };
}

function candidateOffsets(reference, probe, anchor, window) {
  const matches = [];
  const end = probe.values.length - window;
  const threshold = window === standardWindow ? 0.73 : 0.79;
  for (let offset = 0; offset <= end; offset++) {
    const value = correlation(reference, anchor.start, anchor.power, probe, offset, window);
    if (Math.abs(value) >= threshold) matches.push({ delay: offset - anchor.start, value });
  }
  return matches.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}

function confirmsEcho(reference, probe, template, { delay, value }) {
  const { window, parts: [anchor, ...rest] } = template;
  const threshold = window === standardWindow ? 0.74 : 0.82;
  const from = Math.max(0, template.start + delay - rate * 0.025);
  const to = Math.min(probe.values.length, template.end + delay + rate * 0.025);
  if (to <= from || energy(probe, from, to) < probe.power.at(-1) * 0.65) return false;

  const polarity = Math.sign(value);
  const support = [anchor.start];
  let sum = Math.abs(value);
  for (const part of rest) {
    const center = part.start + delay;
    const tolerance = 5 + Math.ceil(Math.abs(part.start - anchor.start) * 0.002);
    let strongest = 0;
    for (let offset = Math.max(0, center - tolerance); offset <= Math.min(probe.values.length - window, center + tolerance); offset++) {
      strongest = Math.max(strongest, polarity * correlation(reference, part.start, part.power, probe, offset, window));
    }
    if (strongest < threshold) continue;
    support.push(part.start);
    sum += strongest;
  }
  const averageThreshold = window === standardWindow ? 0.80 : window === shortWindow ? 0.86 : 0.90;
  if (support.length < Math.max(3, Math.ceil(template.parts.length * 0.75)) ||
      Math.max(...support) - Math.min(...support) < Math.max(minimumSpan, template.span * 0.60) ||
      sum / support.length < averageThreshold) return false;
  if (window !== compactWindow) return true;

  // Brief periodic nuclei can match individually at slightly different lags.
  // A compact template also has to agree across the whole word at the same lag.
  const start = Math.max(template.start, -delay);
  const end = Math.min(template.end, probe.values.length - delay);
  return polarity * correlation(reference, start, energy(reference, start, end), probe, start + delay, end - start) >= 0.86;
}

function matchesReferenceEcho(probe, referenceSamples) {
  const reference = signal(referenceSamples, 5);
  if (!reference) return false;
  // Separated voiced bursts may only fit three anchors with tighter, shorter windows.
  const template = anchors(reference, standardWindow) ?? anchors(reference, shortWindow) ??
    anchors(reference, compactWindow);
  if (!template || probe.power.at(-1) < minimumPower(template.window) * 3) return false;
  const tried = [];
  for (const candidate of candidateOffsets(reference, probe, template.parts[0], template.window)) {
    if (tried.some(delay => Math.abs(delay - candidate.delay) < 6)) continue;
    if (confirmsEcho(reference, probe, template, candidate)) return true;
    tried.push(candidate.delay);
    if (tried.length === 32) break;
  }
  return false;
}

// Positive only when separate sections of the same playback align under a shared delay.
export function hasAnyReferenceEcho(samples, references) {
  const probe = signal(samples, 8);
  return Boolean(probe && references.some(reference => matchesReferenceEcho(probe, reference)));
}

export function hasReferenceEcho(samples, referenceSamples) {
  return hasAnyReferenceEcho(samples, [referenceSamples]);
}
