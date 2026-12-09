const CACHE = 'nihongo-shell-__SHELL_VERSION__';
const PREFIX = 'nihongo-shell-';
const SHELL = ['/', '/app.js', '/offline.js', '/offline-reviews.js', '/audio.js','/kana.js','/pronunciation.js','/dialogue.js', '/diagnostics.js', '/grammar.js', '/dictionary.js', '/reading.js', '/progress.js', '/tutor.js', '/plan.js', '/lesson.js', '/review.js', '/style.css', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
async function shellResponse(request, key) {
  try { const response = await fetch(request); if (!response.ok) throw new Error('Shell unavailable'); return response; }
  catch { const cache = await caches.open(CACHE); const saved = await cache.match(key); if (saved) return saved; throw new Error('Offline shell unavailable'); }
}
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    if (url.pathname !== '/') return;
    event.respondWith(shellResponse(request, '/'));
    return;
  }
  if (!SHELL.includes(url.pathname) || url.search) return;
  event.respondWith(shellResponse(request, request));
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'SHELL_READINESS' || !event.ports?.[0]) return;
  const port = event.ports[0];
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      const entries = await Promise.all(SHELL.map(path => cache.match(path)));
      port.postMessage({ready:entries.every(Boolean)});
    } catch { port.postMessage({ready:false}); }
    finally { port.close(); }
  })());
});
