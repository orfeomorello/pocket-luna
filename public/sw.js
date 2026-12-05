const CACHE_NAME = 'offline-ai-companion-shell-v6'
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon-192.svg',
  '/icons/icon-512.svg',
  '/characters/luna/portrait_rgba.webp',
  '/characters/luna/luna.iki',
  '/scenes/cafe.webp',
  '/scenes/room.webp',
  '/scenes/sakura.webp',
  '/scenes/beach.webp',
  '/scenes/library.webp',
  '/scenes/rooftop.webp',
  '/scenes/pizzeria.webp',
  '/music/tears-in-the-rain.opus',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => undefined),
  )
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('offline-ai-companion-shell-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      ),
    ),
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  // Never intercept external model weight requests; transformers.js manages its own Cache API.
  if (url.origin !== self.location.origin) return

  // Optional music tracks are owned by the dedicated "pocket-luna-music-v1" cache:
  // serve them from there, but never duplicate them into the app shell cache.
  if (url.pathname.startsWith('/music/optional/')) {
    if (req.cache === 'no-store') {
      event.respondWith(fetch(req))
      return
    }
    event.respondWith(
      caches
        .open('pocket-luna-music-v1')
        .then((cache) => cache.match(req))
        .then((cached) => cached || fetch(req)),
    )
    return
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone()
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => undefined)
          return res
        })
        .catch(() => caches.match('/index.html')),
    )
    return
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached
      return fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone()
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => undefined)
        }
        return res
      })
    }),
  )
})
