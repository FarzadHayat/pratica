import { create } from 'zustand'
import type { Clip, ClipPatch, LibraryResponse, Source } from '../../shared/types'
import { api, HttpError, isUnreachable, watchReach } from './api'
import { offlineSupported, useSaved } from './offline'
import { addEdit, applyEdits, applyPatch, dropClip, parseQueue, replay, type PendingEdit, type QueueStore } from './pending'

interface LibraryStore {
  clips: Clip[]
  sources: Source[]
  loaded: boolean
  error: string | null
  /** Whether the server answered last time it was asked. */
  online: boolean
  load: () => Promise<void>
  /**
   * Applies the change on screen at once and queues it on this device, then sends it.
   * With no connection it waits and goes out when the server is back. Undone only when the
   * server says no.
   */
  patchClip: (id: string, patch: ClipPatch) => Promise<void>
  removeClip: (id: string) => Promise<void>
}

const QUEUE_KEY = 'practica.pending'
// Also named in public/sw.js, which falls back to this copy when the computer does not answer.
const DATA_CACHE = 'practica-data'
const LIBRARY_URL = '/api/library'
const RETRY_MS = 30_000
const FIRST_CHECK_MS = 5_000
const CHECK_MS = 45_000
let memoryQueue: PendingEdit[] = []

/** Local storage survives the tab closing. If the browser refuses it, the queue lives in memory. */
const queue: QueueStore = {
  read: () => {
    try {
      return parseQueue(localStorage.getItem(QUEUE_KEY))
    } catch {
      return memoryQueue
    }
  },
  write: (next) => {
    memoryQueue = next
    try {
      if (next.length === 0) localStorage.removeItem(QUEUE_KEY)
      else localStorage.setItem(QUEUE_KEY, JSON.stringify(next))
    } catch {
      // Kept in memory instead.
    }
  },
}

export const hasPendingEdits = () => queue.read().length > 0

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Only a bad edit or a missing clip is a real no. Other errors keep the edit for a later try. */
const refused = (err: unknown) => err instanceof HttpError && (err.status === 400 || err.status === 404)

export const useLibrary = create<LibraryStore>((set, get) => {
  /**
   * Keeps the library as this page shows it on the device, for opening with no connection.
   * The service worker only stores what it fetched, which misses edits sent since and the
   * first visit before it took over.
   */
  const saveSnapshot = async () => {
    if (!offlineSupported()) return
    const { clips, sources } = get()
    try {
      const cache = await caches.open(DATA_CACHE)
      const body = JSON.stringify({ clips, sources } satisfies LibraryResponse)
      await cache.put(LIBRARY_URL, new Response(body, { headers: { 'content-type': 'application/json' } }))
    } catch {
      // The worker's own copy is still there.
    }
  }

  /** Fetches the library. True when it came from the server, not the copy on this device. */
  const refresh = async (): Promise<boolean> => {
    try {
      const { clips, sources } = await api.library()
      const fresh = get().online
      set({ clips: applyEdits(clips, queue.read()), sources, loaded: true, error: null })
      if (fresh) {
        void saveSnapshot()
        void useSaved.getState().prune(new Set(clips.map((c) => c.id)))
      }
      return fresh
    } catch (err) {
      set({ loaded: true, error: isUnreachable(err) ? null : errorText(err) })
      return false
    }
  }

  let flushing: Promise<void> | null = null
  let again = false
  let lastTry = 0

  const flush = (): Promise<void> => {
    if (flushing) {
      again = true
      return flushing
    }
    lastTry = Date.now()
    flushing = (async () => {
      do {
        again = false
        let message: string | null = null
        const result = await replay(queue, async (edit) => {
          try {
            await api.patchClip(edit.clipId, edit.patch)
            return 'sent'
          } catch (err) {
            if (isUnreachable(err)) return 'unreachable'
            message = errorText(err)
            return refused(err) ? 'rejected' : 'later'
          }
        })
        // The server said no: show what it has instead.
        if (result.rejected.length > 0) await refresh()
        else if (result.sent > 0) void saveSnapshot()
        if (message) set({ error: message })
        if (result.unreachable) break
      } while (again)
    })().finally(() => {
      flushing = null
    })
    return flushing
  }

  return {
    clips: [],
    sources: [],
    loaded: false,
    error: null,
    online: typeof navigator === 'undefined' || navigator.onLine !== false,
    load: async () => {
      if (await refresh()) void flush()
    },
    patchClip: async (id, patch) => {
      set({ clips: get().clips.map((c) => (c.id === id ? applyPatch(c, patch) : c)) })
      queue.write(addEdit(queue.read(), id, patch))
      // With no connection, editing tries again now and then rather than on every change.
      if (get().online || Date.now() - lastTry > RETRY_MS) await flush()
    },
    removeClip: async (id) => {
      const before = get().clips
      set({ clips: before.filter((c) => c.id !== id) })
      try {
        await api.deleteClip(id)
        queue.write(dropClip(queue.read(), id))
        void saveSnapshot()
        void useSaved.getState().remove(id)
      } catch (err) {
        set({ clips: before, error: isUnreachable(err) ? null : errorText(err) })
      }
    },
  }
})

watchReach((online) => {
  if (useLibrary.getState().online !== online) useLibrary.setState({ online })
})

/** Tries the server again when the connection or the page comes back, and sends waiting edits. */
export function watchConnection(): () => void {
  const retry = () => {
    const { online, load } = useLibrary.getState()
    if (!online || hasPendingEdits()) void load()
  }
  const onOffline = () => useLibrary.setState({ online: false })
  const onVisible = () => {
    if (document.visibilityState === 'visible') retry()
  }
  window.addEventListener('online', retry)
  window.addEventListener('offline', onOffline)
  document.addEventListener('visibilitychange', onVisible)

  // The computer can come back with nothing changing on this device (it was asleep, or the
  // first answer after a cold start was slow), so check now and then while out of reach.
  // A computer that is off just does not answer, so this never keeps one awake.
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = (ms: number) => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (useLibrary.getState().online) return
      if (document.visibilityState === 'visible' && navigator.onLine !== false) void useLibrary.getState().load()
      schedule(CHECK_MS)
    }, ms)
  }
  const unsubscribe = useLibrary.subscribe((state, prev) => {
    if (!state.online && prev.online) schedule(FIRST_CHECK_MS)
    if (state.online) clearTimeout(timer)
  })
  if (!useLibrary.getState().online) schedule(FIRST_CHECK_MS)

  return () => {
    unsubscribe()
    clearTimeout(timer)
    window.removeEventListener('online', retry)
    window.removeEventListener('offline', onOffline)
    document.removeEventListener('visibilitychange', onVisible)
  }
}
