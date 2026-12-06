// Clips kept on this device, for practice with no connection to the computer. The video and
// poster go into Cache Storage; the player plays the video from a blob URL, which seeks fine.
import { create } from 'zustand'
import type { Clip } from '../../shared/types'

// Also named in public/sw.js, which serves the posters from it and never clears it.
const CACHE = 'practica-clips'
const BYTES = 'x-practica-bytes'
const POSTER = 'x-practica-poster'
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

interface SavedStore {
  /** False until the clips on this device have been counted. */
  ready: boolean
  /** Clip id to bytes used, video and poster together. */
  sizes: Record<string, number>
  jobs: Record<string, SaveJob>
  /** Last thing that happened per clip, for the status line. */
  notes: Record<string, string>
  init: () => Promise<void>
  save: (clip: Clip) => Promise<void>
  cancel: (clipId: string) => void
  remove: (clipId: string) => Promise<void>
  /** Forgets clips the library no longer has. */
  prune: (clipIds: ReadonlySet<string>) => Promise<void>
}

const controllers = new Map<string, AbortController>()
let askedToPersist = false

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

function failureText(err: unknown): string {
  if (err instanceof DOMException && err.name === 'QuotaExceededError') return 'Not enough space on this device'
  return 'Could not save'
}

export const useSaved = create<SavedStore>((set, get) => ({
  ready: false,
  sizes: {},
  jobs: {},
  notes: {},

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
    if (!offlineSupported() || controllers.has(clip.id)) return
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
    } catch (err) {
      const cancelled = controller.signal.aborted
      // Leaves nothing half saved behind, such as a poster with no video.
      await cache?.delete(videoKey(clip.id)).catch(() => false)
      await cache?.delete(clip.posterUrl).catch(() => false)
      set((s) => ({
        sizes: without(s.sizes, clip.id),
        notes: cancelled ? without(s.notes, clip.id) : { ...s.notes, [clip.id]: failureText(err) },
      }))
    } finally {
      controllers.delete(clip.id)
      set((s) => ({ jobs: without(s.jobs, clip.id) }))
    }
  },

  cancel: (clipId) => controllers.get(clipId)?.abort(),

  remove: async (clipId) => {
    get().cancel(clipId)
    if (!offlineSupported()) return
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

  prune: async (clipIds) => {
    for (const id of Object.keys(get().sizes)) {
      if (!clipIds.has(id)) await get().remove(id)
    }
  },
}))

/** A blob URL for a saved clip's video, or null if it is not on this device. The caller revokes it. */
export async function savedVideoUrl(clipId: string): Promise<string | null> {
  if (!offlineSupported()) return null
  try {
    const cache = await caches.open(CACHE)
    const res = await cache.match(videoKey(clipId))
    return res ? URL.createObjectURL(await res.blob()) : null
  } catch {
    return null
  }
}
