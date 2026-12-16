const prefix = 'nihongoai-shell-';
const cacheName = prefix + '__NIHONGO_SHELL_VERSION__';
const paths = new Set(['/', '/app.js', '/style.css', '/mark.svg', '/offline-store.js', '/personal-lessons.js', '/lesson-preparation.js', '/lesson-pronunciation.js', '/lesson-route.js', '/lesson-sound.js', '/answer-draft.js', '/answer-assessment.js', '/study-focus.js',
  '/library-reading-guide.js', '/tutor-hybrid.js', '/particle-practice.js', '/wishes.js', '/practice-topics.js',
  '/answer-timer.js', '/card-format.js', '/card-collection-view.js',
  '/recovery.js', '/recovery-audio.js', '/recovery-practice.js', '/sensei-cafe.js', '/sensei-listening.js', '/sensei-voice.js',
  '/sensei-conversation.js', '/sensei-workspace.js', '/sensei-repair.js', '/sensei-session.js',
  '/sensei-stream.js', '/sensei-stream-capture.js', '/sensei-stream-worklet.js',
  '/sensei-voice-controls.js', '/phonetics.js', '/speech-observations.js']);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...paths].map(path => new Request(path, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const obsolete = (await caches.keys()).filter(name => name.startsWith(prefix) && name !== cacheName);
    await Promise.all(obsolete.map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !paths.has(url.pathname)) return;
  if (url.pathname !== '/' && url.search) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const saved = await cache.match(url.pathname);
    if (saved) return saved;
    try {
      return await fetch(event.request);
    } catch (error) {
      if (event.request.mode !== 'navigate') throw error;
      return new Response('Офлайн-копия приложения недоступна. Откройте NihongoAI после подключения.', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
  })());
});
