// Remote control: a phone posts commands and player state, every open page hears them over SSE.
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { PlayerState, RemoteCommand } from '../shared/types.ts'

const HEARTBEAT_MS = 20_000
const COMMANDS = new Set(['toggle', 'seek', 'restart', 'speed', 'speed-set', 'mirror', 'loop', 'section', 'clip'])

type RemoteEvent = 'command' | 'state' | 'bye'
type Listener = { send: (event: RemoteEvent, data: unknown) => Promise<void>; close: () => void }

// How long a closing server waits for its goodbye to go out.
const BYE_MS = 500

export function createRemote() {
  const listeners = new Set<Listener>()
  let latest: PlayerState | null = null

  const broadcast = (event: RemoteEvent, data: unknown) => {
    for (const listener of listeners) void listener.send(event, data)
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
        send: (event, data) => stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => {}),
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
        if (latest) void listener.send('state', latest)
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
    /**
     * Ends every stream with a "bye" first. Pages do not reconnect after it until someone uses
     * them, so an open tab does not wake a server that stopped for being idle.
     */
    async close() {
      const open = [...listeners]
      const sent = Promise.all(open.map((listener) => listener.send('bye', {})))
      await Promise.race([sent, new Promise((resolve) => setTimeout(resolve, BYE_MS))])
      for (const listener of open) listener.close()
    },
  }
}
