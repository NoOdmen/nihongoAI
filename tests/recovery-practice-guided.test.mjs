import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { mountRecoveryPractice } from '../public/recovery-practice.js';

const guidedInput = JSON.parse(await readFile(new URL('../knowledge/recovery-practice-kana-confusable.json', import.meta.url), 'utf8'));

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
