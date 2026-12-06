// Clips kept on this device, for practice with no connection to the computer. The video and
// poster go into Cache Storage; the player plays the video from a blob URL, which seeks fine.
import { create } from 'zustand'
import type { Clip } from '../../shared/types'

// Also named in public/sw.js, which serves the posters from it and never clears it.
const CACHE = 'pratica-clips'
const BYTES = 'x-pratica-bytes'
const POSTER = 'x-pratica-poster'
const PROGRESS_MS = 200

const videoKey = (clipId: string) => `/offline/${encodeURIComponent(clipId)}/video`
const keyToId = (url: string) => {
  const m = /\/offline\/([^/]+)\/video$/.exec(new URL(url, location.href).pathname)
  return m ? decodeURIComponent(m[1]) : null
}

export const offlineSupported = () => typeof window !== 'undefined' && 'caches' in window && window.isSecureContext

export interface SaveJob {
  received: number
  total: number
}

export interface BatchSave {
  done: number
  total: number
}

export type SaveOutcome = 'saved' | 'cancelled' | 'quota' | 'failed'

interface SavedStore {
  /** False until the clips on this device have been counted. */
  ready: boolean
  /** Clip id to bytes used, video and poster together. */
  sizes: Record<string, number>
  jobs: Record<string, SaveJob>
  /** Last thing that happened per clip, for the status line. */
  notes: Record<string, string>
  /** Active collection save, if one is running. */
  batch: BatchSave | null
  /** Failure that stopped the last batch save, if any. */
  batchError: string | null
  init: () => Promise<void>
  save: (clip: Clip) => Promise<SaveOutcome>
  putBlob: (clipId: string, video: Blob) => Promise<number>
  saveMany: (clips: Clip[]) => Promise<void>
  cancel: (clipId: string) => void
  cancelBatch: () => void
  dismissBatchError: () => void
  remove: (clipId: string) => Promise<void>
  removeMany: (clipIds: string[]) => Promise<void>
  /** Forgets clips the library no longer has. */
  prune: (clipIds: ReadonlySet<string>) => Promise<void>
}

const controllers = new Map<string, AbortController>()
const memoryBlobs = new Map<string, Blob>()
let askedToPersist = false
let batchController: AbortController | null = null
let batchClipId: string | null = null

const without = <T>(record: Record<string, T>, key: string) => {
  const { [key]: _gone, ...rest } = record
  return rest
}

export function totalBytes(sizes: Record<string, number>): number {
  return Object.values(sizes).reduce((sum, n) => sum + n, 0)
}

/** Reads a body, reporting bytes as they arrive. */
async function readAll(res: Response, onProgress: (received: number) => void): Promise<Blob> {
  const type = res.headers.get('content-type') ?? 'application/octet-stream'
  if (!res.body) return res.blob()
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.byteLength
    onProgress(received)
  }
  return new Blob(chunks as BlobPart[], { type })
}

function isQuotaError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'QuotaExceededError'
}

function failureText(err: unknown): string {
  if (isQuotaError(err)) return 'Not enough space on this device'
  return 'Could not save'
}

/**
 * Runs a sequential batch save, stopping on cancel, disk full, or a connection failure so a
 * dropped link does not spin through dozens of clips.
 */
export async function runBatch<T extends { id: string }>(
  items: T[],
  options: {
    signal: AbortSignal
    isSaved: (id: string) => boolean
    saveOne: (item: T) => Promise<SaveOutcome>
    onProgress: (done: number, total: number) => void
  },
): Promise<{ done: number; error: string | null }> {
  const todo = items.filter((item) => !options.isSaved(item.id))
  if (todo.length === 0) return { done: 0, error: null }
  let done = 0
  options.onProgress(0, todo.length)
  for (const item of todo) {
    if (options.signal.aborted) break
    if (options.isSaved(item.id)) {
      done++
      options.onProgress(done, todo.length)
      continue
    }
    const outcome = await options.saveOne(item)
    if (outcome === 'saved') {
      done++
      options.onProgress(done, todo.length)
    } else if (outcome === 'cancelled' || options.signal.aborted) {
      break
    } else if (outcome === 'quota') {
      return { done, error: 'Not enough space on this device' }
    } else {
      return { done, error: 'Could not save all clips' }
    }
  }
  return { done, error: null }
}

export const useSaved = create<SavedStore>((set, get) => ({
  ready: false,
  sizes: {},
  jobs: {},
  notes: {},
  batch: null,
  batchError: null,

  init: async () => {
    if (!offlineSupported()) {
      set({ ready: true })
      return
    }
    try {
      const cache = await caches.open(CACHE)
      const sizes: Record<string, number> = {}
      for (const request of await cache.keys()) {
        const id = keyToId(request.url)
        if (!id) continue
        const res = await cache.match(request)
        sizes[id] = Number(res?.headers.get(BYTES)) || 0
      }
      set({ sizes, ready: true })
    } catch {
      set({ ready: true })
    }
  },

  save: async (clip) => {
    if (!offlineSupported() || controllers.has(clip.id)) return 'cancelled'
    const controller = new AbortController()
    controllers.set(clip.id, controller)
    set((s) => ({ jobs: { ...s.jobs, [clip.id]: { received: 0, total: 0 } }, notes: without(s.notes, clip.id) }))
    let cache: Cache | null = null
    const stopIfCancelled = () => {
      if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError')
    }
    try {
      if (!askedToPersist) {
        askedToPersist = true
        // Asks the browser not to clear these when space runs low. It may say no; saving still works.
        await navigator.storage?.persist?.().catch(() => false)
      }
      const res = await fetch(clip.videoUrl, { signal: controller.signal })
      if (!res.ok) throw new Error(`Video ${res.status}`)
      const total = Number(res.headers.get('content-length')) || 0
      let shown = 0
      const video = await readAll(res, (received) => {
        const now = performance.now()
        if (now - shown < PROGRESS_MS) return
        shown = now
        set((s) => ({ jobs: { ...s.jobs, [clip.id]: { received, total } } }))
      })
      const posterRes = await fetch(clip.posterUrl, { signal: controller.signal })
      const poster = posterRes.ok ? await posterRes.blob() : null

      cache = await caches.open(CACHE)
      stopIfCancelled()
      if (poster) {
        await cache.put(clip.posterUrl, new Response(poster, { headers: { 'content-type': poster.type || 'image/jpeg' } }))
        stopIfCancelled()
      }
      const bytes = video.size + (poster?.size ?? 0)
      // The video goes in last: its entry is what marks the clip as saved.
      await cache.put(
        videoKey(clip.id),
        new Response(video, {
          headers: { 'content-type': video.type, [BYTES]: String(bytes), [POSTER]: clip.posterUrl },
        }),
      )
      // Cancel, or Remove, pressed while the files were being written.
      stopIfCancelled()
      set((s) => ({ sizes: { ...s.sizes, [clip.id]: bytes }, notes: { ...s.notes, [clip.id]: 'Saved' } }))
      return 'saved'
    } catch (err) {
      const cancelled = controller.signal.aborted
      // Leaves nothing half saved behind, such as a poster with no video.
      await cache?.delete(videoKey(clip.id)).catch(() => false)
      await cache?.delete(clip.posterUrl).catch(() => false)
      set((s) => ({
        sizes: without(s.sizes, clip.id),
        notes: cancelled ? without(s.notes, clip.id) : { ...s.notes, [clip.id]: failureText(err) },
      }))
      if (cancelled) return 'cancelled'
      return isQuotaError(err) ? 'quota' : 'failed'
    } finally {
      controllers.delete(clip.id)
      set((s) => ({ jobs: without(s.jobs, clip.id) }))
    }
  },

  putBlob: async (clipId, video) => {
    const bytes = video.size
    if (!offlineSupported()) {
      memoryBlobs.set(clipId, video)
      set((s) => ({ sizes: { ...s.sizes, [clipId]: bytes } }))
      return bytes
    }
    if (!askedToPersist) {
      askedToPersist = true
      await navigator.storage?.persist?.().catch(() => false)
    }
    const cache = await caches.open(CACHE)
    await cache.put(
      videoKey(clipId),
      new Response(video, {
        headers: { 'content-type': video.type || 'video/mp4', [BYTES]: String(bytes) },
      }),
    )
    set((s) => ({ sizes: { ...s.sizes, [clipId]: bytes } }))
    return bytes
  },

  saveMany: async (clips) => {
    if (!offlineSupported() || batchController) return
    const todo = clips.filter((c) => !(c.id in get().sizes) && !controllers.has(c.id))
    if (todo.length === 0) return
    const controller = new AbortController()
    batchController = controller
    set({ batch: { done: 0, total: todo.length }, batchError: null })
    // Ask the phone to keep the screen awake while a collection downloads.
    const lock = await navigator.wakeLock?.request?.('screen').catch(() => null)
    try {
      const { error } = await runBatch(todo, {
        signal: controller.signal,
        isSaved: (id) => id in get().sizes,
        saveOne: async (clip) => {
          batchClipId = clip.id
          try {
            return await get().save(clip)
          } finally {
            batchClipId = null
          }
        },
        onProgress: (done, total) => set({ batch: { done, total } }),
      })
      if (error) set({ batchError: error })
    } finally {
      batchController = null
      batchClipId = null
      set({ batch: null })
      await lock?.release?.().catch(() => {})
    }
  },

  cancel: (clipId) => controllers.get(clipId)?.abort(),

  cancelBatch: () => {
    batchController?.abort()
    if (batchClipId) controllers.get(batchClipId)?.abort()
  },

  dismissBatchError: () => set({ batchError: null }),

  remove: async (clipId) => {
    get().cancel(clipId)
    memoryBlobs.delete(clipId)
    if (!offlineSupported()) {
      set((s) => ({ sizes: without(s.sizes, clipId), notes: { ...s.notes, [clipId]: 'Removed' } }))
      return
    }
    try {
      const cache = await caches.open(CACHE)
      const entry = await cache.match(videoKey(clipId))
      const poster = entry?.headers.get(POSTER)
      await cache.delete(videoKey(clipId))
      if (poster) await cache.delete(poster)
    } catch {
      // Nothing more to do; the entry is gone from the list either way.
    }
    set((s) => ({ sizes: without(s.sizes, clipId), notes: { ...s.notes, [clipId]: 'Removed' } }))
  },

  removeMany: async (clipIds) => {
    const idSet = new Set(clipIds)
    if (batchClipId && idSet.has(batchClipId)) get().cancelBatch()
    for (const id of clipIds) {
      if (id in get().sizes) await get().remove(id)
    }
  },

  prune: async (clipIds) => {
    for (const id of Object.keys(get().sizes)) {
      if (!clipIds.has(id)) await get().remove(id)
    }
  },
}))

/** A blob URL for a saved clip's video, or null if it is not on this device. The caller revokes it. */
export async function savedVideoUrl(clipId: string): Promise<string | null> {
  const mem = memoryBlobs.get(clipId)
  if (mem) return URL.createObjectURL(mem)
  if (!offlineSupported()) return null
  try {
    const cache = await caches.open(CACHE)
    const res = await cache.match(videoKey(clipId))
    return res ? URL.createObjectURL(await res.blob()) : null
  } catch {
    return null
  }
}
