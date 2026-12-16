import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateExercise } from './course.mjs';
import { assessmentContentHash } from './course-assessment.mjs';
import { recoveryScreen } from './recovery-bank.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

export const recoveryKanaIndependentFile = 'recovery-kana-independent.json';
export const recoveryKanaOriginalIdPrefix = 'recovery-n5-kana-confusable-';
const sourceId = 'nihongoai-recovery-kana-independent';
const topicId = 'n5-kana-and-input';
const skillId = 'kana';
const stages = ['repair', 'transfer72h'];
const fields = new Set(['id', 'roleId', 'kind', 'prompt', 'ja', 'answers', 'explanation']);

function requireKana(condition, text) {
  if (!condition) throw new Error('Банк самостоятельной каны N5. ' + text);
}

export function extendKanaIndependentBank(directory, registry, bank) {
  const raw = JSON.parse(readFileSync(join(directory, recoveryKanaIndependentFile), 'utf8').replace(/^\uFEFF/u, ''));
  const { version, topicId: topic, skillId: skill, sets } = raw;
  const cite = { sourceId, version, chapterId: 'n5', fragmentId: 'recovery-kana-independent' };
  const match = findSourceFragment(registry, cite);
  const digest = assessmentContentHash(raw);
  requireKana(allowsSourceAssessment(match, { bundled: true }) && match.source.format === 'json' &&
    match.edition.locator === 'knowledge/' + recoveryKanaIndependentFile && match.edition.sha256 === digest &&
    match.fragment.sha256 === digest && match.fragment.position.kind === 'json-pointer' &&
    match.fragment.position.pointer === '', 'Не совпадает зарегистрированный выпуск или отсутствует допуск.');
  requireKana(topic === topicId && skill === skillId && bank.topics.get(topic)?.level === 'N5' &&
    bank.topics.get(topic)?.skillIds.includes(skill) && sets && Object.keys(sets).length === stages.length &&
    stages.every(stage => Array.isArray(sets[stage])), 'Укажите две группы проб по кане N5.');

  const originals = [...bank.questions.values()].filter(question => question.id.startsWith(recoveryKanaOriginalIdPrefix));
  requireKana(originals.length === 16 && originals.every(question => question.pairedProbeId &&
    question.topicId === topic && question.skillId === skill && question.independentOnly), 'Нужны все исходные роли.');
  const originalIds = new Set(originals.map(({ id }) => id));
  const questions = new Map(bank.questions);
  const protectedRevealIds = new Set(bank.protectedRevealIds);
  const screens = new Set([...questions.values()].map(recoveryScreen));
  const byStage = new Map();
  for (const stage of stages) {
    const roles = new Map();
    for (const [index, exercise] of sets[stage].entries()) {
      const { id, roleId, kind, prompt, ja, answers, explanation } = exercise;
      const original = bank.questions.get(roleId);
      requireKana(/^ki-[0-9a-f]{12}$/u.test(id) && !questions.has(id) && !bank.publicProbeIds.has(id) &&
        originalIds.has(roleId) && !roles.has(roleId) && kind === 'input' &&
        Object.keys(exercise).every(field => fields.has(field)), 'Некорректная или повторная проба: ' + id);
      validateExercise(exercise);
      const reading = Boolean(original.ja);
      const marked = reading ? original.ja.match(/【(.)】/u)?.[1] : '＿';
      const screen = recoveryScreen(exercise);
      requireKana([prompt, ja, explanation, ...answers].every(text => text.isWellFormed()) &&
        !screens.has(screen) && ja.includes('【' + marked + '】') && (ja.match(/【.】/gu)?.length === 1) &&
        answers.length === original.answers.length && answers.every((answer, i) => answer === original.answers[i]) &&
        answers.every(answer => !prompt.normalize('NFKC').includes(answer) && !ja.normalize('NFKC').includes(answer)),
      'Проба повторяет экран, раскрывает ключ или меняет исходный знак: ' + id);
      screens.add(screen);
      roles.set(roleId, id);
      protectedRevealIds.add(id);
      const source = { ...cite, title: match.source.title, position: {
        kind: 'json-pointer', pointer: `/sets/${stage}/${index}`,
      } };
      questions.set(id, { id, roleId, kind, prompt, ja, answers, explanation, topicId, skillId, level: 'N5',
        kanaStage: stage, publicId: id, independentOnly: true, source,
        ...(original.acceptsKanaWidth ? { acceptsKanaWidth: true } : {}) });
    }
    requireKana(roles.size === originals.length, 'Нужна одна новая проба на каждую роль: ' + stage);
    byStage.set(stage, roles);
  }
  for (const original of originals) {
    const { id: roleId, pairedProbeId } = original;
    const earlierRevealIds = [...new Set([...original.earlierRevealIds, ...bank.questions.get(pairedProbeId).earlierRevealIds])];
    const repairProbeId = byStage.get('repair').get(roleId);
    const relatedProbeIds = [roleId, pairedProbeId, ...stages.flatMap(stage => {
      const roles = byStage.get(stage);
      return [roles.get(roleId), roles.get(pairedProbeId)];
    })];
    const metadata = { roleId, pairedProbeId, earlierRevealIds, repairProbeId, relatedProbeIds };
    for (const id of [roleId, ...stages.map(stage => byStage.get(stage).get(roleId))]) {
      questions.set(id, { ...questions.get(id), ...metadata });
    }
  }
  return { ...bank, version: 'recovery-v28', questions, protectedRevealIds };
}
