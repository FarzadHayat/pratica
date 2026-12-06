// Turns a video file into a clip: measures it, makes a poster, and queues a fast-seeking practice copy.
import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { extname } from 'node:path'
import { promisify } from 'node:util'
import type { NewClipRow, Store } from './db.ts'

const exec = promisify(execFile)

/** Longer clips are played from the original file. */
export const MAX_COPY_SECONDS = 6 * 60

export interface Probe {
  duration: number
  width: number
  height: number
  fps: number
}

function ratio(text: unknown): number {
  const [a, b] = String(text ?? '').split('/').map(Number)
  const value = b ? a / b : a
  return Number.isFinite(value) ? value : 0
}

export async function probe(file: string): Promise<Probe> {
  const { stdout } = await exec(
    'ffprobe',
    [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries',
      'stream=width,height,avg_frame_rate,duration:stream_tags=rotate:stream_side_data=rotation:format=duration',
      '-of', 'json',
      file,
    ],
    { timeout: 30_000 },
  )
  const info = JSON.parse(stdout) as {
    streams?: {
      width?: number
      height?: number
      avg_frame_rate?: string
      duration?: string
      tags?: { rotate?: string }
      side_data_list?: { rotation?: number }[]
    }[]
    format?: { duration?: string }
  }
  const stream = info.streams?.[0]
  if (!stream?.width || !stream.height) throw new Error('No video in this file')
  const rotation = Number(stream.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? stream.tags?.rotate ?? 0)
  const sideways = Math.abs(Math.round(rotation / 90)) % 2 === 1
  const duration = Number(info.format?.duration ?? stream.duration ?? 0)
  return {
    duration: Number.isFinite(duration) ? duration : 0,
    width: sideways ? stream.height : stream.width,
    height: sideways ? stream.width : stream.height,
    fps: Math.round(ratio(stream.avg_frame_rate) * 1000) / 1000,
  }
}

async function makePoster(file: string, out: string, duration: number) {
  const at = Math.max(0, Math.min(1, duration / 2))
  await exec(
    'ffmpeg',
    ['-nostdin', '-v', 'error', '-y', '-ss', at.toFixed(3), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', out],
    { timeout: 60_000 },
  )
}

/** Frame rate of the practice copy: the source rate rounded, never above 60. */
export const copyRate = (fps: number) => (fps > 0 ? Math.max(1, Math.min(60, Math.round(fps))) : 30)

export function transcodeArgs(input: string, output: string, fps: number): string[] {
  return [
    '-nostdin', '-v', 'error', '-y',
    '-i', input,
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-g', '10', '-keyint_min', '10', '-sc_threshold', '0', '-bf', '0',
    '-fps_mode', 'cfr', '-r', String(copyRate(fps)),
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k',
    '-movflags', '+faststart',
    '-f', 'mp4', output,
  ]
}

export type Ingest = ReturnType<typeof createIngest>

export function createIngest(store: Store) {
  const queue: string[] = []
  let running: ChildProcess | null = null
  let busy = false
  let stopped = false
  let waiters: (() => void)[] = []

  /** mkv cannot play in a browser at all, so it always gets a copy. */
  const wantsCopy = (row: { path: string; duration: number }) =>
    row.duration <= MAX_COPY_SECONDS || extname(row.path).toLowerCase() === '.mkv'

  function transcode(id: string): Promise<void> {
    const row = store.getClipRow(id)
    const input = row && store.originalPath(row)
    if (!row || row.optimized || !input || !existsSync(input)) return Promise.resolve()
    const temp = `${store.optimizedPath(id)}.tmp`
    return new Promise((resolve) => {
      const child = spawn('ffmpeg', transcodeArgs(input, temp, row.fps), { stdio: ['ignore', 'ignore', 'pipe'] })
      running = child
      let errors = ''
      child.stderr.on('data', (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-2000)))
      child.on('error', (err) => (errors = err.message))
      child.on('close', (code) => {
        running = null
        if (code === 0 && store.getClipRow(id)) {
          renameSync(temp, store.optimizedPath(id))
          store.run('UPDATE clips SET optimized = 1 WHERE id = ?', id)
        } else {
          rmSync(temp, { force: true })
          if (code !== 0 && !stopped) console.error(`Practice copy failed for ${id}: ${errors.trim().split('\n').pop() ?? ''}`)
        }
        resolve()
      })
    })
  }

  /** One ffmpeg at a time. */
  async function work() {
    if (busy) return
    busy = true
    while (queue.length > 0 && !stopped) {
      try {
        await transcode(queue.shift()!)
      } catch (err) {
        console.error(err)
      }
    }
    busy = false
    for (const done of waiters) done()
    waiters = []
  }

  function enqueue(id: string) {
    if (stopped || queue.includes(id)) return
    queue.push(id)
    void work()
  }

  return {
    enqueue,

    /** Adds a clip for a file that is new to the library. Returns false when the file is not a usable video. */
    async add(clip: Omit<NewClipRow, keyof Probe>): Promise<boolean> {
      const file = store.originalPath(clip)
      let info: Probe
      try {
        info = await probe(file)
      } catch {
        console.error(`Skipped a file that is not a readable video: ${clip.id}`)
        return false
      }
      await makePoster(file, store.posterPath(clip.id), info.duration).catch(() =>
        console.error(`No poster could be made for ${clip.id}`),
      )
      store.insertClip({ ...clip, ...info })
      if (wantsCopy({ path: clip.path, duration: info.duration })) enqueue(clip.id)
      return true
    },

    /** After a restart: forget copies that vanished, queue the ones still to make. */
    recover() {
      for (const row of store.all<{ id: string; path: string; duration: number; optimized: number }>(
        'SELECT id, path, duration, optimized FROM clips ORDER BY added_at DESC',
      )) {
        if (row.optimized && existsSync(store.optimizedPath(row.id))) continue
        if (row.optimized) store.run('UPDATE clips SET optimized = 0 WHERE id = ?', row.id)
        if (wantsCopy(row)) enqueue(row.id)
      }
    },

    /** True while a practice copy is being made or waiting to be. */
    working: () => busy || queue.length > 0,

    /** Resolves when the queue is empty. */
    idle: () => (busy ? new Promise<void>((resolve) => waiters.push(resolve)) : Promise.resolve()),

    stop() {
      stopped = true
      queue.length = 0
      running?.kill('SIGKILL')
    },
  }
}
