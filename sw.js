/* جرد متجري — service worker. Bump APP_VERSION together with app.js on every deploy. */
const APP_VERSION = '2026.10.09-2';
const CACHE = 'stocktake-' + APP_VERSION;
const PRECACHE = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.indexOf('stocktake-') === 0 && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;            // never touch Supabase / other origins
  if (/^\/(rest|auth|storage|__dev)\//.test(url.pathname)) return;
  e.respondWith(networkFirst(req, req.mode === 'navigate'));
});

// network-first with a 4 s timeout, then cache (manager.js is cached here on first use, never precached)
async function networkFirst(req, nav) {
  const cache = await caches.open(CACHE);
  const net = fetch(req).then((res) => {
    if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
    return res;
  });
  const first = await Promise.race([net.catch(() => null), new Promise((r) => setTimeout(r, 4000, null))]);
  if (first) return first;
  const hit = (await cache.match(req, { ignoreSearch: true })) ||
    (nav ? (await cache.match('./')) || (await cache.match('index.html')) : undefined);
  if (hit) return hit;
  return net.catch(() => Response.error());
}
