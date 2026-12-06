// Prática service worker. Keeps the app shell and the last library on the device so the app
// opens with no connection to the computer. Saved clip videos are not handled here: the page
// reads them from the clips cache itself and plays them from a blob URL.
// The build fills in BUILD and ASSETS (see vite.config.ts).

const BASE = '/'
const BUILD = 'dev'
const ASSETS = []

const SHELL = `pratica-shell-${BUILD}`
const DATA = 'pratica-data'
// Written by src/lib/offline.ts. Never deleted here: it holds what the dancer chose to keep.
const CLIPS = 'pratica-clips'
const KEEP = new Set([SHELL, DATA, CLIPS])

// The computer being off over Tailscale can make a request hang instead of failing.
const TIMEOUT_MS = 3000
const STATIC = [
  '',
  'favicon.svg',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
].map((p) => `${BASE}${p}`)

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll([...STATIC, ...ASSETS]))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => (n.startsWith('pratica-') || n.startsWith('practica-') || n.startsWith('espelho-')) && !KEEP.has(n)).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  )
})

/** Network first. Falls back to the cache after TIMEOUT_MS or on failure, and keeps the cache fresh. */
function networkFirst(event, cacheName, key, mark) {
  const fresh = fetch(event.request).then(async (res) => {
    // A navigation can land on a file; only the page itself stands in for the shell.
    const html = (res.headers.get('content-type') || '').startsWith('text/html')
    if (res.ok && (key !== BASE || html)) {
      const cache = await caches.open(cacheName)
      await cache.put(key, res.clone())
    }
    return res
  })
  event.waitUntil(fresh.catch(() => {}))

  const fallback = async () => {
    const cached = await caches.match(key, { cacheName })
    if (!cached) return null
    if (!mark) return cached
    // Tells the page this came from the device, not the computer.
    const headers = new Headers(cached.headers)
    headers.set('x-pratica-offline', '1')
    return new Response(cached.body, { status: cached.status, headers })
  }

  return new Promise((resolve) => {
    let settled = false
    const finish = (res) => {
      if (settled || !res) return false
      settled = true
      resolve(res)
      return true
    }
    const timer = setTimeout(() => void fallback().then(finish), TIMEOUT_MS)
    fresh.then(
      (res) => {
        clearTimeout(timer)
        // A server error (the computer answering 502 while Prática is down) is worth replacing too.
        if (res.status >= 500) void fallback().then((cached) => finish(cached) || finish(res))
        else finish(res)
      },
      () => {
        clearTimeout(timer)
        void fallback().then((cached) => finish(cached) || finish(Response.error()))
      },
    )
  })
}

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request)
  if (cached) return cached
  const res = await fetch(request)
  if (res.ok && cacheName) {
    const cache = await caches.open(cacheName)
    await cache.put(request, res.clone())
  }
  return res
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || request.headers.has('range')) return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(event, SHELL, BASE, false))
  } else if (url.pathname.startsWith(`${BASE}assets/`)) {
    // Hashed file names never change content.
    event.respondWith(cacheFirst(request, SHELL))
  } else if (url.pathname === `${BASE}api/library` || url.pathname === '/api/library') {
    event.respondWith(networkFirst(event, DATA, '/api/library', true))
  } else if (/^\/media\/[^/]+\/poster\.jpg$/.test(url.pathname)) {
    // Posters of saved clips are in the clips cache; others go to the computer as usual.
    event.respondWith(cacheFirst(request, null))
  } else if (STATIC.includes(url.pathname)) {
    event.respondWith(networkFirst(event, SHELL, url.pathname, false))
  }
  // Everything else, video included, goes straight to the network.
})
