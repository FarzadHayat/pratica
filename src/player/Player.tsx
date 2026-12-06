import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Clip, ClipPrefs, Section } from '../../shared/types'
import { VIEW_KEY, neighbourClip, parseView, readSession, withKnownSource } from '../library/helpers'
import { savedVideoUrl, useSaved } from '../lib/offline'
import { applyRoomSample, samplePosterColor } from '../lib/roomColor'
import { clipHref, libraryHref, remoteHref } from '../lib/route'
import { useLibrary } from '../lib/store'
import { Dock } from './Dock'
import { type CamMode, Engine, type EngineState } from './engine'
import { CAM_MODES, type PlayerActions, useKeyboard, useMediaSession, useRemote, useWakeLock } from './hooks'
import {
  BackIcon,
  KeyboardIcon,
  ListIcon,
  MirrorIcon,
  MoreIcon,
  PhoneIcon,
  ShowControlsIcon,
  StarIcon,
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
        <a className="btn btn-raised" href={libraryHref}>
          Back to library
        </a>
      </main>
    )
  }
  if (src === null) return <main className="pl-missing" aria-busy="true" />
  return <PlayerView clip={clip} src={src} />
}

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
    // Private windows may refuse.
  }
}

function PlayerView({ clip, src }: { clip: Clip; src: string }) {
  const patchClip = useLibrary((s) => s.patchClip)
  const mode = useLibrary((s) => s.mode)
  const online = useLibrary((s) => s.online)
  const rootRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const shortcutsRef = useRef<HTMLDialogElement>(null)
  const panelToggleRef = useRef<HTMLButtonElement>(null)
  const cleanProgressRef = useRef<HTMLSpanElement>(null)
  const [engine, setEngine] = useState<Engine | null>(null)
  const [camMode, setCamMode] = useState<CamMode>(() => {
    const saved = readStored(CAM_KEY) as CamMode | null
    return saved && CAM_MODES.includes(saved) ? saved : 'off'
  })
  const [panelOpen, setPanelOpen] = useState(
    () => readStored(PANEL_KEY) !== 'closed' && window.matchMedia('(min-width: 62rem)').matches,
  )
  const [clean, setClean] = useState(false)
  const [focusSectionId, setFocusSectionId] = useState<string | null>(null)

  // Tint the room to match this clip's poster colour.
  useEffect(() => {
    let alive = true
    if (clip.posterUrl) {
      void samplePosterColor(clip.posterUrl).then((rgb) => {
        if (alive) applyRoomSample(rgb)
      })
    }
    return () => {
      alive = false
    }
  }, [clip.posterUrl])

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

  // Drive the thin loop/playback progress line in Controls-hidden mode directly from the engine.
  useEffect(() => {
    if (!engine || !clean) return
    return engine.onTime((time) => {
      const bar = cleanProgressRef.current
      if (!bar) return
      const { duration, range } = engine.state
      let frac = 0
      if (range && range.end > range.start) {
        frac = Math.min(1, Math.max(0, (time - range.start) / (range.end - range.start)))
      } else if (duration > 0) {
        frac = Math.min(1, Math.max(0, time / duration))
      }
      bar.style.inlineSize = `${frac * 100}%`
    })
  }, [engine, clean])

  // Persist prefs & section edits.
  useEffect(() => {
    if (!engine) return
    let timer = 0
    const save = (state: EngineState) => {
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
    setClean(false)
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
      toggleClean: () => setClean((c) => !c),
      exitClean: () => setClean(false),
      togglePanel: () =>
        setPanelOpen((open) => {
          store(PANEL_KEY, open ? 'closed' : 'open')
          return !open
        }),
      saveSection,
      showShortcuts: () => shortcutsRef.current?.showModal(),
      stepClip: (delta) => {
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
  const sectionName = clip.sections.find((s) => s.id === activeSectionId)?.name ?? null

  useKeyboard(engine, actions)
  useWakeLock()
  useMediaSession(engine, clip)
  useRemote(engine, clip, sectionName, actions)

  const clearFocus = useCallback(() => setFocusSectionId(null), [])
  const closePanel = useCallback(() => {
    actions.togglePanel()
    panelToggleRef.current?.focus()
  }, [actions])

  return (
    <div className="pl" ref={rootRef} data-panel={panelOpen && !clean} data-clean={clean || undefined}>
      {/* Desktop quiet corner chrome matching Tela frame b */}
      {!clean && (
        <header className="pl-top">
          <div className="pl-top-left">
            <a className="btn pl-back-link" href={libraryHref} aria-label="Back to library">
              <BackIcon />
              <span>Library</span>
            </a>
            <div className="pl-title">
              <h1>{clip.title}</h1>
              {clip.author && <p>{clip.author}</p>}
            </div>
          </div>

          <div className="pl-top-right">
            <button
              type="button"
              className="btn pl-desk-only"
              aria-pressed={clip.queued}
              onClick={() => void patchClip(clip.id, { queued: !clip.queued })}
            >
              <StarIcon on={clip.queued} />
              <span>Practise next</span>
            </button>
            {mode === 'server' && online && (
              <a className="btn pl-desk-only" href={remoteHref}>
                <PhoneIcon />
                <span>Phone remote</span>
              </a>
            )}
            <button
              type="button"
              className="btn pl-phone-mirror"
              aria-pressed={mirror}
              aria-label="Mirror"
              onClick={() => engine?.toggleMirror()}
            >
              <MirrorIcon />
              <span>Mirror</span>
            </button>
            <button
              ref={panelToggleRef}
              type="button"
              className="btn pl-panel-btn"
              aria-label="Sections and notes"
              aria-pressed={panelOpen}
              onClick={actions.togglePanel}
            >
              <span className="pl-desk-icon">
                <ListIcon />
              </span>
              <span className="pl-phone-icon">
                <MoreIcon />
              </span>
              <span className="pl-desk-label">Sections</span>
            </button>
            <button
              type="button"
              className="btn pl-desk-only"
              aria-label="Keyboard shortcuts"
              onClick={actions.showShortcuts}
            >
              <KeyboardIcon />
              <span>Shortcuts</span>
            </button>
          </div>
        </header>
      )}

      <Stage clip={clip} src={src} engine={engine} videoRef={videoRef} camMode={camMode} clean={clean} />

      {engine && panelOpen && !clean && (
        <SectionsPanel
          clip={clip}
          engine={engine}
          camMode={camMode}
          onCycleCamera={actions.cycleCamera}
          onSaveSection={saveSection}
          focusSectionId={focusSectionId}
          onFocused={clearFocus}
          onClose={closePanel}
        />
      )}

      {engine && !clean && (
        <Dock
          engine={engine}
          sections={clip.sections}
          camMode={camMode}
          onCycleCamera={actions.cycleCamera}
          onSaveSection={saveSection}
          onToggleClean={actions.toggleClean}
          onToggleFullscreen={actions.toggleFullscreen}
        />
      )}

      {/* Controls hidden (full display) overlay matching Tela frame d */}
      {clean && (
        <div className="pl-clean-bar">
          <div className="pl-clean-status" aria-hidden="true">
            {mirror && <MirrorIcon />}
            <span className="pl-clean-track">
              <span ref={cleanProgressRef} className="pl-clean-fill" />
            </span>
          </div>
          <button
            type="button"
            className="pl-restore"
            aria-label="Show controls"
            title="Show controls (H)"
            onClick={actions.exitClean}
          >
            <ShowControlsIcon />
          </button>
        </div>
      )}

      <ShortcutsDialog ref={shortcutsRef} />
    </div>
  )
}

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
