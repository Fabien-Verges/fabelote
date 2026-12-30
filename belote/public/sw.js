// The app's service worker.
//
// It exists for two reasons and no others: Chrome will not offer to install a
// site on Android without one, and a table that loses signal mid-deal should
// still get its shell back rather than a dinosaur.
//
// What it deliberately does NOT do is cache /assets/. Those files carry a hash
// in their name and nginx already serves them `immutable`, so the browser's own
// HTTP cache handles them perfectly — and a service worker holding copies of
// every bundle ever deployed is how an app ends up serving last week's code.
const CACHE = 'cartes-shell-v3';

// La coquille, plus les fichiers statiques qui ne changent jamais sous un nom
// donné. SEUL deck.svg est préchargé : les autres paquets appartiennent à des
// jeux qu'on n'a peut-être jamais ouverts, et précharger le tarot ferait
// télécharger 78 cartes à quelqu'un qui vient jouer à la belote.
const PRECACHE = ['/', '/deck.svg', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // The live game runs through these. Nothing here may ever answer them.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')) return;

  // The document is the one file that names the hashed bundles, so it is always
  // fetched from the network first: a deploy has to be picked up on the next
  // load, not on the one after it. The cached copy is the offline fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put('/', copy)).catch(() => undefined);
          return response;
        })
        .catch(() => caches.match('/').then((hit) => hit ?? Response.error()))
    );
    return;
  }

  // The card sprite, the critters and the app icons: fixed rosters, safe to
  // answer from the cache and top up on the way past.
  const stable = /^\/deck(-[a-z0-9]+)?\.svg$/.test(url.pathname)
    || url.pathname.startsWith('/avatars/')
    || url.pathname.startsWith('/icons/');
  if (!stable) return;

  event.respondWith(
    caches.match(request).then((hit) => hit ?? fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
      }
      return response;
    }))
  );
});
