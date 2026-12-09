const CACHE = 'nihongo-shell-__SHELL_VERSION__';
const PREFIX = 'nihongo-shell-';
const PAGES = ['/', '/course', '/diagnostics', '/reviews', '/library', '/grammar', '/dictionary', '/kana', '/kanji', '/reading', '/writing', '/listening', '/pronunciation', '/dialogue', '/tutor', '/progress', '/settings'];
const SHELL = [...PAGES, '/shell.js', '/app.js', '/offline.js', '/offline-course.js', '/offline-course-idb.js', '/offline-practice-idb.js', '/offline-reviews.js', '/offline-backup.js', '/settings.js', '/audio.js', '/listening-practice.js', '/listening-detail.js', '/listening-backup.js', '/dialogue-backup.js', '/browser-transfer.js', '/script-pending.js', '/kana.js', '/kanji.js', '/kanji-strokes-data.js', '/kanji-draw.js', '/pronunciation.js', '/dialogue.js', '/diagnostics.js', '/grammar.js', '/dictionary.js', '/reading.js', '/writing.js', '/progress.js', '/tutor.js', '/plan.js', '/lesson.js', '/review.js', '/style.css', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
// All precached documents and modules come from one installed snapshot. Network
// is only a fallback if that snapshot is unavailable; private API is never cached.
async function shellResponse(request, key) {
  const cache=await caches.open(CACHE);const saved=await cache.match(key);
  if(saved) return saved;
  return fetch(request);
}
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    if (!PAGES.includes(url.pathname)) return;
    event.respondWith(shellResponse(request,url.pathname));return;
  }
  if (!SHELL.includes(url.pathname) || url.search) return;
  event.respondWith(shellResponse(request,url.pathname));
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'SHELL_READINESS' || !event.ports?.[0]) return;
  const port = event.ports[0];
  event.waitUntil((async () => {
    try {const cache=await caches.open(CACHE);const entries=await Promise.all(SHELL.map(path=>cache.match(path)));port.postMessage({ready:entries.every(Boolean)});}
    catch {port.postMessage({ready:false});}
    finally {port.close();}
  })());
});
