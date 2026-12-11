import assert from 'node:assert/strict';
import test from 'node:test';
import { mountAnswerTimer } from '../public/answer-timer.js';

test('замер ответа исключает простой, скрытое окно, потерю фокуса и ожидание запроса', t => {
  const originalPerformance = globalThis.performance;
  const document = Object.assign(new EventTarget(), {
    visibilityState: 'visible', hasFocus: () => focused,
  });
  const window = new EventTarget();
  const practice = new EventTarget();
  let now = 0;
  let focused = true;
  Object.assign(globalThis, { document, window, performance: { now: () => now } });
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
    globalThis.performance = originalPerformance;
  });
  const timer = mountAnswerTimer(practice, { isConnected: true, hidden: false });
  t.after(() => timer.close());

  now = 10_000;
  practice.dispatchEvent(new Event('keydown'));
  now = 90_000;
  practice.dispatchEvent(new Event('keydown'));
  now = 92_000;
  focused = false;
  window.dispatchEvent(new Event('blur'));
  now = 112_000;
  practice.dispatchEvent(new Event('click'));
  now = 130_000;
  focused = true;
  window.dispatchEvent(new Event('focus'));
  now = 133_000;
  document.visibilityState = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  now = 191_000;
  document.visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  now = 192_000;
  assert.equal(timer.take(), 76_000);

  now = 220_000;
  timer.resume();
  now = 220_120;
  assert.equal(timer.take(), 120);
  now = 230_000;
  timer.close();
  timer.resume();
  now = 231_000;
  assert.equal(timer.take(), undefined);
});
