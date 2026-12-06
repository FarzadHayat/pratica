import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type { Clip, LibraryResponse, Settings, Source } from '../shared/types.ts'
import { cleanTemp, makeVideo, tempDir, testApp } from './fixtures/helpers.ts'
import { parseRange } from './media.ts'

type App = ReturnType<typeof testApp>

const open: App[] = []

function start(config: Parameters<typeof testApp>[0] = {}): App {
  const app = testApp(config)
  open.push(app)
  return app
}

/** A folder source holding two different videos, already synced. */
async function withFolder() {
  const app = start()
  const folder = join(tempDir(), 'Zouk basics')
  mkdirSync(join(folder, 'Turns'), { recursive: true })
  makeVideo(join(folder, 'lateral.mp4'), 'testsrc')
  makeVideo(join(folder, 'Turns', 'soltinho.mp4'), 'testsrc2')
  const source = (await (await app.call('/api/sources', 'POST', { kind: 'folder', name: 'Basics', location: folder })).json()) as Source
  await app.syncAll()
  const library = async () => (await (await app.call('/api/library')).json()) as LibraryResponse
  return { app, folder, source, library }
}

afterEach(async () => {
  for (const app of open.splice(0)) await app.close()
})

afterAll(cleanTemp)

describe('parseRange', () => {
  it('reads plain, open and suffix ranges', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 })
    expect(parseRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 })
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 })
    expect(parseRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 })
  })

  it('rejects ranges outside the file and ignores what it cannot read', () => {
    expect(parseRange('bytes=1000-', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=10-5', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=-0', 1000)).toBe('unsatisfiable')
    expect(parseRange(null, 1000)).toBe('ignore')
    expect(parseRange('bytes=0-1,5-9', 1000)).toBe('ignore')
    expect(parseRange('lines=1-2', 1000)).toBe('ignore')
  })
})

describe('folder sources', () => {
  it('adds every video once, with details read from the file', async () => {
    const { app, source, library } = await withFolder()
    const { clips, sources } = await library()

    expect(clips).toHaveLength(2)
    expect(sources[0]).toMatchObject({ id: source.id, kind: 'folder', name: 'Basics', clipCount: 2 })
    expect(sources[0].lastSyncedAt).not.toBeNull()

    const clip = clips.find((c) => c.caption === 'soltinho')!
    expect(clip.id).toMatch(/^f-[0-9a-f]{40}$/)
    expect(clip).toMatchObject({ title: 'soltinho', author: 'Turns', permalink: null, width: 360, height: 640, fps: 30 })
    expect(clip.duration).toBeGreaterThan(1.5)
    expect(clip.duration).toBeLessThan(2.5)
    expect(clip.sourceIds).toEqual([source.id])
    expect(clip.optimized).toBe(true)
    expect(clips.find((c) => c.caption === 'lateral')!.author).toBe('Zouk basics')

    await app.syncAll()
    expect((await library()).clips.map((c) => c.id).sort()).toEqual(clips.map((c) => c.id).sort())
    expect((await (await app.call('/api/sync')).json()) as object).toMatchObject({ phase: 'done', added: 0, error: null })
  })

  it('keeps the same clip when a file is moved', async () => {
    const { app, folder, library } = await withFolder()
    const before = (await library()).clips.find((c) => c.caption === 'lateral')!
    renameSync(join(folder, 'lateral.mp4'), join(folder, 'Turns', 'lateral.mp4'))
    await app.syncAll()
    const after = await library()
    expect(after.clips).toHaveLength(2)
    expect(after.clips.find((c) => c.id === before.id)).toBeDefined()
  })

  it('drops a missing file, but keeps a clip that has practice data', async () => {
    const { app, folder, source, library } = await withFolder()
    const { clips } = await library()
    const practised = clips.find((c) => c.caption === 'lateral')!
    const plain = clips.find((c) => c.caption === 'soltinho')!
    await app.call(`/api/clips/${practised.id}`, 'PATCH', { note: 'watch the hips' })
    makeVideo(join(folder, 'bonus.mp4'), 'smptebars')

    rmSync(join(folder, 'lateral.mp4'))
    rmSync(join(folder, 'Turns', 'soltinho.mp4'))
    await app.syncAll()

    const after = await library()
    expect(after.clips.find((c) => c.id === plain.id)).toBeUndefined()
    expect(existsSync(app.store.posterPath(plain.id))).toBe(false)
    expect(after.clips.find((c) => c.id === practised.id)).toMatchObject({ removed: true, sourceIds: [], note: 'watch the hips' })
    expect(after.sources.find((s) => s.id === source.id)!.clipCount).toBe(1)
    // The practice copy still plays although the file is gone.
    expect((await app.call(`/media/${practised.id}/video`)).status).toBe(200)
  })

  it('removes nothing when the folder itself is missing', async () => {
    const { app, folder, library } = await withFolder()
    renameSync(folder, `${folder} away`)
    await app.syncAll()
    const state = (await (await app.call('/api/sync')).json()) as { phase: string; error: string }
    expect(state.phase).toBe('error')
    expect(state.error).toContain('not found')
    expect((await library()).clips.filter((c) => !c.removed)).toHaveLength(2)
  })

  it('removes nothing when a subfolder cannot be read, and still adds new clips', async () => {
    const { app, folder, source, library } = await withFolder()
    makeVideo(join(folder, 'bonus.mp4'), 'smptebars')
    chmodSync(join(folder, 'Turns'), 0o000)
    try {
      await app.syncAll()
    } finally {
      chmodSync(join(folder, 'Turns'), 0o755)
    }
    const state = (await (await app.call('/api/sync')).json()) as { phase: string; error: string; added: number }
    expect(state).toMatchObject({ phase: 'error', added: 1, error: 'Part of Basics could not be read. Nothing was removed.' })
    const { clips } = await library()
    expect(clips).toHaveLength(3)
    expect(clips.every((c) => !c.removed && c.sourceIds.includes(source.id))).toBe(true)

    // Readable again: a normal sync, and a file that is really gone is still dropped.
    rmSync(join(folder, 'Turns', 'soltinho.mp4'))
    await app.syncAll()
    expect((await (await app.call('/api/sync')).json()) as object).toMatchObject({ phase: 'done', error: null })
    expect((await library()).clips.map((c) => c.caption).sort()).toEqual(['bonus', 'lateral'])
  })

  it('stays out of its own data folder', async () => {
    const folder = tempDir()
    const dataDir = join(folder, 'practica-data')
    const app = start({ dataDir })
    makeVideo(join(folder, 'lateral.mp4'))
    const own = await app.call('/api/sources', 'POST', { kind: 'folder', name: 'x', location: dataDir })
    expect(own.status).toBe(400)
    expect(((await own.json()) as { error: string }).error).toContain('where Prática keeps its own files')
    expect((await app.call('/api/sources', 'POST', { kind: 'folder', name: 'x', location: join(dataDir, 'media') })).status).toBe(400)

    // A folder that holds the data folder is fine: practice copies in there are not picked up as clips.
    expect((await app.call('/api/sources', 'POST', { kind: 'folder', name: 'Videos', location: folder })).status).toBe(200)
    await app.syncAll()
    await app.syncAll()
    const { clips } = (await (await app.call('/api/library')).json()) as LibraryResponse
    expect(clips.map((c) => c.caption)).toEqual(['lateral'])
    expect(clips[0].optimized).toBe(true)
  })

  it('deletes a clip without touching the file in the folder, and does not bring it back', async () => {
    const { app, folder, library } = await withFolder()
    const clip = (await library()).clips.find((c) => c.caption === 'lateral')!
    expect((await app.call(`/api/clips/${clip.id}`, 'DELETE')).status).toBe(204)
    expect(existsSync(join(folder, 'lateral.mp4'))).toBe(true)
    expect(existsSync(app.store.posterPath(clip.id))).toBe(false)
    expect(existsSync(app.store.optimizedPath(clip.id))).toBe(false)
    expect((await app.call(`/api/clips/${clip.id}`, 'DELETE')).status).toBe(404)
    await app.syncAll()
    expect((await library()).clips.map((c) => c.caption)).toEqual(['soltinho'])
  })

  it('removing a source keeps only clips with practice data', async () => {
    const { app, folder, source, library } = await withFolder()
    const clip = (await library()).clips[0]
    await app.call(`/api/clips/${clip.id}`, 'PATCH', { queued: true })
    expect((await app.call(`/api/sources/${source.id}`, 'DELETE')).status).toBe(204)
    const after = await library()
    expect(after.sources).toEqual([])
    expect(after.clips.map((c) => c.id)).toEqual([clip.id])
    expect(after.clips[0].removed).toBe(true)
    expect(existsSync(join(folder, 'lateral.mp4'))).toBe(true)
  })

  it('rejects a folder that does not exist and a second copy of a source', async () => {
    const { app, folder } = await withFolder()
    const missing = await app.call('/api/sources', 'POST', { kind: 'folder', name: 'x', location: '/no/such/folder' })
    expect(missing.status).toBe(400)
    expect(((await missing.json()) as { error: string }).error).toBe('Folder not found')
    expect((await app.call('/api/sources', 'POST', { kind: 'folder', name: 'again', location: folder })).status).toBe(400)
    expect((await app.call('/api/sources', 'POST', { kind: 'folder', name: 'x', location: 'relative/path' })).status).toBe(400)
  })
})

describe('media', () => {
  it('serves byte ranges of the video', async () => {
    const { app, library } = await withFolder()
    const clip = (await library()).clips[0]
    const size = statSync(app.store.optimizedPath(clip.id)).size
    const get = (headers: Record<string, string> = {}, method = 'GET') => app.call(clip.videoUrl, method, undefined, headers)

    const whole = await get()
    expect(whole.status).toBe(200)
    expect(whole.headers.get('content-type')).toBe('video/mp4')
    expect(whole.headers.get('accept-ranges')).toBe('bytes')
    expect(whole.headers.get('content-length')).toBe(String(size))
    expect(whole.headers.get('etag')).toBeTruthy()
    expect(whole.headers.get('last-modified')).toBeTruthy()
    const bytes = Buffer.from(await whole.arrayBuffer())
    expect(bytes.length).toBe(size)

    const part = await get({ range: 'bytes=10-109' })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe(`bytes 10-109/${size}`)
    expect(part.headers.get('content-length')).toBe('100')
    expect(Buffer.from(await part.arrayBuffer()).equals(bytes.subarray(10, 110))).toBe(true)

    const open = await get({ range: `bytes=${size - 50}-` })
    expect(open.status).toBe(206)
    expect(open.headers.get('content-range')).toBe(`bytes ${size - 50}-${size - 1}/${size}`)
    expect(Buffer.from(await open.arrayBuffer()).equals(bytes.subarray(size - 50))).toBe(true)

    const suffix = await get({ range: 'bytes=-20' })
    expect(suffix.status).toBe(206)
    expect(suffix.headers.get('content-range')).toBe(`bytes ${size - 20}-${size - 1}/${size}`)
    expect(Buffer.from(await suffix.arrayBuffer()).equals(bytes.subarray(size - 20))).toBe(true)

    const past = await get({ range: `bytes=${size}-` })
    expect(past.status).toBe(416)
    expect(past.headers.get('content-range')).toBe(`bytes */${size}`)

    const head = await get({ range: 'bytes=0-9' }, 'HEAD')
    expect(head.status).toBe(206)
    expect(head.headers.get('content-length')).toBe('10')
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const cached = await get({ 'if-none-match': whole.headers.get('etag')! })
    expect(cached.status).toBe(304)

    const stale = await get({ range: 'bytes=0-9', 'if-range': '"something-else"' })
    expect(stale.status).toBe(200)
  })

  it('serves the original until the practice copy exists', async () => {
    const { app, folder, library } = await withFolder()
    const clip = (await library()).clips.find((c) => c.caption === 'lateral')!
    const original = statSync(join(folder, 'lateral.mp4')).size
    const pinned = await app.call(`/media/${clip.id}/video?v=0`)
    expect(pinned.headers.get('content-length')).toBe(String(original))

    app.store.run('UPDATE clips SET optimized = 0 WHERE id = ?', clip.id)
    const fallback = await app.call(`/media/${clip.id}/video`)
    expect(fallback.status).toBe(200)
    expect(fallback.headers.get('content-length')).toBe(String(original))
    expect(((await library()).clips.find((c) => c.id === clip.id) as Clip).optimized).toBe(false)
  })

  it('serves posters with a long cache lifetime', async () => {
    const { app, library } = await withFolder()
    const clip = (await library()).clips[0]
    const res = await app.call(clip.posterUrl)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('cache-control')).toContain('max-age=31536000')
    const jpg = Buffer.from(await res.arrayBuffer())
    expect(jpg.subarray(0, 2).toString('hex')).toBe('ffd8')
  })

  it('finds media by clip id only', async () => {
    const { app } = await withFolder()
    for (const path of ['/media/nope/video', '/media/..%2F..%2Fpractica.db/video', '/media/%2Fetc%2Fpasswd/poster.jpg', '/media/x/other']) {
      expect((await app.call(path)).status).toBe(404)
    }
  })

  it('makes a practice copy for mkv and serves nothing before it', async () => {
    const app = start()
    const folder = tempDir()
    makeVideo(join(folder, 'clip.mkv'))
    await app.call('/api/sources', 'POST', { kind: 'folder', name: 'mkv', location: folder })
    await app.syncAll()
    const [clip] = ((await (await app.call('/api/library')).json()) as LibraryResponse).clips
    expect(clip.optimized).toBe(true)
    const ready = await app.call(clip.videoUrl)
    expect(ready.status).toBe(200)
    expect(ready.headers.get('content-type')).toBe('video/mp4')
    await ready.arrayBuffer()

    app.store.run('UPDATE clips SET optimized = 0 WHERE id = ?', clip.id)
    expect((await app.call(`/media/${clip.id}/video`)).status).toBe(404)
  })

  it('makes missing practice copies again after a restart', async () => {
    const dataDir = tempDir()
    const folder = tempDir()
    makeVideo(join(folder, 'clip.mp4'))
    const first = testApp({ dataDir })
    await first.call('/api/sources', 'POST', { kind: 'folder', name: 'x', location: folder })
    await first.syncAll()
    const [clip] = ((await (await first.call('/api/library')).json()) as LibraryResponse).clips
    const copy = first.store.optimizedPath(clip.id)
    await first.close()
    rmSync(copy)

    const second = start({ dataDir })
    expect(second.store.getClip(clip.id)!.optimized).toBe(false)
    await second.ingest.idle()
    expect(second.store.getClip(clip.id)!.optimized).toBe(true)
    expect(existsSync(copy)).toBe(true)
  })
})

describe('clip changes', () => {
  it('replaces sections and merges prefs', async () => {
    const { app, library } = await withFolder()
    const clip = (await library()).clips[0]
    const patch = async (body: unknown) => app.call(`/api/clips/${clip.id}`, 'PATCH', body)
    const section = (id: string, start: number) => ({ id, name: id, start, end: start + 1, status: 'new', note: '' })

    let res = await patch({ sections: [section('a', 0), section('b', 1)], prefs: { mirror: true, speed: 0.5 } })
    expect(res.status).toBe(200)
    let next = (await res.json()) as Clip
    expect(next.sections.map((s) => s.id)).toEqual(['a', 'b'])
    expect(next.prefs).toEqual({ mirror: true, zoom: 1, panX: 0, panY: 0, speed: 0.5 })

    res = await patch({ sections: [{ ...section('c', 0.5), status: 'drilling' }], prefs: { zoom: 2 } })
    next = (await res.json()) as Clip
    expect(next.sections).toEqual([{ id: 'c', name: 'c', start: 0.5, end: 1.5, status: 'drilling', note: '' }])
    expect(next.prefs).toEqual({ mirror: true, zoom: 2, panX: 0, panY: 0, speed: 0.5 })

    res = await patch({ title: '  Lateral with head  ', status: 'got-it', queued: true, note: 'slow', lastPractisedAt: '2026-01-02T03:04:05.000Z' })
    next = (await res.json()) as Clip
    expect(next).toMatchObject({ title: 'Lateral with head', status: 'got-it', queued: true, note: 'slow', lastPractisedAt: '2026-01-02T03:04:05.000Z' })
    expect(next.sections).toHaveLength(1)
    expect(next.caption).toBe(clip.caption)

    // An empty title goes back to the caption.
    next = (await (await patch({ title: '' })).json()) as Clip
    expect(next.title).toBe(clip.caption)

    const stored = (await library()).clips.find((c) => c.id === clip.id)!
    expect(stored).toEqual(next)
  })

  it('rejects bad input and unknown clips', async () => {
    const { app, library } = await withFolder()
    const clip = (await library()).clips[0]
    for (const body of [{ status: 'mastered' }, { sections: 'no' }, { sections: [{ id: 'a' }] }, { prefs: { zoom: 'big' } }, { queued: 'yes' }, []]) {
      expect((await app.call(`/api/clips/${clip.id}`, 'PATCH', body)).status).toBe(400)
    }
    expect((await app.call('/api/clips/nope', 'PATCH', { note: 'x' })).status).toBe(404)
    expect((await library()).clips.find((c) => c.id === clip.id)).toEqual(clip)
  })
})

describe('protection', () => {
  const hostOf = (app: App, host: string, path = '/api/library') => app.app.request(`http://${host}${path}`)

  it('only answers to known host names', async () => {
    const app = start({ allowedHosts: ['practica.lan'] })
    for (const host of ['localhost', 'localhost:4747', '127.0.0.1:4747', '[::1]:4747', 'pc.tail1234.ts.net', 'practica.lan:4747']) {
      expect((await hostOf(app, host)).status, host).toBe(200)
    }
    for (const host of ['evil.example', 'localhost.evil.example', 'ts.net.evil.example', '192.168.1.5:4747', 'evil.example:4747']) {
      expect((await hostOf(app, host)).status, host).toBe(403)
      expect((await hostOf(app, host, '/media/x/video')).status, host).toBe(403)
    }
  })

  it('refuses writes from other sites', async () => {
    const app = start()
    const post = (headers: Record<string, string>) => app.call('/api/remote/command', 'POST', { type: 'toggle' }, headers)
    expect((await post({})).status).toBe(204)
    expect((await post({ origin: 'http://localhost' })).status).toBe(204)
    expect((await post({ 'sec-fetch-site': 'same-origin' })).status).toBe(204)
    expect((await post({ origin: 'https://evil.example' })).status).toBe(403)
    expect((await post({ origin: 'http://localhost:9999' })).status).toBe(403)
    expect((await post({ origin: 'null' })).status).toBe(403)
    expect((await post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await app.call('/api/clips/x', 'DELETE', undefined, { origin: 'https://evil.example' })).status).toBe(403)
    // Reading is not blocked by Origin: the browser's own rules keep other sites from seeing the answer.
    expect((await app.call('/api/library', 'GET', undefined, { origin: 'https://evil.example' })).status).toBe(200)
  })

  it('takes only JSON bodies', async () => {
    const app = start()
    const send = (type: string) =>
      app.app.request('http://localhost/api/remote/command', { method: 'POST', body: '{"type":"toggle"}', headers: { 'content-type': type } })
    expect((await send('text/plain')).status).toBe(415)
    expect((await send('application/x-www-form-urlencoded')).status).toBe(415)
    expect((await send('application/json; charset=utf-8')).status).toBe(204)
    expect((await app.call('/api/sync', 'POST')).status).toBe(200)
  })
})

describe('settings', () => {
  it('remembers the browser and reports tools', async () => {
    const dataDir = tempDir()
    const app = testApp({ dataDir, galleryDl: '/no/such/gallery-dl', shareUrl: 'https://pc.tail1234.ts.net' })
    const settings = (await (await app.call('/api/settings')).json()) as Settings
    expect(settings).toMatchObject({ cookieBrowser: 'chromium', shareUrl: 'https://pc.tail1234.ts.net' })
    expect(settings.tools).toMatchObject({ galleryDl: false, ffmpeg: true })
    expect((await app.call('/api/settings', 'PATCH', { cookieBrowser: 'netscape' })).status).toBe(400)
    expect(((await (await app.call('/api/settings', 'PATCH', { cookieBrowser: 'firefox' })).json()) as Settings).cookieBrowser).toBe('firefox')
    await app.close()

    const again = start({ dataDir })
    const kept = (await (await again.call('/api/settings')).json()) as Settings
    expect(kept).toMatchObject({ cookieBrowser: 'firefox', shareUrl: null })
  })
})

describe('remote control', () => {
  it('sends commands and state to every listener, and the latest state on connect', async () => {
    const app = start()
    const state = { clipId: 'c1', title: 'Lateral', playing: true, time: 1, duration: 2, speed: 1, mirror: false, looping: false, sectionName: null }
    expect((await app.call('/api/remote/state', 'POST', state)).status).toBe(204)

    const stop = new AbortController()
    const res = await app.app.request('http://localhost/api/remote/events', { signal: stop.signal })
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    const reader = res.body!.getReader()
    let text = ''
    const until = async (needle: string) => {
      while (!text.includes(needle)) {
        const { value, done } = await reader.read()
        if (done) throw new Error(`Stream ended before "${needle}"`)
        text += new TextDecoder().decode(value)
      }
    }

    await until('"title":"Lateral"')
    expect(text).toContain('event: state')
    expect(app.remote.listenerCount()).toBe(1)

    expect((await app.call('/api/remote/command', 'POST', { type: 'seek', delta: -5 })).status).toBe(204)
    await until('event: command')
    await until('{"type":"seek","delta":-5}')

    await app.call('/api/remote/state', 'POST', { ...state, playing: false })
    await until('"playing":false')

    expect((await app.call('/api/remote/command', 'POST', { type: 'explode' })).status).toBe(400)

    await reader.cancel()
    stop.abort()
    await expect.poll(() => app.remote.listenerCount()).toBe(0)
  })
  it('says bye to every open stream before closing, so pages do not wake it again', async () => {
    const app = testApp()
    const res = await app.app.request('http://localhost/api/remote/events')
    const reader = res.body!.getReader()
    let text = ''
    const read = async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        text += new TextDecoder().decode(value)
      }
    }
    const ended = read()
    await expect.poll(() => app.remote.listenerCount()).toBe(1)
    await app.close()
    await ended
    expect(text).toContain('event: bye')
    expect(app.remote.listenerCount()).toBe(0)
  })

  it('leaves no listener behind after a HEAD request', async () => {
    const app = start()
    const res = await app.app.request('http://localhost/api/remote/events', { method: 'HEAD' })
    expect(res.status).toBe(200)
    expect(app.remote.listenerCount()).toBe(0)
  })
})

describe('web app', () => {
  it('serves the built files and falls back to the page for app routes', async () => {
    const dist = tempDir()
    mkdirSync(join(dist, 'assets'))
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Prática</title>')
    writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1)')
    writeFileSync(join(dist, 'manifest.webmanifest'), '{"id":"/"}')
    writeFileSync(join(dist, 'sw.js'), '')
    const app = start({ distDir: dist })

    const page = await app.call('/')
    expect(page.headers.get('content-type')).toContain('text/html')
    expect(await page.text()).toContain('Prática')
    expect(await (await app.call('/clip/f-123')).text()).toContain('Prática')

    const script = await app.call('/assets/app.js')
    expect(script.headers.get('content-type')).toContain('javascript')
    expect(script.headers.get('cache-control')).toContain('immutable')
    await script.arrayBuffer()

    // The install manifest and the service worker are files, not app routes, and must stay fresh.
    const manifest = await app.call('/manifest.webmanifest')
    expect(manifest.headers.get('content-type')).toBe('application/manifest+json')
    expect(await manifest.json()).toMatchObject({ id: '/' })
    const worker = await app.call('/sw.js')
    expect(worker.headers.get('content-type')).toContain('javascript')
    expect(worker.headers.get('cache-control')).toBe('no-cache')
    await worker.arrayBuffer()
    expect((await app.call('/missing.webmanifest')).status).toBe(404)

    expect((await app.call('/assets/missing.js')).status).toBe(404)
    expect((await app.call('/api/nope')).status).toBe(404)
    for (const path of ['/..%2Fpractica.db', '/%2e%2e/%2e%2e/etc/passwd', '/assets/..%2F..%2Fpractica.db']) {
      const res = await app.call(path)
      expect(await res.text(), path).not.toContain('SQLite')
      expect(res.headers.get('content-type') ?? '', path).not.toContain('octet-stream')
    }
  })
})
