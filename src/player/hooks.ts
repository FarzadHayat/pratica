import { useEffect, useRef } from 'react'
import { useStore } from 'zustand'
import type { Clip, PlayerState, RemoteCommand } from '../../shared/types'
import { api } from '../lib/api'
import { useRemoteEvents } from '../lib/remoteEvents'
import { useLibrary } from '../lib/store'
import type { CamMode, Engine, EngineState } from './engine'
import { SPEED_STEP } from './loop'

export function useEngine<T>(engine: Engine, selector: (state: EngineState) => T): T {
  return useStore(engine.store, selector)
}

export interface PlayerActions {
  cycleCamera: () => void
  toggleFullscreen: () => void
  toggleClean: () => void
  exitClean: () => void
  togglePanel: () => void
  saveSection: () => void
  showShortcuts: () => void
  stepClip: (delta: 1 | -1) => void
}

/** Inputs nobody types into, so letter and bracket shortcuts stay live on them. */
const NON_TEXT_INPUT_TYPES = new Set(['range', 'radio', 'checkbox'])

/**
 * Keyboard control. Matched on physical keys so layouts do not matter.
 * Page-turner pedals and camera shutter remotes are keyboards too: they send
 * arrows, PageUp/PageDown or Enter, which is why those have jobs here.
 */
export function useKeyboard(engine: Engine | null, actions: PlayerActions) {
  const actionsRef = useRef(actions)
  actionsRef.current = actions

  useEffect(() => {
    if (!engine) return
    // A mouse click leaves focus on the clicked button; Space should still mean play.
    let pointerFocused = false
    const onPointer = () => {
      pointerFocused = true
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab') pointerFocused = false
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target as HTMLElement
      if (target.isContentEditable) return
      if (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return
      if (target.tagName === 'INPUT' && !NON_TEXT_INPUT_TYPES.has((target as HTMLInputElement).type)) return
      if (document.querySelector('dialog[open]')) return
      const onControl = target.tagName === 'BUTTON' || target.tagName === 'A' || target.tagName === 'INPUT'
      const activates = event.code === 'Space' || event.code === 'Enter'
      if (activates && onControl && !pointerFocused) return
      // The speed slider, radio groups and loop handles use the arrow keys themselves.
      // The timeline slider does not: there the arrows seek, like everywhere else.
      const ownArrows = (target.tagName === 'INPUT' && !target.classList.contains('tl-seek')) || target.dataset.arrows
      if (event.code.startsWith('Arrow') && ownArrows) return

      const a = actionsRef.current
      const handled = (() => {
        // Held keys repeat; only seeking and speed should.
        const once = !event.repeat
        switch (event.code) {
          case 'Space':
          case 'KeyK':
          case 'Enter':
          case 'PageDown':
            return once && (engine.toggle(), true)
          case 'ArrowLeft':
            return engine.seekBy(event.shiftKey ? -0.5 : -2), true
          case 'ArrowRight':
            return engine.seekBy(event.shiftKey ? 0.5 : 2), true
          case 'Comma':
            return engine.stepFrame(-1), true
          case 'Period':
            return engine.stepFrame(1), true
          case 'ArrowUp':
          case 'Equal':
            return engine.nudgeSpeed(SPEED_STEP), true
          case 'ArrowDown':
          case 'Minus':
            return engine.nudgeSpeed(-SPEED_STEP), true
          case 'Digit1':
            return once && (engine.setSpeed(1), true)
          case 'Digit5':
            return once && (engine.setSpeed(0.5), true)
          case 'Digit7':
            return once && (engine.setSpeed(0.75), true)
          case 'BracketLeft':
          case 'KeyI':
            return once && (engine.setStart(), true)
          case 'BracketRight':
          case 'KeyO':
            return once && (engine.setEnd(), true)
          case 'Backslash':
            return once && (engine.clearRange(), true)
          case 'KeyL':
            return once && (engine.toggleLoop(), true)
          case 'KeyR':
          case 'PageUp':
            return once && (engine.restart(), true)
          case 'KeyM':
            return once && (engine.toggleMirror(), true)
          case 'KeyN':
            return once && (engine.stepSection(1), true)
          case 'KeyP':
            return once && (engine.stepSection(-1), true)
          case 'KeyS':
            return once && (a.saveSection(), true)
          case 'KeyC':
            return once && (a.cycleCamera(), true)
          case 'KeyF':
            return once && (a.toggleFullscreen(), true)
          case 'KeyH':
            return once && (a.toggleClean(), true)
          case 'Escape':
            return once && (a.exitClean(), true)
          case 'KeyZ':
            return once && (engine.resetView(), true)
          case 'KeyT':
            return once && (a.togglePanel(), true)
          case 'Slash':
            return once && (a.showShortcuts(), true)
          default:
            return false
        }
      })()
      if (handled !== false) event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointer, true)
    }
  }, [engine])
}

/** Keeps the screen on while practising. Browsers drop the lock when the tab hides. */
export function useWakeLock() {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let cancelled = false
    const acquire = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        lock = await navigator.wakeLock.request('screen')
        if (cancelled) void lock.release()
      } catch {
        // Battery saver or an insecure page: nothing to do.
      }
    }
    void acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', acquire)
      void lock?.release()
    }
  }, [])
}

/** Lets headphone buttons, media keys and bluetooth remotes drive practice. */
export function useMediaSession(engine: Engine | null, clip: Clip) {
  useEffect(() => {
    if (!engine || !('mediaSession' in navigator)) return
    const session = navigator.mediaSession
    session.metadata = new MediaMetadata({
      title: clip.title,
      artist: clip.author,
      artwork: [{ src: clip.posterUrl }],
    })
    const handlers: [MediaSessionAction, () => void][] = [
      ['play', () => engine.play()],
      ['pause', () => engine.pause()],
      ['seekbackward', () => engine.seekBy(-2)],
      ['seekforward', () => engine.seekBy(2)],
      // Previous goes back to the top of the loop, which is what a dancer wants mid-drill.
      ['previoustrack', () => engine.restart()],
      ['nexttrack', () => engine.stepSection(1)],
    ]
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler)
      } catch {
        // Not every browser knows every action.
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          session.setActionHandler(action, null)
        } catch {
          // Same as above.
        }
      }
      session.metadata = null
    }
  }, [engine, clip.title, clip.author, clip.posterUrl])
}

const IDLE_STATE: PlayerState = {
  clipId: null,
  title: '',
  playing: false,
  time: 0,
  duration: 0,
  speed: 1,
  mirror: false,
  looping: false,
  sectionName: null,
}

/** Phone remote: obeys commands from the server and reports what is on screen. */
export function useRemote(
  engine: Engine | null,
  clip: Clip,
  sectionName: string | null,
  actions: PlayerActions,
) {
  const actionsRef = useRef(actions)
  actionsRef.current = actions
  const sectionRef = useRef(sectionName)
  sectionRef.current = sectionName
  // With no connection or in standalone mode the remote stays quiet.
  const online = useLibrary((s) => s.online && s.mode === 'server')
  const reportRef = useRef<() => void>(() => {})

  const onCommand = (data: string) => {
    if (!engine) return
    let command: RemoteCommand
    try {
      command = JSON.parse(data) as RemoteCommand
    } catch {
      return
    }
    switch (command.type) {
      case 'toggle':
        engine.toggle()
        break
      case 'seek':
        engine.seekBy(command.delta)
        break
      case 'restart':
        engine.restart()
        break
      case 'speed':
        engine.nudgeSpeed(command.delta)
        break
      case 'speed-set':
        engine.setSpeed(command.value)
        break
      case 'mirror':
        engine.toggleMirror()
        break
      case 'loop':
        engine.toggleLoop()
        break
      case 'section':
        engine.stepSection(command.delta)
        break
      case 'clip':
        actionsRef.current.stepClip(command.delta)
        break
    }
    // A command that changed nothing (play blocked by the browser) still gets an answer,
    // so the phone does not keep showing what it hoped for.
    reportRef.current()
  }

  const stream = useRemoteEvents(!!engine && online, { command: onCommand }, () => reportRef.current())

  useEffect(() => {
    if (!engine || !online) return
    const report = () => {
      // After the server said goodbye, reports wait until the page is used again.
      if (!stream.awake()) return
      const s = engine.state
      const state: PlayerState = {
        clipId: clip.id,
        title: clip.title,
        playing: s.playing || s.countdown !== null,
        time: engine.time,
        duration: s.duration,
        speed: s.speed,
        mirror: s.mirror,
        looping: s.loopOn,
        sectionName: sectionRef.current,
      }
      void api.sendState(state).catch(() => {})
    }
    // Report at once when something changes, and once a second for the clock.
    let queued = 0
    const reportSoon = () => {
      window.clearTimeout(queued)
      queued = window.setTimeout(report, 80)
    }
    reportRef.current = reportSoon
    const unsubscribe = engine.store.subscribe(reportSoon)

    // Closing or reloading the tab does not unmount anything, so say goodbye here too.
    const reportIdle = () => {
      if (stream.awake()) void api.sendState(IDLE_STATE).catch(() => {})
    }
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) report()
    }
    window.addEventListener('pagehide', reportIdle)
    window.addEventListener('pageshow', onPageShow)
    const clock = window.setInterval(() => {
      if (engine.state.playing) report()
    }, 1000)
    report()

    return () => {
      reportRef.current = () => {}
      unsubscribe()
      window.clearTimeout(queued)
      window.clearInterval(clock)
      window.removeEventListener('pagehide', reportIdle)
      window.removeEventListener('pageshow', onPageShow)
      reportIdle()
    }
  }, [engine, clip.id, clip.title, online, stream])
}

export const CAM_MODES: CamMode[] = ['off', 'side', 'float']
export const CAM_LABELS: Record<CamMode, string> = {
  off: 'Camera off',
  side: 'Camera beside video',
  float: 'Camera floating',
}
