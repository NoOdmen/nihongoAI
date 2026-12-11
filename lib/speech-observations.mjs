import { pcmSampleRate, pcmSampleWidth } from './lesson-audio.mjs';

const frameMs = 20;
const frameSamples = pcmSampleRate * frameMs / 1000;
const pauseSliceMs = 5;
const pauseSliceSamples = pcmSampleRate * pauseSliceMs / 1000;
const slicesPerFrame = frameMs / pauseSliceMs;
export const speechFrameBytes = frameSamples * pcmSampleWidth;
export const maximumSpeechFrames = 15000;

const minimumQuietMs = 400;
const minimumAudibleRms = 130;
const minimumQuietRms = 42;
const minimumHarmonicRms = 55;
const minimumAnchorFrames = 3;
const minimumVoiceFrames = 8;
const maximumEdgeFrames = 6;
const pauseSpikeSlices = 40 / pauseSliceMs;
const pauseFlankSlices = 240 / pauseSliceMs;

function periodicEvidence(frame, count, mean) {
  const length = Math.floor(count / 4);
  if (length < 40) return 0;
  const downsampled = new Float64Array(length);
  for (let index = 0; index < length; index++) {
    let sum = 0;
    for (let offset = 0; offset < 4; offset++) {
      sum += frame.readInt16LE((index * 4 + offset) * pcmSampleWidth);
    }
    downsampled[index] = sum / 4 - mean;
  }
  let best = 0;
  for (let lag = 9; lag <= Math.min(53, length - 26); lag++) {
    let product = 0;
    let before = 0;
    let after = 0;
    for (let index = lag; index < length; index++) {
      const a = downsampled[index - lag];
      const b = downsampled[index];
      product += a * b;
      before += a * a;
      after += b * b;
    }
    if (before && after) best = Math.max(best, product / Math.sqrt(before * after));
  }
  return Math.min(1, best);
}

export function speechFrameFeatures(frame) {
  if (!Buffer.isBuffer(frame) || !frame.length || frame.length > speechFrameBytes ||
      frame.length % pcmSampleWidth !== 0) return undefined;
  const count = frame.length / pcmSampleWidth;
  let sum = 0;
  let squares = 0;
  let changes = 0;
  let clippedSamples = 0;
  const rmsSlices = [];
  let sliceSum = 0;
  let sliceSquares = 0;
  let sliceCount = 0;
  let previous = frame.readInt16LE(0);
  for (let offset = 0; offset < frame.length; offset += pcmSampleWidth) {
    const sample = frame.readInt16LE(offset);
    sum += sample;
    squares += sample * sample;
    changes += (sample - previous) ** 2;
    previous = sample;
    if (Math.abs(sample) >= 32760) clippedSamples++;
    sliceSum += sample;
    sliceSquares += sample * sample;
    sliceCount++;
    if (sliceCount === pauseSliceSamples || offset + pcmSampleWidth === frame.length) {
      rmsSlices.push(Math.sqrt(Math.max(0, sliceSquares / sliceCount - (sliceSum / sliceCount) ** 2)));
      sliceSum = 0;
      sliceSquares = 0;
      sliceCount = 0;
    }
  }
  const variance = Math.max(0, squares / count - (sum / count) ** 2);
  const rms = Math.sqrt(variance);
  const roughness = (changes / count) / Math.max(variance, 1);
  const periodicity = rms >= minimumHarmonicRms && roughness < 0.75 ? periodicEvidence(frame, count, sum / count) : 0;
  return { rms, roughness, periodicity, clippedSamples, sampleCount: count, rmsSlices };
}

function validFeatures(frame) {
  const { rms, roughness, periodicity, clippedSamples, sampleCount, rmsSlices } = frame ?? {};
  return Number.isFinite(rms) && rms >= 0 && Number.isFinite(roughness) && roughness >= 0 &&
    (periodicity === undefined || (Number.isFinite(periodicity) && periodicity >= 0 && periodicity <= 1)) &&
    (sampleCount === undefined || (Number.isInteger(sampleCount) && sampleCount > 0 && sampleCount <= frameSamples)) &&
    (clippedSamples === undefined || (Number.isInteger(clippedSamples) && clippedSamples >= 0 &&
      clippedSamples <= (sampleCount ?? frameSamples))) &&
    (rmsSlices === undefined || (Array.isArray(rmsSlices) &&
      rmsSlices.length === Math.ceil((sampleCount ?? frameSamples) / pauseSliceSamples) &&
      [...rmsSlices].every(level => Number.isFinite(level) && level >= 0)));
}

function quantile(values, fraction) {
  if (!values.length) return 0;
  const ordered = values.slice().sort((a, b) => a - b);
  return ordered[Math.floor((ordered.length - 1) * fraction)];
}

function likelyVoice(frame) {
  return frame.rms >= minimumAudibleRms && frame.roughness < 0.75 &&
    (frame.periodicity === undefined ? frame.roughness < 0.32 : frame.periodicity >= 0.60);
}

function sustainedBounds(frames, isVoiced) {
  let start = -1;
  let end = -1;
  let voiced = 0;
  let run = 0;
  for (let index = 0; index < frames.length; index++) {
    if (!isVoiced(frames[index])) {
      run = 0;
      continue;
    }
    run++;
    voiced++;
    if (run < minimumAnchorFrames) continue;
    if (start === -1) start = index - minimumAnchorFrames + 1;
    end = index + 1;
  }
  return start !== -1 && voiced >= minimumVoiceFrames ? { start, end } : null;
}

function extendEdge(frames, boundary, direction, threshold) {
  let count = 0;
  for (; count < maximumEdgeFrames; count++) {
    const index = direction === -1 ? boundary - 1 - count : boundary + count;
    if (!(frames[index]?.rms >= threshold)) break;
  }
  return count >= 2 ? boundary + direction * count : boundary;
}

function recordingIsClear(frames, quietThreshold, background) {
  let activeSamples = 0;
  let clipped = 0;
  let clippedRun = 0;
  let noisyRun = 0;
  let stationaryFrame;
  let stationaryRun = 0;
  for (const frame of frames) {
    const count = frame.sampleCount ?? frameSamples;
    const clippedInFrame = frame.clippedSamples ?? 0;
    if (frame.rms >= quietThreshold || clippedInFrame) {
      activeSamples += count;
      clipped += clippedInFrame;
    }
    clippedRun = clippedInFrame >= count * 0.15 ? clippedRun + 1 : 0;
    const strongNoise = frame.rms >= Math.max(quietThreshold * 1.35, background * 1.7) &&
      (frame.roughness >= 0.75 || (frame.periodicity ?? 1) < 0.45);
    noisyRun = strongNoise ? noisyRun + 1 : 0;
    if (!likelyVoice(frame)) {
      stationaryFrame = undefined;
      stationaryRun = 0;
    } else if (stationaryFrame && Math.abs(frame.rms - stationaryFrame.rms) <= stationaryFrame.rms * 0.08 &&
      Math.abs(frame.roughness - stationaryFrame.roughness) <= 0.02) {
      stationaryRun++;
    } else {
      stationaryFrame = frame;
      stationaryRun = 1;
    }
    if (clippedRun >= 3 || noisyRun * frameMs >= minimumQuietMs || stationaryRun * frameMs >= 600) return false;
  }
  return activeSamples > 0 && clipped < activeSamples * 0.02;
}

function pauseSummary(frames, quietThreshold, background) {
  const levels = frames.flatMap(({ rms, rmsSlices }) => rmsSlices ?? Array(slicesPerFrame).fill(rms));
  let pauseCount = 0;
  let pauseMs = 0;
  let longestPauseMs = 0;
  let start = -1;
  let lastQuiet = -1;
  let quietCount = 0;
  const hasSound = (from, to) => levels.slice(Math.max(from, 0), Math.min(to, levels.length))
    .filter(level => level >= quietThreshold).length * pauseSliceMs >= 60;
  const weakVoiceThreshold = Math.max(minimumHarmonicRms, quietThreshold * 0.35, background * 1.25);
  const hasWeakVoice = (from, to) => {
    let run = 0;
    const firstFullFrame = Math.ceil(from / slicesPerFrame);
    const lastFullFrame = Math.floor((to + 1) / slicesPerFrame) - 1;
    for (let index = firstFullFrame; index <= lastFullFrame; index++) {
      const { periodicity, rms } = frames[index];
      run = rms < quietThreshold && rms >= weakVoiceThreshold && periodicity >= 0.60 ? run + 1 : 0;
      if (run >= minimumAnchorFrames) return true;
    }
    return false;
  };

  for (let index = 0; index <= levels.length; index++) {
    if (levels[index] < quietThreshold) {
      if (start === -1) start = index;
      lastQuiet = index;
      quietCount++;
    } else if (start !== -1 && (index === levels.length || index - lastQuiet > pauseSpikeSlices)) {
      const span = lastQuiet - start + 1;
      const length = span * pauseSliceMs;
      // Bridge only brief interruptions, with sustained sound on both sides of the gap.
      if (length >= minimumQuietMs && quietCount >= span * 0.90 &&
          hasSound(start - pauseFlankSlices, start) && hasSound(lastQuiet + 1, lastQuiet + 1 + pauseFlankSlices)) {
        if (hasWeakVoice(start, lastQuiet)) return undefined;
        pauseCount++;
        pauseMs += length;
        longestPauseMs = Math.max(longestPauseMs, length);
      }
      start = -1;
      quietCount = 0;
    }
  }
  return { pauseCount, pauseMs, longestPauseMs };
}

export function summarizeSpeechFrames(frames) {
  if (!Array.isArray(frames) || !frames.length || frames.length > maximumSpeechFrames) return undefined;
  for (const frame of frames) if (!validFeatures(frame)) return undefined;
  const endsWithPartialFrame = (frames.at(-1).sampleCount ?? frameSamples) < frameSamples;
  const timeline = endsWithPartialFrame ? frames.slice(0, -1) : frames;
  if (timeline.some(frame => (frame.sampleCount ?? frameSamples) !== frameSamples)) return undefined;

  const voice = timeline.filter(likelyVoice);
  if (voice.length < minimumVoiceFrames) return undefined;
  const voiceLevels = voice.map(frame => frame.rms);
  const voiceRoughness = voice.map(frame => frame.roughness);
  const voiceLevel = quantile(voiceLevels, 0.50);
  const variableVoice = quantile(voiceLevels, 0.90) >= quantile(voiceLevels, 0.10) * 1.30 ||
    quantile(voiceRoughness, 0.90) - quantile(voiceRoughness, 0.10) >= 0.12;
  if (!variableVoice) return undefined;

  const backgroundLevels = timeline.filter(frame => !likelyVoice(frame)).map(frame => frame.rms);
  const background = backgroundLevels.length >= minimumVoiceFrames ? quantile(backgroundLevels, 0.20) : 0;
  if (voiceLevel < background * 1.8) return undefined;
  const quietThreshold = Math.max(minimumQuietRms, background * 1.5, voiceLevel * 0.12);
  const bounds = sustainedBounds(timeline, frame => likelyVoice(frame) && frame.rms >= quietThreshold);
  if (!bounds) return undefined;

  const start = extendEdge(timeline, bounds.start, -1, quietThreshold);
  const end = extendEdge(timeline, bounds.end, 1, quietThreshold);
  const active = timeline.slice(start, end);
  if (!recordingIsClear(active, quietThreshold, background)) return undefined;
  const pauses = pauseSummary(active, quietThreshold, background);
  return pauses ? { durationMs: (end - start) * frameMs, ...pauses } : undefined;
}

export function measureSpeechRecording(samples) {
  if (!Buffer.isBuffer(samples) || samples.length % pcmSampleWidth !== 0 ||
      samples.length > maximumSpeechFrames * speechFrameBytes) return undefined;
  const frames = [];
  for (let offset = 0; offset + speechFrameBytes <= samples.length; offset += speechFrameBytes) {
    frames.push(speechFrameFeatures(samples.subarray(offset, offset + speechFrameBytes)));
  }
  return summarizeSpeechFrames(frames);
}
