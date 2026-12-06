import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_PREFS, type Clip, type Section } from '../../shared/types'
import { formatBytes } from './format'
import {
  addEdit,
  applyEdits,
  dropClip,
  mergePatch,
  parseQueue,
  replay,
  settle,
  type PendingEdit,
  type QueueStore,
  type SendResult,
} from './pending'

function clip(id: string, over: Partial<Clip> = {}): Clip {
  return {
    id,
    title: `Clip ${id}`,
    caption: '',
    author: 'someone',
    permalink: null,
    sourceIds: [],
    postedAt: null,
    addedAt: '2026-01-01T00:00:00Z',
    duration: 10,
    width: 360,
    height: 640,
    fps: 30,
    videoUrl: `/media/${id}/video?v=1`,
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

const section = (id: string, name: string): Section => ({ id, name, start: 1, end: 2, status: 'new', note: '' })

function memory(initial: PendingEdit[] = []): QueueStore & { value: PendingEdit[] } {
  const store = {
    value: initial,
    read: () => store.value,
    write: (next: PendingEdit[]) => {
      store.value = next
    },
  }
  return store
}

describe('mergePatch', () => {
  it('lets later fields win and keeps the rest', () => {
    expect(mergePatch({ status: 'new', note: 'a' }, { note: 'b', queued: true })).toEqual({
      status: 'new',
      note: 'b',
      queued: true,
    })
  })

  it('merges prefs field by field, as the server does', () => {
    expect(mergePatch({ prefs: { mirror: true } }, { prefs: { speed: 0.5 } })).toEqual({ prefs: { mirror: true, speed: 0.5 } })
    expect(mergePatch({ prefs: { speed: 0.75 } }, { prefs: { speed: 0.5 } })).toEqual({ prefs: { speed: 0.5 } })
    expect(mergePatch({ note: 'x' }, { status: 'got-it' })).not.toHaveProperty('prefs')
  })

  it('replaces the whole section list', () => {
    const merged = mergePatch({ sections: [section('s1', 'One'), section('s2', 'Two')] }, { sections: [section('s1', 'Uno')] })
    expect(merged.sections).toEqual([section('s1', 'Uno')])
  })
})

describe('addEdit', () => {
  it('merges edits for the same clip in its old place, with a newer rev', () => {
    let queue = addEdit([], 'a', { status: 'drilling' })
    queue = addEdit(queue, 'b', { note: 'hi' })
    queue = addEdit(queue, 'a', { prefs: { speed: 0.5 } })
    expect(queue.map((e) => e.clipId)).toEqual(['a', 'b'])
    expect(queue[0].patch).toEqual({ status: 'drilling', prefs: { speed: 0.5 } })
    expect(queue[0].rev).toBeGreaterThan(queue[1].rev)
  })

  it('never reuses a rev once the queue has emptied, so a late reply from another tab drops nothing new', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_000)
      const first = addEdit([], 'a', { note: 'one' })[0]
      vi.setSystemTime(2_000)
      const next = addEdit([], 'a', { note: 'two' })[0]
      expect(next.rev).toBeGreaterThan(first.rev)
      expect(settle([next], first)).toEqual([next])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('settle and dropClip', () => {
  it('drops only the copy that was sent', () => {
    const sent = addEdit([], 'a', { note: 'one' })[0]
    const changed = addEdit([sent], 'a', { note: 'two' })
    expect(settle(changed, sent)).toEqual(changed)
    expect(settle([sent], sent)).toEqual([])
    expect(dropClip(changed, 'a')).toEqual([])
  })
})

describe('applyEdits', () => {
  it('lays waiting edits over the library so they never flick back', () => {
    const clips = [clip('a', { prefs: { ...DEFAULT_PREFS, mirror: true } }), clip('b')]
    const queue = addEdit(addEdit([], 'a', { prefs: { speed: 0.5 } }), 'gone', { note: 'x' })
    const result = applyEdits(clips, queue)
    expect(result[0].prefs).toEqual({ ...DEFAULT_PREFS, mirror: true, speed: 0.5 })
    expect(result[1]).toBe(clips[1])
    expect(result).toHaveLength(2)
    expect(applyEdits(clips, [])).toBe(clips)
  })
})

describe('parseQueue', () => {
  it('reads a stored queue and skips rubbish', () => {
    const queue = addEdit([], 'a', { note: 'x' })
    expect(parseQueue(JSON.stringify(queue))).toEqual(queue)
    expect(parseQueue(null)).toEqual([])
    expect(parseQueue('nope')).toEqual([])
    expect(parseQueue('{"clipId":"a"}')).toEqual([])
    expect(parseQueue(JSON.stringify([{ clipId: 'a' }, ...queue, null]))).toEqual(queue)
  })
})

describe('replay', () => {
  it('sends edits in order and empties the queue', async () => {
    const store = memory(addEdit(addEdit([], 'a', { note: '1' }), 'b', { note: '2' }))
    const sent: string[] = []
    const result = await replay(store, async (edit) => {
      sent.push(edit.clipId)
      return 'sent'
    })
    expect(sent).toEqual(['a', 'b'])
    expect(store.value).toEqual([])
    expect(result).toEqual({ sent: 2, rejected: [], later: [], unreachable: false })
  })

  it('stops at the first unreachable reply and keeps everything', async () => {
    const queue = addEdit(addEdit([], 'a', { note: '1' }), 'b', { note: '2' })
    const store = memory(queue)
    let calls = 0
    const result = await replay(store, async () => {
      calls++
      return 'unreachable'
    })
    expect(calls).toBe(1)
    expect(store.value).toEqual(queue)
    expect(result.unreachable).toBe(true)
  })

  it('drops an edit the server refuses and carries on', async () => {
    const store = memory(addEdit(addEdit([], 'a', { note: '1' }), 'b', { note: '2' }))
    const replies: SendResult[] = ['rejected', 'sent']
    const result = await replay(store, async () => replies.shift()!)
    expect(result).toEqual({ sent: 1, rejected: ['a'], later: [], unreachable: false })
    expect(store.value).toEqual([])
  })

  it('keeps an edit put off for later without blocking the clips behind it', async () => {
    const queue = addEdit(addEdit([], 'a', { note: '1' }), 'b', { note: '2' })
    const store = memory(queue)
    const sent: string[] = []
    const result = await replay(store, async (edit) => {
      sent.push(edit.clipId)
      return edit.clipId === 'a' ? 'later' : 'sent'
    })
    expect(sent).toEqual(['a', 'b'])
    expect(result).toEqual({ sent: 1, rejected: [], later: ['a'], unreachable: false })
    expect(store.value).toEqual([queue[0]])
  })

  it('sends again an edit that changed while it was on its way', async () => {
    const store = memory(addEdit([], 'a', { note: 'old' }))
    const sent: string[] = []
    await replay(store, async (edit) => {
      sent.push(edit.patch.note!)
      if (sent.length === 1) store.write(addEdit(store.read(), 'a', { note: 'new' }))
      return 'sent'
    })
    expect(sent).toEqual(['old', 'new'])
    expect(store.value).toEqual([])
  })
})

describe('formatBytes', () => {
  it('reads like a phone storage screen', () => {
    expect(formatBytes(0)).toBe('0 KB')
    expect(formatBytes(1500)).toBe('2 KB')
    expect(formatBytes(84_300_000)).toBe('84 MB')
    expect(formatBytes(12_340_000_000)).toBe('12.3 GB')
  })
})
