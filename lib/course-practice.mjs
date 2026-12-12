import { requestsTopic, requestsVersion, wishesTopic, wishesVersion } from './wishes.mjs';

const lessons = new Map([
  [wishesTopic, { page: 'wishes', version: wishesVersion }],
  [requestsTopic, { page: 'requests', version: requestsVersion }],
]);

function practiceAction({ view, failedFinal, canRetryFinal }) {
  const { step, actions } = view;
  if (!Array.isArray(actions)) return null;
  switch (step) {
    case 'intro': return actions.includes('start') ? 'start' : null;
    case 'question': return actions.includes('skip') ? 'resume' : null;
    case 'feedback': return actions.includes('next') ? 'resume' : null;
    case 'summary': {
      if (actions.includes('test')) return 'test';
      // A missed objective needs fresh practice before the first independent check.
      if (view.stats.passed === false && actions.includes('more')) return 'more';
      // Rehearsal can reopen a fresh final form. Exhausted forms remain optional.
      if (!failedFinal || !canRetryFinal) return null;
      if (actions.includes('more')) return 'more';
      return actions.includes('review') ? 'review' : null;
    }
    default: return null;
  }
}

export function withCoursePractice(step, {
  automaticCourse, firstBlockFor, previousBlockFor, practiceFor, hasLaterWork,
}) {
  if (!automaticCourse || step?.kind !== 'recovery-practice' || step.action !== 'course' ||
      !['reading', 'writing'].includes(step.skillId) || !step.blockId ||
      step.selected || step.purpose || step.preparation) return step;

  const { topicId, blockId } = step;
  const lesson = lessons.get(topicId);
  if (!lesson) return step;
  const firstBlockId = firstBlockFor(topicId);
  if (!firstBlockId || firstBlockId === blockId) return step;
  // The caller resolves the immediate predecessor, its current edition, and recorded course work.
  const previous = previousBlockFor(topicId, blockId);
  if (previous?.id !== firstBlockId || previous.topicId !== topicId || previous.skillId !== 'grammar' ||
      previous.status !== 'correct' || hasLaterWork(topicId, blockId)) return step;

  const practice = practiceFor(topicId);
  const view = practice?.view;
  if (practice?.page !== lesson.page || view?.version !== lesson.version || view.stats?.finalPassed !== false ||
      view.stats.mastered || view.dueAt) return step;
  const action = practiceAction(practice);
  return action ? { ...step, practice: { page: lesson.page, action, phase: view.step } } : step;
}
