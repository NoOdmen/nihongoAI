import { lessonClip, lessonLine, lessonPhrase, lessonWords } from './lesson-pronunciation.js';

const labels = {
  word: 'Прослушать слово', kanji: 'Прослушать кандзи', sentence: 'Прослушать предложение',
};
const playMark = '[data-lesson-audio]';
const tokenMark = '[data-lesson-token]';
const triggerMark = '[data-lesson-reading-trigger]';
const zoneMark = '[data-lesson-sound-zone]';
const exclude = ['form', '[role="form"]', '[role="radiogroup"]', '[contenteditable]', '[hidden]', '[inert]',
  '[aria-hidden="true"]', 'details:not([open]) > :not(summary)', '[data-lesson-assessment]', '[data-lesson-sound-disabled]'].join(', ');
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ＡＢ]/u;
const japaneseReading = /^[\p{Script=Hiragana}\p{Script=Katakana}\u3099\u309aー・、。「」！？\s]+$/u;
const japanesePhrase = /^(?:[ABＡＢ][：:]\s*)?[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Decimal_Number}ＡＢ々〆ヶー：、。，．・！？!?「」『』（）()\s]+$/u;
const audioPath = /^\/audio\/[a-z0-9][a-z0-9-]*\.(?:mp3|wav)$/u;
const unavailable = 'Звук недоступен.';
let nextPopupId = 0;

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = text => String(text).replace(/[&<>"']/gu, character => entities[character]);
const decode = html => html.replace(/&(amp|lt|gt|quot|#39);/gu, entity =>
  Object.keys(entities).find(character => entities[character] === entity));

function speechText(value, limit = 240) {
  return typeof value === 'string' && value.length <= limit && japanese.test(value) && japanesePhrase.test(value);
}

export function lessonAudioButton(text, reading = '', kind = 'word') {
  if (!Object.hasOwn(labels, kind) || !speechText(text) ||
      typeof reading !== 'string' || reading.length > 240) return '';
  const label = labels[kind];
  return `<span class="lesson-sound-control" lang="ru"><button class="button outline lesson-sound-play" type="button" data-lesson-audio="${kind}" data-lesson-text="${escape(text)}" data-lesson-reading="${escape(kind === 'sentence' ? '' : reading)}"
    data-lesson-label="${label}" aria-label="${label}"></button><span class="lesson-sound-status" data-lesson-status="" aria-hidden="true"></span></span>`;
}

function rubyLayout(markup, base) {
  const ranges = [];
  let source = '';
  let offset = 0;
  for (const match of markup.matchAll(/<ruby(?: lang="ja")?>([^<>]*)<rt>([^<>]*)<\/rt><\/ruby>/gu)) {
    source += markup.slice(offset, match.index);
    const start = source.length;
    source += match[1];
    offset = match.index + match[0].length;
    ranges.push({ start, end: source.length, markup: match[0], text: decode(match[1]), reading: decode(match[2]) });
  }
  return source + markup.slice(offset) === base ? ranges : null;
}

function wordRanges(text, start) {
  const words = lessonLine(text);
  if (!Array.isArray(words) || !words.every(row => Array.isArray(row) &&
      typeof row[0] === 'string' && row[0] && typeof row[1] === 'string') ||
      words.map(row => row[0]).join('') !== text) return [];
  let offset = start;
  return words.flatMap(([surface, reading]) => {
    const end = offset + escape(surface).length;
    const word = { start: offset, end, text: surface, reading };
    offset = end;
    return speechText(surface, 100) && japaneseReading.test(reading) ? [word] : [];
  });
}

function formatWord(markup, { text, reading }) {
  return `<span class="lesson-sound-token" data-lesson-token><span class="lesson-sound-trigger" lang="ja" role="button" tabindex="0"
    aria-expanded="false" aria-description="${escape(reading)}" data-lesson-reading-trigger>${markup}</span><span class="lesson-sound-popup"
    lang="ru" role="group" aria-label="Чтение слова" hidden><span class="lesson-sound-reading" lang="ja"
    data-lesson-display-reading="${escape(reading)}" aria-label="${escape(reading)}"></span>${lessonAudioButton(text, reading)}</span></span>`;
}

function* japaneseFragments(text, splitSentences, sentence) {
  if (!sentence) {
    // Keep template markers in the lookup key. Parenthesised furigana and Russian prose
    // are already visible and do not belong to the Japanese expression.
    let consumed = 0;
    for (const match of text.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々〆ヶー〜～／…]+(?:、[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々〆ヶー〜～／…]+)*/gu)) {
      if (match.index < consumed || !japanese.test(match[0])) continue;
      // The final mark is part of an approved spoken question, including its intonation.
      // Keep surrounding prose unchanged when the catalogue only names a bare expression.
      // A sign or label can itself start the approved example in a mixed-language note.
      const opening = match.index - 1;
      if (opening >= consumed && (text[opening] === '「' || text[opening] === '『')) {
        const phrase = text.slice(opening, opening + 241)
          .match(/^[「『][\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々〆ヶー「」『』、]+[。！？]?/u)?.[0];
        if (phrase && lessonPhrase(phrase) && lessonLine(phrase)) {
          consumed = opening + phrase.length;
          yield { phrase, index: opening };
          continue;
        }
      }
      const mark = text[match.index + match[0].length];
      if (mark === '「' || mark === '『') {
        // A quotation belongs to the surrounding sentence only when the entire
        // example has an approved recording and its own word boundaries.
        const phrase = text.slice(match.index, match.index + 240).match(/^[^。！？\r\n]+[。！？]/u)?.[0];
        if (phrase && lessonPhrase(phrase) && lessonLine(phrase)) {
          consumed = match.index + phrase.length;
          yield { phrase, index: match.index };
          continue;
        }
      }
      if (/[。！？]/u.test(mark) && lessonPhrase(match[0] + mark)) {
        yield { phrase: match[0] + mark, index: match.index };
        continue;
      }
      const parts = match[0].split(lessonLine(match[0]) ? '／' : /[、／]/u);
      if (parts.length > 1 && (parts.every(lessonPhrase) || !lessonLine(match[0]))) {
        let start = match.index;
        for (const phrase of parts) {
          yield { phrase, index: start, parent: lessonLine(match[0]) ? match[0] : null, parentStart: match.index };
          start += phrase.length + 1;
        }
      } else yield { phrase: match[0], index: match.index };
    }
    return;
  }
  const lines = splitSentences ? text.matchAll(/[^。！？\r\n]+(?:[。！？]+[」』）)]*)?|[。！？]+/gu) : [{ 0: text, index: 0 }];
  for (const line of lines) {
    for (const match of line[0].matchAll(/(?:[ABＡＢ][：:][ \t\u3000]*)?[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Decimal_Number}ＡＢ々〆ヶー：、。，．・！？!?「」『』（）()\s]+/gu)) {
      const phrase = match[0].trim();
      if (!japanese.test(phrase)) continue;
      yield { phrase, index: line.index + match.index + match[0].indexOf(phrase) };
    }
  }
}

export function lessonText(text, { html, sentence = true, reading } = {}) {
  const base = escape(text);
  const markup = html ?? base;
  if (typeof text !== 'string' || !japanese.test(text)) return markup;
  const ruby = rubyLayout(markup, base);
  if (!ruby) return markup;
  const partialRuby = (start, end) => ruby.some(item =>
    item.start < start && start < item.end || item.start < end && end < item.end);
  function slice(start, end) {
    let output = '';
    let offset = start;
    for (const item of ruby) {
      if (item.start < start || item.end > end) continue;
      output += base.slice(offset, item.start) + item.markup;
      offset = item.end;
    }
    return output + base.slice(offset, end);
  }

  const allWords = reading && japaneseReading.test(reading) && speechText(text, 100)
    ? [{ start: 0, end: base.length, text, reading }] : wordRanges(text, 0);
  let result = '';
  let cursor = 0;
  for (const { phrase, index, parent, parentStart } of japaneseFragments(text, !ruby.length, sentence)) {
    const start = escape(text.slice(0, index)).length;
    const end = start + escape(phrase).length;
    if (partialRuby(start, end)) continue;
    const ranges = parent ? wordRanges(parent, escape(text.slice(0, parentStart)).length) : allWords;
    const exact = ranges.filter(word => word.start >= start && word.end <= end);
    const words = (exact.length || phrase === text ? exact : wordRanges(phrase, start))
      .filter(word => !partialRuby(word.start, word.end));
    const remainingRuby = ruby.filter(item => item.start >= start && item.end <= end && speechText(item.text, 100) &&
      japaneseReading.test(item.reading) && !words.some(word => word.start < item.end && item.start < word.end));

    result += slice(cursor, start);
    cursor = start;
    for (const word of [...words, ...remainingRuby].sort((a, b) => a.start - b.start)) {
      result += slice(cursor, word.start) + formatWord(slice(word.start, word.end), word);
      cursor = word.end;
    }
    result += slice(cursor, end);
    if (sentence || (!reading && lessonPhrase(phrase))) result += lessonAudioButton(phrase, '', 'sentence');
    cursor = end;
  }
  return result + slice(cursor, base.length);
}

export function lessonVocabulary(topicId, escape, origin) {
  const cards = lessonWords.get(topicId);
  if (!cards?.length) return '';
  const term = (text, reading, kind) => `<span lang="ja">${lessonText(text, { reading, sentence: false })}</span>
    ${lessonAudioButton(text, reading, kind)} <span lang="ja">${escape(reading)}</span>`;
  const destination = origin ? '?origin=' + encodeURIComponent(origin) : '';
  return `<div class="actions"><a class="button primary" href="#/lesson-preparation/${escape(topicId + destination)}">Изучить слова и кандзи</a></div>
    <details class="wishes-vocabulary" data-lesson-sound-zone>
    <summary>Слова и кандзи · ${cards.length} примеров</summary>
    <p>Наведите указатель на слово или коснитесь его, чтобы увидеть чтение. Кандзи звучат так, как в этом слове.</p>
    ${cards.map(card => `<article class="lesson-route-card">
      <h3>${term(card.term, card.reading, 'word')} — ${escape(card.meaning)}</h3>
      ${card.kanji.map(sign => `<p>${term(sign.character, sign.reading, 'kanji')} — ${escape(sign.meaning)}</p>`).join('')}
      <p class="utterance-ja" lang="ja">${lessonText(card.example)}</p>
      <p>${escape(card.translation)}</p>
    </article>`).join('')}
  </details>`;
}

export function installLessonSound(root) {
  const doc = root.ownerDocument ?? root;
  const win = doc.defaultView;
  const controller = new AbortController();
  const events = { signal: controller.signal };
  let active;
  let openToken;
  let hideTimer;
  let suppressFocus;
  const announcer = doc.createElement('span');
  announcer.className = 'sr-only';
  announcer.setAttribute('role', 'status');
  announcer.setAttribute('lang', 'ru');
  (root === doc ? doc.body : root).append(announcer);

  function eligible(node) {
    if (!node?.isConnected || node.disabled || node.closest(exclude)) return false;
    const zone = node.closest(zoneMark);
    return Boolean(zone && root.contains(zone));
  }

  function showStatus(control, text) {
    const status = control.parentElement?.querySelector('[data-lesson-status]');
    if (status) status.dataset.lessonStatus = text;
    announcer.textContent = text;
    if (openToken?.token.contains(control)) positionPopup();
  }

  function stop(message) {
    if (!active) return;
    const { control, cancel } = active;
    active = undefined;
    cancel?.();
    const label = Object.hasOwn(labels, control.dataset.lessonAudio) ? labels[control.dataset.lessonAudio] : '';
    control.dataset.lessonLabel = label;
    control.setAttribute('aria-label', label);
    if (message !== undefined) showStatus(control, message);
  }

  function play(control) {
    if (active?.control === control) {
      stop('Воспроизведение остановлено.');
      return;
    }
    stop('');
    const { lessonAudio: kind, lessonText: text, lessonReading: reading } = control.dataset;
    if (!Object.hasOwn(labels, kind) || !speechText(text) || !win) return;
    const state = { control };
    active = state;
    const finish = message => {
      if (active === state) stop(message);
    };
    control.dataset.lessonLabel = 'Остановить звук';
    control.setAttribute('aria-label', 'Остановить звук');
    const clip = lessonClip(text, kind === 'sentence' ? '' : reading, kind);
    function fallback() {
      if (active !== state || state.fallback || !eligible(control)) return;
      state.fallback = true;
      try {
        state.cancel?.();
        state.cancel = undefined;
        localVoice();
      } catch {
        finish(unavailable);
      }
    }
    try {
      if (audioPath.test(clip?.url ?? '') && typeof win.Audio === 'function') {
        const media = new win.Audio();
        const playback = new AbortController();
        state.cancel = () => {
          playback.abort();
          media.pause();
          media.removeAttribute('src');
          media.load();
        };
        media.addEventListener('ended', () => finish(clip.label || 'Запись прослушана.'), { signal: playback.signal });
        media.addEventListener('error', fallback, { signal: playback.signal });
        media.src = clip.url;
        showStatus(control, clip.label || 'Воспроизводится запись.');
        Promise.resolve(media.play()).catch(fallback);
        return;
      }
      fallback();
    } catch {
      fallback();
    }
    function localVoice() {
      const speech = win.speechSynthesis;
      const voice = speech?.getVoices().find(item => item.localService === true && /^ja(?:-|$)/iu.test(item.lang));
      const value = kind === 'sentence' ? clip?.synthesis ?? text :
        reading === 'は' || reading === 'はは' ? 'ハ'.repeat(reading.length) : reading;
      if (!voice || !speechText(value) || kind !== 'sentence' && !japaneseReading.test(value) ||
          typeof win.SpeechSynthesisUtterance !== 'function') {
        finish(unavailable);
        return;
      }
      const utterance = new win.SpeechSynthesisUtterance(value);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onend = () => finish('Озвучка завершена.');
      utterance.onerror = () => finish(unavailable);
      state.cancel = () => {
        utterance.onend = utterance.onerror = null;
        speech.cancel();
      };
      showStatus(control, 'Локальный японский голос.');
      speech.speak(utterance);
    }
  }

  function closePopup(restoreFocus = false) {
    clearTimeout(hideTimer);
    if (!openToken) return;
    const { token, trigger, panel } = openToken;
    openToken = undefined;
    if (token.contains(active?.control ?? null)) stop('');
    trigger.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    if (restoreFocus && eligible(trigger)) {
      suppressFocus = trigger;
      trigger.focus({ preventScroll: true });
      suppressFocus = undefined;
    }
  }

  function positionPopup() {
    if (!openToken || !win) return;
    const { trigger, panel } = openToken;
    const anchor = trigger.getBoundingClientRect();
    const viewport = doc.documentElement;
    if (anchor.bottom < 0 || anchor.top > viewport.clientHeight) {
      closePopup();
      return;
    }
    const margin = 8;
    const left = Math.max(margin, Math.min(anchor.left, viewport.clientWidth - panel.offsetWidth - margin));
    const below = viewport.clientHeight - anchor.bottom;
    const top = below >= panel.offsetHeight || below >= anchor.top ? anchor.bottom : anchor.top - panel.offsetHeight;
    panel.style.left = `${Math.round(left)}px`;
    const maxTop = viewport.clientHeight - panel.offsetHeight - margin;
    panel.style.top = `${Math.round(Math.max(margin, Math.min(top, maxTop)))}px`;
  }

  function openPopup(trigger, focus = false) {
    if (!eligible(trigger)) return;
    const token = trigger.closest(tokenMark);
    const panel = token?.querySelector('.lesson-sound-popup');
    if (!panel) return;
    clearTimeout(hideTimer);
    if (openToken?.token !== token) {
      closePopup();
      openToken = { token, trigger, panel };
      panel.id ||= `lesson-sound-popup-${++nextPopupId}`;
      trigger.setAttribute('aria-controls', panel.id);
      trigger.setAttribute('aria-expanded', 'true');
      panel.hidden = false;
      positionPopup();
    }
    if (focus) panel.querySelector(playMark)?.focus();
  }

  function cameFrom(token, element) {
    return Boolean(element?.nodeType && token.contains(element));
  }

  root.addEventListener('pointerover', event => {
    if (event.pointerType !== 'mouse') return;
    const token = event.target.closest?.(tokenMark);
    if (!token) return;
    if (openToken?.token === token) clearTimeout(hideTimer);
    else if (!cameFrom(token, event.relatedTarget) && doc.getSelection()?.isCollapsed !== false) {
      openPopup(token.querySelector(triggerMark));
    }
  }, events);
  root.addEventListener('pointerout', event => {
    if (event.pointerType !== 'mouse' || !openToken) return;
    const { token } = openToken;
    if (!cameFrom(token, event.target) || cameFrom(token, event.relatedTarget)) return;
    hideTimer = setTimeout(() => {
      if (openToken?.token === token && !token.contains(doc.activeElement)) closePopup();
    }, 240);
  }, events);
  doc.addEventListener('focusin', event => {
    const trigger = event.target.closest?.(triggerMark);
    if (trigger && trigger !== suppressFocus && eligible(trigger)) openPopup(trigger);
    else if (openToken && !openToken.token.contains(event.target)) closePopup();
  }, events);
  doc.addEventListener('click', event => {
    const target = event.target;
    const control = target.closest?.(playMark);
    if (event.isTrusted && !event.defaultPrevented && eligible(control) &&
        (!control.closest(tokenMark) || control.closest(tokenMark) === openToken?.token)) {
      play(control);
      return;
    }
    const trigger = target.closest?.(triggerMark);
    if (eligible(trigger) && doc.getSelection()?.isCollapsed !== false) openPopup(trigger, event.detail === 0);
    else if (openToken && !openToken.token.contains(target)) closePopup();
  }, events);
  doc.addEventListener('keydown', event => {
    if (event.key === 'Escape' && openToken) {
      const focused = openToken.token.contains(doc.activeElement);
      if (focused) event.preventDefault();
      closePopup(focused);
      return;
    }
    const trigger = event.target.closest?.(triggerMark);
    if (eligible(trigger) && ['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      openPopup(trigger, true);
    }
  }, events);

  const reset = () => {
    closePopup();
    stop('');
  };
  const observer = win?.MutationObserver && new win.MutationObserver(() => {
    if (openToken && !eligible(openToken.trigger)) closePopup();
    if (active && !eligible(active.control)) stop('');
    if (announcer.parentNode !== (root === doc ? doc.body : root)) (root === doc ? doc.body : root).append(announcer);
  });
  const scene = root === doc ? doc.documentElement : root;
  observer?.observe(scene, { childList: true, subtree: true, attributes: true,
    attributeFilter: ['open', 'hidden', 'inert', 'aria-hidden', 'disabled', 'contenteditable', 'data-lesson-sound-zone',
      'data-lesson-assessment', 'data-lesson-sound-disabled'] });
  doc.addEventListener('selectionchange', () => {
    if (openToken && doc.getSelection()?.isCollapsed === false) closePopup();
  }, events);
  for (const event of ['hashchange', 'popstate', 'pagehide']) win?.addEventListener(event, reset, events);
  win?.addEventListener('scroll', positionPopup, { ...events, capture: true });
  win?.addEventListener('resize', positionPopup, events);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) reset(); }, events);
  return () => {
    controller.abort();
    observer?.disconnect();
    reset();
    announcer.remove();
  };
}
