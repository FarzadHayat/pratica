import { useSyncExternalStore } from 'react'

export type Route = { page: 'library' } | { page: 'player'; clipId: string } | { page: 'remote' }

function parse(hash: string): Route {
  const [, page, id] = hash.replace(/^#/, '').split('/')
  if (page === 'clip' && id) return { page: 'player', clipId: decodeURIComponent(id) }
  if (page === 'remote') return { page: 'remote' }
  return { page: 'library' }
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

let cachedHash = ''
let cachedRoute: Route = { page: 'library' }

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, () => {
    if (location.hash !== cachedHash) {
      cachedHash = location.hash
      cachedRoute = parse(cachedHash)
    }
    return cachedRoute
  })
}

export const clipHref = (clipId: string) => `#/clip/${encodeURIComponent(clipId)}`
export const libraryHref = '#/'
export const remoteHref = '#/remote'
