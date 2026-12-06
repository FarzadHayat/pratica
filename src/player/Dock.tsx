import { useEffect, useId, useRef } from 'react'
import type { Section } from '../../shared/types'
import { formatSpeed, formatTime } from '../lib/format'
import type { CamMode, Engine } from './engine'
import { CAM_LABELS, useEngine } from './hooks'
import {
  CameraIcon,
  ExpandIcon,
  FullscreenIcon,
  LoopEndIcon,
  LoopIcon,
  LoopStartIcon,
  MinusIcon,
  MirrorIcon,
  MutedIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RewindIcon,
  SoundIcon,
  ZoomResetIcon,
} from './icons'
import { MAX_SPEED, MIN_SPEED, SPEED_STEP } from './loop'
import { Timeline } from './Timeline'

interface Props {
  engine: Engine
  sections: Section[]
  camMode: CamMode
  onCycleCamera: () => void
  onSaveSection: () => void
  onToggleClean: () => void
  onToggleFullscreen: () => void
}

const QUICK_SPEEDS = [0.5, 0.7, 0.8, 0.9, 1]

export function Dock({
  engine,
  sections,
  camMode,
  onCycleCamera,
  onSaveSection,
  onToggleClean,
  onToggleFullscreen,
}: Props) {
  const playing = useEngine(engine, (s) => s.playing || s.countdown !== null)
  const duration = useEngine(engine, (s) => s.duration)
  const range = useEngine(engine, (s) => s.range)
  const loopOn = useEngine(engine, (s) => s.loopOn)
  const saved = useEngine(engine, (s) => s.activeSectionId !== null)
  const speed = useEngine(engine, (s) => s.speed)
  const mirror = useEngine(engine, (s) => s.mirror)
  const muted = useEngine(engine, (s) => s.muted)
  const zoomed = useEngine(engine, (s) => s.zoom > 1)
  const nowRef = useRef<HTMLSpanElement>(null)

  useEffect(
    () =>
      engine.onTime((time) => {
        if (nowRef.current) nowRef.current.textContent = formatTime(time)
      }),
    [engine],
  )

  const cycleSpeed = () => {
    const idx = QUICK_SPEEDS.findIndex((v) => Math.abs(v - speed) < 0.03)
    const next = QUICK_SPEEDS[(idx + 1) % QUICK_SPEEDS.length]
    engine.setSpeed(next)
  }

  return (
    <div className="pl-dock">
      <Timeline engine={engine} sections={sections} />

      {/* Desktop transport row matching Tela frame b */}
      <div className="pl-controls pl-controls-desk">
        <div className="pl-group" role="group" aria-label="Playback">
          <button
            type="button"
            className="btn pl-play"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={() => engine.toggle()}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <span className="pl-time">
            <span ref={nowRef}>0:00</span> / {formatTime(duration)}
          </span>
        </div>

        <div className="pl-group" role="group" aria-label="Loop">
          <LoopOptions engine={engine} onSaveSection={onSaveSection} saved={saved} />
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Set loop start"
            title="Set loop start ([)"
            onClick={() => engine.setStart()}
          >
            <LoopStartIcon />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Set loop end"
            title="Set loop end (])"
            onClick={() => engine.setEnd()}
          >
            <LoopEndIcon />
          </button>
          {range && !saved && (
            <button type="button" className="btn btn-raised" onClick={onSaveSection}>
              Save section
            </button>
          )}
        </div>

        <span className="pl-vsep" aria-hidden="true" />

        <div className="pl-group" role="group" aria-label="Seek">
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Back 5 seconds"
            title="Back 5 seconds"
            onClick={() => engine.seekBy(-5)}
          >
            <RewindIcon />
          </button>
          <button
            type="button"
            className="btn btn-icon pl-fstep"
            aria-label="Back one frame"
            title="Back one frame (,)"
            onClick={() => engine.stepFrame(-1)}
          >
            -1f
          </button>
          <button
            type="button"
            className="btn btn-icon pl-fstep"
            aria-label="Forward one frame"
            title="Forward one frame (.)"
            onClick={() => engine.stepFrame(1)}
          >
            +1f
          </button>
        </div>

        <div className="pl-group pl-controls-right">
          <Speed engine={engine} />
          <span className="pl-vsep" aria-hidden="true" />
          <button
            type="button"
            className="btn"
            aria-pressed={mirror}
            aria-label="Mirror"
            onClick={() => engine.toggleMirror()}
          >
            <MirrorIcon />
            Mirror
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={camMode !== 'off'}
            aria-label={`${CAM_LABELS[camMode]}. Change camera view`}
            onClick={onCycleCamera}
          >
            <CameraIcon />
            {camMode === 'off' ? 'Camera' : camMode === 'side' ? 'Beside' : 'Floating'}
          </button>
          {zoomed && (
            <button type="button" className="btn btn-icon" aria-label="Reset zoom" title="Reset zoom (Z)" onClick={() => engine.resetView()}>
              <ZoomResetIcon />
            </button>
          )}
          <button
            type="button"
            className="btn btn-icon"
            aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
            onClick={() => engine.toggleMute()}
          >
            {muted ? <MutedIcon /> : <SoundIcon />}
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Hide controls"
            title="Hide controls (H)"
            onClick={onToggleClean}
          >
            <ExpandIcon />
          </button>
          {document.fullscreenEnabled && (
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Full screen"
              title="Full screen (F)"
              onClick={onToggleFullscreen}
            >
              <FullscreenIcon />
            </button>
          )}
        </div>
      </div>

      {/* Phone 5-button thumb dock matching Tela frame c */}
      <div className="pl-controls-phone" role="group" aria-label="Player controls">
        <button
          type="button"
          className="pl-dbtn pl-dbtn-txt"
          aria-label={`Speed ${formatSpeed(speed)}. Tap to change`}
          onClick={cycleSpeed}
        >
          {formatSpeed(speed)}
        </button>
        <button type="button" className="pl-dbtn" aria-label="Back 5 seconds" onClick={() => engine.seekBy(-5)}>
          <RewindIcon />
        </button>
        <button
          type="button"
          className="pl-dbtn pl-dbtn-big"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => engine.toggle()}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button
          type="button"
          className={loopOn ? 'pl-dbtn pl-dbtn-loop' : 'pl-dbtn'}
          aria-label="Loop"
          aria-pressed={loopOn}
          onClick={() => engine.toggleLoop()}
        >
          <LoopIcon />
        </button>
        <button type="button" className="pl-dbtn" aria-label="Hide controls" title="Hide controls" onClick={onToggleClean}>
          <ExpandIcon />
        </button>
      </div>
    </div>
  )
}

function Speed({ engine }: { engine: Engine }) {
  const speed = useEngine(engine, (s) => s.speed)
  const progress = ((speed - MIN_SPEED) / (MAX_SPEED - MIN_SPEED)) * 100
  return (
    <div className="pl-speed" role="group" aria-label="Speed">
      <span className="pl-speed-lbl">Speed</span>
      <input
        className="slider pl-speed-slider"
        type="range"
        min={MIN_SPEED * 100}
        max={MAX_SPEED * 100}
        step={SPEED_STEP * 100}
        value={Math.round(speed * 100)}
        aria-label="Speed"
        aria-valuetext={formatSpeed(speed)}
        style={{ '--slider-progress': `${progress}%` } as React.CSSProperties}
        onChange={(event) => engine.setSpeed(Number(event.currentTarget.value) / 100, false)}
      />
      <button
        type="button"
        className="pl-speed-value"
        aria-label={`Speed ${formatSpeed(speed)}. Reset to 100%`}
        onClick={() => engine.setSpeed(1)}
      >
        {formatSpeed(speed)}
      </button>
    </div>
  )
}

const GAPS = [0, 2, 4, 8]

/** Tela Loop chip + settings popover (Pause between repeats stepper + Speed up as I go switch + edges). */
function LoopOptions({ engine, onSaveSection, saved }: { engine: Engine; onSaveSection: () => void; saved: boolean }) {
  const id = useId()
  const range = useEngine(engine, (s) => s.range)
  const loopOn = useEngine(engine, (s) => s.loopOn)
  const gap = useEngine(engine, (s) => s.gap)
  const ladder = useEngine(engine, (s) => s.ladder)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const pop = popRef.current
    const button = buttonRef.current
    if (!pop || !button || CSS.supports('position-area: top')) return
    const place = (event: Event) => {
      if ((event as ToggleEvent).newState !== 'open') return
      const rect = button.getBoundingClientRect()
      pop.style.inset = 'auto'
      pop.style.insetBlockEnd = `${window.innerHeight - rect.top + 8}px`
      pop.style.insetInlineStart = `${Math.max(8, Math.min(rect.left, window.innerWidth - 360))}px`
    }
    pop.addEventListener('beforetoggle', place)
    return () => pop.removeEventListener('beforetoggle', place)
  }, [])

  const stepGap = (delta: 1 | -1) => {
    const idx = Math.max(0, GAPS.indexOf(gap))
    const next = GAPS[Math.min(GAPS.length - 1, Math.max(0, idx + delta))]
    engine.setGap(next)
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={loopOn ? 'pl-loopchip pl-loopchip-on' : 'pl-loopchip'}
        popoverTarget={id}
        aria-haspopup="dialog"
        title="Loop settings"
      >
        <LoopIcon />
        <span>{range ? `Loop ${formatTime(range.start)} to ${formatTime(range.end)}` : loopOn ? 'Loop on' : 'Loop'}</span>
      </button>
      <div ref={popRef} id={id} popover="auto" className="pl-pop">
        <div className="pl-pop-row">
          <span className="pl-pop-lbl">Loop</span>
          <div className="pl-pop-btns">
            <button type="button" className="btn btn-raised" aria-pressed={loopOn} onClick={() => engine.toggleLoop()}>
              {loopOn ? 'On' : 'Off'}
            </button>
            {range && !saved && (
              <button type="button" className="btn btn-raised" onClick={onSaveSection}>
                Save
              </button>
            )}
            {range && (
              <button type="button" className="btn" onClick={() => engine.clearRange()}>
                Whole clip
              </button>
            )}
          </div>
        </div>
        {range && (
          <div className="pl-edges">
            {(['start', 'end'] as const).map((edge) => (
              <div key={edge} className="pl-edge" role="group" aria-label={`Loop ${edge}`}>
                <span className="pl-edge-name">{edge === 'start' ? 'Start' : 'End'}</span>
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-label={`Move ${edge} earlier`}
                  onClick={() => engine.nudge(edge, -0.1)}
                >
                  <MinusIcon />
                </button>
                <output className="pl-edge-time">{formatTime(range[edge], true)}</output>
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-label={`Move ${edge} later`}
                  onClick={() => engine.nudge(edge, 0.1)}
                >
                  <PlusIcon />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="pl-pop-row">
          <span className="pl-pop-lbl" id={`${id}-pb`}>
            Pause between repeats
          </span>
          <span className="pl-stepper" role="group" aria-labelledby={`${id}-pb`}>
            <button type="button" className="btn btn-icon" aria-label="Shorter pause" onClick={() => stepGap(-1)}>
              <MinusIcon />
            </button>
            <output>{gap === 0 ? 'Off' : `${gap} s`}</output>
            <button type="button" className="btn btn-icon" aria-label="Longer pause" onClick={() => stepGap(1)}>
              <PlusIcon />
            </button>
          </span>
        </div>
        <label className="pl-pop-row pl-switch-row">
          <span className="pl-pop-lbl">
            Speed up as I go
            <span className="pl-pop-sub">+5% each repeat, up to 100%</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="pl-switch"
            checked={ladder}
            onChange={() => engine.toggleLadder()}
          />
        </label>
      </div>
    </>
  )
}
