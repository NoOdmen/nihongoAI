import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { loadSenseiCafe } from '../lib/sensei-cafe.mjs';
import { loadSenseiConversation } from '../lib/sensei-conversation.mjs';
import { loadSenseiConversationVoices, verifySenseiConversationVoices } from '../lib/sensei-conversation-voices.mjs';
import { loadSenseiListening } from '../lib/sensei-listening.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = join(import.meta.dirname, '..');
const knowledge = join(root, 'knowledge');
const mediaDir = join(root, 'public', 'audio');
const filename = join(knowledge, 'sensei-conversation-voices.json');
const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
const course = loadCourse(join(root, 'public', 'course.json'));
const cafe = loadSenseiCafe(join(knowledge, 'sensei-cafe.json'), course, registry);
const listening = loadSenseiListening(join(knowledge, 'sensei-listening.json'), cafe, registry, mediaDir);
const conversation = loadSenseiConversation(join(knowledge, 'sensei-conversation.json'), cafe, listening, registry, mediaDir);
const raw = JSON.parse(readFileSync(filename, 'utf8'));

test('дополнительный голос озвучивает те же четыре реплики отдельными проверенными MP3', () => {
  const { voices, assets } = loadSenseiConversationVoices(filename, conversation, registry, mediaDir);
  assert.equal(voices.length, 1);
  const [voice] = voices;
  assert.equal(voice.id, 'alternate');
  assert.equal(voice.label, 'Мужской голос');
  const originals = [...conversation.steps.map(step => [step.id, step.line]), ['closing', conversation.closing]];
  assert.deepEqual([...voice.lines.keys()], originals.map(([id]) => id));
  assert.equal(assets.size, originals.length);
  for (const [id, base] of originals) {
    const audio = voice.lines.get(id);
    assert.equal(audio.transcript, base.ja);
    assert.notEqual(audio.sha256, base.audio.sha256);
    assert.equal(audio.url, '/audio/' + audio.file);
    assert.match(audio.label, /VOICEVOX Nemo/u);
    assert.ok(assets.get(audio.file).length > 1000);
  }
});

test('пропуск, неправильная реплика, повтор исходной записи и неверный контракт сцены отклоняются', () => {
  for (const [change, reason] of [
    [copy => { copy.sceneVersion = 'sensei-conversation-v2'; }, /версию голосов/u],
    [copy => { copy.voices[0].lines.pop(); }, /со всеми репликами/u],
    [copy => { copy.voices[0].lines[1].id = copy.voices[0].lines[0].id; }, /идентификатор реплики/u],
    [copy => { copy.voices[0].lines[1].audio.transcript = 'こんにちは。'; }, /Текст должен совпадать/u],
    [copy => { copy.voices[0].lines[2].audio.sha256 = conversation.steps[2].line.audio.sha256; }, /запись должна отличаться/u],
    [copy => { copy.voices[0].lines[2].audio.label = 'Другая подпись'; }, /кредит/u],
    [copy => { copy.voices[0].lines[3].audio.file = '../cafe-conversation-voice-alternate-closing.mp3'; }, /имя файла/u],
  ]) {
    const copy = structuredClone(raw);
    change(copy);
    assert.throws(() => verifySenseiConversationVoices(copy, conversation, registry, mediaDir), reason);
  }
});

test('для второго голоса сверяются позиция, права, фрагмент и хеш выпуска', () => {
  for (const [change, reason] of [
    [edition => { edition.rights.redistribution = false; }, /не допущен/u],
    [edition => { edition.chapters[0].fragments[0].position.pointer = '/voices/1'; }, /зарегистрированным фрагментом/u],
    [edition => { edition.chapters[0].fragments[0].sha256 = 'a'.repeat(64); }, /зарегистрированным фрагментом/u],
    [edition => { edition.sha256 = 'a'.repeat(64); }, /сумма выпуска/u],
  ]) {
    const sources = structuredClone(registry);
    const edition = sources.sources.find(source => source.id === 'nihongoai-sensei-conversation-voices').editions[0];
    change(edition);
    assert.throws(() => verifySenseiConversationVoices(raw, conversation, sources, mediaDir), reason);
  }
});

test('подмена байтов клипа останавливает загрузку второго голоса', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'nihongo-sensei-voice-test-'));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));
  await writeFile(join(folder, raw.voices[0].lines[0].audio.file), 'changed');
  assert.throws(() => verifySenseiConversationVoices(raw, conversation, registry, folder), /Контрольная сумма аудио/u);
});
