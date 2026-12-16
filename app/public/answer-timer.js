const idleMs = 60_000;
const maximumAnswerMs = 900_000;

export function mountAnswerTimer(practice, form) {
  const controller = new AbortController();
  const { signal } = controller;
  let startedAt;
  let elapsed = 0;
  let paused = false;

  function settle(now = performance.now()) {
    if (startedAt === undefined) return;
    // Clip the interval at its idle deadline even if an event arrives much later.
    elapsed += Math.max(0, Math.min(now - startedAt, idleMs));
    startedAt = undefined;
  }

  function activity() {
    const now = performance.now();
    settle(now);
    if (!paused && !signal.aborted && form.isConnected && !form.hidden &&
        document.visibilityState === 'visible' && document.hasFocus()) startedAt = now;
  }

  function pause() {
    paused = true;
    settle();
  }

  for (const type of ['keydown', 'pointerdown', 'click', 'wheel', 'scroll']) {
    practice.addEventListener(type, activity, { signal, passive: true, capture: type === 'scroll' });
  }
  document.addEventListener('visibilitychange', activity, { signal });
  window.addEventListener('focus', activity, { signal });
  window.addEventListener('blur', () => settle(), { signal });
  window.addEventListener('pagehide', () => settle(), { signal });
  window.addEventListener('pageshow', activity, { signal });
  activity();

  return {
    pause,
    take() {
      pause();
      const measure = elapsed;
      elapsed = 0;
      return measure >= 1 && measure <= maximumAnswerMs ? Math.floor(measure) : undefined;
    },
    resume() {
      paused = false;
      activity();
    },
    close() {
      controller.abort();
      startedAt = undefined;
      elapsed = 0;
    },
  };
}
