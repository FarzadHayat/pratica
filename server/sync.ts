// Runs one sync at a time and keeps the state the web app polls.
import type { SyncState } from '../shared/types.ts'
import type { SourceRow, Store } from './db.ts'
import { scanFolder, SyncError } from './folder.ts'
import type { Ingest } from './ingest.ts'
import { syncInstagram } from './instagram.ts'

export type Sync = ReturnType<typeof createSync>

/** After Instagram pushes back, further Instagram syncs wait this long. Kept in memory only, so a restart clears it. */
const HOLD_MS = 15 * 60_000

const clock = (time: number) => new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function createSync(store: Store, ingest: Ingest, galleryDl: string) {
  let state: SyncState = {
    phase: 'idle',
    sourceId: null,
    message: 'Not synced yet',
    done: 0,
    total: 0,
    added: 0,
    error: null,
    finishedAt: null,
  }
  let current: Promise<void> | null = null
  let kill: (() => void) | null = null
  let stopped = false
  let heldUntil = 0

  const running = () => current !== null

  async function run(sources: SourceRow[]) {
    let added = 0
    let error: string | null = null
    // Folders first: they are quick and cannot be held up by Instagram.
    const ordered = [...sources].sort((a, b) => Number(a.kind === 'instagram') - Number(b.kind === 'instagram'))
    for (const source of ordered) {
      if (stopped) break
      const report = (phase: SyncState['phase'], message: string, done = 0, total = 0) => {
        state = { ...state, phase, sourceId: source.id, message, done, total }
      }
      if (source.kind === 'instagram' && Date.now() < heldUntil) {
        error ??= `Instagram sync is paused until ${clock(heldUntil)} to protect your account.`
        break
      }
      try {
        if (source.kind === 'folder') added += await scanFolder(store, ingest, source, report)
        else added += await syncInstagram({ store, ingest, galleryDl, report, onProcess: (k) => (kill = k) }, source)
      } catch (err) {
        if (err instanceof SyncError) {
          added += err.added
          if (err.throttled) heldUntil = Date.now() + HOLD_MS
        } else console.error(err)
        error ??= err instanceof SyncError ? err.message : `Sync of ${source.name} failed. Nothing was removed.`
        // After any Instagram problem, leave Instagram alone for the rest of this run.
        if (source.kind === 'instagram') break
      }
    }
    state = {
      phase: error ? 'error' : 'done',
      sourceId: null,
      message: error ? 'Sync stopped' : added === 0 ? 'Up to date' : `Added ${added} ${added === 1 ? 'clip' : 'clips'}`,
      done: 0,
      total: 0,
      added,
      error,
      finishedAt: new Date().toISOString(),
    }
  }

  return {
    state: () => state,
    running,

    /** Starts a run in the background. Returns false if one is already running. */
    start(sources: SourceRow[]): boolean {
      if (running() || stopped) return false
      state = { ...state, phase: 'listing', sourceId: sources[0]?.id ?? null, message: 'Starting', done: 0, total: 0, error: null }
      current = run(sources)
        .catch((err) => {
          console.error(err)
          state = { ...state, phase: 'error', message: 'Sync stopped', error: 'Sync failed. Nothing was removed.', finishedAt: new Date().toISOString() }
        })
        .finally(() => (current = null))
      return true
    },

    /** Resolves when no run is in progress. */
    finished: () => current ?? Promise.resolve(),

    async stop() {
      stopped = true
      kill?.()
      await current
    },
  }
}
