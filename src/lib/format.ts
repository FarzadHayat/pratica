/** 83.4 -> "1:23.4" (tenths shown only when asked). */
export function formatTime(seconds: number, tenths = false): string {
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  const rest = s - m * 60
  const whole = Math.floor(rest)
  const base = `${m}:${String(whole).padStart(2, '0')}`
  return tenths ? `${base}.${Math.floor((rest - whole) * 10)}` : base
}

/** 0.75 -> "75%". */
export function formatSpeed(speed: number): string {
  return `${Math.round(speed * 100)}%`
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** 84_000_000 -> "84 MB", 1_234_000_000 -> "1.2 GB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1e6) return `${Math.max(0, Math.ceil(bytes / 1e3))} KB`
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB`
  return `${(bytes / 1e9).toFixed(1)} GB`
}
