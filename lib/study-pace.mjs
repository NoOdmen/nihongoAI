const minimumSamples = 5;
const minimumDays = 3;
const classicKinds = ['lesson', 'diagnostic', 'review'];
const localKinds = [...classicKinds, 'guided', 'delayed', 'topicDelayed', 'skillPractice', 'recoveryCheck',
  'listeningPractice', 'listeningCheck', 'listeningPracticeTotal', 'listeningCheckTotal',
  'speakingPractice', 'speakingCheck', 'cards'];

function percentile(sorted, fraction) {
  const index = fraction * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return Math.round(sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower));
}

function summarizePeriod(samples, kinds, firstDay) {
  const firstByKind = new Map(kinds.map(kind => [kind, new Map()]));
  for (const sample of samples) {
    const firstByItem = firstByKind.get(sample.kind);
    if (!firstByItem || (firstDay !== undefined && sample.date < firstDay)) continue;
    const key = JSON.stringify([sample.item, sample.version]);
    const first = firstByItem.get(key);
    if (!first || sample.at < first.at || (sample.at === first.at && sample.id < first.id)) {
      firstByItem.set(key, sample);
    }
  }
  return [...firstByKind].map(([kind, firstByItem]) => {
    const selected = [...firstByItem.values()];
    const days = new Set(selected.map(sample => sample.date)).size;
    let estimate = null;
    if (selected.length >= minimumSamples && days >= minimumDays) {
      const sorted = selected.map(sample => sample.durationMs).sort((a, b) => a - b);
      estimate = {
        medianMs: percentile(sorted, 0.5),
        lowerMs: percentile(sorted, 0.25),
        upperMs: percentile(sorted, 0.75),
      };
    }
    return { kind, samples: selected.length, days, estimate };
  });
}

export function buildStudyPace(samples, { scope, firstWeekDay }) {
  const kinds = scope === 'local' ? localKinds : classicKinds;
  return {
    minimumSamples,
    minimumDays,
    periods: {
      7: summarizePeriod(samples, kinds, firstWeekDay),
      30: summarizePeriod(samples, kinds),
    },
  };
}
