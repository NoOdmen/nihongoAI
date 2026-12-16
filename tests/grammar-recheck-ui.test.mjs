import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { mountRecovery } from '../public/recovery.js';
import { studyStep } from '../public/sensei-session.js';

const topic = { id: 'n4-requests-help-and-actions', title: 'Просьбы и помощь', level: 'N4' };
const view = { title: 'Грамматика', profileId: 'fixture', version: 'recovery-v49', revision: 3, attemptContext: 'context',
  skillId: 'grammar', coveredLevels: [topic.level] };
const inputId = 'grammar-minna-14-request-02';
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

function mount(t, initial, scoped = true) {
  const handlers = new Map(), posts = [];
  const root = {
    isConnected: true, setAttribute() {}, querySelector() { return null; },
    addEventListener(name, handler) { handlers.set(name, handler); },
  };
  const close = mountRecovery(root, {
    skillId: 'grammar', profileId: view.profileId,
    ...(scoped && { preferredLevel: topic.level, preferredTopic: topic.id }),
    escape, feedbackSource() { throw new Error('В паре источник должен быть скрыт'); },
    async request(path, { body }) {
      if (body) {
        posts.push({ path, data: JSON.parse(body) });
        return { ...view, ...initial, step: 'feedback', progress: { answered: 2, limit: 2 }, feedback: { status: 'saved' } };
      }
      return { ...view, ...initial };
    },
  });
  t.after(close);
  return { root, handlers, posts };
}

test('В «Сегодня» и на общем экране навыка открывается тот же путь к паре', async t => {
  const { root } = mount(t, { step: 'intro', grammarRecheckResume: topic }, false);
  await setImmediate();
  const link = studyStep({ kind: 'recovery-check', action: 'recheck', skillId: 'grammar', level: topic.level, topicId: topic.id }, {});
  assert.ok(root.innerHTML.includes('href="' + escape(link.href) + '">Продолжить проверку'));
  assert.ok(!root.innerHTML.includes('data-recovery-form="start"'));
});

test('До конца пары интерфейс не показывает вердикт и ссылку на учебный разбор', async t => {
  const { root } = mount(t, { step: 'feedback', grammarRecheck: true, targetTopic: topic, progress: { answered: 1, limit: 2 },
    feedback: { status: 'saved', expected: 'скрытый ключ', explanation: 'скрытое объяснение' } });
  await setImmediate();
  assert.match(root.innerHTML, /Ответ сохранён\./u);
  assert.match(root.innerHTML, /data-recovery-action="advance"/u);
  assert.doesNotMatch(root.innerHTML, /скрытый ключ|скрытое объяснение|Верно|Разберём ответ|#\/requests/u);
});

test('Подтверждение японского IME не отправляет незавершённый ввод', async t => {
  const { root, handlers, posts } = mount(t, { step: 'question', grammarRecheck: true, targetTopic: topic,
    progress: { answered: 1, limit: 2 }, question: { id: inputId, kind: 'input', level: topic.level,
      prompt: 'Ответьте самостоятельно.', ja: '荷物を＿＿。', practice: false } });
  await setImmediate();
  assert.match(root.innerHTML, /name="answer"/u);
  const original = globalThis.FormData;
  globalThis.FormData = class {
    get() { return '集めてください'; }
  };
  t.after(() => { globalThis.FormData = original; });
  const control = { name: 'answer' };
  const submit = { target: { dataset: { recoveryForm: 'answer' } }, preventDefault() {} };
  handlers.get('compositionstart')({ target: control });
  handlers.get('submit')(submit);
  assert.equal(posts.length, 0);
  handlers.get('compositionend')({ target: control });
  handlers.get('submit')(submit);
  await setImmediate();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].data.answer, '集めてください');
  assert.equal(posts[0].data.exerciseId, inputId);
  assert.match(root.innerHTML, /Ответ сохранён\./u);
});
