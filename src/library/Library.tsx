import { useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Clip, SourceKind } from '../../shared/types'
import { canOfferExtensionSetup } from '../lib/extensionBridge'
import { formatBytes } from '../lib/format'
import { offlineSupported, totalBytes, useSaved } from '../lib/offline'
import { applyRoomSample, samplePosterColor } from '../lib/roomColor'
import { remoteHref } from '../lib/route'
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
  type SortKey,
} from './helpers'
import {
  CloseIcon,
  GridIcon,
  NextIcon,
  OfflineIcon,
  PhoneIcon,
  PlusIcon,
  SavedIcon,
  SearchIcon,
  SyncIcon,
  WarningIcon,
} from './icons'
import { LocalSourcesDialog } from './LocalSourcesDialog'
import { SourcesDialog } from './SourcesDialog'
import { useSync } from './useSync'
import './library.css'
import '../../extension/wordmark.css'

const SCROLL_KEY = 'pratica.library.scroll'

function writeSession(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value)
  } catch {
    // Nothing to do.
  }
}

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
  const searchInputRef = useRef<HTMLInputElement>(null)

  const [savedView, setView] = useState<LibraryView>(() => parseView(readSession(VIEW_KEY)))
  const [sourcesKind, setSourcesKind] = useState<SourceKind | null>(null)
  const [localDialogOpen, setLocalDialogOpen] = useState(false)
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [deleting, setDeleting] = useState<Clip | null>(null)
  const [removingClips, setRemovingClips] = useState<Clip[] | null>(null)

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
  const queuedCount = useMemo(() => clips.reduce((n, clip) => (clip.queued ? n + 1 : n), 0), [clips])
  const unsavedCount = useMemo(() => shown.reduce((n, clip) => (clip.id in sizes ? n : n + 1), 0), [shown, sizes])
  const shownBytes = useMemo(() => shown.reduce((sum, clip) => sum + (sizes[clip.id] ?? 0), 0), [shown, sizes])
  const allShownSaved = shown.length > 0 && unsavedCount === 0
  const showKeepAll = !standalone && offlineSupported() && (!!batch || (shown.length > 0 && (online || allShownSaved)))
  const removingBytes = removingClips ? removingClips.reduce((sum, clip) => sum + (sizes[clip.id] ?? 0), 0) : 0

  // Tint the room from the focused/hovered poster, defaulting to the first visible clip.
  const tintToken = useRef(0)
  const tintRoom = useCallback((posterUrl: string) => {
    const token = ++tintToken.current
    void samplePosterColor(posterUrl).then((rgb) => {
      if (tintToken.current === token) applyRoomSample(rgb)
    })
  }, [])

  const firstPoster = shown[0]?.posterUrl ?? ''
  useEffect(() => {
    if (firstPoster) tintRoom(firstPoster)
  }, [firstPoster, tintRoom])

  const useGridMode = Boolean(search.trim()) || Boolean(view.show) || view.saved

  // When viewing "All" with multiple collections and no filter, group into one horizontal strip per collection (zero duplicates).
  const collectionRows = useMemo(() => {
    if (useGridMode || view.sourceId !== null || sources.length < 2) return null
    const seen = new Set<string>()
    const rows = sources
      .map((source) => {
        const rowClips = shown.filter((c) => {
          if (seen.has(c.id) || !c.sourceIds.includes(source.id)) return false
          seen.add(c.id)
          return true
        })
        return {
          id: source.id,
          name: source.name,
          sourceId: source.id as string | null,
          clips: rowClips,
        }
      })
      .filter((row) => row.clips.length > 0)
    const ungrouped = shown.filter((c) => !seen.has(c.id))
    if (ungrouped.length > 0) {
      rows.push({ id: '__other__', name: 'Other', sourceId: null, clips: ungrouped })
    }
    return rows.length >= 2 ? rows : null
  }, [shown, sources, view.sourceId, useGridMode])

  const activeHeading = useMemo(() => {
    if (view.sourceId) return sources.find((s) => s.id === view.sourceId)?.name ?? 'Clips'
    if (view.saved) return 'On this device'
    if (view.show === 'queued') return 'Practise next'
    if (view.show) return STATUS_LABEL[view.show]
    return 'All clips'
  }, [view.sourceId, view.saved, view.show, sources])

  // Restore scroll position when coming back from a clip.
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
  const openAdd = () => (standalone ? setLocalDialogOpen(true) : setSourcesKind('instagram'))
  const totalSavedBytes = totalBytes(sizes)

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
        <h1 className="lib-wordmark wordmark">Prática</h1>

        {hasClips && (
          <nav className="lib-nav" aria-label="Collections">
            <button
              type="button"
              className="lib-nav-item"
              aria-current={view.sourceId === null && !view.saved && view.show !== 'queued' ? 'page' : undefined}
              onClick={() => change({ sourceId: null, saved: false, show: view.show === 'queued' ? null : view.show })}
            >
              <span className="lib-nav-label">
                All <span className="lib-nav-num">{clips.length}</span>
              </span>
            </button>
            {sources.map((source) => (
              <button
                key={source.id}
                type="button"
                className="lib-nav-item"
                aria-current={view.sourceId === source.id ? 'page' : undefined}
                onClick={() => change({ sourceId: view.sourceId === source.id ? null : source.id, saved: false })}
              >
                <span className="lib-nav-label">
                  {source.name}{' '}
                  <span className="lib-nav-num">{perSource.get(source.id) ?? 0}</span>
                </span>
              </button>
            ))}
          </nav>
        )}

        <div className="lib-actions">
          <div className="lib-search" data-open={mobileSearchOpen || Boolean(view.search) || undefined} role="search">
            <label className="visually-hidden" htmlFor={searchId}>
              Search clips
            </label>
            <SearchIcon />
            <input
              ref={searchInputRef}
              id={searchId}
              className="field"
              type="search"
              placeholder="Search"
              value={view.search}
              onChange={(event) => change({ search: event.target.value })}
              autoComplete="off"
              enterKeyHint="search"
            />
          </div>

          <button
            type="button"
            className="btn btn-icon lib-mobile-search-btn"
            aria-label="Search"
            aria-pressed={mobileSearchOpen}
            onClick={() => {
              setMobileSearchOpen((open) => {
                if (!open) requestAnimationFrame(() => searchInputRef.current?.focus())
                return !open
              })
            }}
          >
            <SearchIcon />
          </button>

          {standalone ? (
            <button type="button" className="btn btn-tape lib-add-btn" onClick={() => setLocalDialogOpen(true)}>
              <PlusIcon />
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
                    className="btn btn-icon lib-sync-btn"
                    aria-label="Sync"
                    title="Sync"
                    disabled={sync.running || sources.length === 0}
                    onClick={() => void sync.start()}
                  >
                    <SyncIcon />
                  </button>
                  <a className="btn btn-icon lib-remote-btn" href={remoteHref} aria-label="Remote" title="Phone remote">
                    <PhoneIcon />
                  </a>
                  <button type="button" className="btn btn-tape lib-add-btn" onClick={() => setSourcesKind('instagram')}>
                    <PlusIcon />
                    <span>Sources</span>
                  </button>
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
        data-kind={standalone ? (importing ? 'running' : importError ? 'error' : 'idle') : sync.view.kind}
      >
        {standalone ? (
          <>
            {importing && (
              <>
                <span className="lib-sync-text">
                  {importing.label}
                  {importing.total > 0 ? ` ${Math.min(importing.done + 1, importing.total)} of ${importing.total}` : ''}
                </span>
                {importing.total > 0 && <progress max={importing.total} value={importing.done} aria-label="Import progress" />}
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
                {sync.view.total > 0 && <progress max={sync.view.total} value={sync.view.done} aria-label="Sync progress" />}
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
              <button type="button" className="btn btn-raised" onClick={pickFolder}>
                Pick a folder
              </button>
              {(extensionVersion || canOfferExtensionSetup()) && (
                <button type="button" className="btn btn-raised" aria-haspopup="dialog" onClick={() => setLocalDialogOpen(true)}>
                  {extensionVersion ? 'Import from Instagram' : 'Get Instagram extension'}
                </button>
              )}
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
              <button type="button" className="btn btn-raised" onClick={() => setSourcesKind('folder')}>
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
            <div className="lib-toolbar">
              <div className="lib-toolbar-start">
                <h2 className="lib-heading">{activeHeading}</h2>
                <p className="lib-count" aria-live="polite">
                  {clipCountLabel(shown.length)}
                </p>
                {showKeepAll && (
                  <button
                    type="button"
                    className={batch ? 'btn btn-ghost' : 'btn btn-raised lib-keep-btn'}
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

              <div className="lib-toolbar-end">
                <div className="lib-filters" role="group" aria-label="Filter clips">
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={view.show === null && !view.saved}
                    onClick={() => change({ show: null, saved: false })}
                  >
                    All
                  </button>
                  {STATUSES.map((status) => (
                    <button
                      key={status}
                      type="button"
                      className="chip"
                      aria-pressed={view.show === status}
                      onClick={() => change({ show: view.show === status ? null : status })}
                    >
                      {STATUS_LABEL[status]}
                    </button>
                  ))}
                  <span className="lib-vsep" aria-hidden="true" />
                  <button
                    type="button"
                    className="chip lib-chip-desk"
                    aria-pressed={view.show === 'queued'}
                    onClick={() => change({ show: view.show === 'queued' ? null : 'queued' })}
                  >
                    <NextIcon on={view.show === 'queued'} />
                    Practise next
                    {queuedCount > 0 && <span className="lib-chip-count">{queuedCount}</span>}
                  </button>
                  {!standalone && (savedIds.size > 0 || view.saved) && (
                    <button
                      type="button"
                      className="chip lib-chip-desk"
                      aria-pressed={view.saved}
                      onClick={() => change({ saved: !view.saved })}
                    >
                      <SavedIcon />
                      On this device
                      <span className="lib-chip-count">
                        <span className="visually-hidden">, using </span>
                        {formatBytes(totalSavedBytes)}
                      </span>
                    </button>
                  )}
                </div>

                <div className="lib-sort">
                  <label className="visually-hidden" htmlFor={sortId}>
                    Sort
                  </label>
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
              collectionRows ? (
                <div className="lib-rows">
                  {collectionRows.map((row, idx) => (
                    <section key={row.id} className={idx === 0 ? 'lib-row-first' : 'lib-next-row'} aria-label={row.name}>
                      <div className="lib-row-head">
                        <div className="lib-row-title">
                          <h3>{row.name}</h3>
                          <span className="lib-row-count">{clipCountLabel(row.clips.length)}</span>
                        </div>
                        {row.sourceId && (
                          <button
                            type="button"
                            className="btn lib-row-open"
                            onClick={() => change({ sourceId: row.sourceId, saved: false })}
                          >
                            View all
                          </button>
                        )}
                      </div>
                      <ul className={idx === 0 ? 'lib-grid lib-strip' : 'lib-strip'} role="list">
                        {row.clips.map((clip) => (
                          <ClipTile key={clip.id} clip={clip} onDelete={askDelete} onFocusPoster={tintRoom} />
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              ) : (
                <ul className={useGridMode ? 'lib-grid lib-grid-wrap' : 'lib-grid lib-strip'} role="list">
                  {shown.map((clip) => (
                    <ClipTile key={clip.id} clip={clip} onDelete={askDelete} onFocusPoster={tintRoom} />
                  ))}
                </ul>
              )
            ) : (
              <section className="lib-empty">
                <h2>No clips match</h2>
                {isFiltered(view) && (
                  <div className="lib-empty-actions">
                    <button type="button" className="btn btn-raised" onClick={() => setView({ ...DEFAULT_VIEW, sort: view.sort })}>
                      Clear filters
                    </button>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>

      {/* Phone bottom tab bar, matching Tela frame e */}
      {hasClips && (
        <nav className="lib-tabbar" aria-label="Views">
          <button
            type="button"
            className="lib-tab"
            aria-current={view.show !== 'queued' && !view.saved ? 'page' : undefined}
            onClick={() => change({ show: view.show === 'queued' ? null : view.show, saved: false })}
          >
            <GridIcon />
            <span>Library</span>
          </button>
          <button
            type="button"
            className="lib-tab"
            aria-current={view.show === 'queued' ? 'page' : undefined}
            onClick={() => change({ show: view.show === 'queued' ? null : 'queued', saved: false })}
          >
            <NextIcon on={view.show === 'queued'} />
            <span>Practise next</span>
          </button>
          {standalone ? (
            <button type="button" className="lib-tab" onClick={openAdd}>
              <PlusIcon />
              <span>Add videos</span>
            </button>
          ) : (
            <button
              type="button"
              className="lib-tab"
              aria-current={view.saved ? 'page' : undefined}
              onClick={() => change({ saved: !view.saved, show: null })}
            >
              <SavedIcon />
              <span>On this device</span>
            </button>
          )}
        </nav>
      )}

      {localDialogOpen && (
        <LocalSourcesDialog onPickFiles={pickFiles} onPickFolder={pickFolder} onClose={() => setLocalDialogOpen(false)} />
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
