// Content script on Prática pages. Bridges chrome.runtime messages and same-origin window.postMessage.
(() => {
  if (globalThis.__praticaBridgeAttached) return
  globalThis.__praticaBridgeAttached = true

  const CHANNEL = 'pratica-extension'
  const VERSION = chrome.runtime.getManifest().version
  const pending = new Map()

  function postToPage(payload, transfer = []) {
    window.postMessage({ channel: CHANNEL, from: 'extension', ...payload }, window.location.origin, transfer)
  }

  function decodeBase64(b64) {
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return bytes.buffer
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return
    const data = event.data
    if (!data || typeof data !== 'object' || data.channel !== CHANNEL || data.from !== 'page') return

    if (data.type === 'ping') {
      postToPage({ type: 'hello', version: VERSION })
      return
    }
    if (data.type === 'existing-result' || data.type === 'import-ack') {
      const resolve = pending.get(data.requestId)
      if (resolve) {
        pending.delete(data.requestId)
        resolve(data)
      }
    }
  })

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false

    if (msg.type === 'bridge-ping') {
      postToPage({ type: 'hello', version: VERSION })
      sendResponse({ ok: true, version: VERSION })
      return false
    }

    if (msg.type === 'import-start' || msg.type === 'import-done' || msg.type === 'import-error') {
      postToPage(msg)
      sendResponse({ ok: true })
      return false
    }

    if (msg.type === 'check-existing') {
      const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const timer = setTimeout(() => {
        pending.delete(requestId)
        sendResponse({ existingIds: [] })
      }, 5000)
      pending.set(requestId, (reply) => {
        clearTimeout(timer)
        sendResponse({ existingIds: Array.isArray(reply.existingIds) ? reply.existingIds : [] })
      })
      postToPage({ type: 'check-existing', requestId, ids: msg.ids })
      return true
    }

    if (msg.type === 'import-clip') {
      const requestId = `imp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const timer = setTimeout(() => {
        pending.delete(requestId)
        sendResponse({ ok: false, error: 'Prática tab did not respond' })
      }, 30000)
      pending.set(requestId, (reply) => {
        clearTimeout(timer)
        sendResponse({ ok: Boolean(reply.ok), error: reply.error })
      })
      try {
        const videoBuffer = decodeBase64(msg.videoBase64)
        postToPage(
          {
            type: 'import-clip',
            requestId,
            collectionName: msg.collectionName,
            collectionUrl: msg.collectionUrl,
            clip: msg.clip,
            videoBuffer,
          },
          [videoBuffer],
        )
      } catch (err) {
        clearTimeout(timer)
        pending.delete(requestId)
        sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Decode failed' })
      }
      return true
    }

    return false
  })

  postToPage({ type: 'hello', version: VERSION })
})()
