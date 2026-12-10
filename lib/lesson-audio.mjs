import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';

const filePattern = /^[a-z][a-z0-9-]*\.mp3$/u;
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
