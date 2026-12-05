// Sends a file from disk with HTTP range support.
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
}

export const contentType = (file: string) => TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'

/** Extensions a browser can play without a practice copy. */
export const PLAYABLE = new Set(['.mp4', '.m4v', '.mov', '.webm'])

type Range = { start: number; end: number } | 'ignore' | 'unsatisfiable'

/** Parses a single "bytes=" range. Anything we do not understand is ignored, as the spec allows. */
export function parseRange(header: string | null | undefined, size: number): Range {
  if (!header) return 'ignore'
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return 'ignore'
  if (m[1] === '') {
    const suffix = Number(m[2])
    if (suffix === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(m[1])
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  if (start >= size || start > end) return 'unsatisfiable'
  return { start, end }
}

export async function sendFile(req: Request, file: string, extra: Record<string, string> = {}): Promise<Response> {
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return new Response('Not found', { status: 404 })

  const size = info.size
  const etag = `"${Math.round(info.mtimeMs).toString(36)}-${size.toString(36)}"`
  const headers = new Headers({
    'content-type': contentType(file),
    'accept-ranges': 'bytes',
    etag,
    'last-modified': info.mtime.toUTCString(),
    ...extra,
  })

  if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers })

  const ifRange = req.headers.get('if-range')
  const range = ifRange && ifRange !== etag ? 'ignore' : parseRange(req.headers.get('range'), size)
  if (range === 'unsatisfiable') {
    headers.set('content-range', `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }

  const { start, end } = range === 'ignore' ? { start: 0, end: size - 1 } : range
  const length = end - start + 1
  headers.set('content-length', String(length))
  if (range !== 'ignore') headers.set('content-range', `bytes ${start}-${end}/${size}`)
  const status = range === 'ignore' ? 200 : 206

  if (req.method === 'HEAD' || length === 0) return new Response(null, { status, headers })
  const body = Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream<Uint8Array>
  return new Response(body, { status, headers })
}
