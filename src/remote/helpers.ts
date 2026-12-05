import type { PlayerState, RemoteCommand } from '../../shared/types'
import { clamp, formatTime } from '../lib/format'

export const EMPTY_STATE: PlayerState = {
  clipId: null,
  title: '',
  playing: false,
  time: 0,
  duration: 0,
  speed: 1,
  mirror: false,
  looping: false,
  sectionName: null,
}

const num = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

/** Reads a "state" event from the server. Anything unreadable gives null so the last good state stays up. */
export function parseState(raw: string): PlayerState | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const d = data as Record<string, unknown>
  return {
    clipId: typeof d.clipId === 'string' ? d.clipId : null,
    title: typeof d.title === 'string' ? d.title : '',
    playing: d.playing === true,
    time: Math.max(0, num(d.time, 0)),
    duration: Math.max(0, num(d.duration, 0)),
    speed: num(d.speed, 1),
    mirror: d.mirror === true,
    looping: d.looping === true,
    sectionName: typeof d.sectionName === 'string' && d.sectionName !== '' ? d.sectionName : null,
  }
}

/**
 * What the big screen will most likely report after this command, so the phone answers a tap at once.
 * The next real state from the player replaces the guess.
 */
export function applyCommand(state: PlayerState, command: RemoteCommand): PlayerState {
  if (state.clipId === null) return state
  switch (command.type) {
    case 'toggle':
      return { ...state, playing: !state.playing }
    case 'seek':
      return { ...state, time: clamp(state.time + command.delta, 0, state.duration) }
    case 'speed':
      return { ...state, speed: clamp(Math.round((state.speed + command.delta) * 100) / 100, 0.25, 1.5) }
    case 'speed-set':
      return { ...state, speed: clamp(command.value, 0.25, 1.5) }
    case 'mirror':
      return { ...state, mirror: !state.mirror }
    case 'loop':
      return { ...state, looping: !state.looping }
    default:
      return state
  }
}

/** "0:12 of 0:34". */
export function timeLabel(state: Pick<PlayerState, 'time' | 'duration'>): string {
  return `${formatTime(Math.min(state.time, state.duration || state.time))} of ${formatTime(state.duration)}`
}
