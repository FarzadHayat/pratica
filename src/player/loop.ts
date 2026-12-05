// Pure practice-loop maths. No DOM, so it can be unit tested.
import type { Section } from '../../shared/types'
import { clamp } from '../lib/format'

export interface Range {
  start: number
  end: number
}

export const MIN_SPEED = 0.25
export const MAX_SPEED = 1.5
export const SPEED_STEP = 0.05
/** Shortest loop the handles allow, in seconds. */
export const MIN_LOOP = 0.3
export const MAX_ZOOM = 4

export function clampSpeed(speed: number): number {
  const stepped = Math.round(speed / SPEED_STEP) * SPEED_STEP
  return clamp(Math.round(stepped * 100) / 100, MIN_SPEED, MAX_SPEED)
}

/**
 * True when playback has just reached the end of the loop.
 * A playhead far past the end means the dancer scrubbed there on purpose, so leave it alone.
 */
export function wrapDue(time: number, end: number, frame: number): boolean {
  return time >= end - frame / 2 && time <= end + 0.6
}

/** "Speed up as I go": every second repeat adds 10% until full tempo. */
export function ladderSpeed(reps: number, speed: number): number {
  if (speed >= 1 || reps === 0 || reps % 2 !== 0) return speed
  return Math.min(1, clampSpeed(speed + 0.1))
}

export function withStart(range: Range | null, time: number, duration: number): Range {
  const end = range && range.end - time >= MIN_LOOP ? range.end : duration
  return { start: clamp(time, 0, Math.max(0, end - MIN_LOOP)), end }
}

export function withEnd(range: Range | null, time: number, duration: number): Range {
  const start = range && time - range.start >= MIN_LOOP ? range.start : 0
  return { start, end: clamp(time, Math.min(duration, start + MIN_LOOP), duration) }
}

export function nudgeRange(range: Range, edge: 'start' | 'end', delta: number, duration: number): Range {
  if (edge === 'start') {
    return { start: clamp(range.start + delta, 0, range.end - MIN_LOOP), end: range.end }
  }
  return { start: range.start, end: clamp(range.end + delta, range.start + MIN_LOOP, duration) }
}

export function sortedSections(sections: Section[]): Section[] {
  return [...sections].sort((a, b) => a.start - b.start)
}

/** The section to jump to when stepping forward or back from the active one, or from the playhead. */
export function neighbourSection(
  sections: Section[],
  activeId: string | null,
  time: number,
  delta: 1 | -1,
): Section | null {
  const list = sortedSections(sections)
  if (list.length === 0) return null
  const index = list.findIndex((s) => s.id === activeId)
  if (index >= 0) return list[(index + delta + list.length) % list.length]
  if (delta === 1) return list.find((s) => s.start > time) ?? list[0]
  return list.findLast((s) => s.start < time) ?? list[list.length - 1]
}

export function nextSectionName(sections: Section[]): string {
  let n = sections.length + 1
  const names = new Set(sections.map((s) => s.name))
  while (names.has(`Part ${n}`)) n += 1
  return `Part ${n}`
}

export interface View {
  zoom: number
  panX: number
  panY: number
}

/** Keeps the picture covering the stage: pan is limited to what the zoom exposes. */
export function clampView(view: View): View {
  const zoom = clamp(view.zoom, 1, MAX_ZOOM)
  const limit = (zoom - 1) / 2
  // "+ 0" turns a negative zero into a plain zero.
  return { zoom, panX: clamp(view.panX, -limit, limit) + 0, panY: clamp(view.panY, -limit, limit) + 0 }
}

/**
 * Zooms while keeping the point under the pointer still.
 * u and v are the pointer position as a fraction of the stage, measured from its centre (-0.5..0.5).
 */
export function zoomAt(view: View, zoom: number, u: number, v: number): View {
  const next = clamp(zoom, 1, MAX_ZOOM)
  const cx = (u - view.panX) / view.zoom
  const cy = (v - view.panY) / view.zoom
  return clampView({ zoom: next, panX: u - cx * next, panY: v - cy * next })
}
