import { courseTopicPosition } from './minna-sequence.mjs';

const phases = new Set(['words', 'kanji']);

export function hasRecoveryWorkBeforePreparation(states, isLaterTopic) {
  const answered = item => ['correct', 'incorrect', 'review'].includes(item.status) && isLaterTopic(item.topicId);
  return states.some(state => (['question', 'feedback'].includes(state?.step) && state.practice !== true &&
    courseTopicPosition(state.targetTopicId)?.kind !== 'reference') ||
    state?.evidence?.some(answered) || state?.attempts?.some(answered));
}

export function withCoursePreparation(step, {
  automaticCourse, positionFor, firstBlockFor, preparationFor, hasEarlierWork,
}) {
  if (!automaticCourse || step?.kind !== 'recovery-practice' || step.action !== 'course' ||
      step.skillId !== 'grammar' || step.selected || !step.topicId || !step.blockId) return step;
  const position = positionFor(step.topicId);
  if (position?.kind !== 'goal' || !Number.isSafeInteger(position.lesson) || position.lesson < 1 ||
      firstBlockFor(step.topicId) !== step.blockId) return step;

  const preparation = preparationFor(step.topicId);
  if (!preparation) return step;
  const { view, snapshot, editionChanged, originBlockId } = preparation;
  // A new edition or a voluntary repeat should not turn completed work into a required step.
  if (!phases.has(view?.phase) || view.step === 'summary' || snapshot?.round > 1 || editionChanged && !snapshot ||
      originBlockId && originBlockId !== step.blockId || hasEarlierWork(step.topicId, position.lesson)) return step;

  return { ...step, preparation: { phase: view.phase, action: snapshot ? 'resume' : 'start' } };
}
