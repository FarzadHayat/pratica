// Storage: the SQLite database plus the files Prática owns inside the data dir.
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DEFAULT_PREFS } from '../shared/types.ts'
import type { Clip, ClipPrefs, PracticeStatus, Section, Settings, Source, SourceKind } from '../shared/types.ts'

export interface ClipRow {
  id: string
  kind: SourceKind
  /** Folder clips: absolute path of the user's file. Instagram clips: file name inside media/. */
  path: string
  size: number | null
  mtime: number | null
  title: string | null
  caption: string
  author: string
  permalink: string | null
  posted_at: string | null
  added_at: string
  duration: number
  width: number
  height: number
  fps: number
  optimized: number
  removed: number
  status: PracticeStatus
  queued: number
  note: string
  sections: string
  prefs: string
  last_practised_at: string | null
}

export interface SourceRow {
  id: string
  kind: SourceKind
  name: string
  location: string
  last_synced_at: string | null
}

export type NewClipRow = Pick<
  ClipRow,
  | 'id'
  | 'kind'
  | 'path'
  | 'size'
  | 'mtime'
  | 'caption'
  | 'author'
  | 'permalink'
  | 'posted_at'
  | 'duration'
  | 'width'
  | 'height'
  | 'fps'
>

const MIGRATIONS = [
  `CREATE TABLE sources (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     name TEXT NOT NULL,
     location TEXT NOT NULL UNIQUE,
     last_synced_at TEXT
   );
   CREATE TABLE clips (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     path TEXT NOT NULL,
     size INTEGER,
     mtime REAL,
     title TEXT,
     caption TEXT NOT NULL DEFAULT '',
     author TEXT NOT NULL DEFAULT '',
     permalink TEXT,
     posted_at TEXT,
     added_at TEXT NOT NULL,
     duration REAL NOT NULL DEFAULT 0,
     width INTEGER NOT NULL DEFAULT 0,
     height INTEGER NOT NULL DEFAULT 0,
     fps REAL NOT NULL DEFAULT 0,
     optimized INTEGER NOT NULL DEFAULT 0,
     removed INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'new',
     queued INTEGER NOT NULL DEFAULT 0,
     note TEXT NOT NULL DEFAULT '',
     sections TEXT NOT NULL DEFAULT '[]',
     prefs TEXT NOT NULL DEFAULT '{}',
     last_practised_at TEXT
   );
   CREATE INDEX clips_path ON clips (path);
   CREATE TABLE clip_sources (
     clip_id TEXT NOT NULL REFERENCES clips (id) ON DELETE CASCADE,
     source_id TEXT NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
     first_seen TEXT NOT NULL,
     removed_at TEXT,
     PRIMARY KEY (clip_id, source_id)
   );
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   -- Clips the dancer deleted. A later sync must not bring them back.
   CREATE TABLE deleted_clips (id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL);`,
]

const BROWSERS: Settings['cookieBrowser'][] = ['chromium', 'chrome', 'firefox', 'brave']
export const isCookieBrowser = (v: unknown): v is Settings['cookieBrowser'] =>
  BROWSERS.includes(v as Settings['cookieBrowser'])

const now = () => new Date().toISOString()

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

/** First line of the caption, short enough to sit in a list. */
function defaultTitle(row: ClipRow): string {
  const line = row.caption.split('\n').find((l) => l.trim())?.trim() ?? ''
  if (!line) return row.author || 'Untitled'
  return line.length > 80 ? `${line.slice(0, 77).trimEnd()}...` : line
}

export function hasPracticeData(row: ClipRow): boolean {
  return row.sections !== '[]' || row.note.trim() !== '' || row.status !== 'new' || row.queued === 1
}

export type Store = ReturnType<typeof openStore>

export function openStore(dataDir: string) {
  const dirs = {
    media: join(dataDir, 'media'),
    posters: join(dataDir, 'posters'),
    optimized: join(dataDir, 'optimized'),
  }
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true })
  for (const name of readdirSync(dirs.optimized)) {
    if (name.endsWith('.tmp')) rmSync(join(dirs.optimized, name), { force: true })
  }

  const db = new DatabaseSync(join(dataDir, 'practica.db'))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;')
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec(`BEGIN; ${MIGRATIONS[v]}; PRAGMA user_version = ${v + 1}; COMMIT;`)
  }

  const all = <T>(sql: string, ...params: (string | number | null)[]) => db.prepare(sql).all(...params) as unknown as T[]
  const get = <T>(sql: string, ...params: (string | number | null)[]) =>
    db.prepare(sql).get(...params) as unknown as T | undefined
  const run = (sql: string, ...params: (string | number | null)[]) => db.prepare(sql).run(...params)

  const posterPath = (id: string) => join(dirs.posters, `${id}.jpg`)
  const optimizedPath = (id: string) => join(dirs.optimized, `${id}.mp4`)
  /** Where the original video is. Instagram files are pinned inside media/. */
  const originalPath = (row: Pick<ClipRow, 'kind' | 'path'>) =>
    row.kind === 'folder' ? row.path : join(dirs.media, basename(row.path))

  const getClipRow = (id: string) => get<ClipRow>('SELECT * FROM clips WHERE id = ?', id)

  function toClip(row: ClipRow, sourceIds: string[]): Clip {
    const optimized = row.optimized === 1
    return {
      id: row.id,
      title: row.title || defaultTitle(row),
      caption: row.caption,
      author: row.author,
      permalink: row.permalink,
      sourceIds,
      postedAt: row.posted_at,
      addedAt: row.added_at,
      duration: row.duration,
      width: row.width,
      height: row.height,
      fps: row.fps,
      // The version changes with the file behind it, so a browser never mixes the two.
      videoUrl: `/media/${row.id}/video?v=${optimized ? 1 : 0}`,
      posterUrl: `/media/${row.id}/poster.jpg`,
      optimized,
      removed: row.removed === 1,
      status: row.status,
      queued: row.queued === 1,
      note: row.note,
      sections: parseJson<Section[]>(row.sections, []),
      prefs: { ...DEFAULT_PREFS, ...parseJson<Partial<ClipPrefs>>(row.prefs, {}) },
      lastPractisedAt: row.last_practised_at,
    }
  }

  const activeSourceIds = (clipId: string) =>
    all<{ source_id: string }>(
      'SELECT source_id FROM clip_sources WHERE clip_id = ? AND removed_at IS NULL ORDER BY first_seen',
      clipId,
    ).map((r) => r.source_id)

  /** Deletes the clip and every file Prática made for it. Never touches a file in a folder source. */
  function dropClip(row: ClipRow) {
    rmSync(posterPath(row.id), { force: true })
    rmSync(optimizedPath(row.id), { force: true })
    if (row.kind === 'instagram') rmSync(originalPath(row), { force: true })
    run('DELETE FROM clips WHERE id = ?', row.id)
  }

  /** A clip that just lost a source: keep it flagged if it has practice data, else drop it. */
  function settleOrphan(clipId: string) {
    const row = getClipRow(clipId)
    if (!row || activeSourceIds(clipId).length > 0) return
    if (hasPracticeData(row)) run('UPDATE clips SET removed = 1 WHERE id = ?', clipId)
    else dropClip(row)
  }

  return {
    dataDir,
    dirs,
    posterPath,
    optimizedPath,
    originalPath,
    getClipRow,
    all,
    get,
    run,

    close: () => db.close(),

    getClip(id: string): Clip | undefined {
      const row = getClipRow(id)
      return row && toClip(row, activeSourceIds(id))
    },

    listClips(): Clip[] {
      const bySource = new Map<string, string[]>()
      for (const m of all<{ clip_id: string; source_id: string }>(
        'SELECT clip_id, source_id FROM clip_sources WHERE removed_at IS NULL ORDER BY first_seen',
      )) {
        bySource.set(m.clip_id, [...(bySource.get(m.clip_id) ?? []), m.source_id])
      }
      return all<ClipRow>('SELECT * FROM clips ORDER BY added_at DESC, rowid DESC').map((row) =>
        toClip(row, bySource.get(row.id) ?? []),
      )
    },

    listSourceRows: () => all<SourceRow>('SELECT * FROM sources ORDER BY rowid'),
    getSourceRow: (id: string) => get<SourceRow>('SELECT * FROM sources WHERE id = ?', id),

    listSources(): Source[] {
      return all<SourceRow & { clip_count: number }>(
        `SELECT s.*, (
           SELECT COUNT(*) FROM clip_sources m JOIN clips c ON c.id = m.clip_id
           WHERE m.source_id = s.id AND m.removed_at IS NULL AND c.removed = 0
         ) AS clip_count
         FROM sources s ORDER BY s.rowid`,
      ).map((s) => ({
        id: s.id,
        kind: s.kind,
        name: s.name,
        location: s.location,
        clipCount: s.clip_count,
        lastSyncedAt: s.last_synced_at,
      }))
    },

    insertClip(clip: NewClipRow) {
      run(
        `INSERT INTO clips (id, kind, path, size, mtime, caption, author, permalink, posted_at, added_at,
                            duration, width, height, fps)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        clip.id,
        clip.kind,
        clip.path,
        clip.size,
        clip.mtime,
        clip.caption,
        clip.author,
        clip.permalink,
        clip.posted_at,
        now(),
        clip.duration,
        clip.width,
        clip.height,
        clip.fps,
      )
    },

    /** Records that these clips are in the source right now. Ids without a clip are ignored. */
    markSeen(sourceId: string, clipIds: Iterable<string>) {
      for (const id of clipIds) {
        if (!getClipRow(id)) continue
        run(
          `INSERT INTO clip_sources (clip_id, source_id, first_seen) VALUES (?, ?, ?)
           ON CONFLICT (clip_id, source_id) DO UPDATE SET removed_at = NULL`,
          id,
          sourceId,
          now(),
        )
        run('UPDATE clips SET removed = 0 WHERE id = ?', id)
      }
    },

    /** Clips that are in the source right now. */
    memberIds: (sourceId: string) =>
      all<{ clip_id: string }>('SELECT clip_id FROM clip_sources WHERE source_id = ? AND removed_at IS NULL', sourceId).map(
        (r) => r.clip_id,
      ),

    /** Only call with a complete listing: clips of the source that are not in it leave the source. */
    markMissing(sourceId: string, seen: Set<string>) {
      const members = all<{ clip_id: string }>(
        'SELECT clip_id FROM clip_sources WHERE source_id = ? AND removed_at IS NULL',
        sourceId,
      )
      for (const { clip_id } of members) {
        if (seen.has(clip_id)) continue
        run('UPDATE clip_sources SET removed_at = ? WHERE clip_id = ? AND source_id = ?', now(), clip_id, sourceId)
        settleOrphan(clip_id)
      }
    },

    /** The dancer deleted the clip. It stays gone even if a later sync finds it again. */
    deleteClip(id: string): boolean {
      const row = getClipRow(id)
      if (!row) return false
      dropClip(row)
      run('INSERT OR REPLACE INTO deleted_clips (id, deleted_at) VALUES (?, ?)', id, now())
      return true
    },

    isDeleted: (id: string) => get('SELECT 1 FROM deleted_clips WHERE id = ?', id) !== undefined,

    deleteSource(id: string): boolean {
      const members = all<{ clip_id: string }>('SELECT clip_id FROM clip_sources WHERE source_id = ?', id)
      if (run('DELETE FROM sources WHERE id = ?', id).changes === 0) return false
      for (const { clip_id } of members) settleOrphan(clip_id)
      return true
    },

    touchSource: (id: string) => run('UPDATE sources SET last_synced_at = ? WHERE id = ?', now(), id),

    getSetting: (key: string) => get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value,
    setSetting: (key: string, value: string) =>
      run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value),

    cookieBrowser(): Settings['cookieBrowser'] {
      const value = get<{ value: string }>("SELECT value FROM settings WHERE key = 'cookieBrowser'")?.value
      return isCookieBrowser(value) ? value : 'chromium'
    },
  }
}
