import { loadAudioAsset, pcmSampleRate, pcmSampleWidth, readPcmWave, verifyAudioSpec } from './lesson-audio.mjs';

const playbackVariants = [['0.75', 'slow'], ['1.15', 'fast']];
const bytesPerSecond = pcmSampleRate * pcmSampleWidth;

export function verifyPhoneticPlayback(audio, rawPlayback, maximumDurationMs) {
  if (!rawPlayback || Object.keys(rawPlayback).length !== playbackVariants.length) {
    throw new Error('Укажите две скорости воспроизведения для ' + audio.file + '.');
  }
  const references = new Map([['1', audio]]);
  for (const [speed, suffix] of playbackVariants) {
    const file = audio.file.slice(0, -4) + '-' + suffix + '.wav';
    const variant = verifyAudioSpec({ ...rawPlayback[speed], transcript: audio.transcript, label: audio.label },
      file, { maximumDurationMs });
    const relative = variant.durationMs * Number(speed) / audio.durationMs;
    if (relative < 0.8 || relative > 1.2) throw new Error('Длительность не соответствует скорости ' + speed + '.');
    references.set(speed, variant);
  }
  return references;
}

export function loadPhoneticReference(audio, mediaDir, assets, maximumDurationMs) {
  if (assets.has(audio.file)) throw new Error('Повтор указанного аудиофайла: ' + audio.file + '.');
  const wave = loadAudioAsset(mediaDir, audio);
  const samples = readPcmWave(wave);
  if (!samples?.length || samples.length > maximumDurationMs * bytesPerSecond / 1000 ||
      Math.round(samples.length * 1000 / bytesPerSecond) !== audio.durationMs) {
    throw new Error('WAV или длительность не совпадают с паспортом записи ' + audio.file + '.');
  }
  assets.set(audio.file, wave);
  return samples;
}

export function loadPhoneticPlayback(references, mediaDir, assets, maximumDurationMs) {
  return new Map([...references].map(([speed, audio]) => [speed, {
    url: audio.url, durationMs: audio.durationMs, samples: loadPhoneticReference(audio, mediaDir, assets, maximumDurationMs),
  }]));
}

export function publicPhoneticPlayback(playback) {
  return Object.fromEntries([...playback].map(([speed, { url, durationMs }]) => [speed, { url, durationMs }]));
}
