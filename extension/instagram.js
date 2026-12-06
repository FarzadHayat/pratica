// Content script on instagram.com. Reads the open saved collection or single reel/post using
// the user's own signed-in session, paced slowly and stopping immediately on rate-limit signs.
(() => {
  if (globalThis.__praticaIgAttached) return
  globalThis.__praticaIgAttached = true

  const IG_APP_ID = '936619743392459'
  const SHORTCODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  let cancelled = false

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const jitter = (min, max) => min + Math.random() * (max - min)

  function csrfToken() {
    const match = /(?:^|;\s*)csrftoken=([^;]+)/.exec(document.cookie)
    return match ? decodeURIComponent(match[1]) : ''
  }

  function shortcodeToMediaId(shortcode) {
    // Some share links append a 28-character suffix, even to older, shorter codes.
    const shareCode = /^([A-Za-z0-9_-]{1,11})[A-Za-z0-9_-]{28}$/.exec(shortcode)
    const code = shareCode ? shareCode[1] : shortcode
    if (!code || code.length > 11) return null
    let id = 0n
    for (const ch of code) {
      const idx = SHORTCODE_ALPHABET.indexOf(ch)
      if (idx === -1) return null
      id = id * 64n + BigInt(idx)
    }
    return id.toString()
  }

  function slugToName(slug) {
    const clean = decodeURIComponent(slug).replace(/[-_]+/g, ' ').trim()
    return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Instagram'
  }

  function detectTarget() {
    const url = new URL(location.href)
    const parts = url.pathname.split('/').filter(Boolean)

    // /<user>/saved/<slug>/<collectionId>/
    if (parts.length >= 4 && parts[1] === 'saved' && /^\d+$/.test(parts[3])) {
      const heading = document.querySelector('main h1, main h2')?.textContent?.trim()
      return {
        kind: 'collection',
        collectionId: parts[3],
        name: heading || slugToName(parts[2]),
        url: url.origin + url.pathname,
      }
    }

    // /<user>/saved/all-posts/ or /<user>/saved/
    if (parts.length >= 2 && parts[1] === 'saved') {
      return {
        kind: 'all-saved',
        name: 'Instagram Saved',
        url: url.origin + url.pathname,
      }
    }

    // Posts and reels can open directly or from a profile URL.
    const postTypes = ['reel', 'reels', 'p']
    const [postType, shortcode] = parts.length === 3 && !postTypes.includes(parts[0]) ? parts.slice(1) : parts
    if (shortcode && postTypes.includes(postType)) {
      return {
        kind: 'post',
        shortcode,
        name: 'Instagram',
        url: `${url.origin}/${postType === 'p' ? 'p' : 'reel'}/${shortcode}/`,
      }
    }

    return null
  }

  function igHeaders() {
    const headers = {
      'x-ig-app-id': IG_APP_ID,
      'x-requested-with': 'XMLHttpRequest',
    }
    const csrf = csrfToken()
    if (csrf) headers['x-csrftoken'] = csrf
    return headers
  }

  async function igJson(path) {
    const res = await fetch(path, { credentials: 'include', headers: igHeaders() })
    if (res.status === 429) throw new Error('Instagram asked us to slow down (429). Wait a while before trying again.')
    if (res.status === 401 || res.status === 403) throw new Error('Sign in to Instagram in this browser first.')
    if (!res.ok) throw new Error(`Instagram answered ${res.status}`)
    const ct = res.headers.get('content-type') || ''
    if (!ct.includes('application/json')) throw new Error('Instagram returned a login or challenge page. Stop and check the tab.')
    return res.json()
  }

  function bestVideo(media) {
    const versions = Array.isArray(media?.video_versions) ? media.video_versions : []
    if (versions.length === 0) return null
    const sorted = [...versions].sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))
    return sorted[0]?.url || null
  }

  function bestPoster(media) {
    const candidates = Array.isArray(media?.image_versions2?.candidates) ? media.image_versions2.candidates : []
    if (candidates.length === 0) return null
    const sorted = [...candidates].sort((a, b) => Math.abs((a.width || 0) - 480) - Math.abs((b.width || 0) - 480))
    return sorted[0]?.url || null
  }

  function extractFromMedia(media) {
    if (!media || typeof media !== 'object') return []
    const code = media.code || ''
    if (!code) return []
    const caption = media.caption?.text || ''
    const author = media.user?.username || ''
    const takenAt = typeof media.taken_at === 'number' ? new Date(media.taken_at * 1000).toISOString() : null
    const permalink = `https://www.instagram.com/p/${code}/`

    const carousel = Array.isArray(media.carousel_media) ? media.carousel_media : null
    if (carousel) {
      const clips = []
      let num = 0
      for (const slide of carousel) {
        const videoUrl = bestVideo(slide)
        if (!videoUrl) continue
        num++
        clips.push({
          id: `ig-${code}-${num}`,
          caption,
          author,
          permalink,
          postedAt: takenAt,
          videoUrl,
          posterUrl: bestPoster(slide) || bestPoster(media),
        })
      }
      return clips
    }

    const videoUrl = bestVideo(media)
    if (!videoUrl) return []
    return [
      {
        id: `ig-${code}`,
        caption,
        author,
        permalink,
        postedAt: takenAt,
        videoUrl,
        posterUrl: bestPoster(media),
      },
    ]
  }

  async function listVideos(target) {
    cancelled = false
    const clips = []
    const seen = new Set()

    const pushClips = (list) => {
      for (const clip of list) {
        if (seen.has(clip.id)) continue
        seen.add(clip.id)
        clips.push(clip)
      }
    }

    if (target.kind === 'post') {
      const mediaId = shortcodeToMediaId(target.shortcode)
      if (!mediaId) throw new Error('Could not read that Instagram link')
      const data = await igJson(`/api/v1/media/${mediaId}/info/`)
      const items = Array.isArray(data.items) ? data.items : []
      for (const item of items) pushClips(extractFromMedia(item))
      if (clips.length === 0) throw new Error('No video found in this post')
      return clips
    }

    const basePath =
      target.kind === 'collection'
        ? `/api/v1/feed/collection/${encodeURIComponent(target.collectionId)}/posts/`
        : '/api/v1/feed/saved/posts/'

    let maxId = null
    // Safety cap: stop after 25 pages in one click (~500 items) so a single run stays gentle.
    for (let page = 0; page < 25; page++) {
      if (cancelled) break
      const path = maxId ? `${basePath}?max_id=${encodeURIComponent(maxId)}` : basePath
      const data = await igJson(path)
      const items = Array.isArray(data.items) ? data.items : []
      for (const entry of items) {
        pushClips(extractFromMedia(entry.media || entry))
      }
      if (!data.more_available || !data.next_max_id) break
      maxId = String(data.next_max_id)
      await sleep(jitter(3500, 6500))
    }

    return clips
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false
    if (msg.type === 'ig-detect') {
      sendResponse({ target: detectTarget() })
      return false
    }
    if (msg.type === 'ig-cancel') {
      cancelled = true
      sendResponse({ ok: true })
      return false
    }
    if (msg.type === 'ig-list') {
      const target = detectTarget()
      if (!target) {
        sendResponse({ ok: false, error: 'Open an Instagram saved collection or reel first.' })
        return false
      }
      listVideos(target)
        .then((clips) => sendResponse({ ok: true, target, clips }))
        .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }))
      return true
    }
    return false
  })
})()
