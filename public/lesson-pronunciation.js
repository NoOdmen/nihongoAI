// On the server only approved teaching fields are compiled into this module.
// Lookup is per full line. A character in another word never supplies a fallback reading.
const lines = new Map();
const files = new Map();
const phrases = new Set();
const glossary = new Map();
export const lessonWords = new Map();
export const lessonTopics = new Map();
const key = (text, reading) => JSON.stringify([text, reading]);

export function spokenLine(text) {
  return text.trim().replace(/^(?:[ABＣＡＢC]|客|店員|ユウ|ナナ|サキ|ノア)[：:]\s*/u, '')
    .replace(/（[ぁ-ゖー]+）/gu, '').replace(/\n+/gu, '、');
}

function bindLessonAudio(index) {
  for (const [text, words] of index.lines) lines.set(text, words);
  for (const [text, file, synthesis = text] of index.files) files.set(text, { file, synthesis });
  for (const [text, reading, file] of index.glossary) glossary.set(key(text, reading), file);
  for (const phrase of index.phrases) phrases.add(phrase);
  for (const [topic, info] of index.topics) lessonTopics.set(topic, info);
  for (const [topic, cards] of index.vocabulary) lessonWords.set(topic, cards);
}

export function lessonPhrase(text) {
  return phrases.has(text);
}

export function lessonLine(text) {
  return lines.get(text) ?? null;
}

export function lessonClip(text, reading, kind) {
  const spoken = kind === 'sentence' ? spokenLine(text) : reading;
  const recording = files.get(spoken);
  const file = (kind === 'sentence' ? null : glossary.get(key(text, reading))) ?? recording?.file;
  return file ? { url: '/audio/' + file, label: 'Озвучка VOICEVOX Nemo', synthesis: recording?.synthesis ?? spoken } : null;
}
