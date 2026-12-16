const supplementEvidence = new Map([
  ['unseen', []],
  ['skipped', []],
  ['correct', ['attempted', 'correct']],
  ['incorrect', ['attempted', 'needsReview']],
  ['resolved-incorrect', ['attempted']],
  ['assisted', ['attempted', 'assisted']],
  ['review', ['attempted', 'needsReview']],
]);
const measures = ['available', 'attempted', 'correct', 'needsReview', 'assisted'];

function indexSupplements(supplements) {
  const byTopic = new Map();
  for (const { topicId, skillId, exerciseId, status } of supplements) {
    if (typeof exerciseId !== 'string' || !exerciseId.trim() || !supplementEvidence.has(status)) continue;
    if (!byTopic.has(topicId)) byTopic.set(topicId, new Map());
    const skills = byTopic.get(topicId);
    if (!skills.has(skillId)) skills.set(skillId, []);
    skills.get(skillId).push({ exerciseId, status });
  }
  return byTopic;
}

export function buildSkillProgress(coverage, state, supplements = []) {
  const attempted = new Set(state.attempted);
  const solved = new Set(state.solved);
  const pending = new Set(state.pending);
  const byTopic = indexSupplements(supplements);
  const levels = coverage.levels.map(level => {
    const skills = new Map();
    for (const topic of level.topics) {
      for (const { id, title, exercises } of topic.skills) {
        if (!skills.has(id)) {
          skills.set(id, {
            id, title, topics: 0, coveredTopics: 0,
            evidence: Object.fromEntries(measures.map(measure => [measure, new Set()])),
          });
        }
        const skill = skills.get(id);
        const extra = byTopic.get(topic.id)?.get(id) ?? [];
        skill.topics++;
        if (exercises.length || extra.length) skill.coveredTopics++;
        const { evidence } = skill;
        for (const { id: exerciseId, scope } of exercises) {
          const needsReview = pending.has(exerciseId);
          const diagnosticAnswered = scope === 'diagnostic' && Object.hasOwn(state.diagnostics, exerciseId);
          evidence.available.add(exerciseId);
          if (needsReview || diagnosticAnswered || attempted.has(exerciseId) || solved.has(exerciseId)) {
            evidence.attempted.add(exerciseId);
          }
          // A diagnostic correction leaves the original answer in the snapshot and closes its pending error.
          if (solved.has(exerciseId) || (diagnosticAnswered && (state.diagnostics[exerciseId] || !needsReview))) {
            evidence.correct.add(exerciseId);
          }
          if (needsReview) evidence.needsReview.add(exerciseId);
        }
        for (const { exerciseId, status } of extra) {
          evidence.available.add(exerciseId);
          for (const measure of supplementEvidence.get(status)) evidence[measure].add(exerciseId);
        }
      }
    }

    return {
      id: level.id,
      title: level.title,
      skills: [...skills.values()].map(({ evidence, ...skill }) => ({
        ...skill,
        ...Object.fromEntries(measures.map(measure => [measure, evidence[measure].size])),
      })),
    };
  });
  return { levels };
}
