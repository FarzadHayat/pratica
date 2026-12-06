import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFS, type Clip, type Source } from '../../shared/types'
import {
  DEFAULT_VIEW,
  clipCountLabel,
  countBySource,
  filterClips,
  isFiltered,
  lastSyncedLabel,
  matchesSearch,
  neighbourClip,
  parseView,
  relativeTime,
  sortClips,
  syncDoneLabel,
  visibleClips,
  withKnownSource,
} from './helpers'

function clip(id: string, over: Partial<Clip> = {}): Clip {
  return {
    id,
    title: `Clip ${id}`,
    caption: '',
    author: 'someone',
    permalink: null,
    sourceIds: ['zouk'],
    postedAt: null,
    addedAt: '2026-11-01T10:00:00Z',
    duration: 30,
    width: 1080,
    height: 1920,
    fps: 30,
    videoUrl: `/media/${id}/video`,
    posterUrl: `/media/${id}/poster.jpg`,
    optimized: true,
    removed: false,
    status: 'new',
    queued: false,
    note: '',
    sections: [],
    prefs: DEFAULT_PREFS,
    lastPractisedAt: null,
    ...over,
  }
}

const ids = (clips: Clip[]) => clips.map((c) => c.id)

describe('matchesSearch', () => {
  const c = clip('a', {
    title: 'Cambré into boneca',
    caption: 'Head movement drill from Rio congress #zouk',
    author: 'kadu.larissa',
  })

  it('matches everything when the search is blank', () => {
    expect(matchesSearch(c, '   ')).toBe(true)
  })

  it('looks in title, caption and author', () => {
    expect(matchesSearch(c, 'boneca')).toBe(true)
    expect(matchesSearch(c, 'congress')).toBe(true)
    expect(matchesSearch(c, 'larissa')).toBe(true)
    expect(matchesSearch(c, 'salsa')).toBe(false)
  })

  it('ignores case and accents', () => {
    expect(matchesSearch(c, 'CAMBRE')).toBe(true)
  })

  it('needs every word, in any order', () => {
    expect(matchesSearch(c, 'rio cambre')).toBe(true)
    expect(matchesSearch(c, 'rio salsa')).toBe(false)
  })
})

describe('filterClips', () => {
  const clips = [
    clip('a', { sourceIds: ['zouk'], status: 'new', queued: true }),
    clip('b', { sourceIds: ['zouk', 'lambada'], status: 'drilling' }),
    clip('c', { sourceIds: ['lambada'], status: 'got-it', queued: true }),
    clip('d', { sourceIds: [], status: 'drilling', removed: true }),
  ]
  const all = { search: '', sourceId: null, show: null }

  it('keeps everything with no filters', () => {
    expect(ids(filterClips(clips, all))).toEqual(['a', 'b', 'c', 'd'])
  })

  it('filters by one source', () => {
    expect(ids(filterClips(clips, { ...all, sourceId: 'lambada' }))).toEqual(['b', 'c'])
  })

  it('filters by status', () => {
    expect(ids(filterClips(clips, { ...all, show: 'drilling' }))).toEqual(['b', 'd'])
  })

  it('filters by the practise next flag', () => {
    expect(ids(filterClips(clips, { ...all, show: 'queued' }))).toEqual(['a', 'c'])
  })

  it('combines source, status and search', () => {
    expect(ids(filterClips(clips, { search: 'clip', sourceId: 'lambada', show: 'queued' }))).toEqual(['c'])
    expect(ids(filterClips(clips, { search: 'nope', sourceId: 'lambada', show: 'queued' }))).toEqual([])
  })

  it('keeps only clips on this device when asked', () => {
    const saved = new Set(['b', 'd'])
    expect(ids(filterClips(clips, { ...all, saved: true }, saved))).toEqual(['b', 'd'])
    expect(ids(filterClips(clips, { ...all, saved: true, show: 'queued' }, saved))).toEqual([])
    expect(ids(filterClips(clips, { ...all, saved: false }, saved))).toEqual(['a', 'b', 'c', 'd'])
    expect(isFiltered({ ...DEFAULT_VIEW, saved: true })).toBe(true)
  })
})

describe('sortClips', () => {
  const clips = [
    clip('a', { addedAt: '2026-11-01T10:00:00Z', duration: 40, lastPractisedAt: '2026-11-20T10:00:00Z' }),
    clip('b', { addedAt: '2026-11-03T10:00:00Z', duration: 12, lastPractisedAt: null }),
    clip('c', { addedAt: '2026-11-02T10:00:00Z', duration: 25, lastPractisedAt: '2026-11-25T10:00:00Z' }),
    clip('d', { addedAt: '2026-11-04T10:00:00Z', duration: 12, lastPractisedAt: null }),
  ]

  it('puts the newest added first', () => {
    expect(ids(sortClips(clips, 'added'))).toEqual(['d', 'b', 'c', 'a'])
  })

  it('puts the most recently practised first and never practised last', () => {
    expect(ids(sortClips(clips, 'practised'))).toEqual(['c', 'a', 'd', 'b'])
  })

  it('puts the shortest first, newest first on a tie', () => {
    expect(ids(sortClips(clips, 'shortest'))).toEqual(['d', 'b', 'c', 'a'])
  })

  it('does not change the list it was given', () => {
    const before = ids(clips)
    sortClips(clips, 'shortest')
    expect(ids(clips)).toEqual(before)
  })
})

describe('visibleClips', () => {
  it('filters then sorts', () => {
    const clips = [
      clip('a', { duration: 40, status: 'drilling' }),
      clip('b', { duration: 10, status: 'new' }),
      clip('c', { duration: 20, status: 'drilling' }),
    ]
    expect(ids(visibleClips(clips, { ...DEFAULT_VIEW, show: 'drilling', sort: 'shortest' }))).toEqual(['c', 'a'])
  })
})

describe('neighbourClip', () => {
  const clips = [
    clip('a', { duration: 40, status: 'drilling' }),
    clip('b', { duration: 10, status: 'new' }),
    clip('c', { duration: 20, status: 'drilling' }),
    clip('d', { duration: 30, status: 'drilling' }),
  ]
  const view = { ...DEFAULT_VIEW, show: 'drilling' as const, sort: 'shortest' as const }

  it('steps through the filtered list in the order shown, wrapping around', () => {
    expect(neighbourClip(clips, view, 'c', 1)?.id).toBe('d')
    expect(neighbourClip(clips, view, 'a', 1)?.id).toBe('c')
    expect(neighbourClip(clips, view, 'c', -1)?.id).toBe('a')
  })

  it('steps through the whole library when the filter hides the current clip', () => {
    expect(neighbourClip(clips, view, 'b', 1)?.id).toBe('c')
  })

  it('goes nowhere when there is no other clip or the clip is unknown', () => {
    expect(neighbourClip([clips[0]], view, 'a', 1)).toBeNull()
    expect(neighbourClip(clips, view, 'zzz', 1)).toBeNull()
    expect(neighbourClip([], view, 'a', -1)).toBeNull()
  })
})

describe('countBySource', () => {
  it('counts a clip once for each source it is in', () => {
    const counts = countBySource([
      clip('a', { sourceIds: ['zouk'] }),
      clip('b', { sourceIds: ['zouk', 'lambada'] }),
      clip('c', { sourceIds: [] }),
    ])
    expect(counts.get('zouk')).toBe(2)
    expect(counts.get('lambada')).toBe(1)
    expect(counts.get('other')).toBeUndefined()
  })
})

describe('parseView', () => {
  it('falls back to the default for nothing or rubbish', () => {
    expect(parseView(null)).toEqual(DEFAULT_VIEW)
    expect(parseView('not json')).toEqual(DEFAULT_VIEW)
    expect(parseView('null')).toEqual(DEFAULT_VIEW)
  })

  it('reads back a saved view', () => {
    const view = { search: 'boneca', sourceId: 'zouk', show: 'queued', saved: true, sort: 'shortest' } as const
    expect(parseView(JSON.stringify(view))).toEqual(view)
  })

  it('reads a view saved before the device filter existed', () => {
    expect(parseView(JSON.stringify({ search: '', sourceId: null, show: null, sort: 'added' }))).toEqual(DEFAULT_VIEW)
  })

  it('drops values it does not know', () => {
    expect(parseView(JSON.stringify({ search: 3, sourceId: 7, show: 'maybe', sort: 'random' }))).toEqual(
      DEFAULT_VIEW,
    )
  })
})

describe('withKnownSource', () => {
  const sources = [{ id: 'zouk' } as Source]

  it('keeps a source that still exists', () => {
    const view = { ...DEFAULT_VIEW, sourceId: 'zouk' }
    expect(withKnownSource(view, sources)).toBe(view)
  })

  it('clears a source that is gone', () => {
    expect(withKnownSource({ ...DEFAULT_VIEW, sourceId: 'gone', show: 'new' }, sources)).toEqual({
      ...DEFAULT_VIEW,
      show: 'new',
    })
  })
})

describe('isFiltered', () => {
  it('is false for the default view and for a different sort', () => {
    expect(isFiltered(DEFAULT_VIEW)).toBe(false)
    expect(isFiltered({ ...DEFAULT_VIEW, sort: 'shortest', search: '  ' })).toBe(false)
  })

  it('is true for a search, a source or a status', () => {
    expect(isFiltered({ ...DEFAULT_VIEW, search: 'x' })).toBe(true)
    expect(isFiltered({ ...DEFAULT_VIEW, sourceId: 'zouk' })).toBe(true)
    expect(isFiltered({ ...DEFAULT_VIEW, show: 'got-it' })).toBe(true)
  })
})

describe('labels', () => {
  it('counts clips in words', () => {
    expect(clipCountLabel(0)).toBe('0 clips')
    expect(clipCountLabel(1)).toBe('1 clip')
    expect(clipCountLabel(42)).toBe('42 clips')
  })

  it('says what a sync added', () => {
    expect(syncDoneLabel(0)).toBe('Up to date')
    expect(syncDoneLabel(1)).toBe('Added 1 clip')
    expect(syncDoneLabel(7)).toBe('Added 7 clips')
  })
})

describe('relativeTime', () => {
  const now = Date.parse('2026-12-06T12:00:00Z')
  const before = (seconds: number) => new Date(now - seconds * 1000).toISOString()

  it('says never for no time or an unreadable one', () => {
    expect(relativeTime(null, now)).toBe('Never')
    expect(relativeTime('yesterday-ish', now)).toBe('Never')
  })

  it('says just now under a minute and for times in the future', () => {
    expect(relativeTime(before(20), now)).toBe('Just now')
    expect(relativeTime(before(-500), now)).toBe('Just now')
  })

  it('counts minutes, hours, days, weeks, months and years', () => {
    expect(relativeTime(before(60), now)).toBe('1 minute ago')
    expect(relativeTime(before(59 * 60), now)).toBe('59 minutes ago')
    expect(relativeTime(before(2 * 3600 + 5), now)).toBe('2 hours ago')
    expect(relativeTime(before(30 * 3600), now)).toBe('Yesterday')
    expect(relativeTime(before(3 * 86400), now)).toBe('3 days ago')
    expect(relativeTime(before(15 * 86400), now)).toBe('2 weeks ago')
    expect(relativeTime(before(70 * 86400), now)).toBe('2 months ago')
    expect(relativeTime(before(800 * 86400), now)).toBe('2 years ago')
  })

  it('makes the last synced line', () => {
    expect(lastSyncedLabel(null, now)).toBe('Never synced')
    expect(lastSyncedLabel(before(2 * 3600), now)).toBe('Synced 2 hours ago')
    expect(lastSyncedLabel(before(30 * 3600), now)).toBe('Synced yesterday')
  })
})
