'use strict';
// SafeHuddle offline helper.
//
// - Files whose name contains a content hash (main.dart.1a2b3c4d.js, fonts,
//   pictures) never change, so they are served from the saved copy first.
// - index.html and the few files without a hash are fetched fresh when there
//   is internet, so a new version shows at once; the saved copy is used
//   only when the internet is down.
// - Nothing from other sites is saved (maps, the database): only the app.

// Every new version of the app registers sw.js with a new ?v=, so each
// version gets its own saved copy and the old one is removed.
const VERSION = new URL(self.location.href).searchParams.get('v') || '0';
const CACHE = 'safehuddle-' + VERSION;
const scope = new URL(self.registration.scope);
const local = (path) => new URL(path, scope).href;

// Files that keep the same name between versions.
const UNHASHED = ['', 'index.html', 'flutter_bootstrap.js', 'flutter.js', 'manifest.json', 'version.json',
  'precache_manifest.json', 'favicon.png'];
const ENGINE = ['canvaskit/canvaskit.js', 'canvaskit/canvaskit.wasm',
  'canvaskit/chromium/canvaskit.js', 'canvaskit/chromium/canvaskit.wasm'];

async function saveAll() {
  const cache = await caches.open(CACHE);
  const manifest = await (await fetch(local('precache_manifest.json'), { cache: 'no-store' })).json();
  const urls = new Set([...UNHASHED, ...ENGINE, ...manifest.entries.map((e) => e.url)].map(local));
  await Promise.all([...urls].map(async (url) => {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) await cache.put(url, res);
    } catch (e) {
      // A missing file must not stop the rest from being saved.
    }
  }));
  // Remove files from older versions.
  for (const req of await cache.keys()) {
    if (!urls.has(req.url)) await cache.delete(req);
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(saveAll());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('safehuddle-') && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'update') event.waitUntil(saveAll());
});

// Files with a content hash in the name, and the drawing engine.
function isUnhashed(url) {
  const path = url.href.slice(scope.href.length).split('?')[0];
  if (path.startsWith('canvaskit/')) return false;
  return !/\.[0-9a-f]{8}\.[A-Za-z0-9]+$/.test(path);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || !url.href.startsWith(scope.href)) return;

  if (req.mode === 'navigate' || isUnhashed(url)) {
    // Fresh when online, saved copy when offline.
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(req);
        if (res.ok) {
          await cache.put(req.mode === 'navigate' ? local('index.html') : url.href.split('?')[0], res.clone());
          // A new version may have new files: save them in the background.
          if (req.mode === 'navigate') saveAll().catch(() => {});
        }
        return res;
      } catch (e) {
        const key = req.mode === 'navigate' ? local('index.html') : url.href.split('?')[0];
        return (await cache.match(key)) || Response.error();
      }
    })());
    return;
  }

  // Hashed files and the engine: saved copy first.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(req, { ignoreSearch: true });
    if (saved) return saved;
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  })());
});
