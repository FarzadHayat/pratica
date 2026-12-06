// Remote control: a phone posts commands and player state, every open page hears them over SSE.
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { PlayerState, RemoteCommand } from '../shared/types.ts'

const HEARTBEAT_MS = 20_000
const COMMANDS = new Set(['toggle', 'seek', 'restart', 'speed', 'speed-set', 'mirror', 'loop', 'section', 'clip'])

type Listener = { send: (event: 'command' | 'state', data: unknown) => void; close: () => void }

export function createRemote() {
  const listeners = new Set<Listener>()
  let latest: PlayerState | null = null

  const broadcast = (event: 'command' | 'state', data: unknown) => {
    for (const listener of listeners) listener.send(event, data)
  }

  const routes = new Hono()

  routes.post('/command', async (c) => {
    const body = (await c.req.json().catch(() => null)) as RemoteCommand | null
    if (!body || typeof body !== 'object' || !COMMANDS.has(body.type)) return c.json({ error: 'Unknown command' }, 400)
    broadcast('command', body)
    return c.body(null, 204)
  })

  routes.post('/state', async (c) => {
    const body = (await c.req.json().catch(() => null)) as PlayerState | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Bad player state' }, 400)
    latest = body
    broadcast('state', body)
    return c.body(null, 204)
  })

  routes.get('/events', (c) => {
    // HEAD is routed here too, and nobody reads its stream, so the listener would never be cleaned up.
    if (c.req.method === 'HEAD') return c.body(null, 200)
    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async (stream) => {
      const listener: Listener = {
        send: (event, data) => void stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => {}),
        close: () => {},
      }
      const gone = new Promise<void>((resolve) => {
        listener.close = resolve
        stream.onAbort(resolve)
      })
      listeners.add(listener)
      const beat = setInterval(() => void stream.write(': ping\n\n').catch(() => {}), HEARTBEAT_MS)
      try {
        await stream.write(': connected\n\n')
        if (latest) listener.send('state', latest)
        await gone
      } finally {
        clearInterval(beat)
        listeners.delete(listener)
      }
    })
  })

  return {
    routes,
    listenerCount: () => listeners.size,
    close() {
      for (const listener of listeners) listener.close()
    },
  }
}
