const CACHE_NAME = 'winner-shell-v17';
const APP_SHELL = ['/', '/manifest.webmanifest', '/winner-192.svg', '/winner-512.svg'];
const API_PREFIXES = ['/auth/v1/', '/rest/v1/', '/functions/v1/', '/storage/v1/'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith('winner-shell-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (API_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return;

  const isNavigation = request.mode === 'navigate';
  const isStaticAsset = /\.(?:js|mjs|css|svg|png|jpg|jpeg|webp|ico|woff2?)$/i.test(url.pathname);

  if (!isNavigation && !isStaticAsset && url.pathname !== '/manifest.webmanifest') return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const freshRequest = new Request(request, { cache: 'no-store' });
      const response = await fetch(freshRequest);
      if (response && response.ok) {
        const cacheKey = isNavigation ? '/' : request;
        await cache.put(cacheKey, response.clone());
      }
      return response;
    } catch (error) {
      const cached = await cache.match(isNavigation ? '/' : request);
      if (cached) return cached;
      throw error;
    }
  })());
});
