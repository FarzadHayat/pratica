import { useCallback, useEffect, useState } from 'react'
import type { PlayerState, RemoteCommand } from '../../shared/types'
import { api } from '../lib/api'
import { formatSpeed } from '../lib/format'
import { libraryHref } from '../lib/route'
import { EMPTY_STATE, applyCommand, parseState, timeLabel } from './helpers'
import {
  BackIcon,
  ChevronLeftIcon,
  ForwardIcon,
  LoopIcon,
  MinusIcon,
  MirrorIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  PrevIcon,
  RestartIcon,
} from './icons'
import './remote.css'

const RETRY_MS = 3000

/** Follows the big screen. EventSource reconnects by itself; a hard close is retried by hand. */
function usePlayerState() {
  const [state, setState] = useState<PlayerState>(EMPTY_STATE)
  const [dropped, setDropped] = useState(false)

  useEffect(() => {
    let events: EventSource | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    let gone = false

    const connect = () => {
      events = new EventSource('/api/remote/events')
      events.addEventListener('open', () => setDropped(false))
      events.addEventListener('state', (event) => {
        const next = parseState((event as MessageEvent<string>).data)
        if (next) setState(next)
      })
      events.addEventListener('error', () => {
        setDropped(true)
        if (events?.readyState === EventSource.CLOSED && !gone) {
          events.close()
          retry = setTimeout(connect, RETRY_MS)
        }
      })
    }
    connect()

    return () => {
      gone = true
      clearTimeout(retry)
      events?.close()
    }
  }, [])

  return { state, setState, dropped, setDropped }
}

/** Keeps the phone screen on while the remote is showing. Quietly does nothing where it cannot. */
function useWakeLock() {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let gone = false

    const acquire = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (gone) void next.release().catch(() => {})
        else lock = next
      } catch {
        // Battery saver or an insecure page. The remote still works.
      }
    }

    void acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', acquire)
      void lock?.release().catch(() => {})
    }
  }, [])
}

export function Remote() {
  const { state, setState, dropped, setDropped } = usePlayerState()
  useWakeLock()

  const send = useCallback(
    (command: RemoteCommand) => {
      try {
        navigator.vibrate?.(10)
      } catch {
        // No buzz on this phone.
      }
      setState((current) => applyCommand(current, command))
      api.sendCommand(command).catch(() => setDropped(true))
    },
    [setState, setDropped],
  )

  const idle = state.clipId === null
  const progress = state.duration > 0 ? Math.min(state.time, state.duration) : 0

  return (
    <div className="rem">
      <header className="rem-top">
        <a className="btn btn-ghost rem-back" href={libraryHref}>
          <ChevronLeftIcon />
          Library
        </a>
        <p className="rem-link" role="status" aria-live="polite">
          {dropped ? 'Reconnecting' : ''}
        </p>
      </header>

      <main className="rem-main">
        <section className="rem-now" data-idle={idle || undefined}>
          {idle ? (
            <h1>Open a clip on the big screen</h1>
          ) : (
            <>
              <h1>{state.title}</h1>
              <p className="rem-facts">
                {state.sectionName && <span className="rem-section">{state.sectionName}</span>}
                <span>{timeLabel(state)}</span>
              </p>
              <progress className="rem-progress" max={state.duration || 1} value={progress} aria-hidden="true" />
            </>
          )}
        </section>

        <div className="rem-pad" role="group" aria-label="Player controls">
          <div className="rem-row rem-row-nav">
            <button type="button" className="btn rem-key" disabled={idle} onClick={() => send({ type: 'clip', delta: -1 })}>
              <PrevIcon />
              <span>Previous clip</span>
            </button>
            <button
              type="button"
              className="btn rem-key"
              disabled={idle}
              onClick={() => send({ type: 'section', delta: -1 })}
            >
              <PrevIcon />
              <span>Previous section</span>
            </button>
            <button type="button" className="btn rem-key" disabled={idle} onClick={() => send({ type: 'section', delta: 1 })}>
              <NextIcon />
              <span>Next section</span>
            </button>
            <button type="button" className="btn rem-key" disabled={idle} onClick={() => send({ type: 'clip', delta: 1 })}>
              <NextIcon />
              <span>Next clip</span>
            </button>
          </div>

          <div className="rem-row rem-row-toggles">
            <button
              type="button"
              className="btn rem-key rem-loop"
              aria-pressed={state.looping}
              disabled={idle}
              onClick={() => send({ type: 'loop' })}
            >
              <LoopIcon />
              <span>Loop</span>
            </button>
            <button
              type="button"
              className="btn rem-key"
              aria-pressed={state.mirror}
              disabled={idle}
              onClick={() => send({ type: 'mirror' })}
            >
              <MirrorIcon />
              <span>Mirror</span>
            </button>
          </div>

          <div className="rem-row rem-row-speed">
            <button
              type="button"
              className="btn rem-key"
              aria-label="Slower"
              disabled={idle || state.speed <= 0.25}
              onClick={() => send({ type: 'speed', delta: -0.05 })}
            >
              <MinusIcon />
            </button>
            <div className="rem-speed">
              <p className="rem-speed-value">
                <span className="visually-hidden">Speed </span>
                {formatSpeed(state.speed)}
              </p>
              <button
                type="button"
                className="btn rem-reset"
                aria-label="Set speed to 100%"
                disabled={idle || state.speed === 1}
                onClick={() => send({ type: 'speed-set', value: 1 })}
              >
                100%
              </button>
            </div>
            <button
              type="button"
              className="btn rem-key"
              aria-label="Faster"
              disabled={idle || state.speed >= 1.5}
              onClick={() => send({ type: 'speed', delta: 0.05 })}
            >
              <PlusIcon />
            </button>
          </div>

          <div className="rem-row rem-row-seek">
            <button type="button" className="btn rem-key" disabled={idle} onClick={() => send({ type: 'seek', delta: -2 })}>
              <BackIcon />
              <span>Back 2{'\u00a0'}s</span>
            </button>
            <button type="button" className="btn rem-key rem-restart" disabled={idle} onClick={() => send({ type: 'restart' })}>
              <RestartIcon />
              <span>Restart loop</span>
            </button>
            <button type="button" className="btn rem-key" disabled={idle} onClick={() => send({ type: 'seek', delta: 2 })}>
              <ForwardIcon />
              <span>Forward 2{'\u00a0'}s</span>
            </button>
          </div>

          <button type="button" className="btn btn-tape rem-play" disabled={idle} onClick={() => send({ type: 'toggle' })}>
            {state.playing ? <PauseIcon /> : <PlayIcon />}
            <span>{state.playing ? 'Pause' : 'Play'}</span>
          </button>
        </div>
      </main>
    </div>
  )
}
