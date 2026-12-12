import assert from 'node:assert/strict';
import test from 'node:test';
import { installLessonSound, lessonAudioButton, lessonText } from '../public/lesson-sound.js';

const visibleText = markup => markup.replace(/<[^>]*>/gu, '');
const audioTexts = (markup, kind) => [...markup.matchAll(/data-lesson-audio="([^"]*)" data-lesson-text="([^"]*)"/gu)]
  .filter(match => match[1] === kind).map(match => match[2]);

test('Озвучка выделяет предложения без изменения текста, сохраняет закрывающие кавычки и метку говорящего', () => {
  const text = 'Пример: A：「日本語です。」次です。\nB：いいですか？';
  const markup = lessonText(text);
  assert.equal(visibleText(markup), text);
  assert.deepEqual(audioTexts(markup, 'sentence'), ['A：「日本語です。」', '次です。', 'B：いいですか？']);
  assert.deepEqual(audioTexts(lessonText(text, { sentence: false }), 'sentence'), []);
  assert.equal(lessonText('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
});

test('Разметка сохраняет ruby и rt и показывает чтение даже без точного словарного совпадения', () => {
  const html = '<ruby>亖<rt>し</rt></ruby>です。次です。';
  const markup = lessonText('亖です。次です。', { html });
  assert.equal(visibleText(markup), visibleText(html));
  assert.match(markup, /<ruby>亖<rt>し<\/rt><\/ruby>/u);
  assert.match(markup, /data-lesson-display-reading="し"/u);
  assert.match(markup, /data-lesson-audio="word" data-lesson-text="亖" data-lesson-reading="し"/u);
  assert.deepEqual(audioTexts(markup, 'sentence'), ['亖です。次です。']);
  assert.equal(lessonText('何です。', { html }), html);
  assert.equal(lessonAudioButton('русский текст', '', 'sentence'), '');
  assert.equal(lessonAudioButton('本', 'ほん', 'unknown'), '');
  assert.match(lessonAudioButton('四', 'よ', 'kanji'), /type="button" data-lesson-audio="kanji"[^>]+aria-label="Прослушать кандзи"/u);
  assert.match(lessonAudioButton('四時です。', 'よじ', 'sentence'), /data-lesson-reading=""/u);
});

function teachingZone({ voice, kind = 'word', text = '亖', reading = 'し' } = {}) {
  const actions = new Map();
  const attributes = new Map();
  const status = { dataset: {} };
  const announcer = { setAttribute() {}, remove() {} };
  const spoken = [];
  const voiceEngine = { getVoices: () => voice ? [voice] : [], speak: line => spoken.push(line), cancel: () => spoken.push('cancel') };
  const zone = {};
  const root = {
    contains: node => node === zone || node === control,
    append: node => { node.parentNode = root; },
    addEventListener(event, callback) { actions.set(event, callback); },
  };
  const win = {
    speechSynthesis: voiceEngine,
    SpeechSynthesisUtterance: class { constructor(value) { this.text = value; } },
    addEventListener(event, callback) { actions.set(event, callback); },
    MutationObserver: class {
      constructor(callback) { actions.set('mutation', callback); }
      observe() {}
      disconnect() {}
    },
  };
  const control = {
    isConnected: true, insideLesson: true, restricted: false,
    parentElement: { querySelector: () => status },
    dataset: { lessonAudio: kind, lessonText: text, lessonReading: reading },
    setAttribute: (name, value) => attributes.set(name, value),
    closest(selector) {
      if (selector === '[data-lesson-audio]') return this;
      if (selector === '[data-lesson-sound-zone]') return this.insideLesson ? zone : null;
      if (selector.startsWith('form')) return this.restricted ? zone : null;
      return null;
    },
  };
  root.ownerDocument = {
    defaultView: win, createElement: () => announcer,
    documentElement: { clientWidth: 320, clientHeight: 540 },
    getSelection: () => ({ isCollapsed: true }),
    addEventListener(event, callback) { actions.set(event, callback); },
  };
  const close = installLessonSound(root);
  return { actions, attributes, control, status, spoken, close, zone, doc: root.ownerDocument,
    click(trusted = true) { actions.get('click')({ target: control, isTrusted: trusted }); } };
}

test('Наведение, касание и фокус открывают чтение у края экрана без запуска звука', () => {
  const scene = teachingZone({ voice: { localService: true, lang: 'ja-JP' } });
  const panel = { nodeType: 1, hidden: true, offsetWidth: 180, offsetHeight: 90, style: {} };
  const token = {
    contains: node => node === trigger || node === panel,
    querySelector: selector => selector === '[data-lesson-reading-trigger]' ? trigger : panel,
  };
  const trigger = {
    nodeType: 1, isConnected: true,
    getBoundingClientRect: () => ({ left: 300, top: 480, bottom: 510 }),
    closest: selector => ({
      '[data-lesson-reading-trigger]': trigger, '[data-lesson-sound-zone]': scene.zone, '[data-lesson-token]': token,
    })[selector],
    setAttribute: (name, value) => scene.attributes.set(name, value),
  };
  try {
    scene.actions.get('pointerover')({ target: trigger, pointerType: 'mouse' });
    assert.equal(panel.hidden, false);
    assert.equal(scene.attributes.get('aria-expanded'), 'true');
    assert.deepEqual(panel.style, { left: '132px', top: '390px' });
    scene.actions.get('pointerout')({ target: trigger, relatedTarget: panel, pointerType: 'mouse' });
    assert.equal(panel.hidden, false);
    scene.actions.get('keydown')({ key: 'Escape' });
    assert.equal(panel.hidden, true);

    scene.actions.get('focusin')({ target: trigger });
    assert.equal(panel.hidden, false);
    scene.actions.get('hashchange')();
    assert.equal(panel.hidden, true);

    scene.actions.get('click')({ target: trigger, isTrusted: true, detail: 1 });
    assert.equal(panel.hidden, false);
    assert.deepEqual(scene.spoken, []);
  } finally { scene.close(); }
});

test('Воспроизведение требует прямого клика в учебной зоне и передаёт локальному голосу чтение', () => {
  const voice = { localService: true, lang: 'ja-JP' };
  const scene = teachingZone({ voice });
  try {
    scene.click(false);
    scene.control.insideLesson = false;
    scene.click();
    scene.control.insideLesson = true;
    scene.control.restricted = true;
    scene.click();
    assert.deepEqual(scene.spoken, []);

    scene.control.restricted = false;
    scene.click();
    assert.equal(scene.spoken[0].text, 'し');
    assert.equal(scene.spoken[0].voice, voice);
    assert.equal(scene.attributes.get('aria-label'), 'Остановить звук');
    scene.click();
    assert.equal(scene.spoken[1], 'cancel');
    assert.equal(scene.attributes.get('aria-label'), 'Прослушать слово');

    scene.click();
    scene.actions.get('hashchange')();
    assert.equal(scene.spoken[3], 'cancel');
    scene.click();
    scene.control.isConnected = false;
    scene.actions.get('mutation')();
    assert.equal(scene.spoken[5], 'cancel');
  } finally { scene.close(); }
});

test('Удалённый голос и слово без чтения не запускаются, предложение произносится целиком', () => {
  const local = { localService: true, lang: 'ja-JP' };
  for (const options of [{ voice: { localService: false, lang: 'ja-JP' } }, { voice: local, reading: '' }]) {
    const scene = teachingZone(options);
    try {
      scene.click();
      assert.equal(scene.status.dataset.lessonStatus, 'Звук недоступен.');
      assert.deepEqual(scene.spoken, []);
    } finally { scene.close(); }
  }

  const sentence = teachingZone({ voice: local, kind: 'sentence', text: '亖なら亖です。' });
  try {
    sentence.click();
    assert.equal(sentence.spoken[0].text, '亖なら亖です。');
    sentence.spoken[0].onerror();
    assert.equal(sentence.status.dataset.lessonStatus, 'Звук недоступен.');
  } finally { sentence.close(); }
});
