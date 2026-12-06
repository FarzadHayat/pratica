// Mounts the player alone against a generated test video, for browser checks.
import { createRoot } from 'react-dom/client'
import { DEFAULT_PREFS, type Clip } from '../shared/types'
import { useSaved } from '../src/lib/offline'
import { useLibrary } from '../src/lib/store'
import { Player } from '../src/player/Player'
import '../src/styles.css'

const clip: Clip = {
  id: 'test',
  title: 'Lateral into boneca, slow count',
  caption: 'Lateral into boneca',
  author: 'kadu.e.larissa',
  permalink: 'https://www.instagram.com/reel/TEST/',
  sourceIds: [],
  postedAt: null,
  addedAt: '2026-12-01T00:00:00Z',
  duration: 20,
  width: 720,
  height: 1280,
  fps: 30,
  videoUrl: '/test-data/clip.mp4',
  posterUrl: '/test-data/poster.jpg',
  optimized: true,
  removed: false,
  status: 'new',
  queued: false,
  note: '',
  sections: [],
  prefs: DEFAULT_PREFS,
  lastPractisedAt: null,
}

useLibrary.setState({ clips: [clip], sources: [], loaded: true })
void useSaved.getState().init()
createRoot(document.getElementById('root')!).render(<Player clipId="test" />)
