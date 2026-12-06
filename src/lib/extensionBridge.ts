// Secure window.postMessage bridge between the Prática web app and the companion browser extension.
// Strictly validates event.origin === window.location.origin and event.source === window, and
// validates every incoming payload field before importing.

export const BRIDGE_CHANNEL = 'pratica-extension'

/** The unpacked ZIP install flow is supported on desktop browsers. */
export function canOfferExtensionSetup(): boolean {
  const browser = navigator as Navigator & { userAgentData?: { platform?: string } }
  const platform = browser.userAgentData?.platform || browser.platform
  const mobile = /Android|iPhone|iPad|iPod/i.test(`${platform} ${browser.userAgent}`)
  const iPadInDesktopMode = browser.platform === 'MacIntel' && browser.maxTouchPoints > 1
  return !mobile && !iPadInDesktopMode
}

export interface ExtensionClipPayload {
  id: string
  caption: string
  author: string
  permalink: string | null
  postedAt: string | null
  mimeType: string
  posterDataUrl: string
}

export interface ExtensionImportMessage {
  requestId: string
  collectionName: string
  collectionUrl: string
  clip: ExtensionClipPayload
  videoBuffer: ArrayBuffer
}

export interface ExtensionHandlers {
  onHello: (version: string) => void
  onImportStart: (info: { collectionName: string; total: number }) => void
  onImportClip: (msg: ExtensionImportMessage) => Promise<void>
  onImportDone: (info: { added: number; skipped: number }) => void
  onImportError: (message: string) => void
  getExistingIds: (ids: string[]) => string[]
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'
const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.slice(0, max) : '')

function parseClipPayload(raw: unknown): ExtensionClipPayload | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id, 120).trim()
  if (!id || !/^[a-zA-Z0-9._-]+$/.test(id)) return null
  const permalinkRaw = typeof raw.permalink === 'string' ? raw.permalink.trim() : null
  const permalink = permalinkRaw && /^https:\/\/(www\.)?instagram\.com\//.test(permalinkRaw) ? permalinkRaw : null
  const posterRaw = typeof raw.posterDataUrl === 'string' ? raw.posterDataUrl : ''
  const posterDataUrl = posterRaw.startsWith('data:image/') && posterRaw.length <= 250_000 ? posterRaw : ''
  const mimeRaw = str(raw.mimeType, 80)
  const mimeType = mimeRaw.startsWith('video/') ? mimeRaw : 'video/mp4'
  return {
    id,
    caption: str(raw.caption, 4000),
    author: str(raw.author, 120),
    permalink,
    postedAt: typeof raw.postedAt === 'string' ? raw.postedAt.slice(0, 64) : null,
    mimeType,
    posterDataUrl,
  }
}

function postToExtension(payload: Record<string, unknown>) {
  if (typeof window === 'undefined') return
  // Explicit same-origin targetOrigin: never use '*'.
  window.postMessage({ channel: BRIDGE_CHANNEL, from: 'page', ...payload }, window.location.origin)
}

export function attachExtensionBridge(handlers: ExtensionHandlers): () => void {
  if (typeof window === 'undefined') return () => {}

  const onMessage = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return
    const data = event.data
    if (!isRecord(data) || data.channel !== BRIDGE_CHANNEL || data.from !== 'extension') return

    switch (data.type) {
      case 'hello':
        handlers.onHello(str(data.version, 32) || '1.0')
        break
      case 'import-start':
        handlers.onImportStart({
          collectionName: str(data.collectionName, 80) || 'Instagram',
          total: typeof data.total === 'number' && data.total >= 0 ? Math.floor(data.total) : 0,
        })
        break
      case 'check-existing': {
        const requestId = str(data.requestId, 80)
        const ids = Array.isArray(data.ids) ? data.ids.filter((id): id is string => typeof id === 'string').slice(0, 2000) : []
        if (!requestId) return
        const existingIds = handlers.getExistingIds(ids)
        postToExtension({ type: 'existing-result', requestId, existingIds })
        break
      }
      case 'import-clip': {
        const requestId = str(data.requestId, 80)
        const clip = parseClipPayload(data.clip)
        const buffer = data.videoBuffer
        if (!requestId || !clip || !(buffer instanceof ArrayBuffer) || buffer.byteLength === 0) {
          if (requestId) postToExtension({ type: 'import-ack', requestId, ok: false, error: 'Invalid clip data' })
          return
        }
        const collectionName = str(data.collectionName, 80).trim() || 'Instagram'
        const collectionUrl = str(data.collectionUrl, 300).trim() || 'https://www.instagram.com/'
        void handlers
          .onImportClip({ requestId, collectionName, collectionUrl, clip, videoBuffer: buffer })
          .then(
            () => postToExtension({ type: 'import-ack', requestId, ok: true }),
            (err) =>
              postToExtension({
                type: 'import-ack',
                requestId,
                ok: false,
                error: err instanceof Error ? err.message : 'Could not save clip',
              }),
          )
        break
      }
      case 'import-done':
        handlers.onImportDone({
          added: typeof data.added === 'number' ? data.added : 0,
          skipped: typeof data.skipped === 'number' ? data.skipped : 0,
        })
        break
      case 'import-error':
        handlers.onImportError(str(data.message, 300) || 'Import stopped')
        break
    }
  }

  window.addEventListener('message', onMessage)
  postToExtension({ type: 'ping' })
  return () => window.removeEventListener('message', onMessage)
}
