import { useEffect, useRef } from 'react'

const RETRY_MS = 3000

/**
 * Keeps an EventSource to the remote stream. Before the server stops for being idle it says
 * "bye"; the stream then stays closed until someone uses the page or brings it back into view,
 * so a forgotten tab does not start the computer's server again and again.
 */
export function useRemoteEvents(
  enabled: boolean,
  handlers: { state?: (data: string) => void; command?: (data: string) => void; open?: () => void; error?: () => void },
  onWake?: () => void,
): { awake: () => boolean } {
  const handlersRef = useRef(handlers)
  handlersRef.current = handlers
  const wakeRef = useRef(onWake)
  wakeRef.current = onWake
  const awakeRef = useRef(true)

  useEffect(() => {
    if (!enabled) return
    let events: EventSource | null = null
    let retry: ReturnType<typeof setTimeout> | undefined

    const connect = () => {
      const source = new EventSource('/api/remote/events')
      events = source
      source.addEventListener('open', () => handlersRef.current.open?.())
      source.addEventListener('state', (event) => handlersRef.current.state?.((event as MessageEvent<string>).data))
      source.addEventListener('command', (event) => handlersRef.current.command?.((event as MessageEvent<string>).data))
      source.addEventListener('error', () => {
        handlersRef.current.error?.()
        // EventSource retries a dropped line by itself, but not a refused one (a 502 from the proxy).
        if (source.readyState === EventSource.CLOSED && events === source) {
          events = null
          retry = setTimeout(connect, RETRY_MS)
        }
      })
      source.addEventListener('bye', sleep)
    }

    const wake = (event: Event) => {
      if (event.type === 'visibilitychange' && document.visibilityState !== 'visible') return
      stopListening()
      awakeRef.current = true
      connect()
      wakeRef.current?.()
    }
    const wakeEvents = ['pointerdown', 'keydown'] as const
    const stopListening = () => {
      for (const type of wakeEvents) window.removeEventListener(type, wake, true)
      document.removeEventListener('visibilitychange', wake)
    }
    function sleep() {
      awakeRef.current = false
      clearTimeout(retry)
      events?.close()
      events = null
      for (const type of wakeEvents) window.addEventListener(type, wake, true)
      document.addEventListener('visibilitychange', wake)
    }

    awakeRef.current = true
    connect()
    return () => {
      stopListening()
      clearTimeout(retry)
      events?.close()
    }
  }, [enabled])

  return useRef({ awake: () => awakeRef.current }).current
}

