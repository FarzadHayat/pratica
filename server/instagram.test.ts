import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { LibraryResponse, Source, SyncState } from '../shared/types.ts'
import { cleanTemp, makeVideo, tempDir, testApp } from './fixtures/helpers.ts'
import { collectionUrl, explainTrouble, parseListing } from './instagram.ts'

// Nothing here talks to Instagram: gallery-dl is replaced by server/fixtures/fake-gallery-dl.mjs.
const FAKE = join(import.meta.dirname, 'fixtures/fake-gallery-dl.mjs')
const COLLECTION = 'https://www.instagram.com/dancer/saved/zouk/17900000000000000/'

interface Post {
  shortcode: string
  username: string
  description: string
  date: string
  media: { num: number; video: boolean }[]
}

const post = (shortcode: string, description: string, media = [{ num: 1, video: true }]): Post => ({
  shortcode,
  username: 'zouk.teacher',
  description,
  date: '2026-03-04 05:06:07',
  media,
})

const POSTS: Post[] = [
  post('CxAAA111', 'Lateral with head movement\n\nSlow count first, then music. #zouk'),
  post('CxBBB222', 'Carousel', [
    { num: 1, video: true },
    { num: 2, video: false },
    { num: 3, video: true },
  ]),
  post('CxCCC333', 'Just a photo', [{ num: 1, video: false }]),
]

let sample: string
let control: string
let log: string
const open: ReturnType<typeof testApp>[] = []

function setFake(posts: Post[], fail: string | null = null, delay = 0) {
  writeFileSync(control, JSON.stringify({ posts, fail, sample, log, delay }))
}

const runs = () =>
  (existsSync(log) ? readFileSync(log, 'utf8') : '')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { mode: 'list' | 'download'; args: string[] })

async function setup() {
  const app = testApp({ galleryDl: FAKE })
  open.push(app)
  const source = (await (await app.call('/api/sources', 'POST', { kind: 'instagram', name: 'Zouk', location: COLLECTION })).json()) as Source
  const library = async () => (await (await app.call('/api/library')).json()) as LibraryResponse
  const state = async () => (await (await app.call('/api/sync')).json()) as SyncState
  const ids = async () => (await library()).clips.map((c) => c.id).sort()
  return { app, source, library, state, ids }
}

beforeAll(() => {
  const dir = tempDir()
  sample = join(dir, 'sample.mp4')
  makeVideo(sample)
  control = join(dir, 'control.json')
  process.env.FAKE_GALLERY_DL = control
})

afterEach(async () => {
  for (const app of open.splice(0)) await app.close()
  log = ''
})

afterAll(() => {
  delete process.env.FAKE_GALLERY_DL
  cleanTemp()
})

// A fresh log per test.
function freshLog() {
  log = join(tempDir(), 'runs.log')
}

describe('collection links', () => {
  it('accepts saved collections and tidies them', () => {
    expect(collectionUrl('https://www.instagram.com/dancer/saved/zouk/17900000000000000/')).toBe(COLLECTION)
    expect(collectionUrl(' https://instagram.com/dancer/saved/zouk/17900000000000000?igsh=abc ')).toBe(COLLECTION)
    expect(collectionUrl('https://www.instagram.com/dan.cer_1/saved/')).toBe('https://www.instagram.com/dan.cer_1/saved/')
    expect(collectionUrl('https://www.instagram.com/dancer/saved/all-posts')).toBe('https://www.instagram.com/dancer/saved/all-posts/')
  })

  it('rejects everything else', () => {
    for (const bad of [
      'https://www.instagram.com/dancer/',
      'https://www.instagram.com/reel/CxAAA111/',
      'https://www.instagram.com/dancer/saved/zouk/',
      'http://www.instagram.com/dancer/saved/',
      'https://instagram.com.evil.example/dancer/saved/',
      'https://evil.example/dancer/saved/',
      'dancer/saved',
      '--config=/etc/passwd',
    ]) {
      expect(collectionUrl(bad), bad).toBeNull()
    }
  })

  it('answers a bad link with a plain error', async () => {
    freshLog()
    const { app } = await setup()
    const res = await app.call('/api/sources', 'POST', { kind: 'instagram', name: 'x', location: 'https://www.instagram.com/dancer/' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toContain('saved collection')
  })
})

describe('listing', () => {
  it('reads videos from gallery-dl output and ignores photos', () => {
    const rows = [
      [2, { post_shortcode: 'CxAAA111' }],
      [3, 'https://cdn/a.mp4', { post_shortcode: 'CxAAA111', num: 1, type: 'image', video_url: 'https://cdn/a.mp4', username: 'teacher', description: ' Hello\nthere ', post_date: '2026-03-04 05:06:07' }],
      [3, 'https://cdn/b.jpg', { post_shortcode: 'CxBBB222', num: 1, type: 'video', video_url: null, username: 'teacher' }],
      [3, 'https://cdn/b.mp4', { post_shortcode: 'CxBBB222', num: 2, video_url: 'https://cdn/b.mp4', username: 'teacher', date: '2026-03-05T00:00:00Z' }],
      [3, 'https://cdn/c.mp4', { post_shortcode: '../etc', num: 1, video_url: 'https://cdn/c.mp4' }],
    ]
    const { videos, error } = parseListing(JSON.stringify(rows))
    expect(error).toBeNull()
    expect(videos).toEqual([
      { id: 'ig-CxAAA111', stem: 'CxAAA111_1', shortcode: 'CxAAA111', author: 'teacher', caption: 'Hello\nthere', postedAt: '2026-03-04T05:06:07.000Z' },
      { id: 'ig-CxBBB222-2', stem: 'CxBBB222_2', shortcode: 'CxBBB222', author: 'teacher', caption: '', postedAt: '2026-03-05T00:00:00.000Z' },
    ])
  })

  it('reports an error row and unreadable output', () => {
    expect(parseListing(JSON.stringify([[-1, { error: 'HttpError', message: '429 Too Many Requests' }]])).error).toContain('429')
    expect(parseListing('Traceback (most recent call last)').error).not.toBeNull()
    expect(parseListing('{}').error).not.toBeNull()
  })

  it('turns warning signs into what to do next', () => {
    expect(explainTrouble("HttpError: '429 Too Many Requests' for 'https://www.instagram.com/api'", 'chromium')).toBe(
      'Instagram is rate limiting. Wait a day before syncing again.',
    )
    expect(explainTrouble('{"message":"feedback_required","spam":true}', 'chromium')).toContain('rate limiting')
    expect(explainTrouble('HTTP redirect to login page (https://www.instagram.com/accounts/login/)', 'firefox')).toBe(
      'Instagram asked to log in again. Open Instagram in Firefox, then sync again.',
    )
    expect(explainTrouble("'401 Unauthorized' for 'https://www.instagram.com/api'", 'chromium')).toBe(
      'Instagram refused the request. Wait an hour, check you are still logged in to Instagram in Chromium, then sync again.',
    )
    expect(explainTrouble("'403 Forbidden' for 'https://www.instagram.com/api'", 'chromium')).toContain('log in again')
    expect(explainTrouble('HTTP redirect to https://www.instagram.com/challenge/?next=/', 'brave')).toContain('Open Instagram in Brave')
    expect(explainTrouble('checkpoint_required', 'chromium')).toContain('check it is you')
    expect(explainTrouble('[download][info] Downloading CxAAA111_1.mp4', 'chromium')).toBeNull()
  })
})

describe('instagram sync', () => {
  it('downloads new videos and makes clips from them', async () => {
    freshLog()
    setFake(POSTS)
    const { app, source, library, state } = await setup()
    const res = await app.syncAll()
    expect(res.status).toBe(200)
    expect(((await res.json()) as SyncState).phase).not.toBe('idle')

    expect(await state()).toMatchObject({ phase: 'done', added: 3, error: null, message: 'Added 3 clips', sourceId: null })
    const { clips, sources } = await library()
    expect(clips.map((c) => c.id).sort()).toEqual(['ig-CxAAA111', 'ig-CxBBB222', 'ig-CxBBB222-3'])
    expect(sources[0]).toMatchObject({ id: source.id, clipCount: 3 })
    expect(sources[0].lastSyncedAt).not.toBeNull()

    const clip = clips.find((c) => c.id === 'ig-CxAAA111')!
    expect(clip).toMatchObject({
      title: 'Lateral with head movement',
      caption: 'Lateral with head movement\n\nSlow count first, then music. #zouk',
      author: 'zouk.teacher',
      permalink: 'https://www.instagram.com/reel/CxAAA111/',
      postedAt: '2026-03-04T05:06:07.000Z',
      sourceIds: [source.id],
      width: 360,
      height: 640,
      optimized: true,
      removed: false,
    })
    expect((await app.call(clip.posterUrl)).status).toBe(200)
    const video = await app.call(clip.videoUrl, 'GET', undefined, { range: 'bytes=0-99' })
    expect(video.status).toBe(206)
    await video.arrayBuffer()
    expect(readdirSync(app.store.dirs.media).sort()).toEqual(['CxAAA111_1.mp4', 'CxBBB222_1.mp4', 'CxBBB222_3.mp4'])

    // One listing and one download, with our own config and never the user's.
    const calls = runs()
    expect(calls.map((r) => r.mode)).toEqual(['list', 'download'])
    for (const call of calls) {
      expect(call.args).toContain('--config-ignore')
      expect(call.args.at(-1)).toBe(COLLECTION)
    }
    const config = JSON.parse(readFileSync(join(app.store.dataDir, 'gallery-dl.json'), 'utf8')) as {
      extractor: { 'base-directory': string; instagram: Record<string, unknown> }
    }
    expect(config.extractor['base-directory']).toBe(`${app.store.dirs.media}/`)
    expect(config.extractor.instagram).toMatchObject({
      cookies: ['chromium'],
      'sleep-request': '8.0-15.0',
      videos: 'merged',
      directory: [],
      filename: '{post_shortcode}_{num}.{extension}',
      'file-filter': 'video_url',
    })
  })

  it('adds nothing the second time and does not download again', async () => {
    freshLog()
    setFake(POSTS)
    const { app, state, ids } = await setup()
    await app.syncAll()
    const before = await ids()
    await app.syncAll()
    expect(await state()).toMatchObject({ phase: 'done', added: 0, message: 'Up to date' })
    expect(await ids()).toEqual(before)
    expect(runs().map((r) => r.mode)).toEqual(['list', 'download', 'list'])
  })

  it('uses the browser from settings', async () => {
    freshLog()
    setFake(POSTS)
    const { app } = await setup()
    await app.call('/api/settings', 'PATCH', { cookieBrowser: 'firefox' })
    await app.syncAll()
    const config = readFileSync(join(app.store.dataDir, 'gallery-dl.json'), 'utf8')
    expect(JSON.parse(config).extractor.instagram.cookies).toEqual(['firefox'])
  })

  it('after a complete listing, removes what left the collection but keeps practised clips', async () => {
    freshLog()
    setFake(POSTS)
    const { app, source, library, state } = await setup()
    await app.syncAll()
    await app.call('/api/clips/ig-CxBBB222', 'PATCH', { sections: [{ id: 's1', name: 'Entry', start: 0, end: 1, status: 'new', note: '' }] })

    setFake([POSTS[0]])
    await app.syncAll()
    expect(await state()).toMatchObject({ phase: 'done', added: 0, error: null })
    const { clips, sources } = await library()
    expect(clips.map((c) => c.id).sort()).toEqual(['ig-CxAAA111', 'ig-CxBBB222'])
    expect(clips.find((c) => c.id === 'ig-CxBBB222')).toMatchObject({ removed: true, sourceIds: [] })
    expect(clips.find((c) => c.id === 'ig-CxAAA111')).toMatchObject({ removed: false, sourceIds: [source.id] })
    expect(sources[0].clipCount).toBe(1)
    // The dropped clip's files are gone, the kept clip still plays.
    expect(readdirSync(app.store.dirs.media).sort()).toEqual(['CxAAA111_1.mp4', 'CxBBB222_1.mp4'])
    expect(existsSync(app.store.posterPath('ig-CxBBB222-3'))).toBe(false)
    expect(existsSync(app.store.optimizedPath('ig-CxBBB222-3'))).toBe(false)

    // Saved again: it comes back as a normal clip.
    setFake(POSTS)
    await app.syncAll()
    const again = await library()
    expect(again.clips.find((c) => c.id === 'ig-CxBBB222')).toMatchObject({ removed: false, sourceIds: [source.id] })
    expect(again.clips).toHaveLength(3)
  })

  it('downloads and removes nothing when a clean listing shares no clip with the source', async () => {
    freshLog()
    setFake(POSTS)
    const { app, source, library, state, ids } = await setup()
    await app.syncAll()
    const before = await ids()

    // The browser is now logged in to another account.
    setFake([post('CxOTHER1', 'Someone else'), post('CxOTHER2', 'Someone else again')])
    await app.syncAll()
    const failed = await state()
    expect(failed).toMatchObject({ phase: 'error', added: 0 })
    expect(failed.error).toContain('Check which account is open in Chromium')
    expect(await ids()).toEqual(before)
    expect((await library()).clips.every((c) => !c.removed && c.sourceIds.includes(source.id))).toBe(true)
    expect(readdirSync(app.store.dirs.media).sort()).toEqual(['CxAAA111_1.mp4', 'CxBBB222_1.mp4', 'CxBBB222_3.mp4'])
    expect(runs().map((r) => r.mode)).toEqual(['list', 'download', 'list'])
  })

  it('removes nothing when a clean listing is missing a large part, but still adds new clips', async () => {
    freshLog()
    const many = Array.from({ length: 8 }, (_, i) => post(`CxMANY${i}`, `Move ${i}`))
    setFake(many)
    const { app, source, library, state } = await setup()
    await app.syncAll()
    expect(await state()).toMatchObject({ phase: 'done', added: 8 })
    const synced = (await library()).sources[0].lastSyncedAt

    // Instagram stopped after two posts: six of eight are missing.
    setFake([post('CxNEW001', 'New one'), ...many.slice(0, 2)])
    await app.syncAll()
    const failed = await state()
    expect(failed).toMatchObject({ phase: 'error', added: 1 })
    expect(failed.error).toContain('far fewer clips than before, so nothing was removed')
    const after = await library()
    expect(after.clips).toHaveLength(9)
    expect(after.clips.every((c) => !c.removed && c.sourceIds.includes(source.id))).toBe(true)
    expect(after.sources[0].lastSyncedAt).toBe(synced)
  })

  it('removes nothing when the listing fails part way', async () => {
    freshLog()
    setFake(POSTS)
    const { app, source, library, state, ids } = await setup()
    await app.syncAll()
    const before = await ids()
    const synced = (await library()).sources[0].lastSyncedAt

    setFake(POSTS, 'partial')
    await app.syncAll()
    const failed = await state()
    expect(failed).toMatchObject({ phase: 'error', message: 'Sync stopped', error: 'Instagram sync did not finish. Nothing was removed.' })
    expect(await ids()).toEqual(before)
    const after = await library()
    expect(after.clips.every((c) => !c.removed && c.sourceIds.includes(source.id))).toBe(true)
    expect(after.sources[0].lastSyncedAt).toBe(synced)
    // No download was attempted after the failed listing.
    expect(runs().map((r) => r.mode)).toEqual(['list', 'download', 'list'])
  })

  it('stops with a rate limit message and removes nothing', async () => {
    freshLog()
    setFake(POSTS)
    const { app, state, ids } = await setup()
    await app.syncAll()
    const before = await ids()

    setFake(POSTS, 'rate-limit')
    await app.syncAll()
    expect(await state()).toMatchObject({ phase: 'error', error: 'Instagram is rate limiting. Wait a day before syncing again.' })
    expect(await ids()).toEqual(before)
    expect(runs().map((r) => r.mode)).toEqual(['list', 'download', 'list'])
  })

  it('stops with a log in message when Instagram redirects to login', async () => {
    freshLog()
    setFake(POSTS, 'login')
    const { app, state, ids } = await setup()
    await app.syncAll()
    expect(await state()).toMatchObject({ phase: 'error', added: 0, error: 'Instagram asked to log in again. Open Instagram in Chromium, then sync again.' })
    expect(await ids()).toEqual([])
    expect(runs().map((r) => r.mode)).toEqual(['list'])
  })

  it('keeps what was downloaded before a rate limit and does not retry', async () => {
    freshLog()
    setFake(POSTS, 'download-429')
    const { app, state, ids, library } = await setup()
    await app.syncAll()
    expect(await state()).toMatchObject({ phase: 'error', added: 1, error: 'Instagram is rate limiting. Wait a day before syncing again.' })
    expect(await ids()).toEqual(['ig-CxAAA111'])
    expect((await library()).sources[0].lastSyncedAt).toBeNull()
    expect(runs().map((r) => r.mode)).toEqual(['list', 'download'])

    // Syncing again right away leaves Instagram alone.
    setFake(POSTS)
    await app.syncAll()
    const held = await state()
    expect(held).toMatchObject({ phase: 'error', added: 0 })
    expect(held.error).toMatch(/^Instagram sync is paused until .+ to protect your account\.$/)
    expect(runs().map((r) => r.mode)).toEqual(['list', 'download'])

    // A restart clears the pause, and the next sync picks up the rest.
    const dataDir = app.store.dataDir
    await app.close()
    open.splice(open.indexOf(app), 1)
    const again = testApp({ dataDir, galleryDl: FAKE })
    open.push(again)
    await again.syncAll()
    expect((await (await again.call('/api/sync')).json()) as SyncState).toMatchObject({ phase: 'done', added: 2 })
    const clips = ((await (await again.call('/api/library')).json()) as LibraryResponse).clips
    expect(clips.map((c) => c.id).sort()).toEqual(['ig-CxAAA111', 'ig-CxBBB222', 'ig-CxBBB222-3'])
  })

  it('tells the dancer to wait when Instagram answers 401, and pauses Instagram syncs', async () => {
    freshLog()
    setFake(POSTS, 'unauthorized')
    const { app, state, ids } = await setup()
    await app.syncAll()
    expect(await state()).toMatchObject({
      phase: 'error',
      added: 0,
      error: 'Instagram refused the request. Wait an hour, check you are still logged in to Instagram in Chromium, then sync again.',
    })
    expect(await ids()).toEqual([])

    setFake(POSTS)
    await app.syncAll()
    expect((await state()).error).toContain('Instagram sync is paused until')
    expect(runs().map((r) => r.mode)).toEqual(['list'])
  })

  it('does not download a deleted clip again', async () => {
    freshLog()
    setFake(POSTS)
    const { app, state, ids } = await setup()
    await app.syncAll()
    expect((await app.call('/api/clips/ig-CxBBB222-3', 'DELETE')).status).toBe(204)
    expect(readdirSync(app.store.dirs.media).sort()).toEqual(['CxAAA111_1.mp4', 'CxBBB222_1.mp4'])
    await app.syncAll()
    expect(await state()).toMatchObject({ phase: 'done', added: 0 })
    expect(await ids()).toEqual(['ig-CxAAA111', 'ig-CxBBB222'])
    expect(readdirSync(app.store.dirs.media).sort()).toEqual(['CxAAA111_1.mp4', 'CxBBB222_1.mp4'])
  })

  it('does not bring back a clip deleted while its sync is downloading', async () => {
    freshLog()
    setFake(POSTS.slice(0, 1))
    const { app, state, ids } = await setup()
    await app.syncAll()

    // A new post starts a download run. The first clip is deleted while that run is still going.
    setFake(POSTS, null, 1500)
    expect((await app.call('/api/sync', 'POST', {})).status).toBe(200)
    await expect.poll(async () => (await state()).phase, { timeout: 5000 }).toBe('downloading')
    expect((await app.call('/api/clips/ig-CxAAA111', 'DELETE')).status).toBe(204)
    await app.sync.finished()
    await app.ingest.idle()

    expect(await state()).toMatchObject({ phase: 'done', added: 2 })
    expect(await ids()).toEqual(['ig-CxBBB222', 'ig-CxBBB222-3'])
    expect(readdirSync(app.store.dirs.media).sort()).toEqual(['CxBBB222_1.mp4', 'CxBBB222_3.mp4'])
  })

  it('runs one sync at a time', async () => {
    freshLog()
    setFake(POSTS)
    const { app, source, state } = await setup()
    const first = await app.call('/api/sync', 'POST', { sourceId: source.id })
    expect(first.status).toBe(200)
    const second = await app.call('/api/sync', 'POST', {})
    expect(second.status).toBe(409)
    expect((await app.call(`/api/sources/${source.id}`, 'DELETE')).status).toBe(409)
    await app.sync.finished()
    await app.ingest.idle()
    expect(await state()).toMatchObject({ phase: 'done', added: 3 })
    expect((await app.call('/api/sync', 'POST', { sourceId: 'nope' })).status).toBe(404)
  })

  it('says so when gallery-dl is not installed', async () => {
    freshLog()
    const app = testApp({ galleryDl: '/no/such/gallery-dl' })
    open.push(app)
    await app.call('/api/sources', 'POST', { kind: 'instagram', name: 'Zouk', location: COLLECTION })
    await app.syncAll()
    const state = (await (await app.call('/api/sync')).json()) as SyncState
    expect(state).toMatchObject({ phase: 'error', error: 'gallery-dl is not installed. Install it, then sync again.' })
  })
})
