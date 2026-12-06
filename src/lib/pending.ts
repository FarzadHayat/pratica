// Edits waiting to reach the server. Kept on the device so practice done with the computer
// off is not lost, merged per clip (later fields win), and sent again once it is back.
import type { Clip, ClipPatch } from '../../shared/types'

export interface PendingEdit {
  clipId: string
  patch: ClipPatch
  /**
   * Goes up with every merge and never repeats (it follows the clock), so a reply for an older
   * copy, even one another tab sent, does not drop a newer edit.
   */
  rev: number
}

/** Later fields win. Prefs merge field by field, like the server does; sections replace the list. */
export function mergePatch(earlier: ClipPatch, later: ClipPatch): ClipPatch {
  const merged: ClipPatch = { ...earlier, ...later }
  if (earlier.prefs || later.prefs) merged.prefs = { ...earlier.prefs, ...later.prefs }
  return merged
}

export function applyPatch(clip: Clip, patch: ClipPatch): Clip {
  const { prefs, ...rest } = patch
  return { ...clip, ...rest, prefs: { ...clip.prefs, ...prefs } }
}

/** Adds an edit. A clip that already waits keeps its place in the queue. */
export function addEdit(queue: PendingEdit[], clipId: string, patch: ClipPatch): PendingEdit[] {
  const rev = Math.max(queue.reduce((max, edit) => Math.max(max, edit.rev), 0) + 1, Date.now())
  const index = queue.findIndex((edit) => edit.clipId === clipId)
  if (index === -1) return [...queue, { clipId, patch, rev }]
  return queue.map((edit, i) => (i === index ? { clipId, patch: mergePatch(edit.patch, patch), rev } : edit))
}

/** Drops an edit the server took, unless it changed while on its way. */
export function settle(queue: PendingEdit[], sent: PendingEdit): PendingEdit[] {
  return queue.filter((edit) => !(edit.clipId === sent.clipId && edit.rev === sent.rev))
}

export function dropClip(queue: PendingEdit[], clipId: string): PendingEdit[] {
  return queue.filter((edit) => edit.clipId !== clipId)
}

/** Lays the waiting edits over clips from the server or from the copy on this device. */
export function applyEdits(clips: Clip[], queue: PendingEdit[]): Clip[] {
  if (queue.length === 0) return clips
  const byClip = new Map(queue.map((edit) => [edit.clipId, edit.patch]))
  return clips.map((clip) => {
    const patch = byClip.get(clip.id)
    return patch ? applyPatch(clip, patch) : clip
  })
}

/** Reads a stored queue, skipping anything that does not look like one. */
export function parseQueue(raw: string | null): PendingEdit[] {
  if (!raw) return []
  try {
    const data: unknown = JSON.parse(raw)
    if (!Array.isArray(data)) return []
    return data.filter(
      (item): item is PendingEdit =>
        !!item &&
        typeof item === 'object' &&
        typeof item.clipId === 'string' &&
        typeof item.rev === 'number' &&
        !!item.patch &&
        typeof item.patch === 'object',
    )
  } catch {
    return []
  }
}

export interface QueueStore {
  read: () => PendingEdit[]
  write: (queue: PendingEdit[]) => void
}

/**
 * What happened to one edit: the server took it, said no to it, could not be reached, or
 * failed in a way worth trying again later (a server error).
 */
export type SendResult = 'sent' | 'rejected' | 'unreachable' | 'later'

export interface ReplayResult {
  sent: number
  rejected: string[]
  /** Clips whose edits stay for a later try. */
  later: string[]
  unreachable: boolean
}

/**
 * Sends waiting edits one at a time, oldest first, until none are left or the server is out
 * of reach. The queue is read again after every reply, so edits made meanwhile go out too.
 * An edit put off for later is skipped for the rest of this round, so it never blocks the others.
 */
export async function replay(store: QueueStore, send: (edit: PendingEdit) => Promise<SendResult>): Promise<ReplayResult> {
  let sent = 0
  const rejected: string[] = []
  const later: string[] = []
  for (;;) {
    const next = store.read().find((edit) => !later.includes(edit.clipId))
    if (!next) return { sent, rejected, later, unreachable: false }
    const result = await send(next)
    if (result === 'unreachable') return { sent, rejected, later, unreachable: true }
    if (result === 'sent') {
      sent++
      store.write(settle(store.read(), next))
    } else if (result === 'later') later.push(next.clipId)
    else {
      rejected.push(next.clipId)
      store.write(dropClip(store.read(), next.clipId))
    }
  }
}
