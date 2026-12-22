// Keeps the page working offline, and receives photos sent from the phone's share sheet once it is installed.
const CACHE = 'film-physics-1';
const FILES = ['./', 'index.html', 'how.html', 'manifest.webmanifest', 'css/site.css', 'js/app.js', 'js/theme.js', 'js/gl.js', 'js/film.js', 'js/instant.js', 'js/looks.js', 'js/viewer.js', 'js/strip.js', 'js/jpeg.js', 'js/dng.js', 'js/lights.js', 'js/decode-worker.js', 'js/tube.js', 'js/video-io.js', 'js/live.js', 'img/print.jpg', 'vendor/mediabunny/mediabunny.min.mjs', 'img/sample.jpg', 'icons/favicon.svg', 'icons/icon-192.png', 'fonts/barlow-latin-400-normal.woff2', 'fonts/barlow-latin-500-normal.woff2', 'fonts/barlow-latin-600-normal.woff2', 'fonts/barlow-latin-700-normal.woff2', 'fonts/barlow-latin-800-normal.woff2'];

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => c.add(new Request(f, { cache: 'reload' })).catch(() => {})))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('film-physics-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });

async function receive(request) {
  const c = await caches.open('fp-shared'), form = await request.formData();
  for (const k of await c.keys()) await c.delete(k);
  let n = 0;
  for (const f of form.getAll('files')) if (f && f.name !== undefined) await c.put(`shared/${n++}`, new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name || 'shared') } }));
  return Response.redirect('./?shared=1', 303);
}
// Newest version when online, the saved copy when offline or slow.
async function fresh(request) {
  const c = await caches.open(CACHE), saved = () => c.match(request, { ignoreSearch: true });
  try {
    const net = fetch(request).then(r => { if (r.ok) c.put(request.url.split('?')[0], r.clone()); return r; }), late = new Promise(r => setTimeout(r, 4000)).then(saved);
    return await Promise.race([net, late.then(r => r || net)]);
  } catch { return await saved() || Response.error(); }
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  if (e.request.method === 'POST' && u.pathname.endsWith('/share')) return e.respondWith(receive(e.request));
  if (e.request.method === 'GET') e.respondWith(fresh(e.request));
});
