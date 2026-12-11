const CACHE_NAME = 'claudinho-pwa-v20';
const ASSETS = ['./', './index.html', './style.css?v=20261211-1600', './app.js?v=20261211-1705', './manifest.json?v=19', './icon-180.png?v=19', './icon-192.png?v=19', './icon-512.png', './icon.svg?v=19'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith(
    // 'no-cache': sempre confere com o GitHub se tem versão nova (antes o navegador guardava o app velho por até 10 min)
    fetch(event.request, url.origin === self.location.origin ? { cache: 'no-cache' } : {})
      .then((res) => {
        const clone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
