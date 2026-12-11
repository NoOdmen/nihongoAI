const databaseName = 'nihongoai-offline';
const latestProfile = 'latestProfile';
const latestLibraryProfile = 'latestLibraryProfile';
const lastSequence = 'lastSequence';
const documentDigest = /^[a-f0-9]{64}$/u;
const combinedDocumentVersion = /^[a-f0-9]{64}\.[a-f0-9]{64}$/u;
const documentSourceId = /^source-[a-f0-9]{64}$/u;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 2);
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

export async function saveOfflinePack(pack) {
  return transact(['metadata', 'packs', 'receipts'], 'readwrite', ({ store, receive, reply }) => {
    const packs = store('packs');
    receive(packs.get(pack.profileId), previous => {
      store('metadata').put(pack.profileId, latestProfile);
      if (previous?.batchId === pack.batchId || previous?.preparedAt > pack.preparedAt) {
        reply(previous);
        return;
      }

      const write = cards => {
        const saved = { ...pack, cards };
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
      if (!isSameEvent(saved, event) || saved.status !== 'pending') {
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
const isCombinedDocumentVersion = value => typeof value === 'string' && value.length === 129 && combinedDocumentVersion.test(value);
const isDocumentSourceId = value => isNonemptyString(value) && value.length === 71 && documentSourceId.test(value);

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

export async function saveOfflineDocument(document) {
  const { formatVersion, profileId, savedAt, source, version, fragments } = document ?? {};
  const includesAdaptations = isCombinedDocumentVersion(version);
  if (formatVersion !== 1 || ![profileId, savedAt, source?.displayName, source?.format, source?.reviewedAt]
    .every(isNonemptyString) || !isDocumentSourceId(source.id) || !isDocumentDigest(source.sha256) ||
    (!includesAdaptations && !isDocumentDigest(version)) || !Array.isArray(fragments)) {
    throw new TypeError('Некорректный офлайн-документ.');
  }
  const { id, displayName, format, sha256, reviewedAt } = source;
  const kept = fragments.map(fragment => {
    const { text, position, sha256, adaptation } = fragment ?? {};
    if (!isNonemptyString(text) || !isNonemptyString(position?.kind) || !isDocumentDigest(sha256)) {
      throw new TypeError('Некорректный фрагмент офлайн-документа.');
    }
    const original = { text, position, sha256 };
    if (!includesAdaptations || adaptation === undefined) return original;
    const { revision, sha256: digest, author, text: adapted } = adaptation ?? {};
    if (!Number.isSafeInteger(revision) || revision < 1 || !isDocumentDigest(digest) ||
        ![author, adapted].every(value => isNonemptyString(value) && value.isWellFormed() && value.trim())) {
      throw new TypeError('Некорректная адаптация офлайн-фрагмента.');
    }
    return { ...original, adaptation: { revision, sha256: digest, author, text: adapted } };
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

export async function stripOfflineDocumentAdaptations(profileId, sourceId, expectedVersion) {
  if (!isNonemptyString(profileId) || !isDocumentSourceId(sourceId) || !isCombinedDocumentVersion(expectedVersion)) return false;
  return transact(['documents'], 'readwrite', ({ store, receive, reply }) => {
    const documents = store('documents');
    receive(documents.get([profileId, sourceId]), saved => {
      if (saved?.document.version !== expectedVersion) {
        reply(false);
        return;
      }
      const { document } = saved;
      const fragments = document.fragments.map(({ adaptation, ...fragment }) => fragment);
      documents.put({ ...saved, document: { ...document, version: expectedVersion.slice(0, 64), fragments } });
      reply(true);
    });
  });
}
