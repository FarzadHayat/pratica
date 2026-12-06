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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error ?? `Request failed (${res.status})`)
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T)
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
