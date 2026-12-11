import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { loadAudioAsset, publicLessonAudio, verifyAudioSpec } from './lesson-audio.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const version = 'sensei-phrase-parts-v1';
const sourceId = 'nihongoai-sensei-phrase-parts';
const chapterId = 'phrase-parts';
const locator = 'knowledge/sensei-phrase-parts.json';
const durationToleranceMs = 350;

function requireParts(condition, message) {
  if (!condition) throw new Error('Части реплик Sensei. ' + message);
}

function expectedParents({ conversation, conversationVoices, meeting, clarificationAudio } = {}) {
  const cafe = conversation?.steps?.find(({ id }) => id === 'takeaway')?.line;
  const cafeVoice = conversationVoices?.voices?.find(({ id }) => id === 'alternate')?.lines?.get('takeaway');
  const meetingLine = id => meeting?.steps?.find(step => step.id === id)?.line;
  const clarificationLine = id => clarificationAudio?.lines?.get(id);
  return [
    ['cafe-takeaway', { ...cafe, alternateAudio: cafeVoice }],
    ['meeting-place', meetingLine('meeting-place')],
    ['meeting-time', meetingLine('meeting-time')],
    ['meeting-closing', meeting?.closing],
    ['clarification-cafe-menu', clarificationLine('cafe-menu')],
    ['clarification-cafe-price', clarificationLine('cafe-price')],
    ['clarification-meeting-station-info', clarificationLine('meeting-station-info')],
    ['clarification-meeting-time-options', clarificationLine('meeting-time-options')],
  ];
}

function parentDigests(parents, clarificationAssets) {
  const digests = new Set();
  for (const [, parent] of parents) {
    for (const spec of [parent?.audio, parent?.alternateAudio]) {
      if (spec?.sha256) digests.add(spec.sha256);
      else if (spec) {
        const bytes = clarificationAssets?.get(spec.file);
        if (Buffer.isBuffer(bytes)) digests.add(createHash('sha256').update(bytes).digest('hex'));
      }
    }
  }
  return digests;
}

function playbackSpec(spec) {
  return { file: spec.file, ...publicLessonAudio(spec) };
}

export function loadSenseiPhraseParts(file, registry, sources, mediaDir) {
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  const parents = expectedParents(sources);
  requireParts(raw?.version === version && Array.isArray(raw.lines) && raw.lines.length === parents.length,
    'Укажите нужную версию и полный список реплик.');

  const usedFiles = new Set();
  const digests = parentDigests(parents, sources?.clarificationAudio?.assets);
  const specs = [];
  let registeredEditionHash;
  const lines = new Map(raw.lines.map((line, index) => {
    const [id, parent] = parents[index];
    requireParts(line?.id === id, 'Неверный порядок или идентификатор реплики ' + id + '.');
    requireParts(typeof parent?.ja === 'string' && typeof parent.audio?.file === 'string' &&
      typeof parent.alternateAudio?.file === 'string' && line.baseFile === parent.audio.file &&
      line.alternateFile === parent.alternateAudio.file && !usedFiles.has(line.baseFile) &&
      !usedFiles.has(line.alternateFile) && line.baseFile !== line.alternateFile,
      'Оба файла полной реплики должны совпадать с проверенной озвучкой ' + id + '.');
    usedFiles.add(line.baseFile);
    usedFiles.add(line.alternateFile);

    requireParts(Array.isArray(line.parts) && line.parts.length === 2, 'Нужны ровно две части реплики ' + id + '.');
    const [first, second] = line.parts;
    requireParts(first?.id === 'part-1' && second?.id === 'part-2' && typeof first.ja === 'string' && typeof second.ja === 'string',
      'Неверный порядок или идентификатор части реплики ' + id + '.');
    requireParts(/[、。]$/u.test(first.ja) && first.ja + second.ja === parent.ja,
      'Части должны дословно составлять полную реплику на границе знака препинания ' + id + '.');

    const parts = line.parts.map((part, partIndex) => {
      const suffix = id + '-' + (partIndex + 1) + '.mp3';
      const audio = verifyAudioSpec(part.audio, 'sensei-phrase-part-' + suffix);
      const alternateAudio = verifyAudioSpec(part.alternateAudio, 'sensei-phrase-part-voice-alternate-' + suffix);
      for (const spec of [audio, alternateAudio]) {
        requireParts(spec.transcript === part.ja, 'Японская расшифровка не совпадает с частью ' + spec.file + '.');
        requireParts(spec.label.includes('VOICEVOX Nemo'), 'Укажите кредит VOICEVOX Nemo для ' + spec.file + '.');
        requireParts(!digests.has(spec.sha256), 'Для каждой части нужна отдельная запись ' + spec.file + '.');
        digests.add(spec.sha256);
        specs.push(spec);
      }
      return { id: part.id, ja: part.ja, audio: playbackSpec(audio), alternateAudio: playbackSpec(alternateAudio) };
    });

    for (const voice of ['audio', 'alternateAudio']) {
      const fullDuration = parent[voice].durationMs;
      const partsDuration = parts[0][voice].durationMs + parts[1][voice].durationMs;
      requireParts(Number.isSafeInteger(fullDuration) && fullDuration > 0 &&
        Math.abs(partsDuration - fullDuration) <= durationToleranceMs, 'Длительность частей расходится с полной записью ' + id + '.');
    }

    const match = findSourceFragment(registry, { sourceId, version, chapterId, fragmentId: id });
    requireParts(allowsSourceAssessment(match, { bundled: true }) && match.source.format === 'json' &&
      match.edition.locator === locator, 'Реплика не допущена по указанному пути ' + id + '.');
    const { position, sha256 } = match.fragment;
    requireParts(position.kind === 'json-pointer' && position.pointer === '/lines/' + index &&
      sha256 === assessmentContentHash(line), 'Реплика не совпадает с зарегистрированным фрагментом ' + id + '.');
    registeredEditionHash = match.edition.sha256;
    return [line.baseFile, parts];
  }));
  requireParts(registeredEditionHash === assessmentContentHash(raw), 'Контрольная сумма выпуска не совпадает с реестром.');

  const assets = new Map(specs.map(spec => [spec.file, loadAudioAsset(mediaDir, spec)]));
  return { lines, assets };
}
