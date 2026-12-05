import { useEffect, useRef } from 'react'
import type { Clip, PracticeStatus, Section } from '../../shared/types'
import { formatTime } from '../lib/format'
import { useLibrary } from '../lib/store'
import type { Engine } from './engine'
import { useEngine } from './hooks'
import { CloseIcon, PlayIcon, StarIcon, TrashIcon } from './icons'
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

interface Props {
  clip: Clip
  engine: Engine
  /** Section whose name field should take focus, set right after saving a new one. */
  focusSectionId: string | null
  onFocused: () => void
  onClose: () => void
}

export function SectionsPanel({ clip, engine, focusSectionId, onFocused, onClose }: Props) {
  const patchClip = useLibrary((s) => s.patchClip)
  const activeId = useEngine(engine, (s) => s.activeSectionId)
  const sections = sortedSections(clip.sections)
  const focusRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!focusSectionId || !focusRef.current) return
    focusRef.current.focus()
    focusRef.current.select()
    onFocused()
  }, [focusSectionId, onFocused])

  const update = (id: string, patch: Partial<Section>) =>
    void patchClip(clip.id, { sections: clip.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)) })

  const remove = (id: string) => {
    if (id === activeId) engine.clearRange()
    void patchClip(clip.id, { sections: clip.sections.filter((s) => s.id !== id) })
  }

  return (
    <aside className="sec" aria-label="Sections and notes">
      <header className="sec-head">
        <h2>Sections</h2>
        <button type="button" className="btn btn-icon btn-ghost" aria-label="Close sections" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>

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
                    <textarea
                      id={`note-${section.id}`}
                      className="field sec-note"
                      rows={2}
                      placeholder="What to watch for"
                      defaultValue={section.note}
                      onBlur={(event) => {
                        if (event.currentTarget.value !== section.note) {
                          update(section.id, { note: event.currentTarget.value })
                        }
                      }}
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
        <label className="visually-hidden" htmlFor="clip-note">
          Notes on this clip
        </label>
        <textarea
          id="clip-note"
          className="field sec-note"
          rows={3}
          placeholder="Notes"
          defaultValue={clip.note}
          onBlur={(event) => {
            if (event.currentTarget.value !== clip.note) void patchClip(clip.id, { note: event.currentTarget.value })
          }}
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
