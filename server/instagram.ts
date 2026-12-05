// Instagram sources: reads a saved collection with gallery-dl and downloads its videos.
// Everything here is careful with the account: one run, no retries, stop at the first sign of trouble.
import { spawn } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import { access, constants } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import type { SourceRow, Store } from './db.ts'
import { SyncError } from './folder.ts'
import type { Ingest } from './ingest.ts'

const COLLECTION = /^\/([\w.]+)\/saved(?:\/all-posts|\/([^/]+)\/(\d+))?\/?$/

/** Returns the tidy collection URL, or null if this is not a saved collection. */
export function collectionUrl(input: string): string | null {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || !/^(www\.)?instagram\.com$/.test(url.hostname)) return null
  const m = COLLECTION.exec(url.pathname)
  if (!m) return null
  const rest = m[2] ? `${m[2]}/${m[3]}/` : url.pathname.includes('/all-posts') ? 'all-posts/' : ''
  return `https://www.instagram.com/${m[1]}/saved/${rest}`
}

/** True when the program can be started: a path that is executable, or a name found on PATH. */
export async function toolExists(program: string): Promise<boolean> {
  const candidates = program.includes('/')
    ? [program]
    : (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, program))
  for (const file of candidates) {
    if (await access(file, constants.X_OK).then(() => true, () => false)) return true
  }
  return false
}

export interface ListedVideo {
  /** Clip id: "ig-<shortcode>", or "ig-<shortcode>-<num>" for later videos of the same post. */
  id: string
  /** File name without extension, as gallery-dl writes it. */
  stem: string
  shortcode: string
  author: string
  caption: string
  postedAt: string | null
}

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Reads "gallery-dl -j" output. `error` is set if gallery-dl reported a problem or the output is unreadable. */
export function parseListing(stdout: string): { videos: ListedVideo[]; error: string | null } {
  let rows: unknown
  try {
    rows = JSON.parse(stdout)
  } catch {
    return { videos: [], error: 'unreadable listing' }
  }
  if (!Array.isArray(rows)) return { videos: [], error: 'unreadable listing' }

  const videos = new Map<string, ListedVideo>()
  let error: string | null = null
  for (const row of rows) {
    if (!Array.isArray(row)) continue
    if (row[0] === -1) {
      const info = (row[1] ?? {}) as { error?: unknown; message?: unknown }
      error = `${String(info.error ?? 'error')}: ${String(info.message ?? '')}`
    }
    if (row[0] !== 3) continue
    const meta = (row[2] ?? {}) as Record<string, unknown>
    const shortcode = meta.post_shortcode
    const num = Number(meta.num ?? 1)
    // A video has a video_url. The "type" key is not reliable.
    if (!meta.video_url || typeof shortcode !== 'string' || !/^[\w-]+$/.test(shortcode) || !Number.isInteger(num) || num < 1) continue
    const id = num === 1 ? `ig-${shortcode}` : `ig-${shortcode}-${num}`
    videos.set(id, {
      id,
      stem: `${shortcode}_${num}`,
      shortcode,
      author: typeof meta.username === 'string' ? meta.username : '',
      caption: typeof meta.description === 'string' ? meta.description.trim() : '',
      postedAt: isoDate(meta.post_date) ?? isoDate(meta.date),
    })
  }
  return { videos: [...videos.values()], error }
}

const BROWSER_NAMES: Record<string, string> = { chromium: 'Chromium', chrome: 'Chrome', firefox: 'Firefox', brave: 'Brave' }

/** Turns gallery-dl error output into what the dancer should do, or null if nothing alarming is in it. */
export function explainTrouble(text: string, browser: string): string | null {
  const name = BROWSER_NAMES[browser] ?? browser
  if (/\b429\b|too many requests|feedback_required|rate.?limit/i.test(text)) {
    return 'Instagram is rate limiting. Wait a day before syncing again.'
  }
  if (/challenge|checkpoint/i.test(text)) {
    return `Instagram wants to check it is you. Open Instagram in ${name} and follow the steps, then sync again.`
  }
  if (/accounts\/login|redirect to (login|home)|login_required|AuthRequired|AuthorizationError|AuthenticationError|credentials required|\b40[13]\b/i.test(text)) {
    return `Instagram asked to log in again. Open Instagram in ${name}, then sync again.`
  }
  return null
}

export interface InstagramContext {
  store: Store
  ingest: Ingest
  galleryDl: string
  /** Lets the caller stop the running gallery-dl. */
  onProcess: (kill: (() => void) | null) => void
  report: (phase: 'listing' | 'downloading' | 'processing', message: string, done?: number, total?: number) => void
}

/** Our own gallery-dl config. The user's config is never loaded. Holds no cookie values, only the browser name. */
function writeConfig(store: Store, skipStems: string[]): string {
  const file = join(store.dataDir, 'gallery-dl.json')
  const skip = skipStems.length > 0 ? ` and (post_shortcode + '_' + str(num)) not in (${skipStems.map((s) => `'${s}'`).join(', ')},)` : ''
  const config = {
    extractor: {
      'base-directory': `${store.dirs.media}/`,
      instagram: {
        directory: [],
        filename: '{post_shortcode}_{num}.{extension}',
        cookies: [store.cookieBrowser()],
        'sleep-request': '8.0-15.0',
        retries: 0,
        videos: 'merged',
        'file-filter': `video_url${skip}`,
      },
    },
    cache: { file: join(store.dataDir, 'gallery-dl-cache.sqlite3') },
  }
  writeFileSync(file, JSON.stringify(config, null, 2))
  return file
}

interface RunResult {
  code: number | null
  stdout: string
  /** Plain-language reason the run was stopped or failed, if any. */
  trouble: string | null
}

function runGalleryDl(ctx: InstagramContext, args: string[], browser: string): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(ctx.galleryDl, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let trouble: string | null = null
    let pending = ''
    ctx.onProcess(() => child.kill('SIGTERM'))
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => {
      pending += chunk.toString()
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        // Stop at the first warning sign instead of letting gallery-dl carry on.
        trouble ??= explainTrouble(line, browser)
        if (trouble) child.kill('SIGTERM')
      }
    })
    child.on('error', reject)
    child.on('close', (code) => {
      ctx.onProcess(null)
      resolve({ code, stdout: Buffer.concat(out).toString(), trouble: trouble ?? explainTrouble(pending, browser) })
    })
  })
}

/** File name stems ("shortcode_num") of finished downloads in media/. */
function downloadedStems(store: Store): Map<string, string> {
  const stems = new Map<string, string>()
  for (const name of readdirSync(store.dirs.media)) {
    if (name.endsWith('.part')) continue
    stems.set(name.slice(0, name.lastIndexOf('.')), name)
  }
  return stems
}

const FAILED = 'Instagram sync did not finish. Nothing was removed.'

export async function syncInstagram(ctx: InstagramContext, source: SourceRow): Promise<number> {
  const { store, ingest, report } = ctx
  const browser = store.cookieBrowser()
  if (!(await toolExists(ctx.galleryDl))) throw new SyncError('gallery-dl is not installed. Install it, then sync again.')

  const deleted = store.all<{ id: string }>("SELECT id FROM deleted_clips WHERE id LIKE 'ig-%'").map((r) => r.id)
  // "ig-abc-2" is video 2 of post "abc", or the only video of post "abc-2". Skip both readings.
  const skipStems = deleted.flatMap((id) => {
    const rest = id.slice(3)
    if (!/^[\w-]+$/.test(rest)) return []
    const later = /^(.+)-(\d+)$/.exec(rest)
    return later ? [`${rest}_1`, `${later[1]}_${later[2]}`] : [`${rest}_1`]
  })
  const base = ['--config-ignore', '--config', writeConfig(store, skipStems), '--no-input', '--no-colors']

  // 1. The full current membership of the collection.
  report('listing', `Reading ${source.name} from Instagram`)
  const listed = await runGalleryDl(ctx, [...base, '--dump-json', source.location], browser)
  const listing = parseListing(listed.stdout)
  const listTrouble = listed.trouble ?? (listing.error ? explainTrouble(listing.error, browser) : null)
  if (listTrouble) throw new SyncError(listTrouble)
  if (listed.code !== 0 || listing.error) throw new SyncError(FAILED)

  const wanted = listing.videos.filter((v) => !store.isDeleted(v.id))

  // 2. Download what is not on disk yet. Skipped entirely when there is nothing new.
  let onDisk = downloadedStems(store)
  const missing = wanted.filter((v) => !onDisk.has(v.stem))
  let downloadTrouble: string | null = null
  if (missing.length > 0) {
    const progress = () => {
      const have = downloadedStems(store)
      const done = missing.filter((v) => have.has(v.stem)).length
      report('downloading', `Downloading ${Math.min(done + 1, missing.length)} of ${missing.length}`, done, missing.length)
    }
    progress()
    const timer = setInterval(progress, 1000)
    try {
      const result = await runGalleryDl(ctx, [...base, source.location], browser)
      if (result.trouble) downloadTrouble = result.trouble
      else if (result.code !== 0) downloadTrouble = FAILED
    } finally {
      clearInterval(timer)
    }
    onDisk = downloadedStems(store)
  }

  // 3. Make clips from the new files. Oldest first, so the newest save ends up on top.
  const fresh = wanted.filter((v) => onDisk.has(v.stem) && !store.getClipRow(v.id)).reverse()
  let added = 0
  for (const [i, video] of fresh.entries()) {
    report('processing', `Preparing ${i + 1} of ${fresh.length}`, i, fresh.length)
    const ok = await ingest.add({
      id: video.id,
      kind: 'instagram',
      path: onDisk.get(video.stem)!,
      size: null,
      mtime: null,
      caption: video.caption,
      author: video.author,
      permalink: `https://www.instagram.com/reel/${video.shortcode}/`,
      posted_at: video.postedAt,
    })
    if (ok) added++
  }
  const seen = new Set(listing.videos.map((v) => v.id))
  store.markSeen(source.id, seen)

  if (downloadTrouble) throw new SyncError(downloadTrouble, added)

  // 4. Only a complete, clean run may take clips out of the source. An empty listing removes nothing.
  if (seen.size > 0) store.markMissing(source.id, seen)
  store.touchSource(source.id)
  return added
}
