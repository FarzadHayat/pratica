import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Clip, PracticeStatus, Section } from '../../shared/types'
import { ConfirmDialog } from '../library/ConfirmDialog'
import { formatBytes, formatTime } from '../lib/format'
import { offlineSupported, useSaved } from '../lib/offline'
import { useLibrary } from '../lib/store'
import type { CamMode, Engine } from './engine'
import { CAM_LABELS, useEngine } from './hooks'
import { CameraIcon, CloseIcon, LoopEndIcon, LoopStartIcon, PlayIcon, SavedIcon, StarIcon, TrashIcon } from './icons'
import { sortedSections } from './loop'

const STATUSES: { value: PracticeStatus; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'drilling', label: 'Drilling' },
  { value: 'got-it', label: 'Got it' },
]

function StatusPicker({
  name,
  value,
  onChange,
}: {
  name: string
  value: PracticeStatus
  onChange: (status: PracticeStatus) => void
}) {
  return (
    <fieldset className="sec-status">
      <legend className="visually-hidden">How it is going</legend>
      {STATUSES.map((status) => (
        <label key={status.value} className="sec-status-option">
          <input
            type="radio"
            name={name}
            className="visually-hidden"
            checked={value === status.value}
            onChange={() => onChange(status.value)}
          />
          <span className="status" data-status={status.value}>
            {status.label}
          </span>
        </label>
      ))}
    </fieldset>
  )
}

interface NoteFieldProps {
  id: string
  rows: number
  placeholder: string
  value: string
  onSave: (value: string) => void
}

/** A note that saves when the field is left, and also when it is taken off the page mid-typing. */
function NoteField({ id, rows, placeholder, value, onSave }: NoteFieldProps) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const latest = useRef({ value, onSave })
  latest.current = { value, onSave }

  useEffect(() => {
    // Held here because the ref is already empty when the cleanup runs.
    const field = ref.current
    return () => {
      if (field && field.value !== latest.current.value) latest.current.onSave(field.value)
    }
  }, [])

  return (
    <textarea
      ref={ref}
      id={id}
      className="field sec-note"
      rows={rows}
      placeholder={placeholder}
      defaultValue={value}
      onBlur={(event) => {
        if (event.currentTarget.value !== value) onSave(event.currentTarget.value)
      }}
    />
  )
}

/** Keeps the clip on this device for practice with no connection, or takes it off again. */
function KeepOnDevice({ clip }: { clip: Clip }) {
  const mode = useLibrary((s) => s.mode)
  const online = useLibrary((s) => s.online)
  const bytes = useSaved((s) => s.sizes[clip.id])
  const job = useSaved((s) => s.jobs[clip.id])
  const note = useSaved((s) => s.notes[clip.id])
  const [confirming, setConfirming] = useState(false)
  if (mode === 'standalone' || !offlineSupported()) return null
  const saved = bytes !== undefined
  const { save, cancel, remove } = useSaved.getState()
  // The button and the state already say these; only a failure needs to stay on screen.
  const quiet = !!job || note === 'Saved' || note === 'Removed'

  return (
    <div className="sec-device">
      <div className="sec-device-row">
        {job && (
          <progress
            className="sec-progress"
            max={job.total || 1}
            value={job.total > 0 ? job.received : undefined}
            aria-label="Saving to this device"
          />
        )}
        {job && (
          <span className="sec-size">
            {formatBytes(job.received)}
            {job.total > 0 && ` of ${formatBytes(job.total)}`}
          </span>
        )}
        {/* One button throughout, so keyboard focus stays on it when a save starts and ends. */}
        <button
          type="button"
          className={job ? 'btn btn-ghost' : 'btn'}
          aria-pressed={job ? undefined : saved}
          disabled={!job && !saved && !online}
          onClick={() => {
            if (job) cancel(clip.id)
            else if (saved) setConfirming(true)
            else void save(clip)
          }}
        >
          {job ? (
            'Cancel'
          ) : (
            <>
              <SavedIcon />
              Keep on device
              {saved && <span className="sec-size">{formatBytes(bytes)}</span>}
            </>
          )}
        </button>
      </div>
      <p className={quiet ? 'visually-hidden' : 'sec-device-note'} role="status">
        {job ? 'Saving' : (note ?? '')}
      </p>
      {confirming && (
        <ConfirmDialog
          title="Remove from this device?"
          confirmLabel="Remove"
          onConfirm={() => void remove(clip.id)}
          onClose={() => setConfirming(false)}
        >
          {clip.title}, {formatBytes(bytes ?? 0)}
        </ConfirmDialog>
      )}
    </div>
  )
}

interface Props {
  clip: Clip
  engine: Engine
  camMode: CamMode
  onCycleCamera: () => void
  onSaveSection: () => void
  /** Section whose name field should take focus, set right after saving a new one. */
  focusSectionId: string | null
  onFocused: () => void
  onClose: () => void
}

export function SectionsPanel({
  clip,
  engine,
  camMode,
  onCycleCamera,
  onSaveSection,
  focusSectionId,
  onFocused,
  onClose,
}: Props) {
  const patchClip = useLibrary((s) => s.patchClip)
  const activeId = useEngine(engine, (s) => s.activeSectionId)
  const range = useEngine(engine, (s) => s.range)
  const sections = sortedSections(clip.sections)
  const focusRef = useRef<HTMLInputElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!focusSectionId || !focusRef.current) return
    focusRef.current.focus()
    focusRef.current.select()
    onFocused()
  }, [focusSectionId, onFocused])

  // Read at save time: a moved edge may have been saved since this was drawn, and each
  // save sends the whole list.
  const freshSections = () => useLibrary.getState().clips.find((c) => c.id === clip.id)?.sections ?? clip.sections

  const update = (id: string, patch: Partial<Section>) =>
    void patchClip(clip.id, { sections: freshSections().map((s) => (s.id === id ? { ...s, ...patch } : s)) })

  const remove = (id: string) => {
    if (id === activeId) engine.clearRange()
    void patchClip(clip.id, { sections: freshSections().filter((s) => s.id !== id) })
    // The delete button is about to go; keep focus inside the panel.
    closeRef.current?.focus()
  }

  // On small screens the panel is a sheet over the controls, so Escape puts it away.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    if (!window.matchMedia('(max-width: 61.99rem)').matches) return
    event.stopPropagation()
    // Leaving the field first lets it save what was typed.
    const focused = document.activeElement
    if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) focused.blur()
    onClose()
  }

  return (
    <aside className="sec" aria-label="Sections and notes" onKeyDown={onKeyDown}>
      <header className="sec-head">
        <h2>Sections</h2>
        <button
          ref={closeRef}
          type="button"
          className="btn btn-icon btn-ghost"
          aria-label="Close sections"
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </header>

      <div className="sec-phone-tools">
        <div className="sec-phone-title">
          <strong>{clip.title}</strong>
          {clip.author && <span>{clip.author}</span>}
        </div>
        <div className="sec-phone-actions">
          <button type="button" className="btn btn-raised" onClick={() => engine.setStart()}>
            <LoopStartIcon />
            Start
          </button>
          <button type="button" className="btn btn-raised" onClick={() => engine.setEnd()}>
            <LoopEndIcon />
            End
          </button>
          {range && !activeId && (
            <button type="button" className="btn btn-tape" onClick={onSaveSection}>
              Save section
            </button>
          )}
          <button
            type="button"
            className="btn btn-raised"
            aria-pressed={camMode !== 'off'}
            aria-label={`${CAM_LABELS[camMode]}. Change camera view`}
            onClick={onCycleCamera}
          >
            <CameraIcon />
            {camMode === 'off' ? 'Camera' : camMode === 'side' ? 'Beside' : 'Floating'}
          </button>
        </div>
      </div>

      {sections.length === 0 ? (
        <p className="sec-empty">
          Mark a start and an end, then save the part here.
        </p>
      ) : (
        <ol className="sec-list">
          {sections.map((section) => {
            const active = section.id === activeId
            return (
              <li key={section.id} className="sec-item" data-active={active}>
                <div className="sec-row">
                  <button
                    type="button"
                    className="sec-play"
                    aria-pressed={active}
                    aria-label={`Loop ${section.name}`}
                    onClick={() => engine.activateSection(section)}
                  >
                    <PlayIcon />
                  </button>
                  <label className="visually-hidden" htmlFor={`name-${section.id}`}>
                    Section name
                  </label>
                  <input
                    id={`name-${section.id}`}
                    ref={section.id === focusSectionId ? focusRef : undefined}
                    className="sec-name"
                    defaultValue={section.name}
                    key={section.name}
                    maxLength={60}
                    onBlur={(event) => {
                      const name = event.currentTarget.value.trim()
                      if (name && name !== section.name) update(section.id, { name })
                      else event.currentTarget.value = section.name
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
                    }}
                  />
                  <span className="sec-time">
                    {formatTime(section.start)} to {formatTime(section.end)}
                  </span>
                </div>
                <StatusPicker
                  name={`status-${section.id}`}
                  value={section.status}
                  onChange={(status) => update(section.id, { status })}
                />
                {active && (
                  <div className="sec-more">
                    <label className="visually-hidden" htmlFor={`note-${section.id}`}>
                      Note for {section.name}
                    </label>
                    <NoteField
                      id={`note-${section.id}`}
                      rows={2}
                      placeholder="What to watch for"
                      value={section.note}
                      onSave={(note) => update(section.id, { note })}
                    />
                    <button type="button" className="btn btn-ghost sec-delete" onClick={() => remove(section.id)}>
                      <TrashIcon />
                      Delete section
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}

      <div className="sec-clip">
        <h2>This clip</h2>
        <StatusPicker
          name="clip-status"
          value={clip.status}
          onChange={(status) => void patchClip(clip.id, { status })}
        />
        <button
          type="button"
          className="btn"
          aria-pressed={clip.queued}
          onClick={() => void patchClip(clip.id, { queued: !clip.queued })}
        >
          <StarIcon on={clip.queued} />
          Practise next
        </button>
        <KeepOnDevice clip={clip} />
        <label className="visually-hidden" htmlFor="clip-note">
          Notes on this clip
        </label>
        <NoteField
          id="clip-note"
          rows={3}
          placeholder="Notes"
          value={clip.note}
          onSave={(note) => void patchClip(clip.id, { note })}
        />
        {clip.permalink && (
          <a className="sec-link" href={clip.permalink} target="_blank" rel="noreferrer">
            Open on Instagram
          </a>
        )}
      </div>
    </aside>
  )
}
