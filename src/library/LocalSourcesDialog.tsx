import { useEffect, useId, useRef, useState } from 'react'
import type { Source } from '../../shared/types'
import { canOfferExtensionSetup } from '../lib/extensionBridge'
import { formatBytes } from '../lib/format'
import { totalBytes, useSaved } from '../lib/offline'
import { useLibrary } from '../lib/store'
import { KIND_LABEL, clipCountLabel } from './helpers'
import { CloseIcon } from './icons'

interface Props {
  onPickFiles: () => void
  onPickFolder: () => void
  onClose: () => void
}

/** Standalone (zero-backend) Sources & Add Videos dialog. */
export function LocalSourcesDialog({ onPickFiles, onPickFolder, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const sources = useLibrary((s) => s.sources)
  const extensionVersion = useLibrary((s) => s.extensionVersion)
  const sizes = useSaved((s) => s.sizes)
  const id = useId()
  const used = totalBytes(sizes)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || dialog.open) return
    dialog.showModal()
  }, [])

  return (
    <dialog ref={ref} className="sheet lib-sources" aria-labelledby={`${id}-title`} closedby="any" onClose={onClose}>
      <div className="lib-sources-head">
        <h1 id={`${id}-title`}>Add videos</h1>
        <form method="dialog">
          <button className="btn btn-icon btn-ghost" aria-label="Close">
            <CloseIcon />
          </button>
        </form>
      </div>

      <div className="lib-local-actions">
        <button
          type="button"
          className="btn btn-tape"
          onClick={() => {
            ref.current?.close()
            onPickFiles()
          }}
        >
          Pick videos
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            ref.current?.close()
            onPickFolder()
          }}
        >
          Pick a folder
        </button>
      </div>
      <p className="lib-help">Videos stay in this browser. Nothing is uploaded.</p>

      {(extensionVersion || canOfferExtensionSetup()) && (
        <div className="lib-settings">
          <h2>Instagram collections</h2>
          {extensionVersion ? (
            <>
              <p className="lib-ext-ready">
                Extension connected (v{extensionVersion}). Open a saved collection or reel on Instagram and click the Prática icon.
              </p>
              <div>
                <a className="btn" href="https://www.instagram.com/" target="_blank" rel="noreferrer">
                  Open Instagram
                </a>
              </div>
            </>
          ) : (
            <>
              <p className="lib-help">Import your saved Instagram videos with desktop Chrome, Chromium, Brave, or Edge.</p>
              <div>
                <a className="btn btn-raised" href={`${import.meta.env.BASE_URL}pratica-extension.zip`} download>
                  Download extension (ZIP)
                </a>
              </div>
              <ol className="lib-ext-steps" role="list">
                <li>Unzip the download to get the <code>pratica-extension</code> folder.</li>
                <li>Open your browser’s Extensions page. In Chrome, type <code>chrome://extensions</code> in the address bar.</li>
                <li>Turn on <strong>Developer mode</strong>, click <strong>Load unpacked</strong>, and select the unzipped folder.</li>
                <li>Open a saved collection or reel on Instagram. Click the Prática extension icon, then <strong>Send to Prática</strong>.</li>
              </ol>
            </>
          )}
        </div>
      )}

      {sources.length > 0 && (
        <div className="lib-settings">
          <div className="lib-sources-head">
            <h2>Collections on this device</h2>
            {used > 0 && <span className="lib-help">{formatBytes(used)}</span>}
          </div>
          <ul className="lib-source-list" role="list">
            {sources.map((source) => (
              <LocalSourceRow key={source.id} source={source} />
            ))}
          </ul>
        </div>
      )}
    </dialog>
  )
}

function LocalSourceRow({ source }: { source: Source }) {
  const removeSource = useLibrary((s) => s.removeSource)
  const [confirming, setConfirming] = useState(false)
  const removeRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const cameBack = useRef(false)

  useEffect(() => {
    if (confirming) cancelRef.current?.focus()
    else if (cameBack.current) removeRef.current?.focus()
    cameBack.current = confirming
  }, [confirming])

  if (confirming) {
    return (
      <li className="lib-source lib-source-confirm">
        <p>
          <strong>Remove {source.name}?</strong> Clips with practice notes are kept.
        </p>
        <div className="lib-source-actions">
          <button type="button" className="btn btn-tape" onClick={() => void removeSource(source.id)}>
            Remove
          </button>
          <button ref={cancelRef} type="button" className="btn" onClick={() => setConfirming(false)}>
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
        </span>
      </div>
      <div className="lib-source-actions">
        <button ref={removeRef} type="button" className="btn btn-ghost" onClick={() => setConfirming(true)}>
          Remove
        </button>
      </div>
    </li>
  )
}
