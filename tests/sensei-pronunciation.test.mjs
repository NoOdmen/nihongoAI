import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { readPcmWave, writePcmWave } from '../lib/lesson-audio.mjs';
import { loadSenseiPronunciation, publicSenseiPronunciation, senseiPronunciationTargets } from '../lib/sensei-pronunciation.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = join(import.meta.dirname, '..');
const manifestName = 'sensei-pronunciation.json';
const version = 'sensei-pronunciation-v2';
const sourceId = 'nihongoai-sensei-pronunciation';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const expected = [
  ['cafe-drink', [['iced-tea', '冷たい紅茶をお願いします。'], ['hot-tea', '温かい紅茶をお願いします。'],
    ['iced-coffee', 'アイスコーヒーをお願いします。'], ['hot-coffee', '温かいコーヒーをお願いします。']]],
  ['cafe-service', [['here', 'ここで飲みます。'], ['takeaway', '持ち帰りでお願いします。']]],
  ['cafe-sugar', [['with', '砂糖を入れてください。'], ['without', '砂糖なしでお願いします。']]],
  ['station-place', [['station-front', '駅の前で会いましょう。'], ['east-exit', '東口で会いましょう。']]],
  ['station-time', [['3', '午後三時に会いましょう。'], ['4', '午後四時に会いましょう。'], ['5', '午後五時に会いましょう。']]],
  ['station-confirmation', [['confirmed', 'はい、それで大丈夫です。']]],
];

function fixture() {
  const author = 'Автор учебного образца';
  const license = 'CC BY 4.0';
  const assets = new Map();
  function audioSpec(file, durationMs) {
    const samples = Buffer.alloc(durationMs * 32);
    samples.writeInt16LE(assets.size + 1, 0);
    const wave = writePcmWave(samples);
    assets.set(file, wave);
    return { file, durationMs, sha256: sha256(wave) };
  }
  const exercises = expected.map(([id, entries]) => ({
    id, title: 'Повторение фразы', focus: 'Темп фразы', instructions: 'Послушай и повтори.',
    words: entries.map(([key, surface]) => {
      const wordId = id + '-' + key;
      const basename = 'phonetics-sensei-' + wordId;
      return {
        id: wordId, key, surface, reading: 'れんしゅう', meaning: 'Учебная фраза.',
        audio: { ...audioSpec(basename + '.wav', 2000), transcript: surface, label: author + ' · ' + license },
        playback: { '0.75': audioSpec(basename + '-slow.wav', 2600), '1.15': audioSpec(basename + '-fast.wav', 1700) },
        source: { title: 'Тестовое происхождение', url: 'https://example.com/audio/' + wordId, author, license },
      };
    }),
  }));
  return { raw: { version, exercises }, assets };
}

function fixtureRegistry(raw) {
  return { formatVersion: 1, sources: [{
    id: sourceId, format: 'json', title: 'Подтверждённые записи', owner: 'Тестовый владелец',
    editions: [{
      version, locator: 'knowledge/' + manifestName, sha256: assessmentContentHash(raw),
      rights: { status: 'approved', study: true, assessment: true, redistribution: true, evidence: 'Авторская тестовая запись' },
      chapters: [{
        id: 'context-practice', title: 'Практика контекста', status: 'reviewed', fragments: raw.exercises.map((exercise, index) => ({
          id: exercise.id, status: 'verified', position: { kind: 'json-pointer', pointer: '/exercises/' + index },
          sha256: assessmentContentHash(exercise),
        })),
      }],
    }],
  }] };
}

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-sensei-pronunciation-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return { dir, path: join(dir, manifestName) };
}

async function writeManifest(path, raw) {
  await writeFile(path, '\uFEFF' + JSON.stringify(raw), 'utf8');
}

test('14 реплик загружаются на трёх скоростях, а публичная выдача скрывает ключи, PCM и хэши', async t => {
  const { dir, path } = await workspace(t);
  const { raw, assets } = fixture();
  await writeManifest(path, raw);
  await Promise.all([...assets].map(([file, wave]) => writeFile(join(dir, file), wave)));
  const catalog = loadSenseiPronunciation(path, fixtureRegistry(raw), dir);
  assert.equal(catalog.version, version);
  assert.deepEqual([...catalog.exercises.keys()], expected.map(([id]) => id));
  assert.equal(catalog.assets.size, 42);
  const projected = publicSenseiPronunciation(catalog);
  for (const [index, exercise] of projected.entries()) {
    const [exerciseId, words] = expected[index];
    assert.deepEqual(Object.keys(exercise), ['id', 'kind', 'title', 'focus', 'instructions', 'words']);
    assert.equal(exercise.id, exerciseId);
    assert.equal(exercise.kind, 'phrase-rhythm');
    assert.deepEqual(exercise.words.map(word => word.id), words.map(([key]) => exerciseId + '-' + key));
    for (const word of exercise.words) {
      assert.deepEqual(Object.keys(word), ['id', 'surface', 'reading', 'meaning', 'audio', 'source', 'playback']);
      assert.deepEqual(Object.keys(word.audio), ['url', 'durationMs', 'label']);
      const full = catalog.exercises.get(exerciseId).words.find(item => item.id === word.id);
      const file = 'phonetics-sensei-' + word.id + '.wav';
      assert.equal(word.audio.url, '/audio/' + file);
      assert.deepEqual(catalog.assets.get(file), assets.get(file));
      assert.deepEqual(full.samples, readPcmWave(assets.get(file)));
      assert.equal(full.playback.get('1').samples, full.samples);
      assert.deepEqual(Object.keys(word.playback).sort(), ['0.75', '1', '1.15']);
      for (const [speed, variant] of full.playback) {
        const { durationMs, url } = variant;
        assert.deepEqual(word.playback[speed], { durationMs, url });
        const wave = assets.get(url.slice('/audio/'.length));
        assert.deepEqual(variant.samples, readPcmWave(wave));
      }
    }
  }
});

test('цели определяются подтверждённым выбором по всем ключам трёх сцен', () => {
  const { raw } = fixture();
  const catalog = { exercises: new Map(raw.exercises.map(exercise => [exercise.id, exercise])) };
  const groupToStep = [
    ['tea-free-order', 'drink', 'order-tea'],
    ['tea-free-order', 'service', 'takeaway'],
    ['tea-free-order', 'sugar', 'no-sugar'],
    ['station-meeting', 'meetingPlace', 'meeting-place'],
    ['station-meeting', 'meetingTime', 'meeting-time'],
    ['station-meeting', 'meetingConfirmed', 'meeting-confirmation'],
  ];
  for (const [index, [exerciseId, entries]] of expected.entries()) {
    const [scene, field, stepId] = groupToStep[index];
    for (const [key, ja] of entries) {
      assert.deepEqual([...senseiPronunciationTargets(catalog, scene, { [field]: field === 'meetingTime' ? Number(key) : key })],
        [[stepId, { exerciseId, wordId: exerciseId + '-' + key, ja }]]);
    }
  }
  const guided = ['iced-tea', 'takeaway', 'without'].map((key, index) => {
    const [exerciseId, entries] = expected[index];
    return [groupToStep[index][2], { exerciseId, wordId: exerciseId + '-' + key, ja: entries.find(([id]) => id === key)[1] }];
  });
  assert.deepEqual([...senseiPronunciationTargets(catalog, 'tea-followup')], guided);
  assert.deepEqual([...senseiPronunciationTargets(catalog, 'tea-followup', { drink: 'hot-coffee', service: 'here', sugar: 'with' })], guided);
  assert.deepEqual([...senseiPronunciationTargets(catalog, 'tea-free-order',
    { drink: 'invalid', service: 'here', sugar: true, meetingPlace: 'east-exit' })],
  [['takeaway', { exerciseId: 'cafe-service', wordId: 'cafe-service-here', ja: 'ここで飲みます。' }]]);
  for (const [scene, facts] of [
    ['tea-free-order', undefined], ['tea-free-order', Object.create({ drink: 'hot-tea' })],
    ['station-meeting', { meetingPlace: 'west-exit', meetingTime: '4', meetingConfirmed: true }],
    ['station-meeting', { meetingTime: 6, meetingConfirmed: 'declined', drink: 'hot-tea' }],
    ['station-meeting', { meetingTime: 4.5 }],
    ['unknown-scene', { drink: 'hot-tea', meetingTime: 4 }],
  ]) {
    assert.equal(senseiPronunciationTargets(catalog, scene, facts).size, 0);
  }
});

test('манифест отклоняет подмену ключа, текста, источника и записи даже при обновлении реестра', async t => {
  const { dir, path } = await workspace(t);
  for (const [change, reason] of [
    [copy => { copy.version = 'unknown'; }, /нужную версию/u],
    [copy => { copy.exercises.pop(); }, /полный список/u],
    [copy => { copy.exercises.reverse(); }, /Некорректное упражнение/u],
    [copy => { copy.exercises[0].words.reverse(); }, /Некорректный образец/u],
    [copy => { copy.exercises[0].words[0].id = 'bad-name'; }, /Некорректный образец/u],
    [copy => { copy.exercises[0].words[0].reading = 'arbitrary text'; }, /Некорректный образец/u],
    [copy => { copy.exercises[0].words[0].audio.file = '../bad.wav'; }, /Некорректное имя файла/u],
    [copy => { copy.exercises[0].words[0].audio.durationMs = 4001; }, /Некорректная длительность/u],
    [copy => { copy.exercises[0].words[0].audio.transcript = 'そばをください。'; }, /Расшифровка/u],
    [copy => { copy.exercises[0].words[0].source.url = 'javascript:alert(1)'; }, /HTTPS-страницу/u],
    [copy => { copy.exercises[0].words[0].source.url = 'https://name:pass@example.com/recording'; }, /HTTPS-страницу/u],
    [copy => { copy.exercises[0].words[0].source.license = 'Другая лицензия'; }, /атрибуция/u],
    [copy => { copy.exercises[0].words[0].audio.sha256 = copy.exercises[0].words[1].audio.sha256; }, /отдельная запись/u],
    [copy => { delete copy.exercises[0].words[0].playback['1.15']; }, /две скорости/u],
    [copy => { copy.exercises[0].words[0].playback['0.75'].file = 'another-slow.wav'; }, /Некорректное имя файла/u],
    [copy => { copy.exercises[0].words[0].playback['0.75'].durationMs = 4001; }, /Некорректная длительность/u],
    [copy => { copy.exercises[0].words[0].playback['0.75'].durationMs = 1200; }, /не соответствует скорости/u],
    [copy => { copy.exercises[0].words[0].playback['0.75'].sha256 = copy.exercises[0].words[0].audio.sha256; }, /отдельная запись/u],
  ]) {
    const { raw } = fixture();
    change(raw);
    await writeManifest(path, raw);
    assert.throws(() => loadSenseiPronunciation(path, fixtureRegistry(raw), dir), reason);
  }
});

test('реестр требует права, путь, точную позицию и SHA упражнения и выпуска', async t => {
  const { dir, path } = await workspace(t);
  const { raw } = fixture();
  await writeManifest(path, raw);
  for (const [change, reason] of [
    [edition => { edition.rights.study = false; }, /не допущено/u],
    [edition => { edition.rights.assessment = false; }, /не допущено/u],
    [edition => { edition.rights.redistribution = false; }, /не допущено/u],
    [edition => { edition.locator = 'knowledge/other.json'; }, /не допущено/u],
    [edition => { edition.chapters[0].fragments[1].position.pointer = '/exercises/0'; }, /зарегистрированным фрагментом/u],
    [edition => { edition.chapters[0].fragments[1].sha256 = 'a'.repeat(64); }, /зарегистрированным фрагментом/u],
    [edition => { edition.sha256 = 'a'.repeat(64); }, /сумма выпуска/u],
  ]) {
    const registry = fixtureRegistry(raw);
    change(registry.sources[0].editions[0]);
    assert.throws(() => loadSenseiPronunciation(path, registry, dir), reason);
  }
});

test('физическая длительность, формат PCM и байты WAV сверяются с манифестом', async t => {
  const { dir, path } = await workspace(t);
  const { raw, assets } = fixture();
  const { audio } = raw.exercises[0].words[0];
  const wave = assets.get(audio.file);
  await writeManifest(path, raw);
  assert.throws(() => loadSenseiPronunciation(path, fixtureRegistry(raw), dir), /Нет обычного файла/u);
  await writeFile(join(dir, audio.file), 'changed');
  assert.throws(() => loadSenseiPronunciation(path, fixtureRegistry(raw), dir), /Контрольная сумма аудио/u);
  for (const [change, durationMs] of [
    [source => { source.writeUInt16LE(2, 22); return source; }, 2000],
    [source => { source.writeUInt32LE(8000, 24); return source; }, 2000],
    [source => { source.writeUInt16LE(8, 34); return source; }, 2000],
    [source => source, 1999],
    [() => writePcmWave(Buffer.alloc(64002)), 2001],
  ]) {
    const invalid = change(Buffer.from(wave));
    raw.exercises[0].words[0].audio = { ...audio, sha256: sha256(invalid), durationMs };
    await writeManifest(path, raw);
    await writeFile(join(dir, audio.file), invalid);
    assert.throws(() => loadSenseiPronunciation(path, fixtureRegistry(raw), dir), /WAV или длительность/u);
  }
});

test('в поставке все 42 WAV соответствуют подписанным образцам', () => {
  const knowledge = join(root, 'knowledge');
  const path = join(knowledge, manifestName);
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const catalog = loadSenseiPronunciation(path, loadSourceRegistry(join(knowledge, 'sources.json')),
    join(root, 'public', 'audio'));
  const summaries = [...catalog.exercises].map(([id, exercise]) => [id, exercise.words.map(word => word.key)]);
  assert.deepEqual(summaries, expected.map(([id, words]) => [id, words.map(([key]) => key)]));
  assert.equal(catalog.assets.size, 42);
  for (const { words } of raw.exercises) {
    for (const { audio, source, playback } of words) {
      for (const reference of [audio, ...Object.values(playback)]) {
        const wave = catalog.assets.get(reference.file);
        assert.equal(sha256(wave), reference.sha256);
        assert.ok(readPcmWave(wave).length > 1000);
      }
      assert.ok(audio.label.includes(source.author) && audio.label.includes(source.license));
    }
  }
});
