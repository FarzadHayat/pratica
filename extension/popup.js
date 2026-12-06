const DEFAULT_URL = 'https://farzadhayat.github.io/pratica/'
const URL_KEY = 'praticaAppUrl'

const targetLabel = document.getElementById('target-label')
const sendBtn = document.getElementById('send-btn')
const cancelBtn = document.getElementById('cancel-btn')
const progressEl = document.getElementById('progress')
const statusEl = document.getElementById('status')
const urlInput = document.getElementById('app-url')
const openLink = document.getElementById('open-app')

let activeIgTabId = null
let detectedTarget = null

function updateOpenLink(url) {
  try {
    openLink.href = new URL(url || DEFAULT_URL).href
  } catch {
    openLink.href = DEFAULT_URL
  }
}

function renderJob(job) {
  sendBtn.hidden = job.running
  cancelBtn.hidden = !job.running
  sendBtn.disabled = !detectedTarget || job.running

  if (job.running && job.total > 0) {
    progressEl.hidden = false
    progressEl.max = job.total
    progressEl.value = job.done
  } else {
    progressEl.hidden = true
  }

  statusEl.dataset.kind = job.phase === 'error' ? 'error' : job.phase === 'done' ? 'done' : 'idle'
  statusEl.textContent = job.error || job.message || ''
}

async function init() {
  const stored = await chrome.storage.local.get(URL_KEY)
  const appUrl = stored[URL_KEY] || DEFAULT_URL
  urlInput.value = appUrl
  updateOpenLink(appUrl)

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab?.id && tab.url && tab.url.startsWith('https://www.instagram.com/')) {
    activeIgTabId = tab.id
    try {
      const reply = await chrome.tabs.sendMessage(tab.id, { type: 'ig-detect' })
      detectedTarget = reply?.target || null
    } catch {
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['instagram.js'] })
        const reply = await chrome.tabs.sendMessage(tab.id, { type: 'ig-detect' })
        detectedTarget = reply?.target || null
      } catch {
        detectedTarget = null
      }
    }
  }

  if (!detectedTarget) {
    targetLabel.textContent = 'Open an Instagram saved collection or reel to send it to Prática.'
  } else if (detectedTarget.kind === 'post') {
    targetLabel.textContent = 'Ready: send this reel to Prática'
  } else {
    targetLabel.textContent = `Ready: ${detectedTarget.name}`
  }

  const state = await chrome.runtime.sendMessage({ type: 'get-job' })
  renderJob(state.job)
}

urlInput.addEventListener('change', () => {
  const value = urlInput.value.trim() || DEFAULT_URL
  urlInput.value = value
  updateOpenLink(value)
  void chrome.storage.local.set({ [URL_KEY]: value })
})

sendBtn.addEventListener('click', async () => {
  if (!activeIgTabId || !detectedTarget) return
  const appUrl = urlInput.value.trim() || DEFAULT_URL
  try {
    const origin = new URL(appUrl).origin
    if (!origin.startsWith('http://localhost') && !origin.startsWith('http://127.0.0.1')) {
      const granted = await chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false)
      if (!granted) {
        statusEl.dataset.kind = 'error'
        statusEl.textContent = 'Allow access to your Prática site to send clips.'
        return
      }
    }
  } catch {
    statusEl.dataset.kind = 'error'
    statusEl.textContent = 'Enter a valid Prática address.'
    return
  }
  await chrome.storage.local.set({ [URL_KEY]: appUrl })
  void chrome.runtime.sendMessage({ type: 'start-import', igTabId: activeIgTabId, appUrl })
})

cancelBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'cancel-import' })
})

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'job-state' && msg.job) renderJob(msg.job)
})

void init()
