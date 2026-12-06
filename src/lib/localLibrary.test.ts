import { describe, expect, it } from 'vitest'
import {
  localFileClipId,
  localSourceId,
  patchLocalClip,
  removeLocalClip,
  removeLocalSource,
  upsertLocalClip,
} from './localLibrary'

const empty = { clips: [], sources: [] }

const sampleClip = {
  id: 'ig-abc123',
  title: 'Body roll variation',
  caption: 'Body roll variation',
  author: 'dancer',
  permalink: 'https://www.instagram.com/p/abc123/',
  postedAt: '2026-01-01T00:00:00.000Z',
  duration: 18,
  width: 720,
  height: 1280,
  posterUrl: 'data:image/jpeg;base64,abc',
}

const zoukSource = {
  id: 's-zouk',
  kind: 'instagram' as const,
  name: 'Zouk',
  location: 'https://www.instagram.com/u/saved/zouk/123/',
}

describe('localLibrary', () => {
  it('adds clips, counts sources, and preserves practice data on re-import', () => {
    let lib = upsertLocalClip(empty, sampleClip, zoukSource, '2026-01-02T00:00:00.000Z')
    expect(lib.clips).toHaveLength(1)
    expect(lib.sources).toHaveLength(1)
    expect(lib.sources[0].clipCount).toBe(1)

    lib = patchLocalClip(lib, 'ig-abc123', {
      title: 'My custom name',
      status: 'drilling',
      note: 'Watch the prep',
      prefs: { speed: 0.75, mirror: true },
    })

    const lambadaSource = { id: 's-lambada', kind: 'instagram' as const, name: 'Lambada', location: 'https://www.instagram.com/u/saved/lambada/456/' }
    lib = upsertLocalClip(lib, { ...sampleClip, duration: 20 }, lambadaSource, '2026-01-03T00:00:00.000Z')

    expect(lib.clips).toHaveLength(1)
    expect(lib.clips[0].title).toBe('My custom name')
    expect(lib.clips[0].status).toBe('drilling')
    expect(lib.clips[0].note).toBe('Watch the prep')
    expect(lib.clips[0].prefs).toMatchObject({ speed: 0.75, mirror: true })
    expect(lib.clips[0].sourceIds).toEqual(['s-zouk', 's-lambada'])
    expect(lib.sources.map((s) => s.clipCount)).toEqual([1, 1])
  })

  it('removes unpractised clips when a source is removed, and keeps practised ones', () => {
    let lib = upsertLocalClip(empty, sampleClip, zoukSource)
    lib = upsertLocalClip(lib, { ...sampleClip, id: 'ig-fresh', title: 'Fresh' }, zoukSource)
    lib = patchLocalClip(lib, 'ig-abc123', { status: 'drilling' })

    const { library: after, removedClipIds } = removeLocalSource(lib, 's-zouk')
    expect(removedClipIds).toEqual(['ig-fresh'])
    expect(after.sources).toHaveLength(0)
    expect(after.clips).toHaveLength(1)
    expect(after.clips[0].id).toBe('ig-abc123')
    expect(after.clips[0].removed).toBe(true)
  })

  it('updates source clip counts when a clip is deleted', () => {
    let lib = upsertLocalClip(empty, sampleClip, zoukSource)
    lib = removeLocalClip(lib, 'ig-abc123')
    expect(lib.clips).toHaveLength(0)
    expect(lib.sources[0].clipCount).toBe(0)
  })

  it('generates stable local IDs for files and sources', () => {
    expect(localFileClipId('move.mp4', 1024, 99)).toBe(localFileClipId('move.mp4', 1024, 99))
    expect(localFileClipId('move.mp4', 1024, 99)).not.toBe(localFileClipId('other.mp4', 1024, 99))
    expect(localSourceId('folder', 'folder:Zouk')).toBe(localSourceId('folder', 'folder:Zouk'))
  })
})
