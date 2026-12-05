import { useEffect, useId, useRef } from 'react'
import type { Section } from '../../shared/types'
import { formatSpeed, formatTime } from '../lib/format'
import type { Engine } from './engine'
import { useEngine } from './hooks'
import {
  ForwardIcon,
  LoopIcon,
  MinusIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RestartIcon,
  RewindIcon,
} from './icons'
import { MAX_SPEED, MIN_SPEED, SPEED_STEP } from './loop'
import { Timeline } from './Timeline'

interface Props {
  engine: Engine
  sections: Section[]
  onSaveSection: () => void
}

export function Dock({ engine, sections, onSaveSection }: Props) {
  const playing = useEngine(engine, (s) => s.playing || s.countdown !== null)
  const range = useEngine(engine, (s) => s.range)
  const loopOn = useEngine(engine, (s) => s.loopOn)
  const saved = useEngine(engine, (s) => s.activeSectionId !== null)

  return (
    <div className="pl-dock">
      <Timeline engine={engine} sections={sections} />
      <div className="pl-controls">
        <div className="pl-group pl-transport" role="group" aria-label="Playback">
          <button type="button" className="btn btn-icon" aria-label="Back to loop start" onClick={() => engine.restart()}>
            <RestartIcon />
          </button>
          <button type="button" className="btn btn-icon" aria-label="Back 2 seconds" onClick={() => engine.seekBy(-2)}>
            <RewindIcon />
          </button>
          <button
            type="button"
            className="btn btn-tape pl-play"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={() => engine.toggle()}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <button type="button" className="btn btn-icon" aria-label="Forward 2 seconds" onClick={() => engine.seekBy(2)}>
            <ForwardIcon />
          </button>
        </div>

        <div className="pl-group pl-loopgroup" role="group" aria-label="Loop">
          <button type="button" className="btn" onClick={() => engine.setStart()}>
            Start here
          </button>
          <button type="button" className="btn" onClick={() => engine.setEnd()}>
            End here
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Loop"
            aria-pressed={loopOn}
            onClick={() => engine.toggleLoop()}
          >
            <LoopIcon />
          </button>
          <LoopOptions engine={engine} />
          {range && !saved && (
            <button type="button" className="btn pl-save" onClick={onSaveSection}>
              Save section
            </button>
          )}
          {range && (
            <button type="button" className="btn btn-ghost" onClick={() => engine.clearRange()}>
              Whole clip
            </button>
          )}
        </div>

        <Speed engine={engine} />
      </div>
    </div>
  )
}

function Speed({ engine }: { engine: Engine }) {
  const speed = useEngine(engine, (s) => s.speed)
  const progress = ((speed - MIN_SPEED) / (MAX_SPEED - MIN_SPEED)) * 100
  return (
    <div className="pl-group pl-speed" role="group" aria-label="Speed">
      <button type="button" className="btn btn-icon" aria-label="Slower" onClick={() => engine.nudgeSpeed(-SPEED_STEP)}>
        <MinusIcon />
      </button>
      <button
        type="button"
        className="pl-speed-value"
        aria-label={`Speed ${formatSpeed(speed)}. Reset to 100%`}
        onClick={() => engine.setSpeed(1)}
      >
        {formatSpeed(speed)}
      </button>
      <button type="button" className="btn btn-icon" aria-label="Faster" onClick={() => engine.nudgeSpeed(SPEED_STEP)}>
        <PlusIcon />
      </button>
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
    </div>
  )
}

const GAPS = [
  { value: 0, label: 'None' },
  { value: 2, label: '2 s' },
  { value: 4, label: '4 s' },
  { value: 8, label: '8 s' },
]

/** Fine control of the loop: exact edges, a breather between repeats, and the speed ladder. */
function LoopOptions({ engine }: { engine: Engine }) {
  const id = useId()
  const range = useEngine(engine, (s) => s.range)
  const gap = useEngine(engine, (s) => s.gap)
  const ladder = useEngine(engine, (s) => s.ladder)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  // Browsers without anchor positioning would drop the popover in the top-left corner.
  useEffect(() => {
    const pop = popRef.current
    const button = buttonRef.current
    if (!pop || !button || CSS.supports('position-area: top')) return
    const place = (event: Event) => {
      if ((event as ToggleEvent).newState !== 'open') return
      const rect = button.getBoundingClientRect()
      pop.style.inset = 'auto'
      pop.style.insetBlockEnd = `${window.innerHeight - rect.top + 8}px`
      pop.style.insetInlineStart = `${Math.max(8, Math.min(rect.left, window.innerWidth - 320))}px`
    }
    pop.addEventListener('beforetoggle', place)
    return () => pop.removeEventListener('beforetoggle', place)
  }, [])

  return (
    <>
      <button ref={buttonRef} type="button" className="btn" popoverTarget={id}>
        Options
      </button>
      <div ref={popRef} id={id} popover="auto" className="pl-pop">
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
        <fieldset className="pl-gaps">
          <legend>Pause between repeats</legend>
          {GAPS.map((option) => (
            <label key={option.value} className="pl-gap">
              <input
                type="radio"
                name={`${id}-gap`}
                className="visually-hidden"
                checked={gap === option.value}
                onChange={() => engine.setGap(option.value)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </fieldset>
        <label className="pl-check">
          <input type="checkbox" checked={ladder} onChange={() => engine.toggleLadder()} />
          Speed up as I go
        </label>
      </div>
    </>
  )
}
