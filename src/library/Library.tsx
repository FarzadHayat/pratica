import { useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Clip, SourceKind } from '../../shared/types'
import { remoteHref } from '../lib/route'
import { formatBytes } from '../lib/format'
import { offlineSupported, totalBytes, useSaved } from '../lib/offline'
import { useLibrary } from '../lib/store'
import { ClipTile } from './ClipTile'
import { ConfirmDialog } from './ConfirmDialog'
import {
  DEFAULT_VIEW,
  SORT_LABEL,
  STATUSES,
  STATUS_LABEL,
  clipCountLabel,
  countBySource,
  isFiltered,
  VIEW_KEY,
  parseView,
  readSession,
  visibleClips,
  withKnownSource,
  type LibraryView,
  type ShowFilter,
  type SortKey,
} from './helpers'
import { CloseIcon, OfflineIcon, PhoneIcon, SavedIcon, SearchIcon, SourcesIcon, SyncIcon, WarningIcon } from './icons'
import { LocalSourcesDialog } from './LocalSourcesDialog'
import { SourcesDialog } from './SourcesDialog'
import { useSync } from './useSync'
import './library.css'

const SCROLL_KEY = 'pratica.library.scroll'

function writeSession(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value)
  } catch {
    // Nothing to do.
  }
}

const SHOW_CHIPS: { value: ShowFilter; label: string }[] = [
  { value: 'queued', label: 'Practise next' },
  ...STATUSES.map((status) => ({ value: status, label: STATUS_LABEL[status] })),
]

export function Library() {
  const mode = useLibrary((s) => s.mode)
  const clips = useLibrary((s) => s.clips)
  const sources = useLibrary((s) => s.sources)
  const loaded = useLibrary((s) => s.loaded)
  const loadError = useLibrary((s) => s.error)
  const removeClip = useLibrary((s) => s.removeClip)
  const importFiles = useLibrary((s) => s.importFiles)
  const importing = useLibrary((s) => s.importing)
  const importError = useLibrary((s) => s.importError)
  const dismissImportError = useLibrary((s) => s.dismissImportError)
  const extensionVersion = useLibrary((s) => s.extensionVersion)
  const online = useLibrary((s) => s.online)
  const standalone = mode === 'standalone'
  const sizes = useSaved((s) => s.sizes)
  const batch = useSaved((s) => s.batch)
  const batchError = useSaved((s) => s.batchError)
  const saveMany = useSaved((s) => s.saveMany)
  const cancelBatch = useSaved((s) => s.cancelBatch)
  const dismissBatchError = useSaved((s) => s.dismissBatchError)
  const removeMany = useSaved((s) => s.removeMany)
  const savedIds = useMemo(() => new Set(Object.keys(sizes)), [sizes])
  const sync = useSync()
  const searchId = useId()
  const sortId = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)

  const [savedView, setView] = useState<LibraryView>(() => parseView(readSession(VIEW_KEY)))
  const [sourcesKind, setSourcesKind] = useState<SourceKind | null>(null)
  const [localDialogOpen, setLocalDialogOpen] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [deleting, setDeleting] = useState<Clip | null>(null)
  const [removingClips, setRemovingClips] = useState<Clip[] | null>(null)

  // Until the library has loaded there are no sources to check the saved one against.
  const view = loaded ? withKnownSource(savedView, sources) : savedView
  const change = (patch: Partial<LibraryView>) => setView({ ...view, ...patch })

  useEffect(() => {
    writeSession(VIEW_KEY, JSON.stringify(savedView))
  }, [savedView])

  const search = useDeferredValue(view.search)
  const shown = useMemo(
    () => visibleClips(clips, { search, sourceId: view.sourceId, show: view.show, saved: view.saved, sort: view.sort }, savedIds),
    [clips, search, view.sourceId, view.show, view.saved, view.sort, savedIds],
  )
  const perSource = useMemo(() => countBySource(clips), [clips])
  const unsavedCount = useMemo(() => shown.reduce((n, clip) => (clip.id in sizes ? n : n + 1), 0), [shown, sizes])
  const shownBytes = useMemo(() => shown.reduce((sum, clip) => sum + (sizes[clip.id] ?? 0), 0), [shown, sizes])
  const allShownSaved = shown.length > 0 && unsavedCount === 0
  const showKeepAll = !standalone && offlineSupported() && (!!batch || (shown.length > 0 && (online || allShownSaved)))
  const removingBytes = removingClips ? removingClips.reduce((sum, clip) => sum + (sizes[clip.id] ?? 0), 0) : 0

  // Coming back from a clip lands where the dancer left the wall.
  const restored = useRef(false)
  useLayoutEffect(() => {
    if (restored.current || !loaded || clips.length === 0) return
    restored.current = true
    const top = Number(readSession(SCROLL_KEY))
    if (top > 0) window.scrollTo(0, top)
  }, [loaded, clips.length])

  useEffect(() => {
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (restored.current) writeSession(SCROLL_KEY, String(Math.round(window.scrollY)))
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [])

  const askDelete = useCallback((clip: Clip) => setDeleting(clip), [])
  const startSync = sync.start
  const syncSource = useCallback((sourceId: string) => void startSync(sourceId), [startSync])

  const hasClips = clips.length > 0

  const pickFiles = () => fileInputRef.current?.click()
  const pickFolder = () => folderInputRef.current?.click()

  return (
    <div
      className="lib"
      data-dropping={dropping || undefined}
      onDragOver={(event) => {
        if (!standalone || !event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        if (!dropping) setDropping(true)
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDropping(false)
      }}
      onDrop={(event) => {
        if (!standalone) return
        event.preventDefault()
        setDropping(false)
        const files = Array.from(event.dataTransfer.files)
        if (files.length > 0) void importFiles(files)
      }}
    >
      {standalone && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            multiple
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? [])
              event.currentTarget.value = ''
              if (files.length > 0) void importFiles(files)
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? [])
              event.currentTarget.value = ''
              if (files.length > 0) void importFiles(files)
            }}
          />
        </>
      )}
      <header className="lib-header">
        <h1 className="lib-wordmark">Prática</h1>
        <div className="lib-search" role="search">
          <label className="visually-hidden" htmlFor={searchId}>
            Search clips
          </label>
          <SearchIcon />
          <input
            id={searchId}
            className="field"
            type="search"
            placeholder="Search clips"
            value={view.search}
            onChange={(event) => change({ search: event.target.value })}
            autoComplete="off"
            enterKeyHint="search"
          />
        </div>
        <div className="lib-actions">
          {standalone ? (
            <button type="button" className="btn" onClick={() => setLocalDialogOpen(true)}>
              <SourcesIcon />
              <span>Add videos</span>
            </button>
          ) : (
            <>
              <p className="lib-offline" role="status">
                {!online && (
                  <>
                    <OfflineIcon />
                    Offline
                  </>
                )}
              </p>
              {online && mode === 'server' && (
                <>
                  <button
                    type="button"
                    className="btn"
                    disabled={sync.running || sources.length === 0}
                    onClick={() => void sync.start()}
                  >
                    <SyncIcon />
                    <span>Sync</span>
                  </button>
                  <button type="button" className="btn" onClick={() => setSourcesKind('instagram')}>
                    <SourcesIcon />
                    <span>Sources</span>
                  </button>
                  <a className="btn" href={remoteHref}>
                    <PhoneIcon />
                    <span>Remote</span>
                  </a>
                </>
              )}
            </>
          )}
        </div>
      </header>

      <div
        className="lib-sync"
        role="status"
        aria-live="polite"
        data-kind={
          standalone
            ? importing
              ? 'running'
              : importError
                ? 'error'
                : 'idle'
            : sync.view.kind
        }
      >
        {standalone ? (
          <>
            {importing && (
              <>
                <span className="lib-sync-text">
                  {importing.label}
                  {importing.total > 0 ? ` ${Math.min(importing.done + 1, importing.total)} of ${importing.total}` : ''}
                </span>
                {importing.total > 0 && (
                  <progress max={importing.total} value={importing.done} aria-label="Import progress" />
                )}
              </>
            )}
            {!importing && importError && (
              <>
                <WarningIcon />
                <span className="lib-sync-text">{importError}</span>
                <button type="button" className="btn btn-icon btn-ghost" aria-label="Dismiss" onClick={dismissImportError}>
                  <CloseIcon />
                </button>
              </>
            )}
          </>
        ) : (
          <>
            {sync.view.kind === 'running' && (
              <>
                <span className="lib-sync-text">{sync.view.message}</span>
                {sync.view.total > 0 && (
                  <progress max={sync.view.total} value={sync.view.done} aria-label="Sync progress" />
                )}
              </>
            )}
            {sync.view.kind === 'finished' && <span className="lib-sync-text">{sync.view.message}</span>}
            {sync.view.kind === 'error' && (
              <>
                <WarningIcon />
                <span className="lib-sync-text">{sync.view.message}</span>
                <button type="button" className="btn btn-icon btn-ghost" aria-label="Dismiss" onClick={sync.dismiss}>
                  <CloseIcon />
                </button>
              </>
            )}
          </>
        )}
      </div>

      {loadError && (
        <p className="lib-load-error" role="alert">
          <WarningIcon />
          {loadError}
        </p>
      )}

      <main className="lib-main">
        {loaded && !hasClips && standalone && (
          <section className="lib-empty">
            <div className="lib-empty-frames" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <h2>Add your dance videos</h2>
            <div className="lib-empty-actions">
              <button type="button" className="btn btn-tape" onClick={pickFiles}>
                Pick videos
              </button>
              <button type="button" className="btn" onClick={pickFolder}>
                Pick a folder
              </button>
              <button type="button" className="btn" onClick={() => setLocalDialogOpen(true)}>
                {extensionVersion ? 'Instagram connected' : 'Instagram extension'}
              </button>
            </div>
          </section>
        )}

        {loaded && !hasClips && !standalone && !online && (
          <section className="lib-empty">
            <h2>Not connected</h2>
          </section>
        )}

        {loaded && !standalone && online && !hasClips && sources.length === 0 && !loadError && (
          <section className="lib-empty">
            <div className="lib-empty-frames" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <h2>Add your saved dance videos</h2>
            <div className="lib-empty-actions">
              <button type="button" className="btn btn-tape" onClick={() => setSourcesKind('instagram')}>
                Add an Instagram collection
              </button>
              <button type="button" className="btn" onClick={() => setSourcesKind('folder')}>
                Add a folder
              </button>
            </div>
          </section>
        )}

        {loaded && !standalone && online && !hasClips && sources.length > 0 && (
          <section className="lib-empty">
            <h2>Nothing here yet</h2>
            <div className="lib-empty-actions">
              <button type="button" className="btn btn-tape" disabled={sync.running} onClick={() => void sync.start()}>
                <SyncIcon />
                Sync
              </button>
            </div>
          </section>
        )}

        {hasClips && (
          <>
            <div className="lib-chips" role="group" aria-label="Filter clips">
              <div className="lib-chip-set" role="group" aria-label="Source">
                <button
                  type="button"
                  className="chip"
                  aria-pressed={view.sourceId === null}
                  onClick={() => change({ sourceId: null })}
                >
                  All
                </button>
                {sources.map((source) => (
                  <button
                    key={source.id}
                    type="button"
                    className="chip"
                    aria-pressed={view.sourceId === source.id}
                    onClick={() => change({ sourceId: view.sourceId === source.id ? null : source.id })}
                  >
                    {source.name}
                    <span className="lib-chip-count">
                      {perSource.get(source.id) ?? 0}
                      <span className="visually-hidden"> clips</span>
                    </span>
                  </button>
                ))}
              </div>
              <div className="lib-chip-set" role="group" aria-label="Practice">
                {SHOW_CHIPS.map((chip) => (
                  <button
                    key={chip.value}
                    type="button"
                    className="chip"
                    aria-pressed={view.show === chip.value}
                    onClick={() => change({ show: view.show === chip.value ? null : chip.value })}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              {!standalone && (savedIds.size > 0 || view.saved) && (
                <div className="lib-chip-set" role="group" aria-label="Device">
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={view.saved}
                    onClick={() => change({ saved: !view.saved })}
                  >
                    <SavedIcon />
                    On this device
                    <span className="lib-chip-count">
                      <span className="visually-hidden">, using </span>
                      {formatBytes(totalBytes(sizes))}
                    </span>
                  </button>
                </div>
              )}
            </div>

            <div className="lib-toolbar">
              <div className="lib-toolbar-start">
                <p className="lib-count" aria-live="polite">
                  {clipCountLabel(shown.length)}
                </p>
                {showKeepAll && (
                  <button
                    type="button"
                    className={batch ? 'btn btn-ghost' : 'btn'}
                    aria-pressed={batch ? undefined : allShownSaved}
                    disabled={!batch && !allShownSaved && !online}
                    onClick={() => {
                      if (batch) cancelBatch()
                      else if (allShownSaved) setRemovingClips(shown)
                      else void saveMany(shown)
                    }}
                  >
                    {batch ? (
                      'Cancel'
                    ) : (
                      <>
                        <SavedIcon />
                        {allShownSaved
                          ? 'On this device'
                          : shown.length === 1
                            ? 'Keep on device'
                            : unsavedCount === shown.length
                              ? 'Keep all on device'
                              : `Keep ${unsavedCount} more`}
                        {allShownSaved && (
                          <span className="lib-keep-size">
                            <span className="visually-hidden">, using </span>
                            {formatBytes(shownBytes)}
                          </span>
                        )}
                      </>
                    )}
                  </button>
                )}
              </div>
              <div className="lib-sort">
                <label htmlFor={sortId}>Sort</label>
                <select
                  id={sortId}
                  className="field"
                  value={view.sort}
                  onChange={(event) => change({ sort: event.target.value as SortKey })}
                >
                  {(Object.keys(SORT_LABEL) as SortKey[]).map((key) => (
                    <option key={key} value={key}>
                      {SORT_LABEL[key]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="lib-sync lib-batch" role="status" aria-live="polite" data-kind={batch ? 'running' : batchError ? 'error' : 'idle'}>
              {batch && (
                <>
                  <span className="lib-sync-text">
                    Saving {Math.min(batch.done + 1, batch.total)} of {batch.total}
                  </span>
                  <progress max={batch.total} value={batch.done} aria-label="Saving clips to this device" />
                </>
              )}
              {!batch && batchError && (
                <>
                  <WarningIcon />
                  <span className="lib-sync-text">{batchError}</span>
                  <button type="button" className="btn btn-icon btn-ghost" aria-label="Dismiss" onClick={dismissBatchError}>
                    <CloseIcon />
                  </button>
                </>
              )}
            </div>

            {shown.length > 0 ? (
              <ul className="lib-grid" role="list">
                {shown.map((clip) => (
                  <ClipTile key={clip.id} clip={clip} onDelete={askDelete} />
                ))}
              </ul>
            ) : (
              <section className="lib-empty">
                <h2>No clips match</h2>
                {isFiltered(view) && (
                  <div className="lib-empty-actions">
                    <button type="button" className="btn" onClick={() => setView({ ...DEFAULT_VIEW, sort: view.sort })}>
                      Clear filters
                    </button>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>

      {localDialogOpen && (
        <LocalSourcesDialog
          onPickFiles={pickFiles}
          onPickFolder={pickFolder}
          onClose={() => setLocalDialogOpen(false)}
        />
      )}

      {sourcesKind && (
        <SourcesDialog
          initialKind={sourcesKind}
          syncing={sync.running}
          onSync={syncSource}
          onClose={() => setSourcesKind(null)}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Delete this clip?"
          confirmLabel="Delete clip"
          onConfirm={() => void removeClip(deleting.id)}
          onClose={() => setDeleting(null)}
        >
          {deleting.title} and its practice notes will be deleted from Prática.
          {deleting.permalink === null && ' The file in your folder stays where it is.'}
        </ConfirmDialog>
      )}

      {removingClips && (
        <ConfirmDialog
          title={
            removingClips.length === 1
              ? 'Remove from this device?'
              : `Remove ${removingClips.length} clips from this device?`
          }
          confirmLabel="Remove"
          onConfirm={() => void removeMany(removingClips.map((c) => c.id))}
          onClose={() => setRemovingClips(null)}
        >
          {removingClips.length === 1
            ? `${removingClips[0].title}, ${formatBytes(removingBytes)}`
            : `${formatBytes(removingBytes)} on this device`}
        </ConfirmDialog>
      )}
    </div>
  )
}
