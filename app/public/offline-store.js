import { japaneseRangeFor, readingGuideFor } from './library-reading-guide.js';

const databaseName = 'nihongoai-offline';
const latestProfile = 'latestProfile';
const latestLibraryProfile = 'latestLibraryProfile';
const lastSequence = 'lastSequence';
const documentDigest = /^[a-f0-9]{64}$/u;
const offlineDocumentVersion = /^(?<original>[0-9a-f]{64})(?:\.(?<adaptation>[0-9a-f]{64}))?(?:\.(?<readings>r[0-9a-f]{64}))?(?:\.(?<grammar>g[0-9a-f]{64}))?(?:\.(?<translation>t[0-9a-f]{64}))?$/u;
const furiganaModes = new Set(['always', 'unfamiliar', 'on-demand']);
const documentSourceId = /^source-[a-f0-9]{64}$/u;
const personalLessonId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const personalExerciseId = /^exercise-[a-f0-9]{64}$/u;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 3);
    let blocked = false;
    request.onupgradeneeded = ({ oldVersion }) => {
      const database = request.result;
      if (oldVersion < 1) {
        database.createObjectStore('metadata');
        database.createObjectStore('packs', { keyPath: 'profileId' });
        const outbox = database.createObjectStore('outbox', { keyPath: ['profileId', 'cardId'] });
        outbox.createIndex('bySequence', ['profileId', 'sequence'], { unique: true });
        outbox.createIndex('byRequest', ['profileId', 'requestId'], { unique: true });
        const receipts = database.createObjectStore('receipts', { keyPath: ['profileId', 'requestId'] });
        receipts.createIndex('byVersion', ['profileId', 'cardId', 'revision', 'contentVersion']);
      }
      if (oldVersion < 2) {
        const documents = database.createObjectStore('documents', { keyPath: ['profileId', 'sourceId'] });
        // A key cursor can list metadata without deserializing fragment text.
        documents.createIndex('byProfileSavedAt', [
          'profileId', 'document.savedAt', 'sourceId', 'document.source.displayName',
          'document.source.format', 'document.source.sha256', 'document.source.reviewedAt', 'document.version',
        ]);
      }
      if (oldVersion < 3) database.createObjectStore('personalLessons', { keyPath: ['profileId', 'id'] });
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Хранилище офлайн-повторений открыто в другой вкладке.'));
    };
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      database.onversionchange = () => database.close();
      resolve(database);
    };
  });
}

async function transact(names, mode, action) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const options = mode === 'readwrite' ? { durability: 'strict' } : undefined;
      const transaction = database.transaction(names, mode, options);
      let result;
      let failure;

      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure ?? transaction.error ??
        new Error('Транзакция хранилища офлайн-повторений прервана.'));

      function run(callback) {
        try {
          callback();
        } catch (error) {
          failure = error;
          try {
            transaction.abort();
          } catch (abortError) {
            if (abortError.name !== 'InvalidStateError') reject(error);
          }
        }
      }

      // Schedule dependent requests inside IndexedDB callbacks so the
      // transaction stays active in browsers that commit idle transactions.
      const receive = (request, callback) => {
        request.onsuccess = () => run(() => callback(request.result));
      };
      const store = name => transaction.objectStore(name);
      const reply = value => { result = value; };
      run(() => action({ store, receive, reply }));
    });
  } finally {
    database.close();
  }
}

const cardKey = event => [event.profileId, event.cardId];
const requestKey = event => [event.profileId, event.requestId];
const versionKey = event => [...cardKey(event), event.revision, event.contentVersion];

function isSameVersion(card, event) {
  return card.id === event.cardId && card.revision === event.revision &&
    card.contentVersion === event.contentVersion;
}

function isSameEvent(saved, event) {
  return saved && saved.requestId === event.requestId && saved.batchId === event.batchId &&
    saved.revision === event.revision && saved.contentVersion === event.contentVersion &&
    saved.rating === event.rating && saved.reviewedAt === event.reviewedAt;
}

function evictVersion(pack, event) {
  if (!pack) return pack;
  const cards = pack.cards.filter(card => !isSameVersion(card, event));
  return cards.length === pack.cards.length ? pack : { ...pack, cards };
}

export async function saveOfflinePack(pack, isCurrent = () => true) {
  return transact(['metadata', 'packs', 'receipts'], 'readwrite', ({ store, receive, reply }) => {
    const packs = store('packs');
    receive(packs.get(pack.profileId), previous => {
      if (!isCurrent()) return reply(null);
      if (previous?.batchId === pack.batchId || previous?.preparedAt > pack.preparedAt) {
        store('metadata').put(pack.profileId, latestProfile);
        reply(previous);
        return;
      }

      const write = cards => {
        if (!isCurrent()) return reply(null);
        const saved = { ...pack, cards };
        store('metadata').put(pack.profileId, latestProfile);
        packs.put(saved);
        reply(saved);
      };
      if (pack.cards.length === 0) {
        write([]);
        return;
      }

      // A receipt can commit while a different tab is fetching a new pack.
      // Keep accepted versions out of a late response from that preparation.
      const receipts = store('receipts').index('byVersion');
      const unseen = Array(pack.cards.length);
      let remaining = pack.cards.length;
      pack.cards.forEach((card, index) => {
        const key = [pack.profileId, card.id, card.revision, card.contentVersion];
        receive(receipts.getKey(key), confirmed => {
          if (confirmed === undefined) unseen[index] = card;
          if (--remaining === 0) write(unseen.filter(Boolean));
        });
      });
    });
  });
}

export async function loadOfflinePack(profileId = undefined) {
  return transact(['metadata', 'packs'], 'readonly', ({ store, receive, reply }) => {
    const load = id => {
      if (id === undefined) reply(null);
      else receive(store('packs').get(id), pack => reply(pack ?? null));
    };
    if (profileId === undefined) receive(store('metadata').get(latestProfile), load);
    else load(profileId);
  });
}

export async function listOfflineEvents(profileId) {
  const range = IDBKeyRange.bound([profileId, 1], [profileId, Number.MAX_SAFE_INTEGER]);
  return transact(['outbox'], 'readonly', ({ store, receive, reply }) => {
    receive(store('outbox').index('bySequence').getAll(range), reply);
  });
}

export async function queueOfflineReview(event) {
  const { requestId, batchId, profileId, cardId, revision, contentVersion, rating, reviewedAt } = event;
  const item = { requestId, batchId, profileId, cardId, revision, contentVersion, rating, reviewedAt };
  return transact(['metadata', 'packs', 'outbox', 'receipts'], 'readwrite', ({ store, receive, reply }) => {
    const outbox = store('outbox');
    const metadata = store('metadata');
    reply(false);
    receive(store('packs').get(profileId), pack => {
      if (!pack || pack.batchId !== batchId || !pack.cards.some(card => isSameVersion(card, item))) return;
      receive(outbox.getKey(cardKey(item)), existing => {
        if (existing !== undefined) return;
        receive(outbox.index('byRequest').getKey(requestKey(item)), queued => {
          if (queued !== undefined) return;
          receive(store('receipts').getKey(requestKey(item)), accepted => {
            if (accepted !== undefined) return;
            receive(metadata.get(lastSequence), last => {
              const sequence = (last ?? 0) + 1;
              if (!Number.isSafeInteger(sequence)) throw new Error('Исчерпана нумерация офлайн-оценок.');
              outbox.add({ ...item, status: 'pending', sequence });
              metadata.put(sequence, lastSequence);
              reply(true);
            });
          });
        });
      });
    });
  });
}

function removeEvent(event, acceptedReceipt) {
  const names = ['packs', 'outbox'];
  if (acceptedReceipt !== undefined) names.push('receipts');
  return transact(names, 'readwrite', ({ store, receive, reply }) => {
    const outbox = store('outbox');
    const packs = store('packs');
    receive(outbox.get(cardKey(event)), saved => {
      const accepted = acceptedReceipt !== undefined;
      if (!isSameEvent(saved, event) || (!accepted && saved.status !== 'conflict')) {
        reply(false);
        return;
      }
      if (accepted) {
        const { profileId, requestId, cardId, batchId, revision, contentVersion } = saved;
        store('receipts').add({ profileId, requestId, cardId, batchId, revision, contentVersion,
          receipt: acceptedReceipt });
      }
      outbox.delete(cardKey(saved));
      receive(packs.get(saved.profileId), pack => {
        const remaining = evictVersion(pack, saved);
        if (remaining !== pack) packs.put(remaining);
        reply(true);
      });
    });
  });
}

export async function finishOfflineReview(event, receipt) {
  if (!receipt || typeof receipt !== 'object') throw new TypeError('Требуется подтверждение офлайн-оценки.');
  return removeEvent(event, receipt);
}

export async function markOfflineConflict(event, reason) {
  return transact(['outbox'], 'readwrite', ({ store, receive, reply }) => {
    const outbox = store('outbox');
    receive(outbox.get(cardKey(event)), saved => {
      if (!isSameEvent(saved, event) || (saved.status !== 'pending' &&
          !(saved.status === 'conflict' && saved.reason === 'Офлайн-ответ относится к другому профилю.'))) {
        reply(false);
        return;
      }
      outbox.put({ ...saved, status: 'conflict', reason });
      reply(true);
    });
  });
}

export async function discardOfflineConflict(event) {
  return removeEvent(event);
}

const isNonemptyString = value => typeof value === 'string' && value.length > 0;
const isDocumentDigest = value => isNonemptyString(value) && value.length === 64 && documentDigest.test(value);
const isDocumentSourceId = value => isNonemptyString(value) && value.length === 71 && documentSourceId.test(value);

function documentVersionParts(version) {
  const match = typeof version === 'string' && offlineDocumentVersion.exec(version);
  return match && match[0] === version ? match.groups : null;
}

export async function rememberOfflineLibraryProfile(profileId) {
  if (profileId !== null && !isNonemptyString(profileId)) throw new TypeError('Требуется идентификатор профиля.');
  return transact(['metadata'], 'readwrite', ({ store }) => {
    const metadata = store('metadata');
    if (profileId === null) metadata.delete(latestLibraryProfile);
    else metadata.put(profileId, latestLibraryProfile);
  });
}

export async function loadOfflineLibraryProfile() {
  return transact(['metadata'], 'readonly', ({ store, receive, reply }) => {
    receive(store('metadata').get(latestLibraryProfile), profileId => reply(profileId ?? null));
  });
}

export async function saveOfflineReadingPreferences(profileId, preference, isCurrent = () => true) {
  const { mode, knownWords, attemptContext, stateRevision } = preference ?? {};
  if (!isNonemptyString(profileId) || !furiganaModes.has(mode) || !Array.isArray(knownWords) ||
      !knownWords.every(word => isNonemptyString(word?.text) && isNonemptyString(word.reading))) return;
  const key = 'library-reading:' + profileId;
  return transact(['metadata'], 'readwrite', ({ store, receive }) => {
    const metadata = store('metadata');
    receive(metadata.get(latestLibraryProfile), active => {
      if (active !== profileId) return;
      receive(metadata.get(key), previous => {
        if (!isCurrent() || (previous?.attemptContext === attemptContext && previous?.stateRevision > stateRevision)) return;
        metadata.put({ mode, knownWords: knownWords.map(({ text, reading }) => ({ text, reading })),
          ...(attemptContext && Number.isSafeInteger(stateRevision) ? { attemptContext, stateRevision } : {}) }, key);
      });
    });
  });
}

export async function loadOfflineReadingPreferences(profileId) {
  if (!isNonemptyString(profileId)) return null;
  return transact(['metadata'], 'readonly', ({ store, receive, reply }) => {
    const metadata = store('metadata');
    receive(metadata.get(latestLibraryProfile), active => {
      if (active !== profileId) reply(null);
      else receive(metadata.get('library-reading:' + profileId), preference => reply(preference ?? null));
    });
  });
}

function offlineReadingOverlay(text, overlay) {
  if (overlay === undefined) return {};
  const { revision, sha256, spans } = overlay ?? {};
  if (!Number.isSafeInteger(revision) || revision < 1 || !isDocumentDigest(sha256) || !Array.isArray(spans) || !spans.length) {
    throw new TypeError('Некорректная фуригана в сохранённом документе.');
  }
  let previousEnd = 0;
  const kept = Array.from(spans, span => {
    const { start, end, reading } = span ?? {};
    const word = text.slice(start, end);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < previousEnd || end <= start ||
        end > text.length || !word.isWellFormed() || /\s/u.test(word) || !/\p{Unified_Ideograph}/u.test(word) ||
        !isNonemptyString(reading) || !/^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(reading)) {
      throw new TypeError('Некорректный диапазон фуриганы в сохранённом документе.');
    }
    previousEnd = end;
    return { start, end, reading };
  });
  return { readings: { revision, sha256, spans: kept } };
}

function offlineGrammarOverlay(text, notes) {
  if (notes === undefined) return {};
  const isText = value => isNonemptyString(value) && value.isWellFormed() && Boolean(value.trim());
  if (!Array.isArray(notes) || !notes.length) throw new TypeError('Некорректные пояснения к офлайн-фрагменту.');
  return { grammar: notes.map(note => {
    const { id, title, explanation, example, topic, readingGuide, selectionRange } = note ?? {};
    if (![id, title, explanation, example?.ja, example?.ru, topic?.id, topic?.title].every(isText) ||
        !/^N[1-5]$/u.test(topic.level)) throw new TypeError('Некорректное пояснение к офлайн-фрагменту.');
    const editorial = readingGuideFor(readingGuide, text);
    if (readingGuide !== undefined && !editorial) throw new TypeError('Некорректный ориентир в офлайн-фрагменте.');
    const selection = japaneseRangeFor(selectionRange, text);
    if (selectionRange !== undefined && !selection) throw new TypeError('Некорректное выделение в офлайн-фрагменте.');
    return { id, title, explanation, example: { ja: example.ja, ru: example.ru },
      topic: { id: topic.id, title: topic.title, level: topic.level }, ...(editorial ? { readingGuide: editorial } : {}),
      ...(selection ? { selectionRange: selection } : {}) };
  }) };
}

function offlineTextEdition(edition) {
  const { revision, sha256, author, text } = edition ?? {};
  if (!Number.isSafeInteger(revision) || revision < 1 || !isDocumentDigest(sha256) ||
      ![author, text].every(value => isNonemptyString(value) && value.isWellFormed() && value.trim())) return null;
  return { revision, sha256, author, text };
}

export async function saveOfflineDocument(document) {
  const { formatVersion, profileId, savedAt, source, version, fragments } = document ?? {};
  const parts = documentVersionParts(version);
  if (formatVersion !== 1 || ![profileId, savedAt, source?.displayName, source?.format, source?.reviewedAt]
    .every(isNonemptyString) || !isDocumentSourceId(source.id) || !isDocumentDigest(source.sha256) ||
    !parts || !Array.isArray(fragments)) {
    throw new TypeError('Некорректный офлайн-документ.');
  }
  const { id, displayName, format, sha256, reviewedAt } = source;
  const kept = fragments.map(fragment => {
    const { text, position, sha256, adaptation, readings, grammar, translation } = fragment ?? {};
    if (!isNonemptyString(text) || !isNonemptyString(position?.kind) || !isDocumentDigest(sha256)) {
      throw new TypeError('Некорректный фрагмент офлайн-документа.');
    }
    const original = { text, position, sha256, ...(parts.readings ? offlineReadingOverlay(text, readings) : {}),
      ...(parts.grammar ? offlineGrammarOverlay(text, grammar) : {}) };
    if (parts.translation && translation !== undefined) {
      const checked = offlineTextEdition(translation);
      if (!checked || !/\p{Script=Cyrillic}/u.test(checked.text)) throw new TypeError('Некорректный перевод офлайн-фрагмента.');
      original.translation = checked;
    }
    if (!parts.adaptation || adaptation === undefined) return original;
    const checked = offlineTextEdition(adaptation);
    if (!checked) throw new TypeError('Некорректная адаптация офлайн-фрагмента.');
    return { ...original, adaptation: { ...checked,
      ...(parts.readings ? offlineReadingOverlay(checked.text, adaptation.readings) : {}) } };
  });
  const snapshot = {
    formatVersion, profileId, savedAt, source: { id, displayName, format, sha256, reviewedAt }, version, fragments: kept,
  };
  return transact(['documents'], 'readwrite', ({ store, receive }) => {
    const documents = store('documents');
    receive(documents.get([profileId, id]), previous => {
      if (previous?.document.savedAt > savedAt) return;
      documents.put({ profileId, sourceId: id, document: snapshot });
    });
  });
}

export async function listOfflineDocuments(profileId) {
  if (!isNonemptyString(profileId)) return [];
  // Array keys sort after string keys, so this covers every savedAt for this profile.
  const range = IDBKeyRange.bound([profileId], [profileId, []], false, true);
  return transact(['documents'], 'readonly', ({ store, receive, reply }) => {
    const documents = [];
    receive(store('documents').index('byProfileSavedAt').openKeyCursor(range, 'prev'), cursor => {
      if (!cursor) {
        reply(documents);
        return;
      }
      const [, savedAt, id, displayName, format, sha256, reviewedAt, version] = cursor.key;
      documents.push({ formatVersion: 1, profileId, savedAt, source: { id, displayName, format, sha256, reviewedAt },
        version });
      cursor.continue();
    });
  });
}

export async function loadOfflineDocument(profileId, sourceId) {
  if (!isNonemptyString(profileId) || !isDocumentSourceId(sourceId)) return null;
  return transact(['documents'], 'readonly', ({ store, receive, reply }) => {
    receive(store('documents').get([profileId, sourceId]), saved => reply(saved?.document ?? null));
  });
}

export async function removeOfflineDocument(profileId, sourceId, expectedVersion = undefined) {
  if (!isNonemptyString(profileId) || !isDocumentSourceId(sourceId)) return false;
  return transact(['documents'], 'readwrite', ({ store, receive, reply }) => {
    const documents = store('documents');
    const key = [profileId, sourceId];
    receive(documents.get(key), saved => {
      if (!saved || (expectedVersion !== undefined && saved.document.version !== expectedVersion)) {
        reply(false);
        return;
      }
      documents.delete(key);
      reply(true);
    });
  });
}

export async function stripOfflineDocumentExtras(profileId, sourceId, expectedVersion, retainedVersion) {
  const expected = documentVersionParts(expectedVersion);
  const retained = documentVersionParts(retainedVersion);
  const extras = ['adaptation', 'readings', 'grammar', 'translation'];
  if (!isNonemptyString(profileId) || !isDocumentSourceId(sourceId) || !expected || !retained ||
      expectedVersion === retainedVersion || expected.original !== retained.original ||
      extras.some(field => retained[field] && retained[field] !== expected[field])) return false;
  const removed = Object.fromEntries(extras.map(field => [field, Boolean(expected[field] && !retained[field])]));
  return transact(['documents'], 'readwrite', ({ store, receive, reply }) => {
    const documents = store('documents');
    receive(documents.get([profileId, sourceId]), saved => {
      if (saved?.document.version !== expectedVersion) {
        reply(false);
        return;
      }
      const { document } = saved;
      const fragments = document.fragments.map(({ adaptation, readings, grammar, translation, ...base }) => {
        const fragment = { ...base, ...(retained.readings && readings ? { readings } : {}),
          ...(retained.grammar && grammar ? { grammar } : {}),
          ...(retained.translation && translation ? { translation } : {}) };
        if (!retained.adaptation || !adaptation) return fragment;
        const { readings: adaptationReadings, ...retainedAdaptation } = adaptation;
        return { ...fragment, adaptation: { ...retainedAdaptation,
          ...(retained.readings && adaptationReadings ? { readings: adaptationReadings } : {}) } };
      });
      documents.put({ ...saved, document: { ...document, version: retainedVersion, fragments } });
      reply(removed);
    });
  });
}

const isPersonalLessonId = value => typeof value === 'string' && value.length === 36 && personalLessonId.test(value);
const isSavedDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const atLeast = (value, minimum) => Number.isSafeInteger(value) && value >= minimum;

function offlineLessonPosition(position) {
  const { kind, startLine, endLine, startMs, endMs, index, page, fragment } = position ?? {};
  if (kind === 'lines' && atLeast(startLine, 1) && atLeast(endLine, startLine)) return { kind, startLine, endLine };
  if (kind === 'time' && atLeast(startMs, 0) && atLeast(endMs, startMs + 1)) return { kind, startMs, endMs };
  if (kind === 'docx-paragraph' && atLeast(index, 1)) return { kind, index };
  if (kind === 'page' && atLeast(page, 1) && fragment === 'page-text') return { kind, page, fragment };
  return null;
}

function offlineLessonReference(reference) {
  const { kind, sourceId, sourceSha256, reviewRevision, fragmentSha256,
    adaptationRevision, adaptationSha256, exerciseId, exerciseVersion } = reference ?? {};
  const position = offlineLessonPosition(reference?.position);
  if (!isDocumentSourceId(sourceId) || !isDocumentDigest(sourceSha256) || !isDocumentDigest(fragmentSha256) ||
      !atLeast(reviewRevision, 1) || !position) return null;
  const anchor = { kind, sourceId, sourceSha256, reviewRevision, position, fragmentSha256 };
  if (kind === 'original') return anchor;
  if (kind === 'adaptation' && atLeast(adaptationRevision, 1) && isDocumentDigest(adaptationSha256)) {
    return { ...anchor, adaptationRevision, adaptationSha256 };
  }
  if (kind === 'exercise' && typeof exerciseId === 'string' && exerciseId.length === 73 && personalExerciseId.test(exerciseId) &&
      isDocumentDigest(exerciseVersion)) return { ...anchor, exerciseId, exerciseVersion };
  return null;
}

function offlineLessonSnapshot(snapshot) {
  const { formatVersion, kind, savedAt, lesson } = snapshot ?? {};
  const { id, revision, title, text, folder, tags, archived, changedAt, references } = lesson ?? {};
  const validText = (value, limit) => typeof value === 'string' && value.length <= limit && value.isWellFormed();
  if (formatVersion !== 1 || kind !== 'personal-lesson' || !isSavedDate(savedAt) || !isPersonalLessonId(id) ||
      !atLeast(revision, 1) || !validText(title, 160) || !title.trim() || !validText(text, 8000) ||
      !validText(folder, 80) || !Array.isArray(tags) || tags.length > 12 || !Array.from(tags).every(tag => validText(tag, 40)) ||
      typeof archived !== 'boolean' || !isSavedDate(changedAt) || !Array.isArray(references) || references.length > 20) {
    throw new TypeError('Некорректная офлайн-копия личного урока.');
  }
  const anchors = Array.from(references, offlineLessonReference);
  if (anchors.includes(null)) throw new TypeError('Некорректная ссылка в личном уроке.');
  return { formatVersion, kind, savedAt, lesson: { id, revision, title, text, folder, tags, archived, changedAt, references: anchors } };
}

function personalLessonTransaction(profileId, mode, fallback, action) {
  return transact(['metadata', 'personalLessons'], mode, ({ store, receive, reply }) => {
    receive(store('metadata').get(latestLibraryProfile), active => {
      if (active !== profileId) {
        reply(fallback);
        return;
      }
      action({ lessons: store('personalLessons'), receive, reply });
    });
  });
}

export async function saveOfflinePersonalLesson(profileId, input, expected = null) {
  if (!isNonemptyString(profileId)) return false;
  return personalLessonTransaction(profileId, 'readwrite', false, ({ lessons, receive, reply }) => {
    const snapshot = offlineLessonSnapshot(input);
    const { id } = snapshot.lesson;
    receive(lessons.get([profileId, id]), previous => {
      if ((previous?.snapshot.savedAt ?? null) !== (expected?.savedAt ?? null) ||
          (previous?.snapshot.lesson.revision ?? null) !== (expected?.lesson.revision ?? null)) {
        reply(false);
        return;
      }
      if (previous && Date.parse(previous.snapshot.savedAt) > Date.parse(snapshot.savedAt)) {
        reply(false);
        return;
      }
      lessons.put({ profileId, id, snapshot });
      reply(true);
    });
  });
}

export async function loadOfflinePersonalLesson(profileId, id) {
  if (!isNonemptyString(profileId) || !isPersonalLessonId(id)) return null;
  return personalLessonTransaction(profileId, 'readonly', null, ({ lessons, receive, reply }) => {
    receive(lessons.get([profileId, id]), saved => reply(saved?.snapshot ?? null));
  });
}

export async function listOfflinePersonalLessons(profileId) {
  if (!isNonemptyString(profileId)) return [];
  const range = IDBKeyRange.bound([profileId], [profileId, []], false, true);
  return personalLessonTransaction(profileId, 'readonly', [], ({ lessons, receive, reply }) => {
    receive(lessons.getAll(range), rows => {
      const snapshots = rows.map(({ snapshot: { lesson: { text, references, ...lesson }, ...metadata } }) =>
        ({ ...metadata, lesson }));
      snapshots.sort((left, right) => Date.parse(right.savedAt) - Date.parse(left.savedAt));
      reply(snapshots);
    });
  });
}

export async function removeOfflinePersonalLesson(profileId, id, expectedSavedAt, expectedRevision) {
  if (!isNonemptyString(profileId) || !isPersonalLessonId(id) || !isSavedDate(expectedSavedAt) ||
      !atLeast(expectedRevision, 1)) return false;
  return personalLessonTransaction(profileId, 'readwrite', false, ({ lessons, receive, reply }) => {
    const key = [profileId, id];
    receive(lessons.get(key), saved => {
      if (saved?.snapshot.savedAt !== expectedSavedAt || saved.snapshot.lesson.revision !== expectedRevision) {
        reply(false);
        return;
      }
      lessons.delete(key);
      reply(true);
    });
  });
}
