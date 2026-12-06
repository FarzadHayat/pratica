import { describe, expect, it } from 'vitest'
import { DEFAULT_SAMPLE, pickDominantRgb } from './roomColor'

function pixels(entries: [number, number, number, number][]): Uint8ClampedArray {
  return new Uint8ClampedArray(entries.flat())
}

describe('pickDominantRgb', () => {
  it('picks a warm red room colour over dark shadows', () => {
    const data = pixels([
      [12, 10, 10, 255],
      [14, 12, 12, 255],
      [150, 48, 36, 255],
      [140, 52, 42, 255],
    ])
    expect(pickDominantRgb(data)).toBe('rgb(146 50 39)')
  })

  it('falls back to default sample when image is blank or transparent', () => {
    const data = pixels([
      [0, 0, 0, 0],
      [255, 255, 255, 255],
      [5, 5, 5, 255],
    ])
    expect(pickDominantRgb(data)).toBe(DEFAULT_SAMPLE)
  })
})
