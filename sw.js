// Keeps a copy of the whole app, so that it opens without internet.
// Raise VERSION with every release: phones then offer the update.
const VERSION = '0.7.0';
const CACHE = `barabar-${VERSION}`;
const FILES = [
  './', 'app.css', 'manifest.webmanifest',
  'js/app.js', 'js/categories.js', 'js/codec.js', 'js/core.js', 'js/dom.js', 'js/explain.js', 'js/money.js', 'js/repeat.js', 'js/screens.js', 'js/splitwise.js', 'js/store.js',
  'vendor/qrcode.mjs',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
  );
});

self.addEventListener('activate', (event) => {
  // Other sites of the same GitHub user share this storage. Leave theirs alone.
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(names.filter((n) => n.startsWith('barabar-') && n !== CACHE).map((n) => caches.delete(n)))
    )
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'update') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const saved = await cache.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: true });
      return saved ?? fetch(request);
    })
  );
});
