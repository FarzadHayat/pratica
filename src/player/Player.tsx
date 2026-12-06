import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Clip, ClipPrefs, Section } from '../../shared/types'
import { VIEW_KEY, neighbourClip, parseView, readSession, withKnownSource } from '../library/helpers'
import { clipHref, libraryHref } from '../lib/route'
import { savedVideoUrl, useSaved } from '../lib/offline'
import { useLibrary } from '../lib/store'
import { Dock } from './Dock'
import { type CamMode, Engine, type EngineState } from './engine'
import { CAM_LABELS, CAM_MODES, type PlayerActions, useKeyboard, useMediaSession, useRemote, useWakeLock } from './hooks'
import {
  BackIcon,
  CameraIcon,
  FullscreenIcon,
  KeyboardIcon,
  ListIcon,
  MirrorIcon,
  MutedIcon,
  SoundIcon,
  ZoomResetIcon,
} from './icons'
import { nextSectionName } from './loop'
import { SectionsPanel } from './SectionsPanel'
import { ShortcutsDialog } from './ShortcutsDialog'
import { Stage } from './Stage'
import './player.css'

export function Player({ clipId }: { clipId: string }) {
  const clip = useLibrary((s) => s.clips.find((c) => c.id === clipId))
  const mode = useLibrary((s) => s.mode)
  const loaded = useLibrary((s) => s.loaded)
  const online = useLibrary((s) => s.online)
  const ready = useSaved((s) => s.ready)
  const saved = useSaved((s) => clipId in s.sizes)
  const standalone = mode === 'standalone'
  const canStream = !standalone && online
  const src = useVideoSource(clip, ready && (saved || canStream), saved)

  if (!clip || (src === null && ready && !canStream && !saved)) {
    return (
      <main className="pl-missing">
        {loaded && <h1>{clip ? 'Not on this device' : 'That clip is not in the library'}</h1>}
        <a className="btn" href={libraryHref}>
          Back to library
        </a>
      </main>
    )
  }
  if (src === null) return <main className="pl-missing" aria-busy="true" />
  return <PlayerView clip={clip} src={src} />
}

/**
 * Where the video comes from, settled once per clip: the copy on this device as a blob URL,
 * or the server. Null until known, so the player never swaps sources mid-practice.
 */
function useVideoSource(clip: Clip | undefined, canDecide: boolean, saved: boolean): string | null {
  const [src, setSrc] = useState<string | null>(null)
  const clipId = clip?.id
  const serverUrl = clip?.videoUrl

  useEffect(() => {
    if (src !== null || !clipId || !serverUrl || !canDecide) return
    if (!saved) {
      setSrc(serverUrl)
      return
    }
    let gone = false
    void savedVideoUrl(clipId).then((url) => {
      if (gone) {
        if (url) URL.revokeObjectURL(url)
      } else setSrc(url ?? serverUrl)
    })
    return () => {
      gone = true
    }
  }, [src, clipId, serverUrl, canDecide, saved])

  useEffect(
    () => () => {
      if (src?.startsWith('blob:')) URL.revokeObjectURL(src)
    },
    [src],
  )
  return src
}

const newId = () =>
  typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

const CAM_KEY = 'pratica.camera'
const PANEL_KEY = 'pratica.panel'

const readStored = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Private windows may refuse; the choice just will not stick.
  }
}

function PlayerView({ clip, src }: { clip: Clip; src: string }) {
  const patchClip = useLibrary((s) => s.patchClip)
  const rootRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const shortcutsRef = useRef<HTMLDialogElement>(null)
  const panelToggleRef = useRef<HTMLButtonElement>(null)
  const [engine, setEngine] = useState<Engine | null>(null)
  const [camMode, setCamMode] = useState<CamMode>(() => {
    const saved = readStored(CAM_KEY) as CamMode | null
    return saved && CAM_MODES.includes(saved) ? saved : 'off'
  })
  const [panelOpen, setPanelOpen] = useState(
    () => readStored(PANEL_KEY) !== 'closed' && window.matchMedia('(min-width: 62rem)').matches,
  )
  const [focusSectionId, setFocusSectionId] = useState<string | null>(null)

  // The engine reads sections when stepping between them; a ref keeps it current.
  const clipRef = useRef(clip)
  clipRef.current = clip

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const current = clipRef.current
    const created = new Engine(video, {
      fps: current.fps,
      duration: current.duration,
      prefs: current.prefs,
      getSections: () => clipRef.current.sections,
    })
    setEngine(created)
    created.play()
    void patchClip(current.id, { lastPractisedAt: new Date().toISOString() })
    return () => {
      created.destroy()
      setEngine(null)
    }
  }, [clip.id, patchClip])

  // Remember speed, mirror and zoom per clip, and keep a saved section in step with its handles.
  useEffect(() => {
    if (!engine) return
    let timer = 0
    const save = (state: EngineState) => {
      // Straight from the store: two saves can land before the screen has drawn the first.
      const current = useLibrary.getState().clips.find((c) => c.id === clipRef.current.id) ?? clipRef.current
      const prefs: ClipPrefs = {
        speed: state.speed,
        mirror: state.mirror,
        zoom: state.zoom,
        panX: state.panX,
        panY: state.panY,
      }
      const prefsChanged = (Object.keys(prefs) as (keyof ClipPrefs)[]).some((key) => prefs[key] !== current.prefs[key])
      const section = current.sections.find((s) => s.id === state.activeSectionId)
      const moved = section && state.range && (section.start !== state.range.start || section.end !== state.range.end)
      if (!prefsChanged && !moved) return
      void patchClip(current.id, {
        ...(prefsChanged ? { prefs } : {}),
        ...(moved
          ? { sections: current.sections.map((s) => (s.id === section.id ? { ...s, ...state.range } : s)) }
          : {}),
      })
    }
    const unsubscribe = engine.store.subscribe((state, prev) => {
      // Repeat counts, countdowns and messages change all the time and have nothing to save.
      const same =
        state.speed === prev.speed &&
        state.mirror === prev.mirror &&
        state.zoom === prev.zoom &&
        state.panX === prev.panX &&
        state.panY === prev.panY &&
        state.range === prev.range &&
        state.activeSectionId === prev.activeSectionId
      if (same) return
      window.clearTimeout(timer)
      // Leaving a section: write its pending edge before the state points elsewhere.
      if (state.activeSectionId !== prev.activeSectionId) save(prev)
      timer = window.setTimeout(() => save(engine.state), 500)
    })
    return () => {
      window.clearTimeout(timer)
      save(engine.state)
      unsubscribe()
    }
  }, [engine, patchClip])

  const saveSection = useCallback(() => {
    if (!engine) return
    const { range, activeSectionId } = engine.state
    if (!range) {
      engine.flash('Mark a start and end first')
      return
    }
    if (activeSectionId) return
    const current = clipRef.current
    const section: Section = {
      id: newId(),
      name: nextSectionName(current.sections),
      start: range.start,
      end: range.end,
      status: 'new',
      note: '',
    }
    void patchClip(current.id, { sections: [...current.sections, section] })
    engine.setRange(range, section.id)
    setPanelOpen(true)
    setFocusSectionId(section.id)
  }, [engine, patchClip])

  const actions: PlayerActions = useMemo(
    () => ({
      cycleCamera: () =>
        setCamMode((mode) => {
          const next = CAM_MODES[(CAM_MODES.indexOf(mode) + 1) % CAM_MODES.length]
          store(CAM_KEY, next)
          return next
        }),
      toggleFullscreen: () => {
        if (document.fullscreenElement) void document.exitFullscreen()
        else void rootRef.current?.requestFullscreen?.().catch(() => {})
      },
      togglePanel: () =>
        setPanelOpen((open) => {
          store(PANEL_KEY, open ? 'closed' : 'open')
          return !open
        }),
      saveSection,
      showShortcuts: () => shortcutsRef.current?.showModal(),
      stepClip: (delta) => {
        // Follow the library as the dancer left it: same filter, same order.
        const { clips, sources } = useLibrary.getState()
        const view = withKnownSource(parseView(readSession(VIEW_KEY)), sources)
        const next = neighbourClip(clips, view, clipRef.current.id, delta, new Set(Object.keys(useSaved.getState().sizes)))
        if (next) location.hash = clipHref(next.id)
      },
    }),
    [saveSection],
  )

  const activeSectionId = useEngineValue(engine, (s) => s.activeSectionId)
  const mirror = useEngineValue(engine, (s) => s.mirror) ?? clip.prefs.mirror
  const muted = useEngineValue(engine, (s) => s.muted) ?? false
  const zoomed = (useEngineValue(engine, (s) => s.zoom) ?? 1) > 1
  const sectionName = clip.sections.find((s) => s.id === activeSectionId)?.name ?? null

  useKeyboard(engine, actions)
  useWakeLock()
  useMediaSession(engine, clip)
  useRemote(engine, clip, sectionName, actions)

  const clearFocus = useCallback(() => setFocusSectionId(null), [])
  // Closing from inside the panel removes the focused button, so focus goes back to the toggle.
  const closePanel = useCallback(() => {
    actions.togglePanel()
    panelToggleRef.current?.focus()
  }, [actions])

  return (
    <div className="pl" ref={rootRef} data-panel={panelOpen}>
      <header className="pl-top">
        <a className="btn btn-icon btn-ghost" href={libraryHref} aria-label="Back to library">
          <BackIcon />
        </a>
        <div className="pl-title">
          <h1>{clip.title}</h1>
          {clip.author && <p>{clip.author}</p>}
        </div>
        <div className="pl-tools">
          {zoomed && (
            <button type="button" className="btn btn-icon" aria-label="Reset zoom" onClick={() => engine?.resetView()}>
              <ZoomResetIcon />
            </button>
          )}
          <button
            type="button"
            className="btn pl-tool"
            aria-pressed={mirror}
            aria-label="Mirror"
            onClick={() => engine?.toggleMirror()}
          >
            <MirrorIcon />
            <span>Mirror</span>
          </button>
          <button
            type="button"
            className="btn pl-tool"
            aria-pressed={camMode !== 'off'}
            aria-label={`${CAM_LABELS[camMode]}. Change camera view`}
            onClick={actions.cycleCamera}
          >
            <CameraIcon />
            <span>{camMode === 'off' ? 'Camera' : camMode === 'side' ? 'Beside' : 'Floating'}</span>
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
            onClick={() => engine?.toggleMute()}
          >
            {muted ? <MutedIcon /> : <SoundIcon />}
          </button>
          <button
            ref={panelToggleRef}
            type="button"
            className="btn btn-icon"
            aria-label="Sections and notes"
            aria-pressed={panelOpen}
            onClick={actions.togglePanel}
          >
            <ListIcon />
          </button>
          <button type="button" className="btn btn-icon pl-keys" aria-label="Keyboard shortcuts" onClick={actions.showShortcuts}>
            <KeyboardIcon />
          </button>
          {document.fullscreenEnabled && (
            <button type="button" className="btn btn-icon" aria-label="Full screen" onClick={actions.toggleFullscreen}>
              <FullscreenIcon />
            </button>
          )}
        </div>
      </header>

      <Stage clip={clip} src={src} engine={engine} videoRef={videoRef} camMode={camMode} />

      {engine && panelOpen && (
        <SectionsPanel
          clip={clip}
          engine={engine}
          focusSectionId={focusSectionId}
          onFocused={clearFocus}
          onClose={closePanel}
        />
      )}

      {engine && <Dock engine={engine} sections={clip.sections} onSaveSection={saveSection} />}

      <ShortcutsDialog ref={shortcutsRef} />
    </div>
  )
}

/** Like useEngine, but tolerates the moment before the engine exists. */
function useEngineValue<T>(engine: Engine | null, selector: (state: EngineState) => T): T | undefined {
  const [value, setValue] = useState<T | undefined>(() => (engine ? selector(engine.state) : undefined))
  const selectorRef = useRef(selector)
  selectorRef.current = selector
  useEffect(() => {
    if (!engine) {
      setValue(undefined)
      return
    }
    setValue(selectorRef.current(engine.state))
    return engine.store.subscribe((state) => setValue(selectorRef.current(state)))
  }, [engine])
  return value
}
