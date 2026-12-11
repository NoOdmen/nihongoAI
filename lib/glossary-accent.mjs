import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { normalizeGlossaryQuery } from './course-glossary.mjs';
import { publicLessonAudio } from './lesson-audio.mjs';
import { findSourceFragment } from './source-registry.mjs';

const locator = 'knowledge/glossary-accent.json';
const editionsUrl = 'https://clrd.ninjal.ac.jp/unidic/back_number.html';
const smallKana = /[ァィゥェォャュョヮ]/u;
const key = ({ term, reading, partOfSpeech }) => JSON.stringify([term, reading, partOfSpeech]);
const hiragana = kana => kana.replace(/[ァ-ヶ]/gu, character => String.fromCodePoint(character.codePointAt(0) - 0x60));

function morae(pronunciation) {
  if (typeof pronunciation !== 'string' || !/^[ァ-ヺー]{1,24}$/u.test(pronunciation) ||
      smallKana.test(pronunciation[0]) || pronunciation.startsWith('ー')) return [];
  const result = [];
  for (const kana of pronunciation) {
    if (smallKana.test(kana)) result[result.length - 1] += hiragana(kana);
    else result.push(hiragana(kana));
  }
  return result;
}

function dictionaryAudio(reference, entry, phonetics) {
  const exercise = phonetics.pitchExercises.get(reference.exerciseId);
  const word = exercise?.words.find(item => item.id === reference.wordId);
  if (exercise?.kind !== 'word-accent' || word?.surface !== entry.term || word.reading !== entry.reading ||
      word.meaning !== entry.meaning) {
    throw new Error('Проверьте связь словаря с образцом произношения ' + entry.term + '.');
  }
  return { ...publicLessonAudio(word.audio), kind: 'word', transcript: entry.term,
    attributionUrl: word.source.url };
}

export function loadGlossaryAccent(file, registry, lookup, phonetics) {
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const { version, dictionary, entries } = manifest;
  const match = findSourceFragment(registry, { sourceId: 'unidic-cwj-accent', version,
    chapterId: 'word-accent', fragmentId: 'entries' });
  const rights = match?.edition.rights;
  if (version !== 'unidic-cwj-accent-v1' || dictionary?.version !== '2025.12' ||
      dictionary.owner !== 'National Institute for Japanese Language and Linguistics' || dictionary.license !== 'Modified BSD' ||
      rights?.status !== 'approved' || !rights.study || !rights.redistribution || match.edition.locator !== locator ||
      match.chapter.status !== 'reviewed' || match.fragment.status !== 'verified' ||
      match.fragment.position.kind !== 'json-pointer' || match.fragment.position.pointer !== '/entries' ||
      !Array.isArray(entries) || !entries.length || match.edition.sha256 !== assessmentContentHash(manifest) ||
      match.fragment.sha256 !== assessmentContentHash(entries)) {
    throw new Error('В реестре нужна сверенная выборка тонального ударения UniDic.');
  }

  const byEntry = new Map();
  const entryIds = new Set();
  const dictionaryEntries = [];
  const lexiconIds = new Set();
  for (const { term, reading, partOfSpeech, courseMeaning, article, row } of entries) {
    const identity = { term, reading, partOfSpeech };
    const id = key(identity);
    const units = morae(row?.pronunciation);
    if (!normalizeGlossaryQuery(term) || !normalizeGlossaryQuery(partOfSpeech) || !row || !units.length ||
        row.written !== term || typeof row.kana !== 'string' || hiragana(row.kana) !== reading ||
        ![row.lexiconId, row.lemmaId].every(value => typeof value === 'string' && /^[0-9]+$/u.test(value)) ||
        !Number.isSafeInteger(row.line) || row.line < 1 || typeof row.accent !== 'string' ||
        !/^[0-9]+(?:,[0-9]+)*$/u.test(row.accent) || lexiconIds.has(row.lexiconId) || entryIds.has(id)) {
      throw new Error('Некорректная словарная позиция UniDic ' + term + '.');
    }
    const drops = row.accent.split(',').map(Number);
    if (new Set(drops).size !== drops.length || drops.some(drop => !Number.isSafeInteger(drop) || drop > units.length)) {
      throw new Error('Проверьте позицию падения тона ' + term + '.');
    }
    lexiconIds.add(row.lexiconId);
    entryIds.add(id);
    const source = { kind: 'dictionary', title: 'UniDic CWJ ' + dictionary.version,
      url: editionsUrl, position: `lex.csv, строка ${row.line}`, lexiconId: row.lexiconId,
      owner: dictionary.owner, license: dictionary.license };
    const accent = { morae: units, drops, source };
    if (article) {
      const { meaning, aliases, sample } = article;
      if (courseMeaning !== undefined || typeof meaning !== 'string' || !meaning.trim() ||
          !Array.isArray(aliases) || aliases.some(alias => !normalizeGlossaryQuery(alias))) {
        throw new Error('Проверьте самостоятельную словарную статью ' + term + '.');
      }
      const entry = { ...identity, meaning, source, accent };
      if (sample) entry.pronunciation = dictionaryAudio(sample, entry, phonetics);
      dictionaryEntries.push({ entry, keys: new Set([term, reading, ...aliases].map(normalizeGlossaryQuery)) });
    } else {
      const found = lookup(term).filter(entry => key(entry) === id && entry.meaning === courseMeaning);
      if (found.length !== 1) throw new Error('Не найдена точная статья для ударения ' + term + '.');
      byEntry.set(id, { meaning: courseMeaning, accent });
    }
  }
  return {
    forEntry(entry) {
      if (entry.matchedForm && entry.matchedForm !== entry.term) return undefined;
      const match = byEntry.get(key(entry));
      return match && match.meaning === entry.meaning ? match.accent : undefined;
    },
    lookup(query, limit) {
      return dictionaryEntries.filter(({ keys }) => keys.has(query)).slice(0, limit).map(({ entry }) => entry);
    },
  };
}
