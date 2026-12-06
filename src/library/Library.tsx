import { useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Clip, SourceKind } from '../../shared/types'
import { remoteHref } from '../lib/route'
import { formatBytes } from '../lib/format'
import { totalBytes, useSaved } from '../lib/offline'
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
import { SourcesDialog } from './SourcesDialog'
import { useSync } from './useSync'
import './library.css'

const SCROLL_KEY = 'practica.library.scroll'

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
  const clips = useLibrary((s) => s.clips)
  const sources = useLibrary((s) => s.sources)
  const loaded = useLibrary((s) => s.loaded)
  const loadError = useLibrary((s) => s.error)
  const removeClip = useLibrary((s) => s.removeClip)
  const online = useLibrary((s) => s.online)
  const sizes = useSaved((s) => s.sizes)
  const savedIds = useMemo(() => new Set(Object.keys(sizes)), [sizes])
  const sync = useSync()
  const searchId = useId()
  const sortId = useId()

  const [savedView, setView] = useState<LibraryView>(() => parseView(readSession(VIEW_KEY)))
  const [sourcesKind, setSourcesKind] = useState<SourceKind | null>(null)
  const [deleting, setDeleting] = useState<Clip | null>(null)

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

  return (
    <div className="lib">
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
          <p className="lib-offline" role="status">
            {!online && (
              <>
                <OfflineIcon />
                Offline
              </>
            )}
          </p>
          {online && (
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
        </div>
      </header>

      <div className="lib-sync" role="status" aria-live="polite" data-kind={sync.view.kind}>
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
      </div>

      {loadError && (
        <p className="lib-load-error" role="alert">
          <WarningIcon />
          {loadError}
        </p>
      )}

      <main className="lib-main">
        {loaded && !hasClips && !online && (
          <section className="lib-empty">
            <h2>Not connected</h2>
          </section>
        )}

        {loaded && online && !hasClips && sources.length === 0 && !loadError && (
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

        {loaded && online && !hasClips && sources.length > 0 && (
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
              {(savedIds.size > 0 || view.saved) && (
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
              <p className="lib-count" aria-live="polite">
                {clipCountLabel(shown.length)}
              </p>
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
    </div>
  )
}
