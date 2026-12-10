const databaseName = 'nihongoai-offline';
const latestProfile = 'latestProfile';
const lastSequence = 'lastSequence';

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore('metadata');
      database.createObjectStore('packs', { keyPath: 'profileId' });
      const outbox = database.createObjectStore('outbox', { keyPath: ['profileId', 'cardId'] });
      outbox.createIndex('bySequence', ['profileId', 'sequence'], { unique: true });
      outbox.createIndex('byRequest', ['profileId', 'requestId'], { unique: true });
      const receipts = database.createObjectStore('receipts', { keyPath: ['profileId', 'requestId'] });
      receipts.createIndex('byVersion', ['profileId', 'cardId', 'revision', 'contentVersion']);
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
