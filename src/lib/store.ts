import { create } from 'zustand'
import type { Clip, ClipPatch, Source } from '../../shared/types'
import { api } from './api'

interface LibraryStore {
  clips: Clip[]
  sources: Source[]
  loaded: boolean
  error: string | null
  load: () => Promise<void>
  /** Applies the change on screen at once, then saves it. Rolls back if the save fails. */
  patchClip: (id: string, patch: ClipPatch) => Promise<void>
  removeClip: (id: string) => Promise<void>
}

function applyPatch(clip: Clip, patch: ClipPatch): Clip {
  const { prefs, ...rest } = patch
  return { ...clip, ...rest, prefs: { ...clip.prefs, ...prefs } }
}

export const useLibrary = create<LibraryStore>((set, get) => ({
  clips: [],
  sources: [],
  loaded: false,
  error: null,
  load: async () => {
    try {
      const { clips, sources } = await api.library()
      set({ clips, sources, loaded: true, error: null })
    } catch (err) {
      set({ loaded: true, error: err instanceof Error ? err.message : String(err) })
    }
  },
  patchClip: async (id, patch) => {
    const before = get().clips
    set({ clips: before.map((c) => (c.id === id ? applyPatch(c, patch) : c)) })
    try {
      await api.patchClip(id, patch)
    } catch (err) {
      set({ clips: before, error: err instanceof Error ? err.message : String(err) })
    }
  },
  removeClip: async (id) => {
    const before = get().clips
    set({ clips: before.filter((c) => c.id !== id) })
    try {
      await api.deleteClip(id)
    } catch (err) {
      set({ clips: before, error: err instanceof Error ? err.message : String(err) })
    }
  },
}))
