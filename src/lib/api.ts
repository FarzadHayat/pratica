import type {
  Clip,
  ClipPatch,
  LibraryResponse,
  NewSource,
  PlayerState,
  RemoteCommand,
  Settings,
  Source,
  SyncState,
} from '../../shared/types'

/** The server answered and said no. Anything else thrown by `request` means it was not reached. */
export class HttpError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** The computer is off, asleep or out of reach, or Prática on it is down. */
export const isUnreachable = (err: unknown) => !(err instanceof HttpError)

// The computer being off over Tailscale can make a request hang instead of failing.
const TIMEOUT_MS = 8000
// What Tailscale or a proxy answers when the computer is there but Prática is not.
const GATEWAY = new Set([502, 503, 504])

let onReach: (reachable: boolean) => void = () => {}

/** Hears whether each request reached the server. */
export function watchReach(listener: (reachable: boolean) => void) {
  onReach = listener
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      ...init,
      headers: init?.body ? { 'content-type': 'application/json' } : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    onReach(false)
    throw new Error('Not connected')
  }
  if (GATEWAY.has(res.status)) {
    onReach(false)
    throw new Error('Not connected')
  }
  // The service worker answered from the copy kept on this device.
  onReach(!res.headers.has('x-pratica-offline'))
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new HttpError(body?.error ?? `Request failed (${res.status})`, res.status)
  }
  if (res.status === 204) return undefined as T
  // A static host SPA fallback returns 200 text/html for /api/*; treat it as no server.
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) {
    throw new HttpError('No server', 404)
  }
  return (await res.json()) as T
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export const api = {
  library: () => request<LibraryResponse>('/api/library'),
  patchClip: (id: string, patch: ClipPatch) => request<Clip>(`/api/clips/${id}`, json('PATCH', patch)),
  deleteClip: (id: string) => request<void>(`/api/clips/${id}`, { method: 'DELETE' }),
  addSource: (source: NewSource) => request<Source>('/api/sources', json('POST', source)),
  deleteSource: (id: string) => request<void>(`/api/sources/${id}`, { method: 'DELETE' }),
  startSync: (sourceId?: string) => request<SyncState>('/api/sync', json('POST', { sourceId })),
  syncState: () => request<SyncState>('/api/sync'),
  settings: () => request<Settings>('/api/settings'),
  patchSettings: (patch: Partial<Pick<Settings, 'cookieBrowser'>>) =>
    request<Settings>('/api/settings', json('PATCH', patch)),
  sendCommand: (command: RemoteCommand) => request<void>('/api/remote/command', json('POST', command)),
  // keepalive lets the last report go out while the tab is closing.
  sendState: (state: PlayerState) =>
    request<void>('/api/remote/state', { ...json('POST', state), keepalive: true }),
}
