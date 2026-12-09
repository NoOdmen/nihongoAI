const CACHE = 'nihongo-shell-__SHELL_VERSION__';
const PREFIX = 'nihongo-shell-';
const SHELL = ['/', '/app.js', '/lesson.js', '/review.js', '/style.css', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    if (url.pathname !== '/') return;
    event.respondWith(caches.match('/').then(cached => cached || fetch(request)));
    return;
  }
  if (!SHELL.includes(url.pathname) || url.search) return;
  event.respondWith(caches.match(request).then(cached => cached || fetch(request)));
});
