// Reads duration, dimensions, and a small JPEG poster frame from a local video Blob in the browser.

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv)$/i
const MAX_POSTER_WIDTH = 360
const PROBE_TIMEOUT_MS = 10_000

export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || VIDEO_EXT.test(file.name)
}

export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return base || name || 'Untitled clip'
}

export interface VideoProbe {
  duration: number
  width: number
  height: number
  posterDataUrl: string
}

/** Captures a 360px JPEG frame and basic dimensions/duration from a video Blob. */
export async function probeVideoBlob(blob: Blob, fallbackPoster = ''): Promise<VideoProbe> {
  if (typeof document === 'undefined') {
    return { duration: 0, width: 0, height: 0, posterDataUrl: fallbackPoster }
  }
  const url = URL.createObjectURL(blob)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = url

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Probe timed out')), PROBE_TIMEOUT_MS)
      const done = (fn: () => void) => {
        window.clearTimeout(timer)
        video.onloadedmetadata = null
        video.onerror = null
        fn()
      }
      video.onloadedmetadata = () => done(resolve)
      video.onerror = () => done(() => reject(new Error('Could not read video')))
    })

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0
    const width = video.videoWidth || 0
    const height = video.videoHeight || 0
    let posterDataUrl = fallbackPoster

    if (!posterDataUrl && width > 0 && height > 0) {
      const target = duration > 0 ? Math.min(0.5, duration / 4) : 0
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 2500)
        const finish = () => {
          window.clearTimeout(timer)
          video.onseeked = null
          video.onloadeddata = null
          resolve()
        }
        if (target > 0.05) {
          video.onseeked = finish
          try {
            video.currentTime = target
          } catch {
            finish()
          }
        } else if (video.readyState >= 2) {
          finish()
        } else {
          video.onloadeddata = finish
        }
      })

      try {
        const scale = Math.min(1, MAX_POSTER_WIDTH / width)
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(width * scale))
        canvas.height = Math.max(1, Math.round(height * scale))
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
          posterDataUrl = canvas.toDataURL('image/jpeg', 0.78)
        }
      } catch {
        // Drawing failed; leave poster empty.
      }
    }

    return { duration, width, height, posterDataUrl }
  } catch {
    return { duration: 0, width: 0, height: 0, posterDataUrl: fallbackPoster }
  } finally {
    video.pause()
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}
