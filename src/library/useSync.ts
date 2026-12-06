import { useCallback, useEffect, useRef, useState } from 'react'
import type { SyncState } from '../../shared/types'
import { api } from '../lib/api'
import { useLibrary } from '../lib/store'
import { syncDoneLabel } from './helpers'

export type SyncView =
  | { kind: 'idle' }
  | { kind: 'running'; message: string; done: number; total: number }
  | { kind: 'finished'; message: string }
  | { kind: 'error'; message: string }

const POLL_MS = 1500
const FINISHED_MS = 4000

const isRunning = (state: SyncState) =>
  state.phase === 'listing' || state.phase === 'downloading' || state.phase === 'processing'

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Starts syncs and follows the one the server is running. */
export function useSync() {
  const [view, setView] = useState<SyncView>({ kind: 'idle' })
  const load = useLibrary((s) => s.load)
  // Each run of the follower gets its own token so a stale poll can never write over a newer one.
  const token = useRef<symbol | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const follow = useCallback(
    async (state: SyncState, mine: symbol) => {
      if (token.current !== mine) return
      if (isRunning(state)) {
        setView({ kind: 'running', message: state.message || 'Syncing', done: state.done, total: state.total })
        timer.current = setTimeout(async () => {
          try {
            await follow(await api.syncState(), mine)
          } catch (err) {
            if (token.current === mine) setView({ kind: 'error', message: errorText(err) })
          }
        }, POLL_MS)
        return
      }
      if (state.phase === 'error') {
        setView({ kind: 'error', message: state.error || state.message || 'Sync failed' })
        return
      }
      if (state.phase === 'done') {
        await load()
        if (token.current !== mine) return
        setView({ kind: 'finished', message: syncDoneLabel(state.added) })
        timer.current = setTimeout(() => {
          if (token.current === mine) setView({ kind: 'idle' })
        }, FINISHED_MS)
        return
      }
      setView({ kind: 'idle' })
    },
    [load],
  )

  const begin = useCallback(() => {
    clearTimeout(timer.current)
    const mine = Symbol('sync')
    token.current = mine
    return mine
  }, [])

  const mode = useLibrary((s) => s.mode)

  // Pick up a run that was already going when the page opened. This is the only check: the
  // server is polled only while a run is going, so an open page lets it stop when idle.
  useEffect(() => {
    const mine = begin()
    if (mode === 'server' && useLibrary.getState().online) {
      api
        .syncState()
        .then((state) => {
          if (isRunning(state)) void follow(state, mine)
        })
        .catch(() => {})
    }
    return () => {
      token.current = null
      clearTimeout(timer.current)
    }
  }, [begin, follow, mode])

  const start = useCallback(
    async (sourceId?: string) => {
      const mine = begin()
      setView({ kind: 'running', message: 'Starting sync', done: 0, total: 0 })
      try {
        await follow(await api.startSync(sourceId), mine)
      } catch (err) {
        // A run may already be going (the server answers 409). Follow that one instead.
        try {
          const state = await api.syncState()
          if (isRunning(state)) {
            await follow(state, mine)
            return
          }
        } catch {
          // Fall through to the first error.
        }
        if (token.current === mine) setView({ kind: 'error', message: errorText(err) })
      }
    },
    [begin, follow],
  )

  const dismiss = useCallback(() => {
    begin()
    setView({ kind: 'idle' })
  }, [begin])

  return { view, start, dismiss, running: view.kind === 'running' }
}
