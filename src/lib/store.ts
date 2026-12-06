import { create } from 'zustand'
import type { Clip, ClipPatch, LibraryResponse, Source } from '../../shared/types'
import { api, HttpError, isUnreachable, watchReach } from './api'
import { attachExtensionBridge, type ExtensionImportMessage } from './extensionBridge'
import {
  localFileClipId,
  localSourceId,
  patchLocalClip,
  readLocalLibrary,
  removeLocalClip,
  removeLocalSource,
  upsertLocalClip,
  writeLocalLibrary,
} from './localLibrary'
import { isVideoFile, probeVideoBlob, titleFromFileName } from './mediaProbe'
import { offlineSupported, useSaved } from './offline'
import { addEdit, applyEdits, applyPatch, dropClip, parseQueue, replay, type PendingEdit, type QueueStore } from './pending'

export type AppMode = 'detecting' | 'server' | 'standalone'

export interface ImportProgress {
  label: string
  done: number
  total: number
}

interface LibraryStore {
  mode: AppMode
  clips: Clip[]
  sources: Source[]
  loaded: boolean
  error: string | null
  /** Whether the server answered last time it was asked (always true in standalone mode). */
  online: boolean
  /** Version reported by the Prática browser extension, null if not detected. */
  extensionVersion: string | null
  /** Active file or extension import progress, if any. */
  importing: ImportProgress | null
  importError: string | null
  load: () => Promise<void>
  /**
   * Applies the change on screen at once and persists it (locally in standalone mode, or
   * queued and sent to the server in server mode).
   */
  patchClip: (id: string, patch: ClipPatch) => Promise<void>
  removeClip: (id: string) => Promise<void>
  /** Standalone mode: removes a local folder or Instagram source and unpractised clips. */
  removeSource: (id: string) => Promise<void>
  /** Standalone mode: adds picked or dropped video files into browser storage. */
  importFiles: (files: File[], folderName?: string) => Promise<number>
  /** Standalone mode: saves a clip sent by the Instagram companion extension. */
  importFromExtension: (msg: ExtensionImportMessage) => Promise<void>
  dismissImportError: () => void
}

const STATIC_BUILD = import.meta.env.VITE_STANDALONE === '1'
const SERVER_FLAG = 'pratica.hasServer'
const QUEUE_KEY = 'pratica.pending'
// Also named in public/sw.js, which falls back to this copy when the computer does not answer.
const DATA_CACHE = 'pratica-data'
const LIBRARY_URL = '/api/library'
const RETRY_MS = 30_000
const FIRST_CHECK_MS = 5_000
const CHECK_MS = 45_000
let memoryQueue: PendingEdit[] = []

const hadServer = () => {
  try {
    return localStorage.getItem(SERVER_FLAG) === '1'
  } catch {
    return false
  }
}

const rememberServer = () => {
  try {
    localStorage.setItem(SERVER_FLAG, '1')
  } catch {
    // Ignore storage refusal.
  }
}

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

function firstLine(text: string): string {
  const line = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean)
  return line ? line.slice(0, 80) : ''
}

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

  const loadStandalone = async () => {
    const local = await readLocalLibrary()
    set({
      mode: 'standalone',
      clips: local.clips,
      sources: local.sources,
      loaded: true,
      online: true,
      error: null,
    })
  }

  /** Fetches the library. True when it came from the server, not the copy on this device. */
  const refresh = async (): Promise<boolean> => {
    if (STATIC_BUILD || get().mode === 'standalone') {
      await loadStandalone()
      return false
    }
    try {
      const { clips, sources } = await api.library()
      const fresh = get().online
      if (fresh) rememberServer()
      set({ mode: 'server', clips: applyEdits(clips, queue.read()), sources, loaded: true, error: null })
      if (fresh) {
        void saveSnapshot()
        void useSaved.getState().prune(new Set(clips.map((c) => c.id)))
      }
      return fresh
    } catch (err) {
      if (err instanceof HttpError && err.status === 404 && !hadServer()) {
        await loadStandalone()
        return false
      }
      set({ mode: 'server', loaded: true, error: isUnreachable(err) ? null : errorText(err) })
      return false
    }
  }

  let flushing: Promise<void> | null = null
  let again = false
  let lastTry = 0

  const flush = (): Promise<void> => {
    if (get().mode === 'standalone') return Promise.resolve()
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
    mode: STATIC_BUILD ? 'standalone' : 'detecting',
    clips: [],
    sources: [],
    loaded: false,
    error: null,
    online: STATIC_BUILD ? true : typeof navigator === 'undefined' || navigator.onLine !== false,
    extensionVersion: null,
    importing: null,
    importError: null,

    load: async () => {
      if (await refresh()) void flush()
    },

    patchClip: async (id, patch) => {
      if (get().mode === 'standalone') {
        const next = patchLocalClip({ clips: get().clips, sources: get().sources }, id, patch)
        set({ clips: next.clips, sources: next.sources })
        await writeLocalLibrary(next)
        return
      }
      set({ clips: get().clips.map((c) => (c.id === id ? applyPatch(c, patch) : c)) })
      queue.write(addEdit(queue.read(), id, patch))
      // With no connection, editing tries again now and then rather than on every change.
      if (get().online || Date.now() - lastTry > RETRY_MS) await flush()
    },

    removeClip: async (id) => {
      if (get().mode === 'standalone') {
        const next = removeLocalClip({ clips: get().clips, sources: get().sources }, id)
        set({ clips: next.clips, sources: next.sources })
        await writeLocalLibrary(next)
        await useSaved.getState().remove(id)
        return
      }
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

    removeSource: async (sourceId) => {
      if (get().mode !== 'standalone') return
      const { library, removedClipIds } = removeLocalSource({ clips: get().clips, sources: get().sources }, sourceId)
      set({ clips: library.clips, sources: library.sources })
      await writeLocalLibrary(library)
      if (removedClipIds.length > 0) await useSaved.getState().removeMany(removedClipIds)
    },

    importFiles: async (rawFiles, folderName) => {
      const files = rawFiles.filter(isVideoFile)
      if (files.length === 0) {
        set({ importError: 'No supported video files found' })
        return 0
      }
      set({ importing: { label: 'Adding videos', done: 0, total: files.length }, importError: null })
      let added = 0
      try {
        for (const file of files) {
          const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || ''
          const topDir = folderName || (relPath.includes('/') ? relPath.split('/')[0] : '')
          const sourceName = topDir || 'My videos'
          const sourceLocation = topDir ? `folder:${topDir}` : 'folder:my-videos'
          const sourceId = localSourceId('folder', sourceLocation)
          const clipId = localFileClipId(relPath || file.name, file.size, file.lastModified)

          const probe = await probeVideoBlob(file)
          await useSaved.getState().putBlob(clipId, file)

          const next = upsertLocalClip(
            { clips: get().clips, sources: get().sources },
            {
              id: clipId,
              title: titleFromFileName(file.name),
              caption: file.name,
              author: topDir || 'Local file',
              permalink: null,
              postedAt: file.lastModified ? new Date(file.lastModified).toISOString() : null,
              duration: probe.duration,
              width: probe.width,
              height: probe.height,
              posterUrl: probe.posterDataUrl,
            },
            { id: sourceId, kind: 'folder', name: sourceName, location: sourceLocation },
          )
          set({
            mode: 'standalone',
            online: true,
            loaded: true,
            clips: next.clips,
            sources: next.sources,
            importing: { label: 'Adding videos', done: added + 1, total: files.length },
          })
          await writeLocalLibrary(next)
          added++
        }
        return added
      } catch (err) {
        const message =
          err instanceof DOMException && err.name === 'QuotaExceededError'
            ? 'Not enough space on this device'
            : errorText(err)
        set({ importError: message })
        return added
      } finally {
        set({ importing: null })
      }
    },

    importFromExtension: async (msg) => {
      if (get().mode !== 'standalone') {
        throw new Error('Open Prática in standalone mode to import from the extension')
      }
      const blob = new Blob([msg.videoBuffer], { type: msg.clip.mimeType || 'video/mp4' })
      const probe = await probeVideoBlob(blob, msg.clip.posterDataUrl)
      await useSaved.getState().putBlob(msg.clip.id, blob)
      const sourceId = localSourceId('instagram', msg.collectionUrl)
      const title = firstLine(msg.clip.caption) || (msg.clip.author ? `@${msg.clip.author}` : msg.clip.id)
      const next = upsertLocalClip(
        { clips: get().clips, sources: get().sources },
        {
          id: msg.clip.id,
          title,
          caption: msg.clip.caption,
          author: msg.clip.author,
          permalink: msg.clip.permalink,
          postedAt: msg.clip.postedAt,
          duration: probe.duration,
          width: probe.width,
          height: probe.height,
          posterUrl: probe.posterDataUrl,
        },
        { id: sourceId, kind: 'instagram', name: msg.collectionName, location: msg.collectionUrl },
      )
      set({ clips: next.clips, sources: next.sources })
      await writeLocalLibrary(next)
    },

    dismissImportError: () => set({ importError: null }),
  }
})

watchReach((online) => {
  if (useLibrary.getState().mode === 'standalone') return
  if (useLibrary.getState().online !== online) useLibrary.setState({ online })
})

/** Tries the server again when the connection or the page comes back, and sends waiting edits. */
export function watchConnection(): () => void {
  const retry = () => {
    const { mode, online, load } = useLibrary.getState()
    if (mode === 'standalone') return
    if (!online || hasPendingEdits()) void load()
  }
  const onOffline = () => {
    if (useLibrary.getState().mode === 'standalone') return
    useLibrary.setState({ online: false })
  }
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
      const { mode, online } = useLibrary.getState()
      if (mode === 'standalone' || online) return
      if (document.visibilityState === 'visible' && navigator.onLine !== false) void useLibrary.getState().load()
      schedule(CHECK_MS)
    }, ms)
  }
  const unsubscribe = useLibrary.subscribe((state, prev) => {
    if (state.mode === 'standalone') {
      clearTimeout(timer)
      return
    }
    if (!state.online && prev.online) schedule(FIRST_CHECK_MS)
    if (state.online) clearTimeout(timer)
  })
  if (useLibrary.getState().mode !== 'standalone' && !useLibrary.getState().online) schedule(FIRST_CHECK_MS)

  return () => {
    unsubscribe()
    clearTimeout(timer)
    window.removeEventListener('online', retry)
    window.removeEventListener('offline', onOffline)
    document.removeEventListener('visibilitychange', onVisible)
  }
}

/** Connects the page to the Prática companion browser extension when installed. */
export function watchExtension(): () => void {
  let extDone = 0
  return attachExtensionBridge({
    onHello: (version) => useLibrary.setState({ extensionVersion: version }),
    onImportStart: ({ collectionName, total }) => {
      extDone = 0
      useLibrary.setState({
        importing: { label: `Importing ${collectionName}`, done: 0, total },
        importError: null,
      })
    },
    onImportClip: async (msg) => {
      await useLibrary.getState().importFromExtension(msg)
      extDone++
      const current = useLibrary.getState().importing
      if (current) useLibrary.setState({ importing: { ...current, done: extDone } })
    },
    onImportDone: () => useLibrary.setState({ importing: null }),
    onImportError: (message) => useLibrary.setState({ importing: null, importError: message }),
    getExistingIds: (ids) => {
      const have = new Set(useLibrary.getState().clips.map((c) => c.id))
      return ids.filter((id) => have.has(id))
    },
  })
}
