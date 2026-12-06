// Shared test setup: temp folders and tiny generated videos.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import type { Config } from '../app.ts'

const made: string[] = []

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'practica-test-'))
  made.push(dir)
  return dir
}

export function cleanTemp() {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
}

/** About 2 seconds, vertical 360x640, with sound. `pattern` makes files that differ from each other. */
export function makeVideo(file: string, pattern: 'testsrc' | 'testsrc2' | 'smptebars' = 'testsrc') {
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `${pattern}=size=360x640:rate=30:duration=2`,
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    file,
  ])
}

export function testApp(config: Partial<Config> = {}) {
  const practica = createApp({ dataDir: tempDir(), ...config })
  const call = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
    practica.app.request(`http://localhost${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    })
  /** Starts a sync and waits for it, and for the practice copies, to finish. */
  const syncAll = async (sourceId?: string) => {
    const res = await call('/api/sync', 'POST', { sourceId })
    await practica.sync.finished()
    await practica.ingest.idle()
    return res
  }
  return { ...practica, call, syncAll }
}
