import { memo, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { Clip, PracticeStatus } from '../../shared/types'
import { formatTime } from '../lib/format'
import { clipHref } from '../lib/route'
import { useSaved } from '../lib/offline'
import { useLibrary } from '../lib/store'
import { STATUSES, STATUS_LABEL } from './helpers'
import { CheckIcon, MoreIcon, NextIcon, PencilIcon, SavedIcon, TrashIcon } from './icons'

const PREVIEW_DELAY_MS = 400

/** Previews are for devices that can hover, and never when motion is unwelcome. */
function previewsAllowed(): boolean {
  return (
    window.matchMedia('(hover: hover)').matches && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

interface Props {
  clip: Clip
  onDelete: (clip: Clip) => void
}

export const ClipTile = memo(function ClipTile({ clip, onDelete }: Props) {
  const patchClip = useLibrary((s) => s.patchClip)
  const mode = useLibrary((s) => s.mode)
  const online = useLibrary((s) => s.online)
  const saved = useSaved((s) => clip.id in s.sizes)
  const standalone = mode === 'standalone'
  // With no connection only clips kept on this device can play.
  const unavailable = !standalone && !online && !saved
  const menuId = useId()
  const menuRef = useRef<HTMLDivElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [preview, setPreview] = useState(false)
  const [previewPlaying, setPreviewPlaying] = useState(false)
  const renamingRef = useRef(false)
  const previewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(previewTimer.current), [])

  const armPreview = () => {
    if (preview || standalone || !online || !previewsAllowed()) return
    clearTimeout(previewTimer.current)
    previewTimer.current = setTimeout(() => setPreview(true), PREVIEW_DELAY_MS)
  }

  const stopPreview = () => {
    clearTimeout(previewTimer.current)
    setPreview(false)
    setPreviewPlaying(false)
  }

  const closeMenu = () => menuRef.current?.hidePopover()

  const setStatus = (status: PracticeStatus) => {
    closeMenu()
    if (status !== clip.status) void patchClip(clip.id, { status })
  }

  const finishRename = (title: string | null) => {
    // Enter and Escape are followed by a blur as the field goes away. Only the first call counts.
    if (!renamingRef.current) return
    renamingRef.current = false
    setRenaming(false)
    const next = title?.trim()
    if (next && next !== clip.title) void patchClip(clip.id, { title: next })
    // Wait for the title link to come back before handing focus on.
    requestAnimationFrame(() => menuButtonRef.current?.focus())
  }

  const submitRename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    finishRename(new FormData(event.currentTarget).get('title') as string)
  }

  return (
    <li
      className="lib-tile"
      data-removed={clip.removed || undefined}
      data-unavailable={unavailable || undefined}
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') armPreview()
      }}
      onPointerLeave={stopPreview}
    >
      <div className="lib-poster">
        {clip.posterUrl && <img src={clip.posterUrl} alt="" width={360} height={640} loading="lazy" decoding="async" />}
        {preview && (
          <video
            className="lib-preview"
            data-playing={previewPlaying || undefined}
            src={clip.videoUrl}
            muted
            loop
            playsInline
            autoPlay
            disablePictureInPicture
            tabIndex={-1}
            aria-hidden="true"
            onPlaying={() => setPreviewPlaying(true)}
          />
        )}
        {!standalone && saved && (
          <span className="lib-saved">
            <SavedIcon />
            <span className="visually-hidden">On this device</span>
          </span>
        )}
        <span className="lib-duration">
          <span className="visually-hidden">Length </span>
          {formatTime(clip.duration)}
        </span>
      </div>

      <div className="lib-tile-text">
        {renaming ? (
          <form className="lib-rename" onSubmit={submitRename}>
            <input
              className="field"
              name="title"
              aria-label="Clip title"
              defaultValue={clip.title}
              autoFocus
              autoComplete="off"
              enterKeyHint="done"
              onFocus={(event) => event.currentTarget.select()}
              onBlur={(event) => finishRename(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  finishRename(null)
                }
              }}
            />
          </form>
        ) : unavailable ? (
          <span className="lib-tile-link">{clip.title}</span>
        ) : (
          <a
            className="lib-tile-link"
            href={clipHref(clip.id)}
            onFocus={(event) => {
              if (event.currentTarget.matches(':focus-visible')) armPreview()
            }}
            onBlur={stopPreview}
          >
            {clip.title}
          </a>
        )}
        <div className="lib-tile-meta">
          <span className="lib-author">{clip.author}</span>
          <span className="status" data-status={clip.status}>
            {STATUS_LABEL[clip.status]}
          </span>
        </div>
        {clip.removed && <span className="lib-removed">No longer in your sources</span>}
        {unavailable && <span className="lib-removed">Not on this device</span>}
      </div>

      <button
        type="button"
        className="btn btn-icon lib-tile-btn lib-queue"
        aria-pressed={clip.queued}
        aria-label={`Practise next: ${clip.title}`}
        onClick={() => void patchClip(clip.id, { queued: !clip.queued })}
      >
        <NextIcon on={clip.queued} />
      </button>

      <button
        ref={menuButtonRef}
        type="button"
        className="btn btn-icon lib-tile-btn lib-menu-btn"
        popoverTarget={menuId}
        aria-label={`More for ${clip.title}`}
      >
        <MoreIcon />
      </button>

      <div
        ref={menuRef}
        id={menuId}
        popover="auto"
        className="lib-menu"
        onBeforeToggle={(event) => {
          if (event.newState === 'open') setMenuOpen(true)
        }}
        onToggle={(event) => {
          if (event.newState === 'closed') setMenuOpen(false)
        }}
      >
        {menuOpen && (
          <>
            <button
              type="button"
              className="lib-menu-item"
              onClick={() => {
                closeMenu()
                renamingRef.current = true
                setRenaming(true)
              }}
            >
              <PencilIcon />
              Rename
            </button>
            <div className="lib-menu-group" role="group" aria-labelledby={`${menuId}-mark`}>
              <span className="lib-menu-label" id={`${menuId}-mark`}>
                Mark as
              </span>
              {STATUSES.map((status) => (
                <button
                  key={status}
                  type="button"
                  className="lib-menu-item"
                  aria-pressed={clip.status === status}
                  onClick={() => setStatus(status)}
                >
                  <span className="status" data-status={status}>
                    {STATUS_LABEL[status]}
                  </span>
                  {clip.status === status && <CheckIcon />}
                </button>
              ))}
            </div>
            {online && (
              <button
                type="button"
                className="lib-menu-item lib-menu-delete"
                onClick={() => {
                  closeMenu()
                  onDelete(clip)
                }}
              >
                <TrashIcon />
                Delete clip
              </button>
            )}
          </>
        )}
      </div>
    </li>
  )
})
