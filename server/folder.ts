// Folder sources: finds video files under a folder. Files are only ever read.
import { createHash } from 'node:crypto'
import { open, readdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import type { ClipRow, SourceRow, Store } from './db.ts'
import type { Ingest } from './ingest.ts'

const VIDEO = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv'])
const HEAD_BYTES = 1024 * 1024

/**
 * A sync problem with a message that is ready to show. `added` counts clips added before it happened.
 * `throttled` means Instagram is pushing back and should be left alone for a while.
 */
export class SyncError extends Error {
  added: number
  throttled: boolean
  constructor(message: string, added = 0, throttled = false) {
    super(message)
    this.added = added
    this.throttled = throttled
  }
}

interface Found {
  path: string
  size: number
  mtime: number
}

/** Set when part of a folder could not be read, so the scan must not be trusted for removals. */
interface Trouble {
  partial: boolean
}

/** A file or folder that vanished mid-scan is a real removal. Anything else means the scan is incomplete. */
function note(trouble: Trouble, err: unknown) {
  if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') trouble.partial = true
}

/** `skip` is a folder to stay out of: Espelho's own data folder. */
async function walk(dir: string, skip: string, trouble: Trouble, out: Found[] = []): Promise<Found[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((err: unknown) => {
    note(trouble, err)
    return []
  })
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (path !== skip) await walk(path, skip, trouble, out)
    } else if (entry.isFile() && VIDEO.has(extname(entry.name).toLowerCase())) {
      const info = await stat(path).catch((err: unknown) => {
        note(trouble, err)
        return null
      })
      if (info && info.size > 0) out.push({ path, size: info.size, mtime: info.mtimeMs })
    }
  }
  return out
}

/** Stable for a file wherever it is moved: sha1 of its size and first 1 MiB. */
export async function fileClipId(path: string, size: number): Promise<string> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(Math.min(size, HEAD_BYTES))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return `f-${createHash('sha1').update(String(size)).update(buffer.subarray(0, bytesRead)).digest('hex')}`
  } finally {
    await handle.close()
  }
}

export async function scanFolder(
  store: Store,
  ingest: Ingest,
  source: SourceRow,
  report: (phase: 'listing' | 'processing', message: string, done?: number, total?: number) => void,
): Promise<number> {
  report('listing', `Looking through ${source.name}`)
  const root = await stat(source.location).catch(() => null)
  if (!root?.isDirectory()) throw new SyncError(`The folder for ${source.name} was not found. Nothing was removed.`)

  const trouble: Trouble = { partial: false }
  const files = await walk(source.location, resolve(store.dataDir), trouble)
  const seen = new Set<string>()
  const fresh: (Found & { id: string })[] = []

  for (const file of files) {
    const known = store.get<ClipRow>('SELECT * FROM clips WHERE path = ? AND size = ? AND mtime = ?', file.path, file.size, file.mtime)
    const id =
      known?.id ??
      (await fileClipId(file.path, file.size).catch((err: unknown) => {
        note(trouble, err)
        return null
      }))
    if (!id || seen.has(id) || store.isDeleted(id)) continue
    seen.add(id)
    if (known) continue
    if (store.getClipRow(id)) {
      // Same file, moved or touched.
      store.run('UPDATE clips SET path = ?, size = ?, mtime = ? WHERE id = ?', file.path, file.size, file.mtime, id)
    } else {
      fresh.push({ ...file, id })
    }
  }

  let added = 0
  for (const [i, file] of fresh.entries()) {
    report('processing', `Adding ${i + 1} of ${fresh.length}`, i, fresh.length)
    const ok = await ingest.add({
      id: file.id,
      kind: 'folder',
      path: file.path,
      size: file.size,
      mtime: file.mtime,
      caption: basename(file.path, extname(file.path)),
      author: basename(dirname(file.path)),
      permalink: null,
      posted_at: new Date(file.mtime).toISOString(),
    })
    if (ok) added++
  }

  store.markSeen(source.id, seen)
  // A subfolder that could not be read is not an empty one: its clips stay.
  if (trouble.partial) throw new SyncError(`Part of ${source.name} could not be read. Nothing was removed.`, added)
  // An empty folder is more likely an unplugged drive than a cleared collection, so it removes nothing.
  if (seen.size > 0) store.markMissing(source.id, seen)
  store.touchSource(source.id)
  return added
}
