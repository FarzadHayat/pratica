// The HTTP API from shared/types.ts, plus the safety checks an unauthenticated local server needs.
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { extname, isAbsolute, join, resolve, sep } from 'node:path'
import { Hono } from 'hono'
import type { Context } from 'hono'
import type { ClipPrefs, NewSource, PracticeStatus, Section, Settings } from '../shared/types.ts'
import { isCookieBrowser, openStore } from './db.ts'
import { createIngest } from './ingest.ts'
import { collectionUrl, toolExists } from './instagram.ts'
import { PLAYABLE, sendFile } from './media.ts'
import { createRemote } from './remote.ts'
import { createSync } from './sync.ts'

export interface Config {
  dataDir: string
  /** Built web app to serve, if any. */
  distDir?: string | null
  /** Extra Host names to accept besides localhost and *.ts.net. */
  allowedHosts?: string[]
  galleryDl?: string
  shareUrl?: string | null
}

const STATUSES: PracticeStatus[] = ['new', 'drilling', 'got-it']
const isStatus = (v: unknown): v is PracticeStatus => STATUSES.includes(v as PracticeStatus)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

function hostAllowed(host: string, extra: string[]): boolean {
  const name = (host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]).toLowerCase()
  return name === 'localhost' || name === '127.0.0.1' || name === '[::1]' || name.endsWith('.ts.net') || extra.includes(name)
}

function parseSections(value: unknown): Section[] | null {
  if (!Array.isArray(value)) return null
  const sections: Section[] = []
  for (const item of value as Partial<Section>[]) {
    if (!item || typeof item.id !== 'string' || !isNumber(item.start) || !isNumber(item.end)) return null
    sections.push({
      id: item.id,
      name: typeof item.name === 'string' ? item.name : '',
      start: Math.max(0, item.start),
      end: Math.max(0, item.end),
      status: isStatus(item.status) ? item.status : 'new',
      note: typeof item.note === 'string' ? item.note : '',
    })
  }
  return sections
}

function parsePrefs(value: unknown): Partial<ClipPrefs> | null {
  if (!value || typeof value !== 'object') return null
  const input = value as Record<string, unknown>
  const prefs: Partial<ClipPrefs> = {}
  if ('mirror' in input) {
    if (typeof input.mirror !== 'boolean') return null
    prefs.mirror = input.mirror
  }
  const ranges = { zoom: [1, 8], panX: [-0.5, 0.5], panY: [-0.5, 0.5], speed: [0.25, 1.5] } as const
  for (const key of Object.keys(ranges) as (keyof typeof ranges)[]) {
    if (!(key in input)) continue
    const n = input[key]
    if (!isNumber(n)) return null
    prefs[key] = clamp(n, ranges[key][0], ranges[key][1])
  }
  return prefs
}

export function createApp(config: Config) {
  mkdirSync(config.dataDir, { recursive: true })
  const store = openStore(config.dataDir)
  const ingest = createIngest(store)
  const galleryDl = config.galleryDl || 'gallery-dl'
  const sync = createSync(store, ingest, galleryDl)
  const remote = createRemote()
  const allowedHosts = (config.allowedHosts ?? []).map((h) => h.toLowerCase())
  ingest.recover()

  const app = new Hono()
  const bad = (c: Context, error: string, status: 400 | 403 | 404 | 409 | 415 = 400) => c.json({ error }, status)
  const readJson = async (c: Context): Promise<Record<string, unknown> | null> => {
    const body: unknown = await c.req.json().catch(() => null)
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null
  }

  app.onError((err, c) => {
    console.error(err)
    return c.json({ error: 'Something went wrong' }, 500)
  })

  app.use(async (c, next) => {
    // DNS rebinding: a hostile page can point its own name at this machine, but cannot fake the Host we accept.
    const host = (c.req.header('host') ?? new URL(c.req.url).host).toLowerCase()
    if (!hostAllowed(host, allowedHosts)) return bad(c, 'This address is not allowed', 403)

    const method = c.req.raw.method
    if (method !== 'GET' && method !== 'HEAD') {
      if (c.req.header('sec-fetch-site') === 'cross-site') return bad(c, 'Cross-site requests are not allowed', 403)
      const origin = c.req.header('origin')
      if (origin !== undefined) {
        let originHost = ''
        try {
          originHost = new URL(origin).host.toLowerCase()
        } catch {
          // "null" and other junk fall through as a mismatch.
        }
        if (originHost !== host) return bad(c, 'Cross-site requests are not allowed', 403)
      }
      const type = c.req.header('content-type')
      const hasBody = Number(c.req.header('content-length') ?? 0) > 0 || c.req.header('transfer-encoding') !== undefined
      const isJson = type?.split(';')[0].trim().toLowerCase() === 'application/json'
      if ((type !== undefined || hasBody) && !isJson) return bad(c, 'Send JSON', 415)
    }
    await next()
  })

  // Library

  app.get('/api/library', (c) => c.json({ clips: store.listClips(), sources: store.listSources() }))

  app.patch('/api/clips/:id', async (c) => {
    const row = store.getClipRow(c.req.param('id'))
    if (!row) return bad(c, 'Clip not found', 404)
    const body = await readJson(c)
    if (!body) return bad(c, 'Bad request')

    const set: Record<string, string | number | null> = {}
    if ('title' in body) {
      if (typeof body.title !== 'string') return bad(c, 'Bad title')
      set.title = body.title.trim().slice(0, 300) || null
    }
    if ('status' in body) {
      if (!isStatus(body.status)) return bad(c, 'Bad status')
      set.status = body.status
    }
    if ('queued' in body) {
      if (typeof body.queued !== 'boolean') return bad(c, 'Bad queued')
      set.queued = body.queued ? 1 : 0
    }
    if ('note' in body) {
      if (typeof body.note !== 'string') return bad(c, 'Bad note')
      set.note = body.note
    }
    if ('sections' in body) {
      const sections = parseSections(body.sections)
      if (!sections) return bad(c, 'Bad sections')
      set.sections = JSON.stringify(sections)
    }
    if ('lastPractisedAt' in body) {
      const at = body.lastPractisedAt
      if (at !== null && (typeof at !== 'string' || Number.isNaN(Date.parse(at)))) return bad(c, 'Bad time')
      set.last_practised_at = at
    }
    if ('prefs' in body) {
      const prefs = parsePrefs(body.prefs)
      if (!prefs) return bad(c, 'Bad prefs')
      set.prefs = JSON.stringify({ ...(JSON.parse(row.prefs) as Partial<ClipPrefs>), ...prefs })
    }

    const columns = Object.keys(set)
    if (columns.length > 0) {
      store.run(`UPDATE clips SET ${columns.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(set), row.id)
    }
    return c.json(store.getClip(row.id))
  })

  app.delete('/api/clips/:id', (c) => {
    if (!store.deleteClip(c.req.param('id'))) return bad(c, 'Clip not found', 404)
    return c.body(null, 204)
  })

  // Sources

  app.get('/api/sources', (c) => c.json(store.listSources()))

  app.post('/api/sources', async (c) => {
    const body = (await readJson(c)) as Partial<NewSource> | null
    if (!body || typeof body.location !== 'string' || (body.kind !== 'instagram' && body.kind !== 'folder')) {
      return bad(c, 'Bad request')
    }
    let location: string
    if (body.kind === 'instagram') {
      const url = collectionUrl(body.location)
      if (!url) return bad(c, 'That is not a saved collection link. Open the collection on instagram.com and copy its address.')
      location = url
    } else {
      const folder = body.location.trim()
      if (!isAbsolute(folder) || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return bad(c, 'Folder not found')
      location = resolve(folder)
      // Scanning our own files would turn every practice copy into a new clip.
      const data = resolve(config.dataDir)
      if (location === data || location.startsWith(data + sep)) {
        return bad(c, 'That folder is where Prática keeps its own files. Pick the folder your videos are in.')
      }
    }
    if (store.get('SELECT 1 FROM sources WHERE location = ?', location)) return bad(c, 'That source is already added')

    const fallback = location.replace(/\/+$/, '').split('/').pop() ?? ''
    const name = (typeof body.name === 'string' ? body.name.trim() : '').slice(0, 60) || (/^\d+$/.test(fallback) ? 'Saved' : fallback) || 'Clips'
    const id = `s-${randomBytes(4).toString('hex')}`
    store.run('INSERT INTO sources (id, kind, name, location) VALUES (?, ?, ?, ?)', id, body.kind, name, location)
    return c.json(store.listSources().find((s) => s.id === id))
  })

  app.delete('/api/sources/:id', (c) => {
    const id = c.req.param('id')
    if (sync.running()) return bad(c, 'Wait for the sync to finish', 409)
    if (!store.deleteSource(id)) return bad(c, 'Source not found', 404)
    return c.body(null, 204)
  })

  // Sync

  app.get('/api/sync', (c) => c.json(sync.state()))

  app.post('/api/sync', async (c) => {
    const body = await readJson(c)
    const sourceId = body?.sourceId
    if (sync.running()) return bad(c, 'A sync is already running', 409)
    let sources = store.listSourceRows()
    if (typeof sourceId === 'string') {
      sources = sources.filter((s) => s.id === sourceId)
      if (sources.length === 0) return bad(c, 'Source not found', 404)
    }
    sync.start(sources)
    return c.json(sync.state())
  })

  // Settings

  const settings = async (): Promise<Settings> => {
    const [hasGalleryDl, ffmpeg, ffprobe, ytDlp] = await Promise.all([galleryDl, 'ffmpeg', 'ffprobe', 'yt-dlp'].map(toolExists))
    return {
      cookieBrowser: store.cookieBrowser(),
      tools: { galleryDl: hasGalleryDl, ffmpeg: ffmpeg && ffprobe, ytDlp },
      shareUrl: config.shareUrl || null,
    }
  }

  app.get('/api/settings', async (c) => c.json(await settings()))

  app.patch('/api/settings', async (c) => {
    const body = await readJson(c)
    if (!body) return bad(c, 'Bad request')
    if ('cookieBrowser' in body) {
      if (!isCookieBrowser(body.cookieBrowser)) return bad(c, 'Unknown browser')
      store.setSetting('cookieBrowser', body.cookieBrowser)
    }
    return c.json(await settings())
  })

  app.route('/api/remote', remote.routes)

  // Media. Files are found through the clip row only; the id never becomes part of a path unless it is a known clip.

  app.get('/media/:id/video', (c) => {
    const row = store.getClipRow(c.req.param('id'))
    if (!row) return c.notFound()
    const original = store.originalPath(row)
    const playable = PLAYABLE.has(extname(original).toLowerCase()) && existsSync(original)
    const copy = row.optimized === 1 ? store.optimizedPath(row.id) : null
    // "?v=0" pins the original, so a player that started on it is not handed the copy mid-stream.
    const file = copy && !(c.req.query('v') === '0' && playable) ? copy : playable ? original : null
    if (!file) return c.notFound()
    return sendFile(c.req.raw, file, { 'cache-control': 'private, no-cache' })
  })

  app.get('/media/:id/poster.jpg', (c) => {
    const row = store.getClipRow(c.req.param('id'))
    if (!row) return c.notFound()
    return sendFile(c.req.raw, store.posterPath(row.id), { 'cache-control': 'public, max-age=31536000, immutable' })
  })

  app.all('/api/*', (c) => bad(c, 'Not found', 404))
  app.all('/media/*', (c) => c.notFound())

  // The built web app, with every unknown path falling back to index.html.
  const dist = config.distDir ? resolve(config.distDir) : null
  if (dist && existsSync(join(dist, 'index.html'))) {
    app.get('*', (c) => {
      let path: string
      try {
        path = decodeURIComponent(c.req.path)
      } catch {
        return c.notFound()
      }
      const file = resolve(join(dist, path))
      const inside = file.startsWith(dist + sep) && !path.includes('\0')
      const asset = inside && statSync(file, { throwIfNoEntry: false })?.isFile()
      if (asset) {
        const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
        return sendFile(c.req.raw, file, { 'cache-control': cache })
      }
      if (extname(path)) return c.notFound()
      return sendFile(c.req.raw, join(dist, 'index.html'), { 'cache-control': 'no-cache' })
    })
  }

  return {
    app,
    store,
    ingest,
    sync,
    remote,
    async close() {
      await remote.close()
      ingest.stop()
      await sync.stop()
      await ingest.idle()
      store.close()
    },
  }
}
