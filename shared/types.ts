// The contract between the server (server/) and the web app (src/).
// Both sides import from here. Times are seconds as floats.

export type PracticeStatus = 'new' | 'drilling' | 'got-it'

export type SourceKind = 'instagram' | 'folder'

/** Where clips come from: an Instagram saved collection or a folder on disk. */
export interface Source {
  id: string
  kind: SourceKind
  /** Shown as the filter chip, e.g. "Zouk". */
  name: string
  /** Instagram collection URL, or an absolute folder path. */
  location: string
  clipCount: number
  /** ISO time of the last complete sync or scan, null if never. */
  lastSyncedAt: string | null
}

export interface Section {
  id: string
  name: string
  start: number
  end: number
  status: PracticeStatus
  note: string
}

/** A point in the clip the dancer wants to come back to, without a range. */
export interface ClipPrefs {
  mirror: boolean
  /** 1 = fit. Pan is a fraction of the stage, -0.5..0.5 on each axis. */
  zoom: number
  panX: number
  panY: number
  /** Last playback speed used, 0.25..1.5. */
  speed: number
}

export interface Clip {
  id: string
  /** The dancer's own name for the clip. Falls back to caption or file name. */
  title: string
  /** Original caption or file name, never edited. */
  caption: string
  /** Instagram username or folder name. */
  author: string
  /** Link back to the post, null for local files. */
  permalink: string | null
  sourceIds: string[]
  /** ISO time the post was published or the file was modified. */
  postedAt: string | null
  /** ISO time the clip first appeared in the library. */
  addedAt: string
  duration: number
  width: number
  height: number
  fps: number
  /** URL paths served by this server. */
  videoUrl: string
  posterUrl: string
  /** True once the fast-seeking practice copy exists; videoUrl then points at it. */
  optimized: boolean
  /** No longer in any Instagram collection or folder, kept because it has practice data. */
  removed: boolean
  status: PracticeStatus
  /** "Practise next" flag. */
  queued: boolean
  note: string
  sections: Section[]
  prefs: ClipPrefs
  /** ISO time the clip was last opened in the player. */
  lastPractisedAt: string | null
}

export const DEFAULT_PREFS: ClipPrefs = { mirror: false, zoom: 1, panX: 0, panY: 0, speed: 1 }

/** PATCH /api/clips/:id body. Any subset. `sections` replaces the whole list. */
export type ClipPatch = Partial<
  Pick<Clip, 'title' | 'status' | 'queued' | 'note' | 'sections' | 'lastPractisedAt'>
> & { prefs?: Partial<ClipPrefs> }

export interface LibraryResponse {
  clips: Clip[]
  sources: Source[]
}

/** POST /api/sources body. */
export interface NewSource {
  kind: SourceKind
  name: string
  location: string
}

export type SyncPhase = 'idle' | 'listing' | 'downloading' | 'processing' | 'done' | 'error'

/** GET /api/sync. One sync runs at a time. */
export interface SyncState {
  phase: SyncPhase
  sourceId: string | null
  /** Plain-language line for the UI, e.g. "Downloading 3 of 12". */
  message: string
  done: number
  total: number
  /** Clips added by the last finished run. */
  added: number
  /** Set when phase is "error". Says what to do next. */
  error: string | null
  finishedAt: string | null
}

export interface Settings {
  /** Browser whose Instagram login is used for syncing. */
  cookieBrowser: 'chromium' | 'chrome' | 'firefox' | 'brave'
  /** Tools the server found on this machine. */
  tools: { galleryDl: boolean; ffmpeg: boolean; ytDlp: boolean }
  /** https address for phones and tablets if one is set up, else null. */
  shareUrl: string | null
}

// Remote control. A phone posts commands, every open player receives them.

export type RemoteCommand =
  | { type: 'toggle' }
  | { type: 'seek'; delta: number }
  | { type: 'restart' }
  | { type: 'speed'; delta: number }
  | { type: 'speed-set'; value: number }
  | { type: 'mirror' }
  | { type: 'loop' }
  | { type: 'section'; delta: 1 | -1 }
  | { type: 'clip'; delta: 1 | -1 }

/** What the player reports so the remote can show it. POST /api/remote/state. */
export interface PlayerState {
  clipId: string | null
  title: string
  playing: boolean
  time: number
  duration: number
  speed: number
  mirror: boolean
  looping: boolean
  sectionName: string | null
}

/*
HTTP API (all JSON unless noted)

GET    /api/library                 -> LibraryResponse
PATCH  /api/clips/:id               ClipPatch -> Clip
DELETE /api/clips/:id               -> 204 (removes the clip, its files in the data dir, and its practice data;
                                       never deletes files inside a "folder" source)
GET    /api/sources                 -> Source[]
POST   /api/sources                 NewSource -> Source (400 with { error } on a bad URL or missing folder)
DELETE /api/sources/:id             -> 204 (clips stay unless they have no other source and no practice data)
POST   /api/sync                    { sourceId?: string } -> SyncState (starts a run, 409 if one is running)
GET    /api/sync                    -> SyncState
GET    /api/settings                -> Settings
PATCH  /api/settings                Partial<Pick<Settings,'cookieBrowser'>> -> Settings
POST   /api/remote/command          RemoteCommand -> 204
POST   /api/remote/state            PlayerState -> 204
GET    /api/remote/events           Server-Sent Events. Event "command" carries a RemoteCommand,
                                    event "state" carries a PlayerState. Latest state is sent on connect.
GET    /media/:clipId/video         video file, HTTP range requests supported
GET    /media/:clipId/poster.jpg    poster image
*/
