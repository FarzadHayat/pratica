import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { Settings, Source, SourceKind } from '../../shared/types'
import { api } from '../lib/api'
import { useLibrary } from '../lib/store'
import { KIND_LABEL, clipCountLabel, lastSyncedLabel } from './helpers'
import { CloseIcon, WarningIcon } from './icons'

const BROWSERS: { value: Settings['cookieBrowser']; label: string }[] = [
  { value: 'chromium', label: 'Chromium' },
  { value: 'chrome', label: 'Chrome' },
  { value: 'firefox', label: 'Firefox' },
  { value: 'brave', label: 'Brave' },
]

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

interface Props {
  /** Which kind the add form starts on. */
  initialKind: SourceKind
  syncing: boolean
  /** Starts a sync. The dialog closes itself so the progress is in view. */
  onSync: (sourceId: string) => void
  onClose: () => void
}

export function SourcesDialog({ initialKind, syncing, onSync, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const sources = useLibrary((s) => s.sources)
  const load = useLibrary((s) => s.load)
  const id = useId()
  const nameRef = useRef<HTMLInputElement>(null)

  const [kind, setKind] = useState<SourceKind>(initialKind)
  const [name, setName] = useState('')
  const [location, setLocation] = useState('')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)

  const [settings, setSettings] = useState<Settings | null>(null)
  const [settingsError, setSettingsError] = useState<string | null>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    // With nothing to manage yet, the dancer came here to add something.
    if (useLibrary.getState().sources.length === 0) nameRef.current?.focus()
  }, [])

  useEffect(() => {
    let alive = true
    api
      .settings()
      .then((s) => alive && setSettings(s))
      .catch((err) => alive && setSettingsError(errorText(err)))
    return () => {
      alive = false
    }
  }, [])

  const syncAndClose = (sourceId: string) => {
    onSync(sourceId)
    ref.current?.close()
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (adding) return
    setAdding(true)
    setAddError(null)
    try {
      const source = await api.addSource({ kind, name: name.trim(), location: location.trim() })
      await load()
      syncAndClose(source.id)
    } catch (err) {
      setAddError(errorText(err))
      setAdding(false)
    }
  }

  const changeBrowser = async (cookieBrowser: Settings['cookieBrowser']) => {
    if (!settings) return
    const before = settings
    setSettings({ ...settings, cookieBrowser })
    setSettingsError(null)
    try {
      setSettings(await api.patchSettings({ cookieBrowser }))
    } catch (err) {
      setSettings(before)
      setSettingsError(errorText(err))
    }
  }

  const describedBy =
    [addError ? `${id}-error` : null, kind === 'instagram' ? `${id}-help` : null].filter(Boolean).join(' ') ||
    undefined

  return (
    <dialog ref={ref} className="sheet lib-sources" aria-labelledby={`${id}-title`} closedby="any" onClose={onClose}>
      <div className="lib-sources-head">
        <h1 id={`${id}-title`}>Sources</h1>
        <form method="dialog">
          <button className="btn btn-icon btn-ghost" aria-label="Close">
            <CloseIcon />
          </button>
        </form>
      </div>

      {sources.length > 0 && (
        <ul className="lib-source-list" role="list">
          {sources.map((source) => (
            <SourceRow key={source.id} source={source} syncing={syncing} onSync={syncAndClose} />
          ))}
        </ul>
      )}

      <form className="lib-add" onSubmit={submit}>
        <h2>Add a source</h2>
        <fieldset className="lib-kind">
          <legend className="visually-hidden">Kind of source</legend>
          {(['instagram', 'folder'] as const).map((value) => (
            <label key={value} className="lib-kind-option">
              <input
                type="radio"
                name="kind"
                value={value}
                checked={kind === value}
                onChange={() => {
                  setKind(value)
                  setAddError(null)
                }}
              />
              <span>{value === 'instagram' ? 'Instagram collection' : 'Folder on this computer'}</span>
            </label>
          ))}
        </fieldset>
        {kind === 'instagram' && (
          <p className="lib-help" id={`${id}-help`}>
            Open the collection on instagram.com and copy the address from the browser.
          </p>
        )}

        <div className="lib-form-row">
          <label htmlFor={`${id}-name`}>Name</label>
          <input
            ref={nameRef}
            id={`${id}-name`}
            className="field"
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            autoComplete="off"
            maxLength={40}
          />
        </div>

        <div className="lib-form-row">
          <label htmlFor={`${id}-location`}>{kind === 'instagram' ? 'Collection link' : 'Folder path'}</label>
          <input
            id={`${id}-location`}
            className="field"
            inputMode={kind === 'instagram' ? 'url' : undefined}
            value={location}
            onChange={(event) => {
              setLocation(event.target.value)
              setAddError(null)
            }}
            required
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={addError ? true : undefined}
            aria-describedby={describedBy}
          />
          {addError && (
            <p className="lib-field-error" id={`${id}-error`} role="alert">
              <WarningIcon />
              {addError}
            </p>
          )}
        </div>

        <button className="btn btn-tape lib-add-submit" disabled={adding}>
          {adding ? 'Adding' : 'Add source'}
        </button>
      </form>

      <div className="lib-settings">
        <div className="lib-form-row">
          <label htmlFor={`${id}-browser`}>Browser where you are logged in to Instagram</label>
          <select
            id={`${id}-browser`}
            className="field"
            value={settings?.cookieBrowser ?? 'chromium'}
            disabled={!settings}
            onChange={(event) => void changeBrowser(event.target.value as Settings['cookieBrowser'])}
            aria-describedby={settingsError ? `${id}-settings-error` : undefined}
          >
            {BROWSERS.map((browser) => (
              <option key={browser.value} value={browser.value}>
                {browser.label}
              </option>
            ))}
          </select>
          {settingsError && (
            <p className="lib-field-error" id={`${id}-settings-error`} role="alert">
              <WarningIcon />
              {settingsError}
            </p>
          )}
        </div>
        {settings && !settings.tools.galleryDl && (
          <p className="lib-warning">
            <WarningIcon />
            Instagram sync is off. Install gallery-dl on this computer to turn it on.
          </p>
        )}
        {settings && !settings.tools.ffmpeg && (
          <p className="lib-warning">
            <WarningIcon />
            Clips cannot be prepared. Install ffmpeg on this computer.
          </p>
        )}
      </div>
    </dialog>
  )
}

interface RowProps {
  source: Source
  syncing: boolean
  onSync: (sourceId: string) => void
}

function SourceRow({ source, syncing, onSync }: RowProps) {
  const load = useLibrary((s) => s.load)
  const [confirming, setConfirming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const removeRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const cameBack = useRef(false)

  // Keep the keyboard where the dancer was when the row swaps between its two faces.
  useEffect(() => {
    if (confirming) cancelRef.current?.focus()
    else if (cameBack.current) removeRef.current?.focus()
    cameBack.current = confirming
  }, [confirming])

  const remove = async () => {
    setRemoving(true)
    setError(null)
    try {
      await api.deleteSource(source.id)
      await load()
    } catch (err) {
      setError(errorText(err))
      setRemoving(false)
      setConfirming(false)
    }
  }

  if (confirming) {
    return (
      <li className="lib-source lib-source-confirm">
        <p>
          <strong>Remove {source.name}?</strong> Clips with practice notes are kept.
        </p>
        <div className="lib-source-actions">
          {/* Cancel sits where the Remove button was, so a double click cannot remove a source. */}
          <button type="button" className="btn btn-tape" disabled={removing} onClick={() => void remove()}>
            Remove
          </button>
          <button ref={cancelRef} type="button" className="btn" disabled={removing} onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      </li>
    )
  }

  return (
    <li className="lib-source">
      <div className="lib-source-info">
        <strong className="lib-source-name">{source.name}</strong>
        <span className="lib-source-facts">
          <span>{KIND_LABEL[source.kind]}</span>
          <span>{clipCountLabel(source.clipCount)}</span>
          <span>{lastSyncedLabel(source.lastSyncedAt)}</span>
        </span>
        {error && (
          <p className="lib-field-error" role="alert">
            <WarningIcon />
            {error}
          </p>
        )}
      </div>
      <div className="lib-source-actions">
        <button
          type="button"
          className="btn"
          disabled={syncing}
          aria-label={`Sync ${source.name}`}
          onClick={() => onSync(source.id)}
        >
          Sync
        </button>
        <button
          ref={removeRef}
          type="button"
          className="btn btn-ghost"
          aria-label={`Remove ${source.name}`}
          onClick={() => setConfirming(true)}
        >
          Remove
        </button>
      </div>
    </li>
  )
}
