// Serves the app's own files from the phone. Bump VERSION whenever any file changes.
const VERSION = 'voice-journal-1';
const FILES = ['./', 'styles.css', 'manifest.webmanifest', 'js/app.js', 'js/db.js', 'js/recorder.js',
  'js/strand.js', 'js/backup.js', 'fonts/familjen-grotesk-latin-wght-normal.woff2',
  'fonts/familjen-grotesk-latin-ext-wght-normal.woff2', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => e.waitUntil(
  caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));

// No skipWaiting: an update takes over at the next launch, never during a recording.
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('voice-journal-') && k !== VERSION) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = e.request.mode === 'navigate' ? await cache.match('./') : await cache.match(e.request, { ignoreSearch: true });
    return hit || fetch(e.request);
  })());
});
