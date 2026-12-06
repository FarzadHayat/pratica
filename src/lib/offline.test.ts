import { describe, expect, it } from 'vitest'
import { runBatch, type SaveOutcome } from './offline'

const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

describe('runBatch', () => {
  it('saves only unsaved clips in order and reports progress', async () => {
    const saved = new Set(['a'])
    const order: string[] = []
    const steps: [number, number][] = []
    const controller = new AbortController()

    const result = await runBatch(items, {
      signal: controller.signal,
      isSaved: (id) => saved.has(id),
      saveOne: async (item) => {
        order.push(item.id)
        saved.add(item.id)
        return 'saved'
      },
      onProgress: (done, total) => steps.push([done, total]),
    })

    expect(order).toEqual(['b', 'c'])
    expect(steps).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ])
    expect(result).toEqual({ done: 2, error: null })
  })

  it('stops cleanly when cancelled mid-batch', async () => {
    const controller = new AbortController()
    const order: string[] = []

    const result = await runBatch(items, {
      signal: controller.signal,
      isSaved: () => false,
      saveOne: async (item) => {
        order.push(item.id)
        if (item.id === 'a') {
          controller.abort()
          return 'saved'
        }
        return 'saved'
      },
      onProgress: () => {},
    })

    expect(order).toEqual(['a'])
    expect(result).toEqual({ done: 1, error: null })
  })

  it('stops immediately on quota error', async () => {
    const order: string[] = []
    const outcomes: Record<string, SaveOutcome> = { a: 'saved', b: 'quota', c: 'saved' }

    const result = await runBatch(items, {
      signal: new AbortController().signal,
      isSaved: () => false,
      saveOne: async (item) => {
        order.push(item.id)
        return outcomes[item.id]
      },
      onProgress: () => {},
    })

    expect(order).toEqual(['a', 'b'])
    expect(result).toEqual({ done: 1, error: 'Not enough space on this device' })
  })

  it('stops immediately when a download fails', async () => {
    const order: string[] = []
    const outcomes: Record<string, SaveOutcome> = { a: 'failed', b: 'saved', c: 'saved' }

    const result = await runBatch(items, {
      signal: new AbortController().signal,
      isSaved: () => false,
      saveOne: async (item) => {
        order.push(item.id)
        return outcomes[item.id]
      },
      onProgress: () => {},
    })

    expect(order).toEqual(['a'])
    expect(result).toEqual({ done: 0, error: 'Could not save all clips' })
  })

  it('does nothing when every clip is already saved', async () => {
    let called = false
    const result = await runBatch(items, {
      signal: new AbortController().signal,
      isSaved: () => true,
      saveOne: async () => {
        called = true
        return 'saved'
      },
      onProgress: () => {
        called = true
      },
    })

    expect(called).toBe(false)
    expect(result).toEqual({ done: 0, error: null })
  })
})
