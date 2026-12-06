// Samples a poster image's dominant colour so Tela's room subtly tints to match the active clip.
// Falls back cleanly to a quiet slate-sea tone if a poster is missing or cannot be read.

export const DEFAULT_SAMPLE = 'rgb(52 71 80)'

const cache = new Map<string, string>()

/**
 * Picks a rich, non-grey representative RGB from an RGBA pixel buffer (e.g. a 16x16 canvas).
 * Ignores near-black shadows, blown-out highlights, and neutral greys so the room hue reflects
 * the scene's actual wall/wardrobe/lighting colour.
 */
export function pickDominantRgb(data: Uint8ClampedArray): string {
  let rSum = 0
  let gSum = 0
  let bSum = 0
  let weightSum = 0

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]
    if (a < 128) continue
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const lum = (max + min) / 510
    if (lum < 0.08 || lum > 0.92) continue
    const chroma = (max - min) / 255
    // Prefer richer colours without letting one tiny neon pixel overwhelm the whole frame.
    const weight = 0.15 + chroma * chroma * 3
    rSum += r * weight
    gSum += g * weight
    bSum += b * weight
    weightSum += weight
  }

  if (weightSum === 0) return DEFAULT_SAMPLE
  const r = Math.round(rSum / weightSum)
  const g = Math.round(gSum / weightSum)
  const b = Math.round(bSum / weightSum)
  return `rgb(${r} ${g} ${b})`
}

export async function samplePosterColor(url: string | null | undefined): Promise<string> {
  if (!url || typeof document === 'undefined') return DEFAULT_SAMPLE
  const hit = cache.get(url)
  if (hit) return hit

  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('load failed'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = 16
    canvas.height = 16
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return DEFAULT_SAMPLE
    ctx.drawImage(img, 0, 0, 16, 16)
    const rgb = pickDominantRgb(ctx.getImageData(0, 0, 16, 16).data)
    cache.set(url, rgb)
    return rgb
  } catch {
    return DEFAULT_SAMPLE
  }
}

/** Applies the sampled poster colour to the document root so the whole room tints smoothly. */
export function applyRoomSample(rgb: string) {
  if (typeof document === 'undefined') return
  document.documentElement.style.setProperty('--sample', rgb || DEFAULT_SAMPLE)
}
