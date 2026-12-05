/* EKFYN service worker: lets the site install as an app and open fast.
   Only same-site files are cached. Firebase and other sites are never touched. */
const V = 'ekfyn-v1';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(V).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== self.location.origin) return;           // never touch Firebase, fonts, etc.
  if (r.mode === 'navigate' || r.destination === 'document') {
    // pages: try the network first so updates show up, fall back to the saved copy offline
    e.respondWith(
      fetch(r).then(res => {
        const copy = res.clone();
        caches.open(V).then(c => c.put(r, copy)).catch(() => {});
        return res;
      }).catch(() => caches.match(r).then(m => m || caches.match('./') || caches.match('index.html')))
    );
    return;
  }
  // other same-site files: use the saved copy, refresh it in the background
  e.respondWith(
    caches.match(r).then(m => {
      const net = fetch(r).then(res => {
        if (res && res.ok) { const copy = res.clone(); caches.open(V).then(c => c.put(r, copy)).catch(() => {}); }
        return res;
      }).catch(() => m);
      return m || net;
    })
  );
});
