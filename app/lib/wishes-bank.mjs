import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { validateExercise } from './course.mjs';
import { assessmentContentHash } from './course-assessment.mjs';
import { verifyLessonSource } from './lesson-pronunciation.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';
import { createPracticeEngine, requestsExplanations, wishesExplanations } from './wishes.mjs';
import { practiceTopicByPage, practiceTopics } from '../public/practice-topics.js';

const filesFor = prefix => ['start', 'core', 'application', 'assessment'].map(part => prefix + '-' + part + '.json');
export const wishesFiles = filesFor('wishes');
export const requestsFiles = filesFor('requests');
export const practiceFiles = Object.freeze(practiceTopics.flatMap(({ page }) => filesFor(page)));
const expected = new Map(Object.entries({
  intro: 6, grammar: 18, vocabulary: 16, translation: 12, composition: 12, reading: 7,
  listening: 10, speaking: 6, final: 18, delayed: 12,
}));
const word = text => typeof text === 'string' && text.trim().length > 0;
const fingerprint = text => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu, '');
const legacyExplanations = new Map([['wishes', wishesExplanations], ['requests', requestsExplanations]]);

export function loadWishes(knowledgeDir, audioDir, registry) {
  return loadPracticeBank(knowledgeDir, audioDir, registry, practiceTopicByPage('wishes'), wishesFiles);
}

export function loadRequests(knowledgeDir, audioDir, registry) {
  return loadPracticeBank(knowledgeDir, audioDir, registry, practiceTopicByPage('requests'), requestsFiles);
}

export function loadPractices(knowledgeDir, audioDir, registry) {
  return new Map(practiceTopics.map(topic => {
    const { topicId, page, version, reminder } = topic;
    const explanations = legacyExplanations.get(page) ?? loadPracticeExplanations(knowledgeDir, topic, registry);
    const { bank, assets } = loadPracticeBank(knowledgeDir, audioDir, registry, topic, filesFor(page));
    return [topicId, { page, version, bank, assets, ...createPracticeEngine(topicId, explanations), explanations, reminder }];
  }));
}

function loadPracticeExplanations(knowledgeDir, { page, focuses }, registry) {
  const file = page + '-help.json';
  const catalog = JSON.parse(readFileSync(join(knowledgeDir, file), 'utf8')) ?? {};
  const { version, explanations, lines } = catalog;
  const invalid = () => new Error('Проверьте объяснения углублённой практики ' + file);
  if (version !== page + '-help-v1' || !Array.isArray(lines) || !explanations ||
      Object.keys(explanations).length !== focuses.length) throw invalid();
  for (const focus of focuses) {
    const entry = explanations[focus];
    if (!entry || Object.keys(entry).length !== 3 || ![entry.text, entry.example, entry.translation]
      .every(text => word(text) && text.isWellFormed())) throw invalid();
  }
  verifyLessonSource(registry, page + '-help', catalog, 'lines');
  return explanations;
}

function loadPracticeBank(knowledgeDir, audioDir, registry, { page, chapterId, title, focuses }, files) {
  function requireItem(condition, id) {
    if (!condition) throw new Error('Проверка практики «' + title + '». Проверьте ' + id);
  }
  const bank = new Map();
  const assets = new Map();
  const seen = new Set();
  const counts = new Map(expected);
  for (const file of files) {
    const { version, items, ...rest } = JSON.parse(readFileSync(join(knowledgeDir, file), 'utf8'));
    const name = file.slice(0, -5);
    requireItem(Array.isArray(items) && items.length && version === name + '-v1', file);
    const digest = assessmentContentHash({ version, items, ...rest });
    const assessment = file === page + '-assessment.json';
    for (const [index, item] of items.entries()) {
      const { id, section, skillId, focus, kind, prompt, ja, options, answers, transcript, audio } = item;
      const match = findSourceFragment(registry, {
        sourceId: 'nihongoai-' + name, version, chapterId, fragmentId: id,
      });
      requireItem(allowsSourceAssessment(match, { bundled: true }) && match.edition.sha256 === digest &&
        match.edition.locator === 'knowledge/' + file && match.fragment.sha256 === assessmentContentHash(item) &&
        match.fragment.position.kind === 'json-pointer' && match.fragment.position.pointer === '/items/' + index, id);
      requireItem(counts.get(section) > 0 && !bank.has(id) && typeof id === 'string' && id.startsWith(page + '-' + section + '-') &&
        ['grammar', 'vocabulary', 'reading', 'writing', 'listening', 'speaking'].includes(skillId) &&
        focuses.includes(focus) && assessment === ['final', 'delayed'].includes(section), id);
      requireItem((section === 'speaking') === (kind === 'speak') && (kind === 'choice') === Boolean(options), id);
      if (assessment && kind === 'input') {
        requireItem(ja === '' && answers.every(answer => !answer.includes('＿')), id);
      }
      validateExercise(kind === 'speak' ? { ...item, kind: 'input' } : item);
      requireItem(answers.every(value => value.length <= 240), id);
      const screen = fingerprint([prompt, ja, transcript ?? '', ...(options ?? []).slice().sort()].join('\n'));
      requireItem(!seen.has(screen), id);
      seen.add(screen);
      if (section === 'listening') {
        requireItem(word(transcript) && ja === '' && kind === 'choice' && audio?.file === id + '.mp3' &&
          audio.label.includes('VOICEVOX Nemo') && Number.isInteger(audio.durationMs) &&
          audio.durationMs > 0 && audio.durationMs < 25000 && !seen.has(fingerprint(transcript)), id);
        seen.add(fingerprint(transcript));
        const body = readFileSync(join(audioDir, audio.file));
        requireItem(body.length > 200 && body.length < 524288 &&
          createHash('sha256').update(body).digest('hex') === audio.sha256 && !seen.has(audio.sha256), id);
        seen.add(audio.sha256);
        assets.set(audio.file, body);
      } else requireItem(!audio && !transcript, id);
      bank.set(id, item);
      counts.set(section, counts.get(section) - 1);
    }
  }
  for (const [section, remaining] of counts) {
    requireItem(remaining === 0, section);
    for (const focus of focuses) {
      const group = [...bank.values()].filter(item => item.section === section && item.focus === focus);
      requireItem(group.length, section + '/' + focus);
      if (section === 'final' || section === 'delayed') {
        requireItem(group.length === expected.get(section) / focuses.length &&
          group.filter(item => item.kind === 'input').length >= 2, section + '/' + focus);
      }
    }
  }
  return { bank, assets };
}
