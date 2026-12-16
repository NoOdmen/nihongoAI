import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { mountRecoveryPractice } from '../public/recovery-practice.js';

const guidedInput = JSON.parse(await readFile(new URL('../knowledge/recovery-practice-kana-confusable.json', import.meta.url), 'utf8'));

test('Устаревший шаг Sensei после перезапуска предлагает обновить сеанс', async t => {
  const handlers = new Map();
  const root = {
    isConnected: true, setAttribute() {}, querySelector() { return null; },
    addEventListener(name, handler) { handlers.set(name, handler); },
  };
  t.mock.method(globalThis, 'FormData', function mockForm() { return new Map([['answer', '学生です']]); });
  const run = '1797150000000-1caaef4f-2099-4095-9d26-af150f506c95';
  const sessionReturn = () => '#/sensei/session?minutes=60&remaining=58&run=' + run + '&spent=2';
  const sensei = { run, duration: 60, start: 60, proof: '2.' + '0'.repeat(64) };
  const blockId = 'practice-n5-identity-reading';
  const close = mountRecoveryPractice(root, {
    blockId, profileId: 'test-profile', escape: String, glossaryButton: () => '', sessionReturn, sensei,
    request: async (_path, options) => {
      if (options.method === 'POST') {
        assert.deepEqual(JSON.parse(options.body).sensei, sensei);
        throw Object.assign(new Error('Шаг занятия изменился.'), { status: 409, code: 'sensei_step_changed' });
      }
      return {
        profileId: 'test-profile', attemptContext: 'new-context', attemptRevision: 0, reviews: [],
        block: { id: blockId, version: 'recovery-practice-v1', skillId: 'reading', title: 'Чтение',
          level: 'N5', topicTitle: 'Знакомство', exercise: { id: 'exercise', kind: 'input', prompt: 'Ответьте.', ja: '' },
          explanation: 'Пример.', example: { ja: '学生です。', ru: 'Ученик.' } },
      };
    },
  });
  t.after(close);
  await setImmediate();
  handlers.get('click')({ target: {
    closest: selector => selector === '[data-practice-action]' ? { dataset: { practiceAction: 'start' } } : null,
  } });
  handlers.get('submit')({ target: { hasAttribute: () => true }, preventDefault() {} });
  await setImmediate();
  assert.ok(root.innerHTML.includes('href="' + sessionReturn() + '"'));
  assert.match(root.innerHTML, /Обновить занятие Sensei/u);
  assert.doesNotMatch(root.innerHTML, /data-practice-action="(?:retry|reload)"/u);
});

test('Учебный ввод требует явного POST и обрабатывает составление знака в IME', async () => {
  const { blockId } = guidedInput;
  const handlers = new Map();
  const calls = [];
  const root = {
    isConnected: true, setAttribute() {}, querySelector() { return null; },
    addEventListener(name, handler) { handlers.set(name, handler); },
  };
  const close = mountRecoveryPractice(root, {
    blockId, profileId: 'test-profile', escape: String, glossaryButton: () => '',
    request: async (path, options) => {
      calls.push({ path, ...options });
      if (options.method === 'POST') {
        if (calls.length === 2) throw Object.assign(new Error('Закончите текущую проверку.'), { status: 409, code: 'recovery_active' });
        return { guidedInput };
      }
      return {
        profileId: 'test-profile', attemptContext: 'context', attemptRevision: 7, reviews: [],
        block: { id: blockId, version: 'recovery-practice-basics-v1', skillId: 'kana', title: 'Кана',
          level: 'N5', topicTitle: 'Кана', guidedInput: true, exercise: {}, explanation: 'Разбор の.',
          example: { ja: 'はな', ru: 'Цветок.' } },
      };
    },
  });
  try {
    await setImmediate();
    assert.equal(calls.length, 1);
    assert.match(root.innerHTML, /Потренировать похожие знаки/u);
    assert.doesNotMatch(root.innerHTML, /クレヨン|учебного ввода/u);
    const action = practiceAction => handlers.get('click')({ target: {
      closest: selector => selector === '[data-practice-action]' ? { dataset: { practiceAction } } : null,
    } });
    action('guided');
    await setImmediate();
    assert.match(root.innerHTML, /href="#\/recovery\/kana">Продолжить проверку каны/u);
    assert.doesNotMatch(root.innerHTML, /data-guided-sign=/u);
    action('guided');
    await setImmediate();
    const opened = calls[2];
    assert.equal(opened.path, 'recovery-practice/guided-input');
    assert.equal(opened.method, 'POST');
    assert.deepEqual(JSON.parse(opened.body), {
      blockId, profileId: 'test-profile', attemptContext: 'context', attemptRevision: 7,
      requestId: JSON.parse(opened.body).requestId,
    });
    assert.match(JSON.parse(opened.body).requestId, /^[0-9a-f-]{36}$/u);
    assert.equal([...root.innerHTML.matchAll(/data-guided-sign=/gu)].length, 8);
    assert.match(root.innerHTML, /id="guided-so-n-1" lang="ja"/u);

    const status = { textContent: '' };
    const field = { value: 'nn', matches: () => true, closest: () => cell, focus() {} };
    const cell = { dataset: { guidedSign: 'so-n:1' }, querySelector: selector => selector === 'input' ? field : status };
    const enter = isComposing => handlers.get('keydown')({ key: 'Enter', isComposing, target: field, preventDefault() {} });
    enter(true);
    assert.equal(status.textContent, '');
    enter(false);
    assert.match(status.textContent, /попробуйте ещё раз/u);
    field.value = ' ﾝ ';
    enter(false);
    assert.equal(status.textContent, 'Верно.');
    field.value = 'ん';
    enter(false);
    assert.match(status.textContent, /попробуйте ещё раз/u);
    action('leave-guided');
    assert.doesNotMatch(root.innerHTML, /data-guided-sign=/u);
    assert.equal(calls.length, 3);
  } finally {
    close();
  }
});
