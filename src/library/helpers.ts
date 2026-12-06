import type { Clip, PracticeStatus, Source, SourceKind } from '../../shared/types'

/** The second chip group: the practise-next queue or one practice status. */
export type ShowFilter = 'queued' | PracticeStatus

export type SortKey = 'added' | 'practised' | 'shortest'

/** Everything the dancer chose on the library screen. Kept for the browser session. */
export interface LibraryView {
  search: string
  sourceId: string | null
  show: ShowFilter | null
  /** Only clips kept on this device. */
  saved: boolean
  sort: SortKey
}

export const DEFAULT_VIEW: LibraryView = { search: '', sourceId: null, show: null, saved: false, sort: 'added' }

const NONE: ReadonlySet<string> = new Set()

/** Where the library keeps its view for the session. The player reads it to find the next clip. */
export const VIEW_KEY = 'practica.library.view'

// Session storage can be switched off in the browser. The library still works, it just forgets.
export function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}

export const STATUS_LABEL: Record<PracticeStatus, string> = {
  new: 'New',
  drilling: 'Drilling',
  'got-it': 'Got it',
}

export const STATUSES: PracticeStatus[] = ['new', 'drilling', 'got-it']

export const SORT_LABEL: Record<SortKey, string> = {
  added: 'Newest added',
  practised: 'Recently practised',
  shortest: 'Shortest first',
}

export const KIND_LABEL: Record<SourceKind, string> = {
  instagram: 'Instagram collection',
  folder: 'Folder',
}

const SHOW_VALUES: ReadonlySet<string> = new Set(['queued', 'new', 'drilling', 'got-it'])
const SORT_VALUES: ReadonlySet<string> = new Set(['added', 'practised', 'shortest'])

/** Lower case, accents removed, so "cambre" finds "Cambré". */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
}

/** Every word typed must appear somewhere in the title, caption or author. */
export function matchesSearch(clip: Clip, search: string): boolean {
  const words = fold(search).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = fold(`${clip.title}\n${clip.caption}\n${clip.author}`)
  return words.every((word) => haystack.includes(word))
}

export function filterClips(
  clips: Clip[],
  view: Pick<LibraryView, 'search' | 'sourceId' | 'show'> & { saved?: boolean },
  savedIds: ReadonlySet<string> = NONE,
): Clip[] {
  return clips.filter((clip) => {
    if (view.saved && !savedIds.has(clip.id)) return false
    if (view.sourceId !== null && !clip.sourceIds.includes(view.sourceId)) return false
    if (view.show === 'queued' && !clip.queued) return false
    if (view.show !== null && view.show !== 'queued' && clip.status !== view.show) return false
    return matchesSearch(clip, view.search)
  })
}

const time = (iso: string | null): number => {
  if (!iso) return Number.NEGATIVE_INFINITY
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms
}

const newestFirst = (a: Clip, b: Clip) => time(b.addedAt) - time(a.addedAt) || a.id.localeCompare(b.id)

/** Returns a new array. Clips never practised go last under "Recently practised". */
export function sortClips(clips: Clip[], sort: SortKey): Clip[] {
  const sorted = [...clips]
  if (sort === 'shortest') {
    return sorted.sort((a, b) => a.duration - b.duration || newestFirst(a, b))
  }
  if (sort === 'practised') {
    return sorted.sort((a, b) => {
      const at = time(a.lastPractisedAt)
      const bt = time(b.lastPractisedAt)
      if (at === bt) return newestFirst(a, b)
      return bt > at ? 1 : -1
    })
  }
  return sorted.sort(newestFirst)
}

export function visibleClips(clips: Clip[], view: LibraryView, savedIds: ReadonlySet<string> = NONE): Clip[] {
  return sortClips(filterClips(clips, view, savedIds), view.sort)
}

/**
 * The clip before or after this one in the order the library shows, wrapping around.
 * A clip the current filter hides (opened by link, or its status just changed) steps
 * through the whole library instead. Null when there is nowhere to go.
 */
export function neighbourClip(
  clips: Clip[],
  view: LibraryView,
  currentId: string,
  delta: 1 | -1,
  savedIds: ReadonlySet<string> = NONE,
): Clip | null {
  let list = visibleClips(clips, view, savedIds)
  if (!list.some((clip) => clip.id === currentId)) list = sortClips(clips, view.sort)
  const index = list.findIndex((clip) => clip.id === currentId)
  if (index === -1 || list.length < 2) return null
  return list[(index + delta + list.length) % list.length]
}

/** Clips per source id, counted from the clips on screen rather than the server's tally. */
export function countBySource(clips: Clip[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const clip of clips) {
    for (const id of clip.sourceIds) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

export function isFiltered(view: LibraryView): boolean {
  return view.search.trim() !== '' || view.sourceId !== null || view.show !== null || view.saved
}

/** Reads a saved view, ignoring anything it does not recognise. */
export function parseView(raw: string | null): LibraryView {
  if (!raw) return DEFAULT_VIEW
  try {
    const data = JSON.parse(raw) as Partial<Record<keyof LibraryView, unknown>> | null
    if (typeof data !== 'object' || data === null) return DEFAULT_VIEW
    return {
      search: typeof data.search === 'string' ? data.search : '',
      sourceId: typeof data.sourceId === 'string' ? data.sourceId : null,
      show: typeof data.show === 'string' && SHOW_VALUES.has(data.show) ? (data.show as ShowFilter) : null,
      saved: data.saved === true,
      sort: typeof data.sort === 'string' && SORT_VALUES.has(data.sort) ? (data.sort as SortKey) : 'added',
    }
  } catch {
    return DEFAULT_VIEW
  }
}

/** Drops a saved source filter when that source no longer exists. */
export function withKnownSource(view: LibraryView, sources: Source[]): LibraryView {
  if (view.sourceId === null || sources.some((s) => s.id === view.sourceId)) return view
  return { ...view, sourceId: null }
}

export function clipCountLabel(count: number): string {
  return count === 1 ? '1 clip' : `${count} clips`
}

export function syncDoneLabel(added: number): string {
  return added > 0 ? `Added ${clipCountLabel(added)}` : 'Up to date'
}

const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const ago = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'} ago`

/** "2 hours ago", "Yesterday", "Never". Future or unreadable times read as "Just now" or "Never". */
export function relativeTime(iso: string | null, now: number = Date.now()): string {
  if (!iso) return 'Never'
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return 'Never'
  const seconds = Math.floor((now - then) / 1000)
  if (seconds < MINUTE) return 'Just now'
  if (seconds < HOUR) return ago(Math.floor(seconds / MINUTE), 'minute')
  if (seconds < DAY) return ago(Math.floor(seconds / HOUR), 'hour')
  const days = Math.floor(seconds / DAY)
  if (days === 1) return 'Yesterday'
  if (days < 7) return ago(days, 'day')
  if (days < 30) return ago(Math.floor(days / 7), 'week')
  if (days < 365) return ago(Math.floor(days / 30), 'month')
  return ago(Math.floor(days / 365), 'year')
}

/** The line under a source name: "Synced 2 hours ago" or "Never synced". */
export function lastSyncedLabel(iso: string | null, now: number = Date.now()): string {
  const when = relativeTime(iso, now)
  if (when === 'Never') return 'Never synced'
  return `Synced ${when.charAt(0).toLowerCase()}${when.slice(1)}`
}
