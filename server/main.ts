// Starts Espelho. Settings come from the environment, see the defaults below.
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { serve } from '@hono/node-server'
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

const server = serve({ fetch: espelho.app.fetch, hostname, port }, (info) => {
  console.log(`Espelho is running at http://${hostname.includes(':') ? `[${hostname}]` : hostname}:${info.port}`)
})

let closing = false
function shutdown() {
  if (closing) return
  closing = true
  server.close()
  void espelho.close().finally(() => process.exit(0))
  // Open video streams must not keep the process alive.
  setTimeout(() => process.exit(0), 2000).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
