// Local-only library stored in IndexedDB for standalone (zero-backend) mode.
// Videos themselves live in Cache Storage (src/lib/offline.ts); this holds clips, sources,
// sections, notes, and practice prefs.
import { DEFAULT_PREFS, type Clip, type ClipPatch, type LibraryResponse, type Source, type SourceKind } from '../../shared/types'
import { applyPatch } from './pending'

const DB_NAME = 'pratica-local'
const DB_VERSION = 1
const STORE = 'meta'
const KEY = 'library'

const EMPTY: LibraryResponse = { clips: [], sources: [] }
let memoryCopy: LibraryResponse = EMPTY

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Could not open local storage'))
  })
}

export async function readLocalLibrary(): Promise<LibraryResponse> {
  if (typeof indexedDB === 'undefined') return memoryCopy
  try {
    const db = await openDb()
    try {
      const value = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly')
        const req = tx.objectStore(STORE).get(KEY)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      if (value && typeof value === 'object' && Array.isArray((value as LibraryResponse).clips) && Array.isArray((value as LibraryResponse).sources)) {
        memoryCopy = value as LibraryResponse
        return memoryCopy
      }
      return EMPTY
    } finally {
      db.close()
    }
  } catch {
    return memoryCopy
  }
}

export async function writeLocalLibrary(library: LibraryResponse): Promise<void> {
  memoryCopy = library
  if (typeof indexedDB === 'undefined') return
  try {
    const db = await openDb()
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite')
        tx.objectStore(STORE).put(library, KEY)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
  } catch {
    // Kept in memory for this session.
  }
}

export function recountSources(sources: Source[], clips: Clip[]): Source[] {
  const counts = new Map<string, number>()
  for (const clip of clips) {
    if (clip.removed) continue
    for (const sid of clip.sourceIds) counts.set(sid, (counts.get(sid) ?? 0) + 1)
  }
  return sources.map((source) => ({ ...source, clipCount: counts.get(source.id) ?? 0 }))
}

export interface LocalClipInput {
  id: string
  title: string
  caption: string
  author: string
  permalink: string | null
  postedAt: string | null
  duration: number
  width: number
  height: number
  posterUrl: string
}

export interface LocalSourceInput {
  id: string
  kind: SourceKind
  name: string
  location: string
}

/**
 * Adds or updates a clip in the standalone library, preserving any existing practice notes,
 * sections, status, and prefs when the same clip is imported again.
 */
export function upsertLocalClip(
  library: LibraryResponse,
  input: LocalClipInput,
  sourceInput: LocalSourceInput,
  now = new Date().toISOString(),
): LibraryResponse {
  const existingSource = library.sources.find(
    (s) => s.id === sourceInput.id || (s.kind === sourceInput.kind && s.location === sourceInput.location),
  )
  const sourceId = existingSource?.id ?? sourceInput.id
  const sourcesBase = existingSource
    ? library.sources.map((s) => (s.id === sourceId ? { ...s, name: sourceInput.name || s.name, lastSyncedAt: now } : s))
    : [...library.sources, { ...sourceInput, clipCount: 0, lastSyncedAt: now }]

  const existing = library.clips.find((c) => c.id === input.id)
  let clips: Clip[]
  if (existing) {
    const sourceIds = existing.sourceIds.includes(sourceId) ? existing.sourceIds : [...existing.sourceIds, sourceId]
    clips = library.clips.map((c) =>
      c.id === input.id
        ? {
            ...c,
            sourceIds,
            removed: false,
            duration: input.duration || c.duration,
            width: input.width || c.width,
            height: input.height || c.height,
            posterUrl: input.posterUrl || c.posterUrl,
            permalink: input.permalink ?? c.permalink,
          }
        : c,
    )
  } else {
    const created: Clip = {
      id: input.id,
      title: input.title,
      caption: input.caption,
      author: input.author,
      permalink: input.permalink,
      sourceIds: [sourceId],
      postedAt: input.postedAt,
      addedAt: now,
      duration: input.duration,
      width: input.width,
      height: input.height,
      fps: 30,
      videoUrl: `/offline/${encodeURIComponent(input.id)}/video`,
      posterUrl: input.posterUrl,
      optimized: true,
      removed: false,
      status: 'new',
      queued: false,
      note: '',
      sections: [],
      prefs: { ...DEFAULT_PREFS },
      lastPractisedAt: null,
    }
    clips = [created, ...library.clips]
  }

  return { clips, sources: recountSources(sourcesBase, clips) }
}

export function patchLocalClip(library: LibraryResponse, id: string, patch: ClipPatch): LibraryResponse {
  const clips = library.clips.map((c) => (c.id === id ? applyPatch(c, patch) : c))
  return { ...library, clips }
}

export function removeLocalClip(library: LibraryResponse, id: string): LibraryResponse {
  const clips = library.clips.filter((c) => c.id !== id)
  return { clips, sources: recountSources(library.sources, clips) }
}

const hasPracticeData = (clip: Clip) =>
  clip.sections.length > 0 || clip.note.trim() !== '' || clip.status !== 'new' || clip.queued

/**
 * Removes a source from the standalone library. Clips with practice data stay (marked removed);
 * unpractised clips that belonged only to this source are removed and returned for media cleanup.
 */
export function removeLocalSource(
  library: LibraryResponse,
  sourceId: string,
): { library: LibraryResponse; removedClipIds: string[] } {
  const removedClipIds: string[] = []
  const clips: Clip[] = []
  for (const clip of library.clips) {
    if (!clip.sourceIds.includes(sourceId)) {
      clips.push(clip)
      continue
    }
    const nextSources = clip.sourceIds.filter((id) => id !== sourceId)
    if (nextSources.length > 0) {
      clips.push({ ...clip, sourceIds: nextSources })
    } else if (hasPracticeData(clip)) {
      clips.push({ ...clip, sourceIds: [], removed: true })
    } else {
      removedClipIds.push(clip.id)
    }
  }
  const sources = recountSources(
    library.sources.filter((s) => s.id !== sourceId),
    clips,
  )
  return { library: { clips, sources }, removedClipIds }
}

/** Deterministic local ID for a picked video file so re-adding the same file updates in place. */
export function localFileClipId(name: string, size: number, lastModified: number): string {
  const raw = `${name}:${size}:${lastModified}`
  let hash = 2166136261
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `local-${(hash >>> 0).toString(36)}-${size.toString(36)}`
}

export function localSourceId(kind: SourceKind, key: string): string {
  let hash = 2166136261
  const raw = `${kind}:${key}`
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `s-${(hash >>> 0).toString(36)}`
}
