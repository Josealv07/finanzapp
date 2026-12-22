// Service worker: funciona sin internet y sincroniza en segundo plano.
// Cambia VERSION cada vez que publiques cambios para que el celular los descargue.
const VERSION = 'finanzas-v1';
const ARCHIVOS = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './db.js',
  './sync.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
];

importScripts('./db.js', './sync.js');

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const claves = await caches.keys();
    await Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const guardado = await cache.match(req, { ignoreSearch: true }) ||
      (req.mode === 'navigate' ? await cache.match('./index.html') : undefined);
    const red = fetch(req).then((r) => {
      if (r.ok) cache.put(req, r.clone());
      return r;
    }).catch(() => undefined);
    if (guardado) { e.waitUntil(red); return guardado; }
    return (await red) || new Response('Sin conexión', { status: 503 });
  })());
});

// Envío cuando vuelve la conexión (Chrome lo dispara aunque la app esté cerrada).
self.addEventListener('sync', (e) => {
  if (e.tag === 'sync-movimientos') e.waitUntil(sincronizar({ motivo: 'conexion' }));
});

// Sincronización periódica (app instalada; Chrome decide la hora exacta, mínimo cada 12 h).
self.addEventListener('periodicsync', (e) => {
  if (e.tag === 'sync-diario') e.waitUntil(sincronizar({ motivo: 'cierre' }).catch(() => {}));
});

self.addEventListener('message', (e) => {
  if (e.data === 'sincronizar') e.waitUntil(sincronizar({ motivo: 'mensaje' }).catch(() => {}));
});
