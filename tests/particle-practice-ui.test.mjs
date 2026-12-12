import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { mountParticlePractice } from '../public/particle-practice.js';
import { studyStep } from '../public/sensei-session.js';

class TestScreen extends EventTarget {
  innerHTML = '';
  isConnected = true;

  querySelector() { return null; }

  async click(action) {
    const event = new Event('click');
    Object.defineProperty(event, 'target', { value: {
      closest: () => ({ dataset: { particleAction: action } }),
    } });
    this.dispatchEvent(event);
    await setImmediate();
  }
}

test('Практика в плане использует общий маршрут Today и Sensei', () => {
  assert.deepEqual(studyStep({ kind: 'particle-practice' }, { lessons: [] }), {
    href: '#/particle-practice', label: 'Открыть практику に и で',
  });
});

test('Форма использует контекст практики, повторяет свою запись и читает новый шаг после конфликта', async t => {
  const root = new TestScreen();
  const view = { profileId: 'profile', attemptContext: 'a'.repeat(64), version: 'particle-practice-v1' };
  let context = 'b'.repeat(64);
  let next = { ...view, revision: 0, step: 'intro', actions: ['start'] };
  let reads = 0;
  let refreshes = 0;
  const posts = [];
  t.after(mountParticlePractice(root, {
    profileId: view.profileId, sessionContext: () => context, escape: String,
    refreshSession() {
      refreshes++;
      context = 'c'.repeat(64);
    },
    async request(path, options) {
      assert.equal(path, 'particle-practice');
      assert.equal(options.cache, 'no-store');
      if (!options.method) {
        reads++;
        return next;
      }
      posts.push(options.body);
      if (posts.length === 1) throw new TypeError('Connection lost');
      if (posts.length === 2) return { ...view, revision: 1, step: 'explanation', actions: ['continue', 'exit'],
        explanation: { title: 'Где что-то делают', text: 'Объяснение', examples: [] } };
      next = { ...view, attemptContext: 'd'.repeat(64), revision: 2, step: 'paused', actions: ['resume'] };
      throw Object.assign(new Error(), { status: 409, code: 'stale_session' });
    },
  }));

  await setImmediate();
  assert.match(root.innerHTML, /Начать практику/u);
  assert.equal(refreshes, 0);
  await root.click('start');
  assert.match(root.innerHTML, /Сервер не подтвердил отправку/u);
  assert.equal(JSON.parse(posts[0]).attemptContext, view.attemptContext);
  assert.notEqual(JSON.parse(posts[0]).attemptContext, context);
  await root.click('exit');
  assert.equal(posts.length, 1);
  await root.click('retry');
  assert.equal(posts[1], posts[0]);
  assert.match(root.innerHTML, /Где что-то делают/u);
  await root.click('continue');
  assert.equal(posts.length, 3);
  assert.equal(reads, 2);
  assert.equal(refreshes, 1);
  assert.match(root.innerHTML, /Практика приостановлена/u);
  assert.match(root.innerHTML, /Практика обновилась/u);
  assert.doesNotMatch(root.innerHTML, /Повторить отправку/u);
});

test('Ответ предыдущего запуска не выводит ключ после смены общего контекста', async t => {
  const root = new TestScreen();
  const previous = { profileId: 'profile', attemptContext: 'a'.repeat(64), version: 'particle-practice-v1' };
  let context = 'b'.repeat(64);
  let view = { ...previous, revision: 3, step: 'contrast', actions: ['answer', 'exit'],
    question: { id: 'pp-a1', kind: 'choice', prompt: 'Сравни две фразы', options: ['に・で'] } };
  const response = Promise.withResolvers();
  t.after(mountParticlePractice(root, {
    profileId: previous.profileId, sessionContext: () => context, escape: String, refreshSession() {},
    request: (_, options) => options.method ? response.promise : Promise.resolve(view),
  }));

  await setImmediate();
  await root.click('exit');
  context = 'c'.repeat(64);
  view = { ...previous, attemptContext: 'd'.repeat(64), revision: 0, step: 'unavailable', actions: [] };
  response.resolve({ ...previous, revision: 4, step: 'feedback', actions: ['continue', 'exit'],
    feedback: { result: 'correct', expected: 'Устаревший ключ' } });
  await setImmediate();
  assert.match(root.innerHTML, /Практика откроется/u);
  assert.match(root.innerHTML, /Практика обновилась/u);
  assert.doesNotMatch(root.innerHTML, /Устаревший ключ/u);
});
