// Starts Prática. Settings come from the environment, see the defaults below.
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createAdaptorServer } from '@hono/node-server'
import { createApp } from './app.ts'

const env = process.env
const hostname = env.PRACTICA_HOST || '127.0.0.1'
const port = Number(env.PRACTICA_PORT) || 4747

const practica = createApp({
  dataDir: resolve(env.PRACTICA_DATA || join(homedir(), '.local/share/practica')),
  distDir: resolve(import.meta.dirname, '../dist'),
  allowedHosts: (env.PRACTICA_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean),
  galleryDl: env.PRACTICA_GALLERY_DL,
  shareUrl: env.PRACTICA_SHARE_URL,
})

// Minutes without a request before the server stops itself. Only used when systemd started it
// on demand; set PRACTICA_IDLE_MINUTES=0 to keep it running.
const idleMinutes = env.PRACTICA_IDLE_MINUTES === undefined ? 20 : Number(env.PRACTICA_IDLE_MINUTES)
let lastRequest = Date.now()

const server = createAdaptorServer({
  fetch: (req, bindings) => {
    // A playing tab reports its state every second. That alone is not someone using Prática,
    // so a player left looping in a forgotten tab does not keep the computer awake.
    if (new URL(req.url).pathname !== '/api/remote/state') lastRequest = Date.now()
    return practica.app.fetch(req, bindings)
  },
})

// systemd socket activation hands over the listening socket as file descriptor 3.
const activated = Number(env.LISTEN_FDS) >= 1
if (activated) {
  server.listen({ fd: 3 }, () => console.log('Prática started on demand'))
  if (idleMinutes > 0) {
    setInterval(() => {
      const busy = practica.sync.running() || practica.ingest.working()
      if (busy) lastRequest = Date.now()
      else if (Date.now() - lastRequest > idleMinutes * 60_000) {
        console.log(`Nothing to do for ${idleMinutes} minutes, stopping`)
        shutdown()
      }
    }, 30_000).unref()
  }
} else {
  server.listen(port, hostname, () => {
    console.log(`Prática is running at http://${hostname.includes(':') ? `[${hostname}]` : hostname}:${port}`)
  })
}

let closing = false
function shutdown() {
  if (closing) return
  closing = true
  // Stop taking requests, say goodbye on the remote streams, and exit once the last one has gone.
  const drained = new Promise<void>((resolve) => server.close(() => resolve()))
  void practica
    .close()
    .then(() => drained)
    .finally(() => process.exit(0))
  // Open video streams must not keep the process alive.
  setTimeout(() => process.exit(0), 2000).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
