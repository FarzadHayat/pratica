import { describe, expect, it } from 'vitest'
import type { Section } from '../../shared/types'
import {
  clampSpeed,
  clampView,
  ladderSpeed,
  neighbourSection,
  nextSectionName,
  nudgeRange,
  withEnd,
  withStart,
  wrapDue,
  zoomAt,
} from './loop'

const section = (id: string, start: number, end: number, name = id): Section => ({
  id,
  name,
  start,
  end,
  status: 'new',
  note: '',
})

describe('clampSpeed', () => {
  it('snaps to 5% steps inside 25% to 150%', () => {
    expect(clampSpeed(0.77)).toBe(0.75)
    expect(clampSpeed(0.1)).toBe(0.25)
    expect(clampSpeed(3)).toBe(1.5)
    expect(clampSpeed(0.7 + 0.05)).toBe(0.75)
  })
})

describe('wrapDue', () => {
  const frame = 1 / 30
  it('fires on the frame that reaches the end', () => {
    expect(wrapDue(7.99, 8, frame)).toBe(true)
    expect(wrapDue(7.9, 8, frame)).toBe(false)
  })
  it('leaves a playhead scrubbed well past the end alone', () => {
    expect(wrapDue(12, 8, frame)).toBe(false)
  })
})

describe('ladderSpeed', () => {
  it('adds 10% every second repeat and stops at full tempo', () => {
    expect(ladderSpeed(1, 0.5)).toBe(0.5)
    expect(ladderSpeed(2, 0.5)).toBe(0.6)
    expect(ladderSpeed(4, 0.95)).toBe(1)
    expect(ladderSpeed(6, 1)).toBe(1)
    expect(ladderSpeed(2, 1.2)).toBe(1.2)
  })
})

describe('loop edges', () => {
  it('start keeps the existing end when there is room', () => {
    expect(withStart({ start: 1, end: 9 }, 4, 20)).toEqual({ start: 4, end: 9 })
  })
  it('start past the end runs to the end of the clip', () => {
    expect(withStart({ start: 1, end: 3 }, 5, 20)).toEqual({ start: 5, end: 20 })
  })
  it('end before the start loops from the beginning', () => {
    expect(withEnd({ start: 6, end: 9 }, 4, 20)).toEqual({ start: 0, end: 4 })
  })
  it('end with no loop yet starts at zero', () => {
    expect(withEnd(null, 4, 20)).toEqual({ start: 0, end: 4 })
  })
  it('nudging never crosses the other edge or the clip', () => {
    expect(nudgeRange({ start: 2, end: 2.4 }, 'start', 1, 10).start).toBeCloseTo(2.1)
    expect(nudgeRange({ start: 2, end: 9.95 }, 'end', 1, 10).end).toBe(10)
    expect(nudgeRange({ start: 0.05, end: 5 }, 'start', -1, 10).start).toBe(0)
  })
})

describe('sections', () => {
  const list = [section('b', 5, 8), section('a', 1, 4), section('c', 9, 12)]
  it('steps in time order and wraps around', () => {
    expect(neighbourSection(list, 'a', 0, 1)?.id).toBe('b')
    expect(neighbourSection(list, 'c', 0, 1)?.id).toBe('a')
    expect(neighbourSection(list, 'a', 0, -1)?.id).toBe('c')
  })
  it('starts from the playhead when none is active', () => {
    expect(neighbourSection(list, null, 6, 1)?.id).toBe('c')
    expect(neighbourSection(list, null, 6, -1)?.id).toBe('b')
    expect(neighbourSection([], null, 6, 1)).toBeNull()
  })
  it('names the next part without clashing', () => {
    expect(nextSectionName([])).toBe('Part 1')
    expect(nextSectionName([section('x', 0, 1, 'Part 2')])).toBe('Part 3')
  })
})

describe('view', () => {
  it('limits pan to what the zoom exposes', () => {
    expect(clampView({ zoom: 1, panX: 0.3, panY: -0.3 })).toEqual({ zoom: 1, panX: 0, panY: 0 })
    expect(clampView({ zoom: 2, panX: 0.9, panY: 0 }).panX).toBe(0.5)
  })
  it('keeps the point under the pointer still while zooming', () => {
    const view = zoomAt({ zoom: 1, panX: 0, panY: 0 }, 2, 0.25, 0)
    // The point at u=0.25 was content 0.25; after zoom it must still sit at 0.25.
    expect(view.panX + 0.25 * view.zoom).toBeCloseTo(0.25)
  })
})
