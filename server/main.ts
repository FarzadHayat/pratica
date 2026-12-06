// Starts Espelho. Settings come from the environment, see the defaults below.
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createAdaptorServer } from '@hono/node-server'
import { createApp } from './app.ts'

const env = process.env
const hostname = env.ESPELHO_HOST || '127.0.0.1'
const port = Number(env.ESPELHO_PORT) || 4747

const espelho = createApp({
  dataDir: resolve(env.ESPELHO_DATA || join(homedir(), '.local/share/espelho')),
  distDir: resolve(import.meta.dirname, '../dist'),
  allowedHosts: (env.ESPELHO_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean),
  galleryDl: env.ESPELHO_GALLERY_DL,
  shareUrl: env.ESPELHO_SHARE_URL,
})

// Minutes without a request before the server stops itself. Only used when systemd started it
// on demand; set ESPELHO_IDLE_MINUTES=0 to keep it running.
const idleMinutes = env.ESPELHO_IDLE_MINUTES === undefined ? 20 : Number(env.ESPELHO_IDLE_MINUTES)
let lastRequest = Date.now()

const server = createAdaptorServer({
  fetch: (req, bindings) => {
    // A playing tab reports its state every second. That alone is not someone using Espelho,
    // so a player left looping in a forgotten tab does not keep the computer awake.
    if (new URL(req.url).pathname !== '/api/remote/state') lastRequest = Date.now()
    return espelho.app.fetch(req, bindings)
  },
})

// systemd socket activation hands over the listening socket as file descriptor 3.
const activated = Number(env.LISTEN_FDS) >= 1
if (activated) {
  server.listen({ fd: 3 }, () => console.log('Espelho started on demand'))
  if (idleMinutes > 0) {
    setInterval(() => {
      const busy = espelho.sync.running() || espelho.ingest.working()
      if (busy) lastRequest = Date.now()
      else if (Date.now() - lastRequest > idleMinutes * 60_000) {
        console.log(`Nothing to do for ${idleMinutes} minutes, stopping`)
        shutdown()
      }
    }, 30_000).unref()
  }
} else {
  server.listen(port, hostname, () => {
    console.log(`Espelho is running at http://${hostname.includes(':') ? `[${hostname}]` : hostname}:${port}`)
  })
}

let closing = false
function shutdown() {
  if (closing) return
  closing = true
  // Stop taking requests, say goodbye on the remote streams, and exit once the last one has gone.
  const drained = new Promise<void>((resolve) => server.close(() => resolve()))
  void espelho
    .close()
    .then(() => drained)
    .finally(() => process.exit(0))
  // Open video streams must not keep the process alive.
  setTimeout(() => process.exit(0), 2000).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
