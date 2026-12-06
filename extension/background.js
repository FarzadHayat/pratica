// Extension background worker. Coordinates reading a collection from the Instagram tab,
// downloading videos without CORS blocks, and transferring them into the Prática tab.

const DEFAULT_APP_URL = 'https://farzadhayat.github.io/pratica/'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const jitter = (min, max) => min + Math.random() * (max - min)

let job = {
  running: false,
  phase: 'idle',
  message: '',
  done: 0,
  total: 0,
  added: 0,
  skipped: 0,
  error: null,
}
let cancelled = false
let activeIgTabId = null

function updateJob(patch) {
  job = { ...job, ...patch }
  chrome.runtime.sendMessage({ type: 'job-state', job }).catch(() => {})
}

function bufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  const chunk = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

async function fetchAsDataUrl(url) {
  if (!url) return ''
  try {
    const res = await fetch(url)
    if (!res.ok) return ''
    const type = res.headers.get('content-type') || 'image/jpeg'
    const buf = await res.arrayBuffer()
    if (buf.byteLength > 180_000) return ''
    return `data:${type};base64,${bufferToBase64(buf)}`
  } catch {
    return ''
  }
}

async function waitForTabLoad(tabId) {
  const tab = await chrome.tabs.get(tabId)
  if (tab.status === 'complete') return
  await new Promise((resolve) => {
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(onUpdated)
        resolve()
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated)
    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated)
      resolve()
    }, 15000)
  })
}

async function ensurePraticaTab(appUrl) {
  const parsed = new URL(appUrl)
  const prefix = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`
  const tabs = await chrome.tabs.query({})
  let tab = tabs.find((t) => {
    try {
      if (!t.url) return false
      const u = new URL(t.url)
      if (u.origin !== parsed.origin) return false
      if (parsed.pathname === '/' || parsed.pathname === '') return true
      const path = `${u.origin}${u.pathname.replace(/\/+$/, '')}`
      return path === prefix || path.startsWith(`${prefix}/`)
    } catch {
      return false
    }
  })

  if (!tab) {
    tab = await chrome.tabs.create({ url: appUrl, active: false })
    await waitForTabLoad(tab.id)
  }

  // Ensure bridge.js is injected even on custom domains not listed in manifest content_scripts.
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'bridge-ping' })
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['bridge.js'] })
    await sleep(250)
    await chrome.tabs.sendMessage(tab.id, { type: 'bridge-ping' })
  }
  return tab.id
}

async function runImport(igTabId, rawAppUrl) {
  if (job.running) return
  cancelled = false
  activeIgTabId = igTabId

  let appUrl = DEFAULT_APP_URL
  try {
    appUrl = new URL(rawAppUrl || DEFAULT_APP_URL).href
  } catch {
    updateJob({ running: false, phase: 'error', error: 'Enter a valid Prática URL (for example http://localhost:4747).' })
    return
  }

  let praticaTabId = null
  updateJob({
    running: true,
    phase: 'listing',
    message: 'Reading videos from Instagram...',
    done: 0,
    total: 0,
    added: 0,
    skipped: 0,
    error: null,
  })

  try {
    const listed = await chrome.tabs.sendMessage(igTabId, { type: 'ig-list' })
    if (!listed?.ok) throw new Error(listed?.error || 'Could not read Instagram page')
    if (cancelled) {
      updateJob({ running: false, phase: 'idle', message: 'Cancelled' })
      return
    }

    const { target, clips } = listed
    if (!clips || clips.length === 0) {
      updateJob({ running: false, phase: 'done', message: 'No video clips found here', done: 0, total: 0, added: 0, skipped: 0 })
      return
    }

    updateJob({ phase: 'connecting', message: 'Connecting to Prática...' })
    praticaTabId = await ensurePraticaTab(appUrl)

    const existingReply = await chrome.tabs.sendMessage(praticaTabId, {
      type: 'check-existing',
      ids: clips.map((c) => c.id),
    })
    const existing = new Set(existingReply?.existingIds || [])
    const todo = clips.filter((c) => !existing.has(c.id))
    const skipped = clips.length - todo.length

    if (todo.length === 0) {
      updateJob({
        running: false,
        phase: 'done',
        message: `All ${clips.length} clips are already in Prática`,
        done: clips.length,
        total: clips.length,
        added: 0,
        skipped,
      })
      return
    }

    await chrome.tabs.sendMessage(praticaTabId, {
      type: 'import-start',
      collectionName: target.name,
      collectionUrl: target.url,
      total: todo.length,
    })

    let added = 0
    for (let i = 0; i < todo.length; i++) {
      if (cancelled) break
      const clip = todo[i]
      updateJob({
        phase: 'downloading',
        message: `Saving ${i + 1} of ${todo.length}`,
        done: i,
        total: todo.length,
        added,
        skipped,
      })

      const res = await fetch(clip.videoUrl)
      if (res.status === 429) throw new Error('Instagram asked us to slow down (429). Try again later.')
      if (!res.ok) throw new Error(`Could not download clip (${res.status})`)
      const videoBuf = await res.arrayBuffer()
      if (cancelled) break

      const posterDataUrl = await fetchAsDataUrl(clip.posterUrl)
      if (cancelled) break

      const ack = await chrome.tabs.sendMessage(praticaTabId, {
        type: 'import-clip',
        collectionName: target.name,
        collectionUrl: target.url,
        clip: {
          id: clip.id,
          caption: clip.caption,
          author: clip.author,
          permalink: clip.permalink,
          postedAt: clip.postedAt,
          mimeType: res.headers.get('content-type') || 'video/mp4',
          posterDataUrl,
        },
        videoBase64: bufferToBase64(videoBuf),
      })

      if (!ack?.ok) throw new Error(ack?.error || 'Prática could not save that clip')
      added++
      updateJob({ done: added, added })
      if (i + 1 < todo.length && !cancelled) await sleep(jitter(1200, 2500))
    }

    await chrome.tabs.sendMessage(praticaTabId, { type: 'import-done', added, skipped }).catch(() => {})
    updateJob({
      running: false,
      phase: cancelled ? 'idle' : 'done',
      message: cancelled
        ? `Stopped after saving ${added} clip${added === 1 ? '' : 's'}`
        : `Saved ${added} clip${added === 1 ? '' : 's'}${skipped > 0 ? ` (${skipped} already there)` : ''}`,
      done: added,
      total: todo.length,
      added,
      skipped,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (praticaTabId) {
      await chrome.tabs.sendMessage(praticaTabId, { type: 'import-error', message }).catch(() => {})
    }
    updateJob({ running: false, phase: 'error', error: message, message: '' })
  } finally {
    activeIgTabId = null
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false
  if (msg.type === 'get-job') {
    sendResponse({ job })
    return false
  }
  if (msg.type === 'start-import') {
    void runImport(msg.igTabId, msg.appUrl)
    sendResponse({ ok: true })
    return false
  }
  if (msg.type === 'cancel-import') {
    cancelled = true
    if (activeIgTabId) chrome.tabs.sendMessage(activeIgTabId, { type: 'ig-cancel' }).catch(() => {})
    sendResponse({ ok: true })
    return false
  }
  return false
})
