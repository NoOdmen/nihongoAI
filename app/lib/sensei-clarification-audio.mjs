import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { loadAudioAsset, publicLessonAudio, verifyAudioSpec } from './lesson-audio.mjs';
import { senseiCafeClarificationLines } from './sensei-free-order.mjs';
import { senseiMeetingClarificationLines } from './sensei-meeting.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const version = 'sensei-clarification-audio-v1';
const sourceId = 'nihongoai-sensei-clarification-audio';
const chapterId = 'role-clarifications';
const locator = 'knowledge/sensei-clarification-audio.json';
const expectedLines = [...senseiCafeClarificationLines, ...senseiMeetingClarificationLines];

function requireClarification(condition, message) {
  if (!condition) throw new Error('Уточняющие реплики Sensei. ' + message);
}

function playbackSpec(spec) {
  return { file: spec.file, ...publicLessonAudio(spec) };
}

export function loadSenseiClarificationAudio(file, registry, mediaDir) {
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  requireClarification(raw?.version === version && Array.isArray(raw.lines) && raw.lines.length === expectedLines.length,
    'Укажите нужную версию и полный список реплик.');

  const editionHash = assessmentContentHash(raw);
  const digests = new Set();
  const audioSpecs = [];
  let registeredEditionHash;
  const lines = new Map(raw.lines.map((line, index) => {
    const { id, ja, ru } = expectedLines[index];
    requireClarification(line?.id === id, 'Неверный порядок или идентификатор реплики ' + id + '.');
    requireClarification(line.ja === ja && line.ru === ru, 'Текст расходится с ответом Sensei для ' + id + '.');

    const audio = verifyAudioSpec(line.audio, 'sensei-clarification-' + id + '.mp3');
    const alternateAudio = verifyAudioSpec(line.alternateAudio, 'sensei-clarification-voice-alternate-' + id + '.mp3');
    for (const spec of [audio, alternateAudio]) {
      requireClarification(spec.transcript === ja, 'Японская расшифровка не совпадает с репликой ' + id + '.');
      requireClarification(spec.label.includes('VOICEVOX Nemo'), 'Укажите кредит VOICEVOX Nemo для ' + spec.file + '.');
      requireClarification(!digests.has(spec.sha256), 'Для каждой озвучки нужна отдельная запись ' + spec.file + '.');
      digests.add(spec.sha256);
      audioSpecs.push(spec);
    }

    const match = findSourceFragment(registry, { sourceId, version, chapterId, fragmentId: id });
    requireClarification(allowsSourceAssessment(match, { bundled: true }) && match.source.format === 'json' &&
      match.edition.locator === locator, 'Реплика не допущена по указанному пути ' + id + '.');
    const { position, sha256 } = match.fragment;
    requireClarification(position.kind === 'json-pointer' && position.pointer === '/lines/' + index &&
      sha256 === assessmentContentHash(line), 'Реплика не совпадает с зарегистрированным фрагментом ' + id + '.');
    registeredEditionHash = match.edition.sha256;

    return [id, { ja, ru, audio: playbackSpec(audio), alternateAudio: playbackSpec(alternateAudio) }];
  }));
  requireClarification(registeredEditionHash === editionHash, 'Контрольная сумма выпуска не совпадает с реестром.');
  const assets = new Map(audioSpecs.map(spec => [spec.file, loadAudioAsset(mediaDir, spec)]));
  return { lines, assets };
}
