import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { clamp } from '../lib/format'
import { GripIcon } from './icons'

type CameraProblem = 'insecure' | 'blocked' | 'missing' | null

/** Opens the front camera while mounted and always releases it on the way out. */
function useCamera() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [problem, setProblem] = useState<CameraProblem>(null)

  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setProblem(window.isSecureContext ? 'missing' : 'insecure')
      return
    }
    let stream: MediaStream | null = null
    let cancelled = false
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: false,
      })
      .then((result) => {
        if (cancelled) {
          result.getTracks().forEach((track) => track.stop())
          return
        }
        stream = result
        if (videoRef.current) videoRef.current.srcObject = result
        setProblem(null)
      })
      .catch((err: DOMException) => {
        if (!cancelled) setProblem(err.name === 'NotAllowedError' ? 'blocked' : 'missing')
      })
    return () => {
      cancelled = true
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  return { videoRef, problem }
}

const PROBLEMS: Record<Exclude<CameraProblem, null>, string> = {
  insecure: 'The camera only works over https or on this computer.',
  blocked: 'Camera is blocked. Allow it in the site settings, then switch it on again.',
  missing: 'No camera found.',
}

function CameraPicture({ fit }: { fit: 'cover' | 'contain' }) {
  const { videoRef, problem } = useCamera()
  if (problem) {
    return (
      <p className="cam-problem" role="status">
        {PROBLEMS[problem]}
      </p>
    )
  }
  // Mirrored like a studio mirror: raise your left arm and the picture's left arm goes up.
  return (
    <video
      ref={videoRef}
      className="cam-video"
      style={{ objectFit: fit }}
      autoPlay
      muted
      playsInline
      aria-label="Your camera"
    />
  )
}

/** You, next to the dancers, the same size. */
export function CameraSide() {
  return (
    <div className="pl-view cam-side">
      <CameraPicture fit="cover" />
      <span className="pl-badge pl-badge-you">You</span>
    </div>
  )
}

const SIZES = [0.22, 0.32, 0.45]
const STEP = 0.04

/** A small picture of you over the video. Drag it, or move it with the arrow keys. */
export function CameraFloat() {
  // Position of the box centre as a fraction of the stage.
  const [pos, setPos] = useState({ x: 0.82, y: 0.78 })
  const [size, setSize] = useState(1)
  const boxRef = useRef<HTMLDivElement>(null)
  const grab = useRef({ dx: 0, dy: 0 })
  const [announce, setAnnounce] = useState('')

  const moveTo = (x: number, y: number) => {
    const box = boxRef.current
    const stage = box?.parentElement
    if (!box || !stage) return
    const halfW = box.offsetWidth / stage.clientWidth / 2
    const halfH = box.offsetHeight / stage.clientHeight / 2
    setPos({ x: clamp(x, halfW, 1 - halfW), y: clamp(y, halfH, 1 - halfH) })
  }

  // A bigger box or a resized window must not leave it hanging off the stage.
  useEffect(() => {
    const reclamp = () => setPos((p) => {
      const box = boxRef.current
      const stage = box?.parentElement
      if (!box || !stage) return p
      const halfW = box.offsetWidth / stage.clientWidth / 2
      const halfH = box.offsetHeight / stage.clientHeight / 2
      return { x: clamp(p.x, halfW, 1 - halfW), y: clamp(p.y, halfH, 1 - halfH) }
    })
    reclamp()
    window.addEventListener('resize', reclamp)
    return () => window.removeEventListener('resize', reclamp)
  }, [size])

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    const stage = boxRef.current!.parentElement!.getBoundingClientRect()
    grab.current = {
      dx: (event.clientX - stage.left) / stage.width - pos.x,
      dy: (event.clientY - stage.top) / stage.height - pos.y,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const stage = boxRef.current!.parentElement!.getBoundingClientRect()
    moveTo(
      (event.clientX - stage.left) / stage.width - grab.current.dx,
      (event.clientY - stage.top) / stage.height - grab.current.dy,
    )
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const moves: Record<string, [number, number, string]> = {
      ArrowLeft: [-STEP, 0, 'left'],
      ArrowRight: [STEP, 0, 'right'],
      ArrowUp: [0, -STEP, 'up'],
      ArrowDown: [0, STEP, 'down'],
    }
    const move = moves[event.key]
    if (!move) return
    event.preventDefault()
    event.stopPropagation()
    moveTo(pos.x + move[0], pos.y + move[1])
    setAnnounce(`Camera moved ${move[2]}`)
  }

  // One-tap alternative to dragging: hop to the next corner.
  const nextCorner = () => {
    const corners: [number, number, string][] = [
      [1, 1, 'bottom right'],
      [0, 1, 'bottom left'],
      [0, 0, 'top left'],
      [1, 0, 'top right'],
    ]
    const current = corners.findIndex(([x, y]) => (pos.x > 0.5 ? 1 : 0) === x && (pos.y > 0.5 ? 1 : 0) === y)
    const [x, y, name] = corners[(current + 1) % corners.length]
    moveTo(x, y)
    setAnnounce(`Camera moved to ${name}`)
  }

  return (
    <div
      ref={boxRef}
      className="cam-float"
      style={{
        insetInlineStart: `${pos.x * 100}%`,
        insetBlockStart: `${pos.y * 100}%`,
        inlineSize: `${SIZES[size] * 100}%`,
      }}
    >
      <CameraPicture fit="cover" />
      <button
        type="button"
        className="cam-grip"
        data-arrows="true"
        aria-label="Move camera. Drag, or use the arrow keys."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
      />
      <div className="cam-tools">
        <button type="button" className="btn btn-icon" aria-label="Move camera to next corner" onClick={nextCorner}>
          <GripIcon />
        </button>
        <button
          type="button"
          className="btn"
          aria-label="Change camera size"
          onClick={() => setSize((s) => (s + 1) % SIZES.length)}
        >
          {['S', 'M', 'L'][size]}
        </button>
      </div>
      <div className="visually-hidden" aria-live="polite">
        {announce}
      </div>
    </div>
  )
}
