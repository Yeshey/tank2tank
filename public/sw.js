// Minimal network-first Service Worker for Tank2Tank PWA installability.
// Keeps /bootstrap.json and live requests fresh; never intercepts cross-origin
// WebSockets, WebTransport, or libp2p traffic.
const CACHE_NAME = 'tank2tank-pwa-v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(Promise.resolve());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/bootstrap.json')) return;
  // Helia persists verified blocks. Let the browser stream the archive
  // directly without also copying the whole body into Cache Storage.
  if (/\/assets\/release-[a-z0-9]+\.car$/.test(url.pathname)) return;

  // Network-first with offline cache fallback for hashed assets / shell.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => undefined);
        }
        return res;
      })
      .catch(() => caches.match(req)),
  );
});
