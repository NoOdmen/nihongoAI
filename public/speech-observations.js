const maximumDurationMs = 300000;
const minimumPauseMs = 400;
const seconds = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
const inBounds = value => Number.isSafeInteger(value) && value >= 0 && value <= maximumDurationMs;

function validObservation(value) {
  const { durationMs, pauseCount, pauseMs, longestPauseMs } = value ?? {};
  if (![durationMs, pauseCount, pauseMs, longestPauseMs].every(inBounds) || pauseMs >= durationMs) {
    return false;
  }
  if (pauseCount === 0) return pauseMs === 0 && longestPauseMs === 0;
  return longestPauseMs >= minimumPauseMs && pauseMs >= longestPauseMs + (pauseCount - 1) * minimumPauseMs &&
    pauseMs <= pauseCount * longestPauseMs;
}

function duration(ms) {
  return seconds.format(ms / 1000) + ' с';
}

export function mountSpeechObservation(host) {
  let visible = null;
  host.hidden = true;
  return value => {
    const observation = validObservation(value) ? value : null;
    if (observation === visible) return;
    visible = observation;
    host.replaceChildren();
    host.hidden = !observation;
    if (!observation) return;

    const details = document.createElement('details');
    details.dataset.speechObservation = '';
    const summary = document.createElement('summary');
    summary.textContent = 'Длительность и паузы';
    const length = document.createElement('p');
    length.textContent = `Длительность реплики — ${duration(observation.durationMs)}.`;
    const pauses = document.createElement('p');
    pauses.textContent = `Тихие промежутки от 0,4 с внутри реплики — ${observation.pauseCount}, всего ${duration(observation.pauseMs)}.`;
    details.append(summary, length, pauses);
    if (observation.pauseCount > 0) {
      const longest = document.createElement('p');
      longest.textContent = `Самый длинный тихий промежуток — ${duration(observation.longestPauseMs)}.`;
      details.append(longest);
    }
    host.append(details);
  };
}
