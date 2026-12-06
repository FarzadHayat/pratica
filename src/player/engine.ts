// The practice engine: owns the <video>, the loop, and everything the controls change.
// React reads `engine.store`; the playhead position is pushed through `onTime` so the
// timeline can move every frame without re-rendering the screen.
import { createStore, type StoreApi } from 'zustand/vanilla'
import type { ClipPrefs, Section } from '../../shared/types'
import { clamp, formatSpeed } from '../lib/format'
import {
  clampSpeed,
  clampView,
  ladderSpeed,
  neighbourSection,
  nudgeRange,
  type Range,
  type View,
  withEnd,
  withStart,
  wrapDue,
} from './loop'

export type CamMode = 'off' | 'side' | 'float'

export interface EngineState {
  playing: boolean
  duration: number
  speed: number
  mirror: boolean
  muted: boolean
  zoom: number
  panX: number
  panY: number
  /** The loop the dancer is drilling. Null means the whole clip. */
  range: Range | null
  loopOn: boolean
  activeSectionId: string | null
  /** Completed repeats of the current loop. */
  reps: number
  /** Seconds of stillness before each repeat, 0 for none. */
  gap: number
  /** Seconds left in the gap, null when not counting. */
  countdown: number | null
  ladder: boolean
  /** A short message shown large over the video, readable from across the room. */
  flash: { text: string; key: number } | null
}

interface EngineOptions {
  fps: number
  duration: number
  prefs: ClipPrefs
  getSections: () => Section[]
}

type VideoFrameMeta = { mediaTime: number }
type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: VideoFrameMeta) => void) => number
  cancelVideoFrameCallback?: (id: number) => void
}

export class Engine {
  readonly store: StoreApi<EngineState>
  private video: FrameVideo
  private frame: number
  private getSections: () => Section[]
  private timeListeners = new Set<(time: number) => void>()
  private frameHandle = 0
  private rafHandle = 0
  private countdownTimer = 0
  private flashKey = 0
  private abort = new AbortController()

  constructor(video: HTMLVideoElement, options: EngineOptions) {
    this.video = video
    this.frame = 1 / (options.fps > 0 ? options.fps : 30)
    this.getSections = options.getSections
    const view = clampView(options.prefs)
    this.store = createStore<EngineState>(() => ({
      playing: false,
      duration: options.duration,
      speed: clampSpeed(options.prefs.speed),
      mirror: options.prefs.mirror,
      muted: video.muted,
      ...view,
      range: null,
      loopOn: true,
      activeSectionId: null,
      reps: 0,
      gap: 0,
      countdown: null,
      ladder: false,
      flash: null,
    }))

    video.loop = false
    video.preservesPitch = true
    video.playbackRate = this.state.speed

    const on = <K extends keyof HTMLVideoElementEventMap>(type: K, fn: () => void) =>
      video.addEventListener(type, fn, { signal: this.abort.signal })
    on('play', () => this.set({ playing: true }))
    on('pause', () => this.set({ playing: false }))
    on('volumechange', () => this.set({ muted: video.muted }))
    on('durationchange', () => {
      if (Number.isFinite(video.duration) && video.duration > 0) this.set({ duration: video.duration })
    })
    // Browsers reset the rate when a new source loads.
    on('loadedmetadata', () => {
      video.playbackRate = this.state.speed
    })
    on('ended', () => {
      if (this.state.loopOn) this.wrap()
    })
    on('timeupdate', () => this.emitTime(video.currentTime))
    on('seeking', () => this.emitTime(video.currentTime))

    this.scheduleFrame()
  }

  get state(): EngineState {
    return this.store.getState()
  }

  get time(): number {
    return this.video.currentTime
  }

  get frameDuration(): number {
    return this.frame
  }

  destroy() {
    this.abort.abort()
    window.clearInterval(this.countdownTimer)
    cancelAnimationFrame(this.rafHandle)
    this.video.cancelVideoFrameCallback?.(this.frameHandle)
    this.timeListeners.clear()
  }

  /** Calls back with the playhead position whenever it moves. */
  onTime(listener: (time: number) => void): () => void {
    this.timeListeners.add(listener)
    listener(this.video.currentTime)
    return () => this.timeListeners.delete(listener)
  }

  // Transport

  toggle() {
    if (this.state.countdown !== null) {
      this.cancelCountdown()
      return
    }
    if (this.video.paused) this.play()
    else this.video.pause()
  }

  play() {
    this.cancelCountdown()
    const { range, duration } = this.state
    // Pressing play at the very end of the clip or loop starts it again.
    if (this.video.ended || this.video.currentTime >= duration - this.frame) {
      this.video.currentTime = range?.start ?? 0
    }
    this.start()
  }

  pause() {
    this.cancelCountdown()
    this.video.pause()
  }

  seekTo(time: number) {
    this.resumeIfCounting()
    this.video.currentTime = clamp(time, 0, this.state.duration)
  }

  seekBy(delta: number) {
    this.seekTo(this.video.currentTime + delta)
    this.flash(`${delta > 0 ? '+' : '−'}${Math.abs(delta)} s`)
  }

  /** Moves one frame while paused, for reading a hand change or a weight shift. */
  stepFrame(direction: 1 | -1) {
    this.pause()
    this.seekTo(this.video.currentTime + direction * this.frame)
  }

  /** Back to the start of the loop, or of the clip. */
  restart() {
    this.seekTo(this.state.range?.start ?? 0)
    this.set({ reps: 0 })
    this.play()
  }

  // Speed, mirror, sound, view

  setSpeed(speed: number, announce = true) {
    const next = clampSpeed(speed)
    this.video.playbackRate = next
    this.set({ speed: next })
    if (announce) this.flash(formatSpeed(next))
  }

  nudgeSpeed(delta: number) {
    this.setSpeed(this.state.speed + delta)
  }

  toggleMirror() {
    const mirror = !this.state.mirror
    this.set({ mirror })
    this.flash(mirror ? 'Mirrored' : 'Original')
  }

  toggleMute() {
    this.video.muted = !this.video.muted
  }

  setView(view: View) {
    this.set(clampView(view))
  }

  resetView() {
    this.set({ zoom: 1, panX: 0, panY: 0 })
  }

  // Loop

  setStart() {
    const before = this.state.range
    const range = withStart(before, this.video.currentTime, this.state.duration)
    // A start past the old end is a different part, not an edit of the saved section.
    const activeSectionId = before && range.end !== before.end ? null : this.state.activeSectionId
    this.set({ range, activeSectionId, loopOn: true, reps: 0 })
    this.flash('Loop start')
  }

  /** Marks the end and jumps back so the loop starts playing straight away. */
  setEnd() {
    const before = this.state.range
    const range = withEnd(before, this.video.currentTime, this.state.duration)
    // Same as setStart: an end before the old start leaves the saved section alone.
    const activeSectionId = before && range.start !== before.start ? null : this.state.activeSectionId
    this.set({ range, activeSectionId, loopOn: true, reps: 0 })
    this.video.currentTime = range.start
    this.flash('Loop end')
  }

  setRange(range: Range, sectionId: string | null = this.state.activeSectionId) {
    this.set({ range, activeSectionId: sectionId, loopOn: true })
  }

  /** Moves one edge of the loop and replays around it so the change can be judged. */
  nudge(edge: 'start' | 'end', delta: number) {
    const { range, duration } = this.state
    if (!range) return
    const next = nudgeRange(range, edge, delta, duration)
    this.set({ range: next, reps: 0 })
    this.resumeIfCounting()
    this.video.currentTime = edge === 'start' ? next.start : Math.max(next.start, next.end - 1)
  }

  clearRange() {
    this.resumeIfCounting()
    this.set({ range: null, activeSectionId: null, reps: 0 })
    this.flash('Whole clip')
  }

  toggleLoop() {
    const loopOn = !this.state.loopOn
    this.resumeIfCounting()
    this.set({ loopOn, reps: 0 })
    this.flash(loopOn ? 'Loop on' : 'Loop off')
  }

  setGap(gap: number) {
    this.resumeIfCounting()
    this.set({ gap })
  }

  toggleLadder() {
    this.set({ ladder: !this.state.ladder })
  }

  activateSection(section: Section) {
    this.cancelCountdown()
    this.set({
      range: { start: section.start, end: section.end },
      activeSectionId: section.id,
      loopOn: true,
      reps: 0,
    })
    this.video.currentTime = section.start
    this.flash(section.name)
    this.start()
  }

  stepSection(delta: 1 | -1) {
    const section = neighbourSection(
      this.getSections(),
      this.state.activeSectionId,
      this.video.currentTime,
      delta,
    )
    if (section) this.activateSection(section)
  }

  flash(text: string) {
    this.flashKey += 1
    this.set({ flash: { text, key: this.flashKey } })
  }

  // Internals

  private set(patch: Partial<EngineState>) {
    this.store.setState(patch)
  }

  private emitTime(time: number) {
    for (const listener of this.timeListeners) listener(time)
  }

  private scheduleFrame() {
    if (this.video.requestVideoFrameCallback) {
      this.frameHandle = this.video.requestVideoFrameCallback((_now, meta) => {
        this.onFrame(meta.mediaTime)
        this.scheduleFrame()
      })
    } else {
      this.rafHandle = requestAnimationFrame(() => {
        if (!this.video.paused) this.onFrame(this.video.currentTime)
        this.scheduleFrame()
      })
    }
  }

  private onFrame(time: number) {
    this.emitTime(time)
    const { loopOn, range, countdown } = this.state
    if (!loopOn || !range || countdown !== null || this.video.paused || this.video.seeking) return
    if (wrapDue(time, range.end, this.frame)) this.wrap()
  }

  /** One repeat finished: go again, after the gap if one is set. */
  private wrap() {
    const { range, gap, ladder, speed } = this.state
    const reps = this.state.reps + 1
    this.set({ reps })
    if (ladder) {
      const next = ladderSpeed(reps, speed)
      if (next !== speed) this.setSpeed(next)
    }
    const start = range?.start ?? 0
    if (gap <= 0) {
      this.video.currentTime = start
      if (this.video.paused) void this.video.play().catch(() => {})
      return
    }
    this.video.pause()
    this.video.currentTime = start
    this.set({ countdown: gap })
    this.countdownTimer = window.setInterval(() => {
      const left = (this.state.countdown ?? 1) - 1
      if (left > 0) {
        this.set({ countdown: left })
        return
      }
      this.cancelCountdown()
      void this.video.play().catch(() => {})
    }, 1000)
  }

  /** Starts playback, and says so on screen when the browser will not allow it. */
  private start() {
    void this.video.play().catch((error: unknown) => {
      // Only the autoplay block. A pause or seek interrupting play must stay silent.
      if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') return
      if (this.video.muted) {
        this.flash('Click the screen to start')
        return
      }
      // Browsers that block sound without a click usually still allow silent playback.
      this.video.muted = true
      this.flash('Sound off until you click the screen')
      window.addEventListener('click', () => (this.video.muted = false), { once: true, signal: this.abort.signal })
      void this.video.play().catch(() => this.flash('Click the screen to start'))
    })
  }

  /** True when a countdown was running. */
  private cancelCountdown(): boolean {
    window.clearInterval(this.countdownTimer)
    if (this.state.countdown === null) return false
    this.set({ countdown: null })
    return true
  }

  /** The pause between repeats counts as playing, so cutting it short carries on playing. */
  private resumeIfCounting() {
    if (this.cancelCountdown()) void this.video.play().catch(() => {})
  }
}
