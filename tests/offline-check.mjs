// Offline practice against the real app: save a clip on the device, lose the computer, keep practising,
// then come back and check the edits reached the server.
// Usage: pnpm build && node tests/offline-check.mjs [outDir]
// Starts its own server on a free port with a throwaway data folder; never touches the real library.
import { chromium } from 'playwright'
import { spawn, execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const [out = join(root, 'test-data/offline')] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
if (!existsSync(join(root, 'dist/index.html'))) throw new Error('Run pnpm build first')

const failures = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${detail}`)
  if (!ok) failures.push(name)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// A throwaway library: a folder with the test clip and a second, generated one.
const scratch = mkdtempSync(join(tmpdir(), 'pratica-offline-'))
const dataDir = join(scratch, 'data')
const folder = join(scratch, 'Videos')
mkdirSync(folder, { recursive: true })
const ffmpegClip = (file, seconds) =>
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc=size=360x640:rate=30:duration=${seconds}`,
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
  ])
const sample = join(root, 'test-data/clip.mp4')
if (existsSync(sample)) copyFileSync(sample, join(folder, 'a-saved.mp4'))
else ffmpegClip(join(folder, 'a-saved.mp4'), 12)
ffmpegClip(join(folder, 'b-left-behind.mp4'), 3)

const port = await new Promise((done) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address()
    probe.close(() => done(port))
  })
})
const base = `http://127.0.0.1:${port}`

let server = null
async function startServer() {
  server = spawn(process.execPath, [join(root, 'server/main.ts')], {
    env: { ...process.env, PRATICA_DATA: dataDir, PRATICA_PORT: String(port), PRATICA_HOST: '127.0.0.1', LISTEN_FDS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`))
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/api/library`)).ok) return
    } catch {
      // Not up yet.
    }
    await wait(100)
  }
  throw new Error('Server did not start')
}
async function stopServer() {
  if (!server || server.exitCode !== null) return
  const exited = new Promise((r) => server.once('exit', r))
  server.kill('SIGTERM')
  await Promise.race([exited, wait(5000)])
  if (server.exitCode === null) server.kill('SIGKILL')
  server = null
}
const library = async () => (await fetch(`${base}/api/library`)).json()

let browser = null
try {
  await startServer()
  const post = (path, body) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  check('folder source added', (await post('/api/sources', { kind: 'folder', name: 'Test', location: folder })).ok)
  await post('/api/sync', {})
  // Wait for practice copies, so the video address is the one that stays.
  let clips = []
  for (let i = 0; i < 600; i++) {
    clips = (await library()).clips
    if (clips.length === 2 && clips.every((c) => c.optimized)) break
    await wait(200)
  }
  check('both clips synced with practice copies', clips.length === 2 && clips.every((c) => c.optimized))
  const keep = clips.find((c) => c.caption.includes('a-saved') || c.title.includes('a-saved')) ?? clips[0]
  const other = clips.find((c) => c.id !== keep.id)

  browser = await chromium.launch({
    executablePath: process.env.CHROME ?? '/usr/bin/chromium',
    args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'],
  })
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  page.on('pageerror', (err) => check('no page errors', false, err.message))
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  const video = (fn) => page.evaluate(fn)
  const playerReady = () => page.waitForFunction(() => document.querySelector('.pl-video')?.readyState >= 2, null, { timeout: 15000 })

  await page.goto(base)
  await page.waitForSelector('a[href^="#/clip/"]')
  await page.waitForFunction(() => navigator.serviceWorker?.controller !== null, null, { timeout: 15000 })
  check('service worker controls the page', true)
  // The first visit fetched the library before the worker took over; the page keeps its own copy.
  const firstCopy = await page.waitForFunction(
    async () => !!(await (await caches.open('pratica-data')).match('/api/library')),
    null,
    { timeout: 5000 },
  ).then(() => true, () => false)
  check('first visit keeps the library on the device', firstCopy)

  // Save the clip on the device from the player.
  await page.goto(`${base}/#/clip/${encodeURIComponent(keep.id)}`)
  await playerReady()
  const keepButton = page.getByRole('button', { name: /keep on device/i })
  await keepButton.focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(
    () => document.querySelector('.sec-device button[aria-pressed="true"]') !== null,
    null,
    { timeout: 30000 },
  )
  check('clip saved on the device', true, await page.locator('.sec-device .sec-size').textContent())
  check('focus stays on the button after saving', await page.evaluate(() => document.activeElement?.matches('.sec-device button') ?? false))
  // Wait for the button's background-color transition before measuring contrast and snapping the shot.
  await page.evaluate(() => Promise.all(document.querySelector('.sec-device button').getAnimations().map((a) => a.finished)))
  const sizeColours = await page.evaluate(() => {
    const size = document.querySelector('.sec-device button .sec-size')
    const s = getComputedStyle(size)
    const toRgb = (cssColor) => {
      const c = document.createElement('canvas')
      c.width = 1
      c.height = 1
      const ctx = c.getContext('2d')
      ctx.fillStyle = cssColor
      ctx.fillRect(0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)]
    }
    return { fg: toRgb(s.color), opacity: Number(s.opacity), bg: toRgb(getComputedStyle(size.closest('button')).backgroundColor) }
  })
  const lum = (c) => {
    const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const { fg, bg, opacity: a } = sizeColours
  const shown = fg.map((v, i) => v * a + bg[i] * (1 - a))
  const [hi, lo] = [lum(shown), lum(bg)].sort((x, y) => y - x)
  const ratio = (hi + 0.05) / (lo + 0.05)
  check('size on the saved button is readable', ratio >= 4.5, `${ratio.toFixed(2)}:1`)
  await page.screenshot({ path: `${out}/saved.png` })
  await page.goto(base)
  await page.waitForSelector('.lib-saved')
  check('library marks the saved clip', (await page.locator('.lib-saved').count()) === 1)

  // An edit made online, with no fetch of the library after it: mirror on.
  await page.evaluate((id) => (location.hash = `#/clip/${encodeURIComponent(id)}`), keep.id)
  await playerReady()
  await page.locator('.pl-video').focus().catch(() => {})
  await page.keyboard.press('KeyM')
  let mirrored = false
  for (let i = 0; i < 40 && !mirrored; i++) {
    await wait(250)
    mirrored = (await library()).clips.find((c) => c.id === keep.id).prefs.mirror === true
  }
  check('online edit reached the server', mirrored)
  await page.waitForFunction(() => localStorage.getItem('pratica.pending') === null, null, { timeout: 5000 })
  await page.waitForTimeout(500)
  await page.evaluate(() => (location.hash = ''))
  await page.waitForSelector('.lib-grid')

  // Lose the computer: no network and no server.
  await context.setOffline(true)
  await stopServer()
  await page.reload()
  await page.waitForSelector('.lib-grid', { timeout: 15000 })
  check('library opens offline', (await page.locator('.lib-tile').count()) === 2)
  check('says it is offline', await page.getByText('Offline', { exact: true }).isVisible())
  check('sync, sources and remote are hidden', (await page.getByRole('button', { name: 'Sync' }).count()) === 0 && (await page.getByRole('link', { name: 'Remote' }).count()) === 0)
  const savedPoster = await page.evaluate(() => document.querySelector('.lib-tile:has(.lib-saved) img')?.naturalWidth ?? 0)
  check('saved clip poster shows offline', savedPoster > 0)
  const behind = page.locator('.lib-tile[data-unavailable]')
  check('unsaved clip is marked unavailable', (await behind.count()) === 1 && (await behind.getByText('Not on this device').isVisible()))
  check('unsaved clip is not a link', (await page.locator(`a[href="#/clip/${encodeURIComponent(other.id)}"]`).count()) === 0)
  check('no error banner offline', (await page.locator('.lib-load-error').count()) === 0)
  await page.screenshot({ path: `${out}/offline-library.png` })

  await page.locator(`a[href="#/clip/${encodeURIComponent(keep.id)}"]`).click()
  await playerReady()
  check('saved clip plays from the device', await video(() => document.querySelector('.pl-video').src.startsWith('blob:')))
  check('online edit is still there offline', (await page.locator('.pl-badge', { hasText: 'Mirrored' }).count()) === 1)

  // Taking it off the device asks first.
  await page.getByRole('button', { name: /keep on device/i }).click()
  const ask = page.getByRole('dialog', { name: 'Remove from this device?' })
  check('removing asks first', await ask.isVisible())
  await page.keyboard.press('Escape')
  await ask.waitFor({ state: 'hidden' })
  check('saying no keeps the clip', (await page.locator('.sec-device button[aria-pressed="true"]').count()) === 1)
  const t0 = await video(() => document.querySelector('.pl-video').currentTime)
  await page.waitForTimeout(1500)
  const t1 = await video(() => document.querySelector('.pl-video').currentTime)
  check('playback advances offline', t1 > t0 + 0.5, `${t0.toFixed(2)} -> ${t1.toFixed(2)}`)
  const seeked = await video(
    () =>
      new Promise((done) => {
        const v = document.querySelector('.pl-video')
        const target = v.duration / 2
        v.addEventListener('seeked', () => done({ target, now: v.currentTime }), { once: true })
        v.currentTime = target
        setTimeout(() => done({ target, now: -1 }), 5000)
      }),
  )
  check('seeking to the middle works offline', Math.abs(seeked.now - seeked.target) < 0.5, `${seeked.now.toFixed(2)} of ${seeked.target.toFixed(2)}`)

  // An edit with no connection: one step faster.
  await page.locator('.pl-video').focus().catch(() => {})
  await page.keyboard.press('ArrowUp')
  await page.waitForTimeout(900)
  const speed = await video(() => document.querySelector('.pl-video').playbackRate)
  check('speed changed offline', Math.abs(speed - 1.05) < 0.001, String(speed))
  const pending = await page.evaluate(() => localStorage.getItem('pratica.pending'))
  check('edit waits on the device', !!pending && pending.includes('1.05'), pending ?? 'none')
  await page.screenshot({ path: `${out}/offline-player.png` })

  await page.reload()
  await playerReady()
  const after = await video(() => document.querySelector('.pl-video').playbackRate)
  check('edit survives a reload offline', Math.abs(after - 1.05) < 0.001, String(after))

  // Phone width, still offline.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(200)
  const closeSec = page.getByRole('button', { name: 'Close sections' })
  if (await closeSec.isVisible().catch(() => false)) await closeSec.click()
  await page.waitForTimeout(200)
  check('phone player has no sideways scroll', (await overflow()) <= 0)
  await page.screenshot({ path: `${out}/phone-player.png` })

  // Hide controls (full display) on phone and bring them back.
  await page.getByRole('button', { name: 'Hide controls' }).click()
  await page.waitForTimeout(200)
  check('hide controls hides dock and shows restore button', (await page.locator('.pl-dock').count()) === 0 && (await page.getByRole('button', { name: 'Show controls' }).isVisible()))
  check('controls-hidden phone player has no sideways scroll', (await overflow()) <= 0)
  await page.screenshot({ path: `${out}/phone-player-clean.png` })
  await page.getByRole('button', { name: 'Show controls' }).click()
  await page.waitForTimeout(200)
  check('show controls brings dock back', await page.locator('.pl-dock').isVisible())

  await page.goto(base)
  await page.waitForSelector('.lib-grid')
  await page.waitForTimeout(300)
  check('phone library has no sideways scroll', (await overflow()) <= 0)
  await page.screenshot({ path: `${out}/phone-library.png` })

  // The network comes back first, with the computer still off: the app stays offline, quietly.
  await context.setOffline(false)
  await page.waitForTimeout(1500)
  check('stays offline while the computer is off', await page.getByText('Offline', { exact: true }).isVisible())
  check('no error banner with the computer off', (await page.locator('.lib-load-error').count()) === 0)

  // Then the computer is back, with nothing changing on the device: the app notices by itself.
  await startServer()
  check('server has not seen the edit yet', Math.abs((await library()).clips.find((c) => c.id === keep.id).prefs.speed - 1) < 0.001)
  const backAt = Date.now()
  let reached = false
  for (let i = 0; i < 300 && !reached; i++) {
    await wait(250)
    reached = Math.abs((await library()).clips.find((c) => c.id === keep.id).prefs.speed - 1.05) < 0.001
  }
  check('waiting edit reached the server when it came back', reached, `after ${((Date.now() - backAt) / 1000).toFixed(1)} s`)
  check('queue is empty afterwards', (await page.evaluate(() => localStorage.getItem('pratica.pending'))) === null)
  await page.waitForSelector('.lib-actions .btn')
  check('sync and sources come back', await page.getByRole('button', { name: 'Sources' }).isVisible())

  // Batch save the rest of the collection from the library toolbar at phone width, then check remove confirm.
  const keepMore = page.getByRole('button', { name: /keep 1 more/i })
  check('toolbar offers to keep remaining clips', await keepMore.isVisible())
  await keepMore.click()
  await page.waitForFunction(() => document.querySelectorAll('.lib-saved').length === 2, null, { timeout: 30000 })
  check('batch save kept the rest of the collection', (await page.locator('.lib-saved').count()) === 2)
  check('phone library with batch button has no sideways scroll', (await overflow()) <= 0)
  await page.screenshot({ path: `${out}/phone-library-all-saved.png` })

  // Removing the whole collection asks first.
  await page.locator('.lib-toolbar-start button[aria-pressed="true"]').click()
  const askMany = page.getByRole('dialog', { name: 'Remove 2 clips from this device?' })
  check('removing a collection asks first', await askMany.isVisible())
  await page.getByRole('button', { name: 'Remove' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.lib-saved').length === 0, null, { timeout: 10000 })
  check('removing a collection clears all saved clips', (await page.locator('.lib-saved').count()) === 0)
  await context.close()
} catch (err) {
  check('run without crashing', false, err instanceof Error ? err.stack : String(err))
} finally {
  await browser?.close()
  await stopServer()
  rmSync(scratch, { recursive: true, force: true })
}

console.log(failures.length ? `\n${failures.length} failed: ${failures.join(', ')}` : '\nall passed')
process.exit(failures.length ? 1 : 0)
