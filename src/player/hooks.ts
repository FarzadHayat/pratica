import { useEffect, useRef } from 'react'
import { useStore } from 'zustand'
import type { Clip, PlayerState, RemoteCommand } from '../../shared/types'
import { api } from '../lib/api'
import type { CamMode, Engine, EngineState } from './engine'
import { SPEED_STEP } from './loop'

export function useEngine<T>(engine: Engine, selector: (state: EngineState) => T): T {
  return useStore(engine.store, selector)
}

export interface PlayerActions {
  cycleCamera: () => void
  toggleFullscreen: () => void
  togglePanel: () => void
  saveSection: () => void
  showShortcuts: () => void
  stepClip: (delta: 1 | -1) => void
}

const TEXT_INPUTS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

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
      if (TEXT_INPUTS.has(target.tagName) && (target as HTMLInputElement).type !== 'range') return
      if (document.querySelector('dialog[open]')) return
      const onControl = target.tagName === 'BUTTON' || target.tagName === 'A' || target.tagName === 'INPUT'
      const activates = event.code === 'Space' || event.code === 'Enter'
      if (activates && onControl && !pointerFocused) return
      // Sliders and loop handles use the arrow keys themselves.
      if (event.code.startsWith('Arrow') && (target.tagName === 'INPUT' || target.dataset.arrows)) return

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

  useEffect(() => {
    if (!engine) return
    const events = new EventSource('/api/remote/events')
    events.addEventListener('command', (event) => {
      let command: RemoteCommand
      try {
        command = JSON.parse((event as MessageEvent<string>).data) as RemoteCommand
      } catch {
        return
      }
      switch (command.type) {
        case 'toggle':
          return engine.toggle()
        case 'seek':
          return engine.seekBy(command.delta)
        case 'restart':
          return engine.restart()
        case 'speed':
          return engine.nudgeSpeed(command.delta)
        case 'speed-set':
          return engine.setSpeed(command.value)
        case 'mirror':
          return engine.toggleMirror()
        case 'loop':
          return engine.toggleLoop()
        case 'section':
          return engine.stepSection(command.delta)
        case 'clip':
          return actionsRef.current.stepClip(command.delta)
      }
    })

    const report = () => {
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
    const unsubscribe = engine.store.subscribe(() => {
      window.clearTimeout(queued)
      queued = window.setTimeout(report, 80)
    })
    const clock = window.setInterval(() => {
      if (engine.state.playing) report()
    }, 1000)
    report()

    return () => {
      events.close()
      unsubscribe()
      window.clearTimeout(queued)
      window.clearInterval(clock)
      void api
        .sendState({
          clipId: null,
          title: '',
          playing: false,
          time: 0,
          duration: 0,
          speed: 1,
          mirror: false,
          looping: false,
          sectionName: null,
        })
        .catch(() => {})
    }
  }, [engine, clip.id, clip.title])
}

export const CAM_MODES: CamMode[] = ['off', 'side', 'float']
export const CAM_LABELS: Record<CamMode, string> = {
  off: 'Camera off',
  side: 'Camera beside video',
  float: 'Camera floating',
}
