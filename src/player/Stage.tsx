import { useEffect, useRef, type PointerEvent, type RefObject } from 'react'
import type { Clip } from '../../shared/types'
import { formatSpeed } from '../lib/format'
import { CameraFloat, CameraSide } from './Camera'
import type { CamMode, Engine } from './engine'
import { useEngine } from './hooks'
import { MirrorIcon } from './icons'
import { zoomAt } from './loop'

interface Props {
  clip: Clip
  /** The server's video, or a blob URL for a copy kept on this device. */
  src: string
  engine: Engine | null
  videoRef: RefObject<HTMLVideoElement | null>
  camMode: CamMode
  clean: boolean
}

export function Stage({ clip, src, engine, videoRef, camMode, clean }: Props) {
  return (
    <div className="pl-stage" data-cam={camMode} data-clean={clean || undefined}>
      <div className="pl-view pl-view-clip">
        <ClipPicture clip={clip} src={src} engine={engine} videoRef={videoRef} />
        {engine && !clean && <Hud engine={engine} />}
      </div>
      {engine && !clean && <CountdownSide engine={engine} />}
      {!clean && camMode === 'side' && <CameraSide />}
      {!clean && camMode === 'float' && <CameraFloat />}
    </div>
  )
}

/** The clip itself, with tap to play, pinch or wheel to zoom, and drag to pan. */
function ClipPicture({ clip, src, engine, videoRef }: Omit<Props, 'camMode' | 'clean'>) {
  const frameRef = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef({ moved: false, pinch: 0, startZoom: 1 })

  useEffect(() => {
    if (!engine) return
    const apply = () => {
      const { zoom, panX, panY, mirror } = engine.state
      const frame = frameRef.current
      if (!frame) return
      frame.style.transform = `translate(${panX * 100}%, ${panY * 100}%) scale(${zoom})`
      frame.dataset.mirror = String(mirror)
      frame.dataset.zoomed = String(zoom > 1)
    }
    apply()
    return engine.store.subscribe(apply)
  }, [engine])

  useEffect(() => {
    const view = frameRef.current?.parentElement
    if (!engine || !view) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = view.getBoundingClientRect()
      const u = (event.clientX - rect.left) / rect.width - 0.5
      const v = (event.clientY - rect.top) / rect.height - 0.5
      const factor = Math.exp(-event.deltaY * 0.0022)
      engine.setView(zoomAt(engine.state, engine.state.zoom * factor, u, v))
    }
    view.addEventListener('wheel', onWheel, { passive: false })
    return () => view.removeEventListener('wheel', onWheel)
  }, [engine])

  const spread = () => {
    const [a, b] = [...pointers.current.values()]
    return Math.hypot(a.x - b.x, a.y - b.y)
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!engine || (event.pointerType === 'mouse' && event.button !== 0)) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.current.size === 1) gesture.current.moved = false
    if (pointers.current.size === 2) {
      gesture.current = { moved: true, pinch: spread(), startZoom: engine.state.zoom }
    }
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const last = pointers.current.get(event.pointerId)
    if (!engine || !last) return
    const rect = event.currentTarget.getBoundingClientRect()
    const dx = event.clientX - last.x
    const dy = event.clientY - last.y
    if (pointers.current.size === 2) {
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
      const [a, b] = [...pointers.current.values()]
      const u = ((a.x + b.x) / 2 - rect.left) / rect.width - 0.5
      const v = ((a.y + b.y) / 2 - rect.top) / rect.height - 0.5
      const zoom = gesture.current.startZoom * (spread() / (gesture.current.pinch || 1))
      engine.setView(zoomAt(engine.state, zoom, u, v))
      return
    }
    if (!gesture.current.moved && Math.hypot(dx, dy) < 6) return
    gesture.current.moved = true
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const { zoom, panX, panY } = engine.state
    if (zoom > 1) engine.setView({ zoom, panX: panX + dx / rect.width, panY: panY + dy / rect.height })
  }

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(event.pointerId)) return
    if (engine && event.type === 'pointerup' && !gesture.current.moved && pointers.current.size === 0) {
      engine.toggle()
    }
  }

  return (
    <div
      className="pl-touch"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      <div className="pl-frame" ref={frameRef}>
        <video
          ref={videoRef}
          className="pl-video"
          src={src}
          poster={clip.posterUrl || undefined}
          playsInline
          preload="auto"
          disableRemotePlayback
        />
      </div>
    </div>
  )
}

/** Subtle Tela badges over the top of the video frame. */
function Hud({ engine }: { engine: Engine }) {
  const speed = useEngine(engine, (s) => s.speed)
  const mirror = useEngine(engine, (s) => s.mirror)
  const reps = useEngine(engine, (s) => s.reps)
  const looping = useEngine(engine, (s) => s.loopOn && s.range !== null)
  const flash = useEngine(engine, (s) => s.flash)

  return (
    <div className="pl-hud">
      <div className="pl-hud-corner pl-hud-start">
        {mirror && (
          <span className="pl-badge pl-badge-mirror">
            <MirrorIcon />
            Mirrored
          </span>
        )}
      </div>
      <div className="pl-hud-corner pl-hud-end">
        {speed !== 1 && <span className="pl-badge pl-badge-speed">{formatSpeed(speed)}</span>}
        {looping && reps > 0 && (
          <span className="pl-badge pl-badge-loop" aria-label={`${reps} repeats`}>
            ×{reps}
          </span>
        )}
      </div>
      {flash && (
        <div className="pl-flash" key={flash.key}>
          {flash.text}
        </div>
      )}
      <div className="visually-hidden" aria-live="polite">
        {flash?.text ?? ''}
      </div>
    </div>
  )
}

/** Countdown ring beside the clip on desktop so the dancers' feet stay unobstructed. */
function CountdownSide({ engine }: { engine: Engine }) {
  const countdown = useEngine(engine, (s) => s.countdown)
  const speed = useEngine(engine, (s) => s.speed)
  if (countdown === null) return null
  return (
    <div className="pl-countdown" role="status" aria-live="polite">
      <span className="pl-ring">
        <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
          <circle cx="20" cy="20" r="17" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
          <circle
            cx="20"
            cy="20"
            r="17"
            fill="none"
            stroke="var(--loop)"
            strokeWidth="3"
            strokeDasharray="107"
            strokeDashoffset="44"
            strokeLinecap="round"
          />
        </svg>
        {countdown}
      </span>
      <span>
        Next repeat in {countdown} s at {formatSpeed(speed)}
      </span>
    </div>
  )
}
