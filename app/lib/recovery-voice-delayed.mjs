export const voiceDelayedPurpose = 'voice-delayed';

const delayMs = 72 * 60 * 60 * 1000;
const scopes = new Map([
  ['n5-wishes-and-purpose', { level: 'N5', lesson: 13 }],
  ['n4-requests-help-and-actions', { level: 'N4', lesson: 14 }],
]);
const prefixes = new Map([['listening', 'listen'], ['speaking', 'speak']]);
const reservedId = /^(?:speak|listen)-minna-(?:13|14)-late-0[1-4]$/u;

export function isVoiceDelayedScope(skillId, level, topicId) {
  const scope = scopes.get(topicId);
  return Boolean(scope && scope.level === level && prefixes.has(skillId));
}

export function isVoiceDelayedQuestion(question) {
  return typeof question?.id === 'string' && reservedId.test(question.id);
}

function scopePairs(bank, topicId, skillId) {
  const topic = bank.topics.get(topicId);
  if (!isVoiceDelayedScope(skillId, topic?.level, topicId) || !topic.skillIds?.includes(skillId)) return null;
  const prefix = prefixes.get(skillId) + '-minna-' + scopes.get(topicId).lesson + '-late-0';
  return [[prefix + '1', prefix + '2'], [prefix + '3', prefix + '4']];
}

function samePair(ids, pair) {
  return Array.isArray(ids) && ids.length === 2 && ids[0] === pair[0] && ids[1] === pair[1];
}

function matchesProbe(question, id, topicId, skillId, level) {
  return question?.id === id && question.topicId === topicId && question.level === level &&
    question.skillId === skillId && question.independentOnly === true &&
    (skillId === 'speaking' ? question.spoken === true : Boolean(question.audio) && !question.spoken);
}

export function isVoiceDelayedPair(bank, topicId, skillId, questionIds) {
  const pairs = scopePairs(bank, topicId, skillId);
  if (!pairs?.some(pair => samePair(questionIds, pair))) return false;
  const { level } = bank.topics.get(topicId);
  return questionIds.every(id => matchesProbe(bank.questions.get(id), id, topicId, skillId, level));
}

function planPair(bank, { topicId, skillId, firstCorrectAt, pastPairs = [], now = new Date() }) {
  const pairs = scopePairs(bank, topicId, skillId);
  if (!pairs || !(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
  const correctAt = typeof firstCorrectAt === 'string' && /^\d{4}-\d{2}-\d{2}T/u.test(firstCorrectAt)
    ? Date.parse(firstCorrectAt) : NaN;
  const due = new Date(correctAt + delayMs);
  const dueAt = Number.isFinite(due.getTime()) ? due.toISOString() : null;
  const statuses = pairs.map(pair => {
    const history = pastPairs.filter(item => item?.topicId === topicId && item.skillId === skillId &&
      samePair(item.questionIds, pair));
    return ['passed', 'failed', 'active'].find(status => history.some(item => item.status === status));
  });
  if (statuses.includes('passed')) return { status: 'complete', dueAt };
  if (statuses.includes('active')) return { status: 'active', dueAt };
  if (dueAt === null || !pairs.every(pair => isVoiceDelayedPair(bank, topicId, skillId, pair))) {
    return { status: 'locked', dueAt: null };
  }
  if (now < due) return { status: 'waiting', dueAt };
  const questionIds = pairs.find((_, index) => !statuses[index]);
  return questionIds ? { status: 'due', dueAt, questionIds } : { status: 'exhausted', dueAt };
}

export function getVoiceDelayedStatus(bank, options) {
  const plan = planPair(bank, options);
  return plan && { status: plan.status, dueAt: plan.dueAt };
}

export function assignVoiceDelayedPair(bank, options) {
  const plan = planPair(bank, options);
  if (plan?.status !== 'due') return null;
  const { topicId, skillId } = options;
  return { bankVersion: bank.version, topicId, skillId, dueAt: plan.dueAt, questionIds: plan.questionIds };
}
