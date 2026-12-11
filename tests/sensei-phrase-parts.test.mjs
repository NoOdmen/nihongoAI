import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { loadSenseiCafe } from '../lib/sensei-cafe.mjs';
import { loadSenseiClarificationAudio } from '../lib/sensei-clarification-audio.mjs';
import { loadSenseiConversation } from '../lib/sensei-conversation.mjs';
import { loadSenseiConversationVoices } from '../lib/sensei-conversation-voices.mjs';
import { loadSenseiListening } from '../lib/sensei-listening.mjs';
import { loadSenseiMeeting } from '../lib/sensei-meeting.mjs';
import { loadSenseiPhraseParts } from '../lib/sensei-phrase-parts.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = join(import.meta.dirname, '..');
const knowledge = name => join(root, 'knowledge', name + '.json');
const mediaDir = join(root, 'public', 'audio');
const registry = loadSourceRegistry(knowledge('sources'));
const course = loadCourse(join(root, 'public', 'course.json'));
const cafe = loadSenseiCafe(knowledge('sensei-cafe'), course, registry);
const listening = loadSenseiListening(knowledge('sensei-listening'), cafe, registry, mediaDir);
const conversation = loadSenseiConversation(knowledge('sensei-conversation'), cafe, listening, registry, mediaDir);
const conversationVoices = loadSenseiConversationVoices(knowledge('sensei-conversation-voices'), conversation, registry, mediaDir);
const meeting = loadSenseiMeeting(knowledge('sensei-meeting'), registry, mediaDir);
const clarificationAudio = loadSenseiClarificationAudio(knowledge('sensei-clarification-audio'), registry, mediaDir);
const sources = { conversation, conversationVoices, meeting, clarificationAudio };
const parents = [
  ['cafe-takeaway', { ...conversation.steps[1].line, alternateAudio: conversationVoices.voices[0].lines.get('takeaway') }],
  ['meeting-place', meeting.steps[0].line],
  ['meeting-time', meeting.steps[1].line],
  ['meeting-closing', meeting.closing],
  ['clarification-cafe-menu', clarificationAudio.lines.get('cafe-menu')],
  ['clarification-cafe-price', clarificationAudio.lines.get('cafe-price')],
  ['clarification-meeting-station-info', clarificationAudio.lines.get('meeting-station-info')],
  ['clarification-meeting-time-options', clarificationAudio.lines.get('meeting-time-options')],
];
const manifest = knowledge('sensei-phrase-parts');
const hash = data => createHash('sha256').update(data).digest('hex');
const fixtureBytes = file => Buffer.from('synthetic audio fixture: ' + file);

function fixture() {
  const lines = parents.map(([id, parent]) => {
    const boundary = parent.ja.search(/[、。]/u) + 1;
    const parts = [parent.ja.slice(0, boundary), parent.ja.slice(boundary)].map((ja, index) => {
      const suffix = id + '-' + (index + 1) + '.mp3';
      function spec(file, sum) {
        return { file, durationMs: index === 0 ? Math.floor(sum / 2) : Math.ceil(sum / 2),
          label: 'Тестовый голос: VOICEVOX Nemo', transcript: ja, sha256: hash(fixtureBytes(file)) };
      }
      return { id: 'part-' + (index + 1), ja,
        audio: spec('sensei-phrase-part-' + suffix, parent.audio.durationMs),
        alternateAudio: spec('sensei-phrase-part-voice-alternate-' + suffix, parent.alternateAudio.durationMs) };
    });
    return { id, baseFile: parent.audio.file, alternateFile: parent.alternateAudio.file, parts };
  });
  return { version: 'sensei-phrase-parts-v1', lines };
}

function fixtureRegistry(raw) {
  return { formatVersion: 1, sources: [{
    id: 'nihongoai-sensei-phrase-parts', format: 'json',
    editions: [{
      version: 'sensei-phrase-parts-v1', locator: 'knowledge/sensei-phrase-parts.json', sha256: assessmentContentHash(raw),
      rights: { status: 'approved', study: true, assessment: true, redistribution: true, evidence: 'Авторская тестовая запись' },
      chapters: [{
        id: 'phrase-parts', status: 'reviewed', fragments: raw.lines.map((line, index) => ({
          id: line.id, status: 'verified', position: { kind: 'json-pointer', pointer: '/lines/' + index },
          sha256: assessmentContentHash(line),
        })),
      }],
    }],
  }] };
}

test('восемь полных реплик разбиваются на проверенные части для двух голосов', () => {
  const raw = JSON.parse(readFileSync(manifest, 'utf8'));
  const { lines, assets } = loadSenseiPhraseParts(manifest, registry, sources, mediaDir);
  assert.deepEqual(raw.lines.map(({ id }) => id), parents.map(([id]) => id));
  assert.deepEqual([...lines.keys()], parents.map(([, parent]) => parent.audio.file));
  assert.equal(assets.size, 32);
  for (const [index, [id, parent]] of parents.entries()) {
    const line = raw.lines[index];
    const parts = lines.get(parent.audio.file);
    assert.equal(line.alternateFile, parent.alternateAudio.file);
    assert.deepEqual(parts.map(({ id: partId }) => partId), ['part-1', 'part-2']);
    assert.equal(parts[0].ja + parts[1].ja, parent.ja);
    assert.match(parts[0].ja, /[、。]$/u);
    assert.equal(assets.has(parent.audio.file), false);
    assert.equal(assets.has(parent.alternateAudio.file), false);
    for (const voice of ['audio', 'alternateAudio']) {
      const sum = parts[0][voice].durationMs + parts[1][voice].durationMs;
      assert.ok(Math.abs(sum - parent[voice].durationMs) <= 350, id + ' ' + voice);
      parts.forEach((part, partIndex) => {
        const expected = line.parts[partIndex][voice];
        const { file, durationMs, label } = expected;
        assert.deepEqual(part[voice], { file, url: '/audio/' + file, durationMs, label });
        assert.equal(expected.transcript, part.ja);
        assert.match(label, /VOICEVOX Nemo/u);
        const bytes = assets.get(file);
        assert.ok(bytes?.length > 1000);
        assert.equal(hash(bytes), expected.sha256);
      });
    }
  }
});

test('допуск в реестре не отменяет проверку родительских файлов, границы и длительности обоих голосов', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-phrase-parts-manifest-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const file = join(directory, 'parts.json');
  for (const [change, reason] of [
    [copy => { copy.version = 'unknown'; }, /нужную версию/u],
    [copy => { copy.lines.pop(); }, /полный список/u],
    [copy => { copy.lines.reverse(); }, /идентификатор реплики/u],
    [copy => { copy.lines[0].baseFile = copy.lines[1].baseFile; }, /файла полной реплики/u],
    [copy => { copy.lines[1].alternateFile = copy.lines[0].alternateFile; }, /файла полной реплики/u],
    [copy => { copy.lines[3].parts.pop(); }, /ровно две части/u],
    [copy => { copy.lines[3].parts.reverse(); }, /идентификатор части/u],
    [copy => { copy.lines[4].parts[0].ja = 'こんにちは、'; }, /дословно/u],
    [copy => {
      const [first, second] = copy.lines[4].parts;
      second.ja = first.ja.at(-1) + second.ja;
      first.ja = first.ja.slice(0, -1);
    }, /границе знака препинания/u],
    [copy => { copy.lines[5].parts[0].audio.durationMs += 351; }, /Длительность частей/u],
    [copy => { copy.lines[5].parts[1].alternateAudio.durationMs += 351; }, /Длительность частей/u],
    [copy => { copy.lines[6].parts[1].audio.transcript = 'こんにちは。'; }, /расшифровка/u],
    [copy => { copy.lines[6].parts[1].alternateAudio.label = 'Неизвестный голос'; }, /кредит/u],
    [copy => { copy.lines[7].parts[0].audio.file = '../missing.mp3'; }, /имя файла/u],
    [copy => { copy.lines[7].parts[0].audio.sha256 = copy.lines[7].parts[1].alternateAudio.sha256; }, /отдельная запись/u],
    [copy => { copy.lines[7].parts[0].audio.sha256 = hash(clarificationAudio.assets.get(copy.lines[7].baseFile)); },
      /отдельная запись/u],
  ]) {
    const copy = fixture();
    change(copy);
    await writeFile(file, '\uFEFF' + JSON.stringify(copy), 'utf8');
    assert.throws(() => loadSenseiPhraseParts(file, fixtureRegistry(copy), sources, directory), reason);
  }
});

test('точно сверяются права, JSON-позиция, SHA фрагмента и SHA выпуска', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-phrase-parts-registry-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const file = join(directory, 'parts.json');
  const raw = fixture();
  await writeFile(file, JSON.stringify(raw), 'utf8');
  for (const [change, reason] of [
    [edition => { edition.rights.study = false; }, /не допущена/u],
    [edition => { edition.rights.assessment = false; }, /не допущена/u],
    [edition => { edition.rights.redistribution = false; }, /не допущена/u],
    [edition => { edition.locator = 'knowledge/other.json'; }, /не допущена/u],
    [edition => { edition.chapters[0].fragments[1].position.pointer = '/lines/0'; }, /зарегистрированным фрагментом/u],
    [edition => { edition.chapters[0].fragments[1].sha256 = 'a'.repeat(64); }, /зарегистрированным фрагментом/u],
    [edition => { edition.sha256 = 'a'.repeat(64); }, /сумма выпуска/u],
  ]) {
    const modified = fixtureRegistry(raw);
    change(modified.sources[0].editions[0]);
    assert.throws(() => loadSenseiPhraseParts(file, modified, sources, directory), reason);
  }
});

test('подмена байтов и отсутствие любой из двух озвучек обнаруживаются до публикации', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-phrase-parts-assets-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const file = join(directory, 'parts.json');
  const raw = fixture();
  const registered = fixtureRegistry(raw);
  await writeFile(file, JSON.stringify(raw), 'utf8');
  const { audio: { file: primary }, alternateAudio: { file: alternate } } = raw.lines[0].parts[0];
  assert.throws(() => loadSenseiPhraseParts(file, registered, sources, directory), /Нет обычного файла аудио/u);
  await writeFile(join(directory, primary), 'Повреждённая основная запись');
  assert.throws(() => loadSenseiPhraseParts(file, registered, sources, directory), /Контрольная сумма аудио/u);
  await writeFile(join(directory, primary), fixtureBytes(primary));
  assert.throws(() => loadSenseiPhraseParts(file, registered, sources, directory), /Нет обычного файла аудио/u);
  await writeFile(join(directory, alternate), 'Повреждённая дополнительная запись');
  assert.throws(() => loadSenseiPhraseParts(file, registered, sources, directory), /Контрольная сумма аудио/u);
});
