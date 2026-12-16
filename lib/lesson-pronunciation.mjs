import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { assessmentContentHash } from './course-assessment.mjs';
import { findSourceFragment } from './source-registry.mjs';
import { spokenLine } from '../public/lesson-pronunciation.js';

const readingFiles = ['lesson-readings', 'lesson-readings-n5a', 'lesson-readings-n5b',
  'lesson-readings-n4', 'lesson-readings-advanced', 'lesson-readings-help',
  'identity-help', 'objects-help', 'places-help',
  'routine-help', 'travel-help', 'invitations-help',
  'giving-help', 'adjectives-help', 'preferences-help',
  'presence-help', 'quantity-help', 'comparison-help',
  'permission-help', 'sequence-help', 'obligations-help', 'abilities-help', 'experience-help', 'plain-help',
  'opinions-help', 'modifiers-help', 'timing-help', 'favors-help', 'conditions-help',
  'explanations-help', 'potential-help', 'habits-help',
  'mishaps-help', 'arrangements-help', 'intentions-help',
  'advice-help', 'messages-help', 'instructions-help',
  'provisos-help', 'efforts-help', 'passive-help',
  'nominalization-help', 'causes-help', 'inquiries-help',
  'courtesies-help', 'purposes-help', 'appearances-help',
  'excess-help', 'setbacks-help', 'stages-help',
  'reports-help', 'assignments-help', 'respect-help',
  'humility-help',
  'lesson-readings-requests-start', 'lesson-readings-16-listening', 'lesson-readings-16-speaking',
  ...[17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50].flatMap(lesson => ['grammar', 'reading', 'writing', 'listening', 'speaking']
    .map(skill => 'lesson-readings-' + lesson + '-' + skill))];
const vocabularyFiles = new Map([
  ['n5-nominal-identity', 'minna-1-words'],
  ['n5-reference-and-possession', 'minna-2-words'],
  ['n5-place-origin-and-price', 'minna-3-words'],
  ['n5-time-and-polite-verbs', 'minna-4-words'],
  ['n5-travel-and-companions', 'minna-5-words'],
  ['n5-actions-and-invitations', 'minna-6-words'],
  ['n5-means-and-giving', 'minna-7-words'],
  ['n5-adjective-description', 'minna-8-words'],
  ['n5-preferences-understanding-and-reasons', 'minna-9-words'],
  ['n5-presence-and-location', 'minna-10-words'],
  ['n5-quantity-duration-frequency', 'minna-11-words'],
  ['n5-past-descriptions-and-comparison', 'minna-12-words'],
  ['n5-wishes-and-purpose', 'wishes-words'],
  ['n4-requests-help-and-actions', 'minna-14-words'],
  ['n4-permission-and-state', 'minna-15-words'],
  ['n4-sequences-and-descriptions', 'minna-16-words'],
  ['n4-negative-requests-and-obligations', 'minna-17-words'],
  ['n4-abilities-and-hobbies', 'minna-18-words'],
  ['n4-experience-and-changes', 'minna-19-words'],
  ['n4-plain-conversation', 'minna-20-words'],
  ['n4-opinions-and-quotes', 'minna-21-words'],
  ['n4-noun-modifiers', 'minna-22-words'],
  ['n4-time-and-results', 'minna-23-words'],
  ['n4-favors-and-gifts', 'minna-24-words'],
  ['n4-conditional-plans', 'minna-25-words'],
  ['n4-explanations-and-help', 'minna-26-words'],
  ['n4-potential-and-perception', 'minna-27-words'],
  ['n4-habits-and-reasons', 'minna-28-words'],
  ['n4-resulting-states-and-mishaps', 'minna-29-words'],
  ['n4-preparations-and-arrangements', 'minna-30-words'],
  ['n4-intentions-and-schedules', 'minna-31-words'],
  ['n4-advice-and-probability', 'minna-32-words'],
  ['n4-signs-and-messages', 'minna-33-words'],
  ['n4-instructions-and-order', 'minna-34-words'],
  ['n4-conditions-and-advice', 'minna-35-words'],
  ['n4-goals-and-efforts', 'minna-36-words'],
  ['n4-passive-events', 'minna-37-words'],
  ['n4-actions-as-topics', 'minna-38-words'],
  ['n4-causes-and-reactions', 'minna-39-words'],
  ['n4-indirect-questions-and-trials', 'minna-40-words'],
  ['n4-polite-gifts-and-help', 'minna-41-words'],
  ['n4-purpose-and-use', 'minna-42-words'],
  ['n4-appearances-and-returns', 'minna-43-words'],
  ['n4-excess-ease-and-change', 'minna-44-words'],
  ['n4-contingencies-and-setbacks', 'minna-45-words'],
  ['n4-stages-and-expectations', 'minna-46-words'],
  ['n4-reports-and-clues', 'minna-47-words'],
  ['n4-instructions-and-permission', 'minna-48-words'],
  ['n4-respectful-actions', 'minna-49-words'],
  ['n4-humble-messages', 'minna-50-words'],
]);
export const lessonSoundFiles = [...readingFiles, ...vocabularyFiles.values(), 'lesson-recordings'].map(name => name + '.json');
const load = (dir, name) => JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'));
const digest = value => createHash('sha256').update(value).digest('hex');
const kana = /^[ぁ-ゖー]+$/u;
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const asHiragana = value => value.normalize('NFKC').replace(/[ァ-ヶ]/gu, c => String.fromCharCode(c.charCodeAt(0) - 96));

function requireSound(condition, reason) {
  if (!condition) throw new Error('Озвучка уроков. ' + reason);
}

export function verifyLessonSource(registry, name, data, field) {
  const source = findSourceFragment(registry, {
    sourceId: 'nihongoai-' + name, version: data.version, chapterId: 'pronunciation', fragmentId: field,
  });
  const rights = source?.edition.rights;
  requireSound(rights?.status === 'approved' && rights.study && rights.redistribution && !rights.assessment &&
    source.edition.locator === 'knowledge/' + name + '.json' && source.chapter.status === 'reviewed' &&
    source.fragment.status === 'verified' && source.fragment.position.kind === 'json-pointer' &&
    source.fragment.position.pointer === '/' + field && source.edition.sha256 === assessmentContentHash(data) &&
    source.fragment.sha256 === assessmentContentHash(data[field]), 'Проверьте источник ' + name);
}

// Compile a closed corpus of learning examples. No exercise, distractor, learner answer or transcript
// from a test passes through this path.
export function lessonSpeechPlan(directory, { course, lessonRoutes, recoveryPractice, help }, registry) {
  const lines = new Map();
  const sentences = new Set();
  const words = new Map();
  const terms = [];
  const origins = new Set();
  const notes = [];
  const phrases = [];
  function sentence(text) {
    origins.add(text);
    for (const piece of text.split(/\n|(?<=[。！？])/u)) {
      const phrase = spokenLine(piece);
      if (japanese.test(phrase)) sentences.add(phrase);
    }
  }
  for (const lesson of course.lessons) {
    for (const row of lesson.examples) sentence(row.ja);
    for (const point of lesson.points) notes.push(point.pattern, point.explanation);
  }
  const joinTokens = tokens => tokens.map(token => token.text).join('');
  for (const route of lessonRoutes.values()) {
    for (const card of route.words.cards) {
      origins.add(card.term);
      sentence(joinTokens(card.example));
      terms.push([card.term, card.reading]);
    }
    for (const card of route.kanji.cards) terms.push([card.character, card.reading]);
    sentence(joinTokens(route.grammar.example));
    notes.push(route.grammar.explanation);
  }
  for (const block of recoveryPractice.blocks.values()) {
    sentence(block.example.ja);
    notes.push(block.explanation);
  }
  for (const row of Object.values(help)) {
    sentence(row.example);
    notes.push(row.text);
  }
  function word(surface, reading) {
    requireSound(typeof surface === 'string' && surface && typeof reading === 'string' && kana.test(reading),
      'Ожидается чтение ' + surface);
    words.set(JSON.stringify([surface, reading]), [surface, reading]);
  }
  function annotate({ text, words: tokens }) {
    requireSound(typeof text === 'string' && text && Array.isArray(tokens) &&
      tokens.map(pair => pair[0]).join('') === text &&
      (origins.has(text) || notes.some(note => note?.includes(text))), 'Нет учебного источника ' + text);
    for (const [surface, reading] of tokens) {
      if (reading) word(surface, reading);
      else requireSound(typeof surface === 'string' && surface && !japanese.test(surface), 'Пропущено чтение ' + surface);
    }
    const previous = lines.get(text);
    if (previous) requireSound(previous.map(pair => pair[1]).join('') === tokens.map(pair => pair[1]).join(''),
      'Разные чтения одной фразы ' + text);
    else lines.set(text, tokens);
  }
  for (const name of readingFiles) {
    const data = load(directory, name);
    if (registry) verifyLessonSource(registry, name, data, 'lines');
    for (const line of data.lines) annotate(line);
    if (data.phrases) phrases.push(...data.phrases);
    if (name === 'lesson-readings') requireSound(JSON.stringify(data.terms) === JSON.stringify(terms), 'Карточки изменились.');
  }
  const vocabulary = [];
  for (const [topicId, name] of vocabularyFiles) {
    const vocab = load(directory, name);
    if (registry) verifyLessonSource(registry, name, vocab, 'cards');
    const seen = new Set();
    const cards = vocab.cards.map(({ term, form, reading, meaning, kanji, example, translation }) => {
      // The attested form can differ from the stem, e.g. 選びます → 選んで.
      const surface = form ?? term.replace(/ます$/u, '');
      requireSound(!seen.has(term) && meaning && translation && surface && example.text.includes(surface) &&
        Array.isArray(kanji), 'Проверьте пример ' + term);
      seen.add(term);
      sentence(example.text);
      annotate(example);
      terms.push([term, reading]);
      for (const sign of kanji) {
        requireSound(sign.meaning && term.includes(sign.character), 'Проверьте знак ' + sign.character);
        terms.push([sign.character, sign.reading]);
      }
      return { term, reading, meaning, kanji, example: example.text, translation };
    });
    vocabulary.push([topicId, cards]);
  }
  for (const text of origins) requireSound(lines.has(text), 'Отсутствует разметка ' + text);
  for (const [term, reading] of terms) {
    word(term, reading);
  }
  for (const phrase of phrases) {
    requireSound(notes.some(note => note.includes(phrase)) &&
      [...lines.keys()].some(line => line.split('／').includes(phrase)), 'Проверьте фразу ' + phrase);
    sentences.add(phrase);
  }
  const glossary = [];
  const recordings = load(directory, 'glossary-audio').recordings.filter(record => !record.example);
  for (const [text, reading] of words.values()) {
    const match = recordings.find(row => row.form === text && asHiragana(row.reading) === reading);
    if (match) glossary.push([text, reading, match.audio.file]);
    else sentences.add(reading);
  }
  return { lines: [...lines], glossary, vocabulary, phrases, required: [...sentences] };
}

export function loadLessonSound(directory, audioDir, registry, context) {
  const { required, ...catalog } = lessonSpeechPlan(directory, context, registry);
  const manifest = load(directory, 'lesson-recordings');
  verifyLessonSource(registry, 'lesson-recordings', manifest, 'recordings');
  const data = readFileSync(join(audioDir, 'lesson-recordings.bin'));
  const assets = new Map();
  const pending = new Set(required);
  let offset = 0;
  const files = manifest.recordings.map(({ text, bytes, sha256, synthesis }) => {
    requireSound(pending.delete(text) && Number.isSafeInteger(bytes) && bytes > 800 && bytes < 524288,
      'Недопустимая запись ' + text);
    const body = data.subarray(offset, offset + bytes);
    offset += bytes;
    const file = 'lesson-' + sha256.slice(0, 20) + '.mp3';
    requireSound(body.length === bytes && digest(body) === sha256, 'Повреждена запись ' + file);
    assets.set(file, body);
    return synthesis ? [text, file, synthesis] : [text, file];
  });
  requireSound(!pending.size && offset === data.length, 'Неполный комплект записей.');
  const topics = catalog.vocabulary.map(([topicId]) => {
    const rows = [...context.recoveryPractice.blocks.values()].filter(block => block.topicId === topicId);
    const grammar = rows.find(block => block.skillId === 'grammar');
    requireSound(grammar, 'Нет грамматики для ' + topicId);
    return [topicId, { title: grammar.topicTitle, grammar: grammar.id, blocks: rows.map(block => block.id) }];
  });
  const index = JSON.stringify({ ...catalog, files, topics });
  const recordings = new Map(files);
  const known = new Map(catalog.glossary.map(([surface, reading, file]) => [JSON.stringify([surface, reading]), file]));
  const decks = new Map(catalog.vocabulary.map(([topicId, cards]) => [topicId, cards.map(card => {
    const file = known.get(JSON.stringify([card.term, card.reading])) ?? recordings.get(card.reading);
    requireSound(file, 'Нет записи слова ' + card.term);
    return { ...card, audio: '/audio/' + file };
  })]));
  return { assets, decks, binding: '\nbindLessonAudio(' + index + ');\n' };
}
