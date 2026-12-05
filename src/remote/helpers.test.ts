import { describe, expect, it } from 'vitest'
import type { PlayerState } from '../../shared/types'
import { EMPTY_STATE, applyCommand, parseState, timeLabel } from './helpers.ts'

const playing: PlayerState = {
  clipId: 'c1',
  title: 'Lateral with head movement',
  playing: true,
  time: 12.4,
  duration: 34,
  speed: 0.75,
  mirror: false,
  looping: true,
  sectionName: 'Entry',
}

describe('parseState', () => {
  it('reads a full state', () => {
    expect(parseState(JSON.stringify(playing))).toEqual(playing)
  })

  it('returns null for text that is not a state', () => {
    expect(parseState('not json')).toBeNull()
    expect(parseState('null')).toBeNull()
    expect(parseState('[1]')).toBeNull()
  })

  it('fills gaps with safe values', () => {
    expect(parseState('{"clipId":7,"speed":"fast","time":-3,"sectionName":""}')).toEqual(EMPTY_STATE)
  })
})

describe('applyCommand', () => {
  it('leaves the state alone when nothing is open', () => {
    expect(applyCommand(EMPTY_STATE, { type: 'toggle' })).toBe(EMPTY_STATE)
  })

  it('flips play, loop and mirror', () => {
    expect(applyCommand(playing, { type: 'toggle' }).playing).toBe(false)
    expect(applyCommand(playing, { type: 'loop' }).looping).toBe(false)
    expect(applyCommand(playing, { type: 'mirror' }).mirror).toBe(true)
  })

  it('steps speed without rounding drift and keeps it in range', () => {
    expect(applyCommand(playing, { type: 'speed', delta: 0.05 }).speed).toBe(0.8)
    expect(applyCommand({ ...playing, speed: 0.25 }, { type: 'speed', delta: -0.05 }).speed).toBe(0.25)
    expect(applyCommand({ ...playing, speed: 1.5 }, { type: 'speed', delta: 0.05 }).speed).toBe(1.5)
    expect(applyCommand(playing, { type: 'speed-set', value: 1 }).speed).toBe(1)
  })

  it('keeps a seek inside the clip', () => {
    expect(applyCommand(playing, { type: 'seek', delta: -2 }).time).toBeCloseTo(10.4)
    expect(applyCommand({ ...playing, time: 1 }, { type: 'seek', delta: -2 }).time).toBe(0)
    expect(applyCommand({ ...playing, time: 33.5 }, { type: 'seek', delta: 2 }).time).toBe(34)
  })

  it('does not guess at section, clip or restart', () => {
    expect(applyCommand(playing, { type: 'section', delta: 1 })).toBe(playing)
    expect(applyCommand(playing, { type: 'clip', delta: -1 })).toBe(playing)
    expect(applyCommand(playing, { type: 'restart' })).toBe(playing)
  })
})

describe('timeLabel', () => {
  it('shows minutes and seconds of the whole length', () => {
    expect(timeLabel(playing)).toBe('0:12 of 0:34')
    expect(timeLabel({ time: 83.9, duration: 125 })).toBe('1:23 of 2:05')
  })

  it('never shows a time past the end', () => {
    expect(timeLabel({ time: 40, duration: 34 })).toBe('0:34 of 0:34')
  })
})
