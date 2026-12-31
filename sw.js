// Caches the app files so the kiosk opens even without internet.
// Bump VERSION whenever app files change.
const VERSION = 'tc-v18';
const FILES = ['./', 'index.html', 'kiosk.js', 'cash.js', 'calc.js', 'config.js', 'style.css',
               'manifest.webmanifest', 'docs.html', 'docs.js', 'esign-render.js', 'esign.css', 'cs.html', 'cs.js', 'cs.css', 'icon-180.png', 'icon-192.png', 'icon-512.png',
               'admin.html', 'admin.js', 'admin-docs.js', 'admin-cash.js', 'admin-cs.js', 'admin.webmanifest', 'admin-180.png', 'admin-192.png', 'admin-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // never cache API calls
  // Network first (get updates), fall back to cache when offline
  e.respondWith(
    fetch(e.request).then(r => {
      const copy = r.clone();
      if (r.ok) caches.open(VERSION).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request).then(r => r || caches.match(url.pathname.endsWith('admin.html') ? 'admin.html' : 'index.html')))
  );
});
