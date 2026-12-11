import { readFileSync } from 'node:fs';

const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const isText = value => typeof value === 'string' && value.isWellFormed() && Boolean(value.trim());

function httpsLink(value) {
  if (typeof value !== 'string' || !value.startsWith('https://') || value.trim() !== value || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password;
}

export function loadCoverageExternalPractice(file, coverage) {
  const { formatVersion, practices } = JSON.parse(readFileSync(file, 'utf8')) ?? {};
  if (formatVersion !== 1 || !Array.isArray(practices)) {
    throw new Error('Внешняя практика. Укажите версию и задания.');
  }
  const index = new Map(coverage.levels.flatMap(({ topics }) => topics.map(({ id, skills }) => [
    id, new Map(skills.map(skill => [skill.id, []])),
  ])));
  const ids = new Set();
  for (const practice of practices) {
    const { id, topicId, skillId, title, prompt, sources, selfCheck } = practice ?? {};
    const target = index.get(topicId)?.get(skillId);
    if (typeof id !== 'string' || !idPattern.test(id) || ids.has(id) || !target ||
        !isText(title) || !isText(prompt) || !Array.isArray(selfCheck) || !selfCheck.length || !selfCheck.every(isText) ||
        !Array.isArray(sources) || !sources.length ||
        !sources.every(source => isText(source?.title) && isText(source.locator) && httpsLink(source.url))) {
      throw new Error('Некорректное задание внешней практики: ' + id);
    }
    ids.add(id);
    target.push({ id, title, prompt, selfCheck, sources: sources.map(({ title, url, locator }) => ({ title, url, locator })) });
  }

  return { ...coverage, levels: coverage.levels.map(level => ({
    ...level,
    topics: level.topics.map(topic => ({
      ...topic,
      skills: topic.skills.map(skill => {
        const externalPractice = index.get(topic.id).get(skill.id);
        return externalPractice.length ? { ...skill, externalPractice } : skill;
      }),
    })),
  })) };
}
