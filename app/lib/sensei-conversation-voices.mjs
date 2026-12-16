import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { loadAudioAsset, verifyAudioSpec } from './lesson-audio.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const version = 'sensei-conversation-voices-v1';
const sceneVersion = 'sensei-conversation-v1';
const chapterId = 'tea-followup';
const sourceId = 'nihongoai-sensei-conversation-voices';
const locator = 'knowledge/sensei-conversation-voices.json';
const lineIds = ['order-tea', 'takeaway', 'no-sugar', 'closing'];
const isLabel = label => typeof label === 'string' && label.length <= 120 && label.isWellFormed() &&
  Boolean(label.trim()) && !/[\x00-\x1f\x7f]/u.test(label);

function requireVoices(condition, message) {
  if (!condition) throw new Error('Голоса Sensei. ' + message);
}

export function verifySenseiConversationVoices(raw, conversation, registry, mediaDir) {
  requireVoices(raw?.version === version && raw.sceneVersion === sceneVersion &&
    conversation?.version === sceneVersion && conversation.id === chapterId && Array.isArray(conversation.steps) &&
    conversation.steps.length === lineIds.length - 1 &&
    Array.isArray(raw.voices) && raw.voices.length === 1,
    'Проверьте версию голосов и сцены диалога.');
  const [voice] = raw.voices;
  requireVoices(voice?.id === 'alternate' && isLabel(voice.label) &&
    Array.isArray(voice.lines) && voice.lines.length === lineIds.length,
    'Укажите дополнительный голос со всеми репликами.');
  const baseLines = new Map(conversation.steps.map(step => [step.id, step.line]));
  baseLines.set('closing', conversation.closing);
  const lines = new Map(voice.lines.map((line, index) => {
    const id = lineIds[index];
    requireVoices(line?.id === id && baseLines.has(id), 'Неверный порядок или идентификатор реплики ' + id + '.');
    const audio = verifyAudioSpec(line.audio, 'cafe-conversation-voice-' + voice.id + '-' + id + '.mp3');
    const base = baseLines.get(id);
    requireVoices(audio.transcript === base?.ja && audio.sha256 !== base?.audio?.sha256,
      'Текст должен совпадать с репликой диалога, а запись должна отличаться для ' + id + '.');
    requireVoices(audio.label.includes('VOICEVOX Nemo'), 'Укажите кредит VOICEVOX Nemo для ' + id + '.');
    return [id, audio];
  }));

  const match = findSourceFragment(registry, { sourceId, version, chapterId, fragmentId: voice.id });
  requireVoices(allowsSourceAssessment(match, { bundled: true }) && match.source.format === 'json' &&
    match.edition.locator === locator, 'Дополнительный голос не допущен по указанному пути.');
  const { position, sha256 } = match.fragment;
  requireVoices(position.kind === 'json-pointer' && position.pointer === '/voices/0' &&
    sha256 === assessmentContentHash(voice), 'Голос не совпадает с зарегистрированным фрагментом.');
  requireVoices(match.edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма выпуска не совпадает с реестром.');

  const assets = new Map([...lines.values()].map(spec => [spec.file, loadAudioAsset(mediaDir, spec)]));
  return { voices: [{ id: voice.id, label: voice.label, lines }], assets };
}

export function loadSenseiConversationVoices(file, conversation, registry, mediaDir) {
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  return verifySenseiConversationVoices(raw, conversation, registry, mediaDir);
}
