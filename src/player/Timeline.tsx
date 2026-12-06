import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { Section } from '../../shared/types'
import { formatTime } from '../lib/format'
import type { Engine } from './engine'
import { useEngine } from './hooks'
import { sortedSections } from './loop'

interface Props {
  engine: Engine
  sections: Section[]
}

/**
 * Tela timeline: section labels float cleanly above the rail, played progress tints the track,
 * saved sections appear as bands, and the active loop glows thicker in #7DE2FF.
 */
export function Timeline({ engine, sections }: Props) {
  const duration = useEngine(engine, (s) => s.duration)
  const range = useEngine(engine, (s) => s.range)
  const loopOn = useEngine(engine, (s) => s.loopOn)
  const activeId = useEngine(engine, (s) => s.activeSectionId)

  const rootRef = useRef<HTMLDivElement>(null)
  const seekRef = useRef<HTMLInputElement>(null)
  const nowRef = useRef<HTMLSpanElement>(null)
  const scrubbing = useRef(false)

  useEffect(
    () =>
      engine.onTime((time) => {
        const fraction = duration > 0 ? time / duration : 0
        rootRef.current?.style.setProperty('--at', String(fraction))
        if (nowRef.current) nowRef.current.textContent = formatTime(time)
        const seek = seekRef.current
        if (seek && !scrubbing.current) {
          seek.value = String(time)
          seek.setAttribute('aria-valuetext', `${formatTime(time)} of ${formatTime(duration)}`)
        }
      }),
    [engine, duration],
  )

  const pct = (time: number) => `${duration > 0 ? (time / duration) * 100 : 0}%`
  const ordered = sortedSections(sections)
  const activeSection = ordered.find((s) => s.id === activeId) ?? null

  return (
    <div className="tl" ref={rootRef}>
      {/* Phone compact section/time strip matching Tela frame c */}
      <div className="tl-phone-meta">
        {activeSection ? (
          <>
            <span className="tl-phone-name">{activeSection.name}</span>
            <span className="tl-phone-range">
              {formatTime(activeSection.start)} to {formatTime(activeSection.end)}
            </span>
          </>
        ) : range ? (
          <span className="tl-phone-name">
            Loop {formatTime(range.start)} to {formatTime(range.end)}
          </span>
        ) : null}
        <span className="tl-phone-time">
          <span ref={nowRef}>0:00</span> / {formatTime(duration)}
        </span>
      </div>

      {/* Desktop section labels above the rail */}
      {ordered.length > 0 && (
        <div className="tl-tapes">
          {ordered.map((section) => (
            <button
              key={section.id}
              type="button"
              className="tl-tape"
              data-status={section.status}
              aria-pressed={section.id === activeId}
              style={{ insetInlineStart: pct(section.start), inlineSize: pct(section.end - section.start) }}
              title={section.name}
              onClick={() => engine.activateSection(section)}
            >
              <span>{section.name}</span>
              {section.status !== 'new' && (
                <span className="visually-hidden">, {section.status === 'drilling' ? 'drilling' : 'got it'}</span>
              )}
            </button>
          ))}
        </div>
      )}

      <div className="tl-track">
        <div className="tl-rail">
          <div className="tl-played" />
          {ordered.map((section) => (
            <div
              key={section.id}
              className="tl-sec-band"
              style={{ insetInlineStart: pct(section.start), inlineSize: pct(section.end - section.start) }}
            />
          ))}
        </div>
        {range && (
          <div
            className="tl-loop"
            data-on={loopOn}
            style={{ insetInlineStart: pct(range.start), inlineSize: pct(range.end - range.start) }}
          />
        )}
        <div className="tl-head" />
        <input
          ref={seekRef}
          className="tl-seek"
          type="range"
          min={0}
          max={duration}
          step={0.01}
          defaultValue={0}
          aria-label="Position in clip"
          onPointerDown={() => {
            scrubbing.current = true
          }}
          onPointerUp={() => {
            scrubbing.current = false
          }}
          onPointerCancel={() => {
            scrubbing.current = false
          }}
          onInput={(event) => engine.seekTo(Number(event.currentTarget.value))}
        />
        {range && (
          <>
            <Handle engine={engine} edge="start" time={range.start} left={pct(range.start)} />
            <Handle engine={engine} edge="end" time={range.end} left={pct(range.end)} />
          </>
        )}
      </div>
    </div>
  )
}

interface HandleProps {
  engine: Engine
  edge: 'start' | 'end'
  time: number
  left: string
}

function Handle({ engine, edge, time, left }: HandleProps) {
  const grab = useRef(0)

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    const track = handle.parentElement!.getBoundingClientRect()
    const { range, duration } = engine.state
    grab.current =
      range && track.width > 0 ? ((event.clientX - track.left) / track.width) * duration - range[edge] : 0
  }

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const handle = event.currentTarget
    if (!handle.hasPointerCapture(event.pointerId)) return
    const track = handle.parentElement!.getBoundingClientRect()
    const { range, duration } = engine.state
    if (!range || track.width === 0) return
    const target = ((event.clientX - track.left) / track.width) * duration - grab.current
    engine.nudge(edge, target - range[edge])
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? engine.frameDuration : 0.1
    if (event.key === 'ArrowLeft') engine.nudge(edge, -step)
    else if (event.key === 'ArrowRight') engine.nudge(edge, step)
    else return
    event.preventDefault()
  }

  return (
    <button
      type="button"
      className="tl-handle"
      data-edge={edge}
      data-arrows="true"
      style={{ insetInlineStart: left }}
      aria-label={`Loop ${edge}, ${formatTime(time, true)}. Arrow keys move it.`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onKeyDown={onKeyDown}
    />
  )
}
