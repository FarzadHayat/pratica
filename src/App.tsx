import { useEffect } from 'react'
import { Library } from './library/Library'
import { useRoute } from './lib/route'
import { useSaved } from './lib/offline'
import { useLibrary, watchConnection } from './lib/store'
import { Player } from './player/Player'
import { Remote } from './remote/Remote'

export function App() {
  const route = useRoute()
  const load = useLibrary((s) => s.load)

  useEffect(() => {
    void useSaved.getState().init()
    void load()
    return watchConnection()
  }, [load])

  if (route.page === 'remote') return <Remote />
  if (route.page === 'player') return <Player key={route.clipId} clipId={route.clipId} />
  return <Library />
}
