import { practiceTopicById } from '../public/practice-topics.js';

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

export function courseFinalStep(topic, practice) {
  const lesson = practiceTopicById(topic?.id);
  const view = practice?.view;
  if (!lesson || topic.level !== lesson.level || practice?.page !== lesson.page || view?.version !== lesson.version ||
      view.stats?.finalPassed !== false || view.stats.mastered || view.dueAt || practice.declined ||
      (!practice.freshFinal && !practice.activeFinal)) return undefined;
  const action = practiceAction(practice);
  if (!action) return undefined;
  return {
    kind: 'course-final', action: 'course', topicId: topic.id, level: topic.level, title: topic.title,
    reason: practice.activeFinal || action === 'test' ? 'Проверьте применение темы на новых заданиях без подсказок.' :
      'Завершите практику по теме, чтобы открыть самостоятельную проверку.',
    practice: { page: lesson.page, action, phase: view.step, ...(practice.activeFinal && { testing: true }) },
  };
}

export function textCourseFinal(step, fallback, topicId) {
  if (step?.kind !== 'recovery-practice' || step.topicId !== topicId || !['listening', 'speaking'].includes(step.skillId) ||
      fallback?.kind !== 'course-final' || fallback.topicId !== topicId) return undefined;
  return { ...fallback, textOnly: true };
}

export function withCoursePractice(step, {
  automaticCourse, firstBlockFor, previousBlockFor, practiceFor, hasLaterWork,
}) {
  if (!automaticCourse || step?.kind !== 'recovery-practice' || step.action !== 'course' ||
      !['reading', 'writing'].includes(step.skillId) || !step.blockId ||
      step.selected || step.purpose || step.preparation) return step;

  const { topicId, blockId } = step;
  const lesson = practiceTopicById(topicId);
  if (!lesson || step.level !== lesson.level || blockId !== lesson.blockPrefix + '-' + step.skillId) return step;
  const firstBlockId = firstBlockFor(topicId);
  if (firstBlockId !== lesson.blockPrefix + '-grammar') return step;
  // The caller resolves the immediate predecessor, its current edition, and recorded course work.
  const previous = previousBlockFor(topicId, blockId);
  if (previous?.id !== firstBlockId || previous.topicId !== topicId || previous.skillId !== 'grammar' ||
      previous.status !== 'correct' || hasLaterWork(topicId, blockId)) return step;

  const practice = practiceFor(topicId);
  const view = practice?.view;
  if (practice?.page !== lesson.page || view?.version !== lesson.version || practice.declined || view.stats?.finalPassed !== false ||
      view.stats.mastered || view.dueAt) return step;
  const action = practiceAction(practice);
  // A new final is recommended by courseFinalStep after the course blocks.
  if (!action || action === 'test') return step;
  return { ...step, practice: { page: lesson.page, action, phase: view.step } };
}
