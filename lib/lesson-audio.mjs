import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';

const filePattern = /^[a-z][a-z0-9-]*\.(?:mp3|wav)$/u;
const digestPattern = /^[0-9a-f]{64}$/u;
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const validText = (value, limit) => typeof value === 'string' && value.length <= limit && value.isWellFormed() &&
  Boolean(value.trim()) && !/[\x00-\x1f\x7f]/u.test(value);

function requireAudio(condition, message) {
  if (!condition) throw new Error('Учебное аудио. ' + message);
}

export function verifyAudioSpec(spec, expectedFile, { maximumDurationMs = 15000, transcriptLimit = 500 } = {}) {
  const { file, durationMs, sha256, transcript, label } = spec ?? {};
  requireAudio(typeof file === 'string' && file === expectedFile && filePattern.test(file) &&
    typeof sha256 === 'string' && digestPattern.test(sha256), 'Некорректное имя файла или SHA-256 аудио ' + expectedFile + '.');
  requireAudio(Number.isSafeInteger(durationMs) && durationMs > 0 && durationMs <= maximumDurationMs,
    'Некорректная длительность аудио ' + file + '.');
  requireAudio(validText(transcript, transcriptLimit) && japanese.test(transcript) && validText(label, 500),
    'Укажите японскую расшифровку и подпись аудио ' + file + '.');
  return { file, durationMs, sha256, transcript, label, url: '/audio/' + file };
}

export function loadAudioAsset(mediaDir, { file, sha256 }, maximumAudioBytes = 256 * 1024) {
  requireAudio(filePattern.test(file), 'Некорректное имя файла аудио.');
  const path = join(mediaDir, file);
  requireAudio(lstatSync(path, { throwIfNoEntry: false })?.isFile(), 'Нет обычного файла аудио ' + file + '.');
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = fstatSync(descriptor);
    requireAudio(info.isFile() && info.size > 0 && info.size <= maximumAudioBytes,
      'Размер аудио за допустимыми пределами ' + file + '.');
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    requireAudio(offset === info.size, 'Размер аудио изменился при чтении ' + file + '.');
    const asset = bytes.subarray(0, offset);
    requireAudio(createHash('sha256').update(asset).digest('hex') === sha256,
      'Контрольная сумма аудио не совпадает с манифестом ' + file + '.');
    return asset;
  } finally {
    closeSync(descriptor);
  }
}

export function publicLessonAudio({ url, durationMs, label }) {
  return { url, durationMs, label };
}

export const pcmSampleRate = 16000;
export const pcmSampleWidth = 2;

export function writePcmWave(samples) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(samples.length + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(pcmSampleRate, 24);
  header.writeUInt32LE(pcmSampleRate * pcmSampleWidth, 28);
  header.writeUInt16LE(pcmSampleWidth, 32);
  header.writeUInt16LE(8 * pcmSampleWidth, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}

export function readPcmWave(wave) {
  if (!Buffer.isBuffer(wave) || wave.length < 44 || wave.toString('ascii', 0, 4) !== 'RIFF' ||
      wave.readUInt32LE(4) !== wave.length - 8 || wave.toString('ascii', 8, 12) !== 'WAVE') return null;
  let validFormat = false;
  for (let offset = 12; offset + 8 <= wave.length;) {
    const type = wave.toString('ascii', offset, offset + 4);
    const size = wave.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > wave.length) return null;
    if (type === 'fmt ' && size >= 16) {
      validFormat = wave.readUInt16LE(start) === 1 && wave.readUInt16LE(start + 2) === 1 &&
        wave.readUInt32LE(start + 4) === pcmSampleRate && wave.readUInt16LE(start + 12) === pcmSampleWidth &&
        wave.readUInt16LE(start + 14) === 16;
    } else if (type === 'data' && validFormat && size % pcmSampleWidth === 0) {
      return wave.subarray(start, end);
    }
    offset = end + (size % 2);
  }
  return null;
}
