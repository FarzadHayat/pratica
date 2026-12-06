// Standalone check: serves dist-static/ as plain static files with no Node API server.
// Usage: pnpm build:static && TMPDIR=/tmp node tests/standalone-check.mjs [outDir]
import { chromium, devices } from 'playwright'
import { execFileSync } from 'node:child_process'
import { copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { unzipSync } from 'fflate'

const root = resolve(import.meta.dirname, '..')
const [out = join(root, 'test-data/standalone')] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const distDir = join(root, 'dist-static')
if (!existsSync(join(distDir, 'index.html'))) throw new Error('Run pnpm build:static first')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.zip': 'application/zip',
}

const failures = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${detail}`)
  if (!ok) failures.push(name)
}

const scratch = mkdtempSync(join(tmpdir(), 'pratica-standalone-'))
const sampleVideo = join(scratch, 'zouk-turn.mp4')
const existingSample = join(root, 'test-data/clip.mp4')
if (existsSync(existingSample)) {
  copyFileSync(existingSample, sampleVideo)
} else {
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', sampleVideo,
  ])
}

// Plain static file server with zero /api routes (simulates GitHub Pages / Cloudflare Pages).
const staticServer = createServer((req, res) => {
  const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname
  const file = join(distDir, pathname === '/' ? 'index.html' : pathname)
  if (!file.startsWith(distDir) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('Not found')
    return
  }
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' })
  createReadStream(file).pipe(res)
})

let browser = null
try {
  await new Promise((r) => staticServer.listen(0, '127.0.0.1', r))
  const { port } = staticServer.address()
  const base = `http://127.0.0.1:${port}`

  browser = await chromium.launch({
    executablePath: process.env.CHROME ?? '/usr/bin/chromium',
    args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'],
  })
  for (const device of ['Pixel 7', 'iPhone 13']) {
    const mobile = await browser.newContext(devices[device])
    const phone = await mobile.newPage()
    await phone.goto(base)
    await phone.getByRole('heading', { name: 'Add your dance videos' }).waitFor()
    check(`${device} landing page hides extension setup`, await phone.getByRole('button', { name: 'Get Instagram extension' }).count() === 0)
    await phone.getByRole('button', { name: 'Add videos' }).click()
    const addVideos = phone.getByRole('dialog', { name: 'Add videos' })
    check(`${device} can still pick videos without extension setup`,
      await addVideos.getByRole('button', { name: 'Pick videos' }).isVisible() &&
      await addVideos.getByRole('link', { name: 'Download extension (ZIP)' }).count() === 0)
    await phone.screenshot({ path: `${out}/add-videos-${device.replaceAll(' ', '-').toLowerCase()}.png` })
    await mobile.close()
  }
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  page.on('pageerror', (err) => check('no page errors', false, err.message))
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

  await page.goto(base)
  await page.waitForSelector('h2:has-text("Add your dance videos")', { timeout: 10000 })
  check('empty state opens in standalone mode with no server', true)
  check('no Sync or Remote buttons in standalone mode', (await page.getByRole('button', { name: 'Sync' }).count()) === 0 && (await page.getByRole('link', { name: 'Remote' }).count()) === 0)
  check('no Offline badge in standalone mode', (await page.getByText('Offline', { exact: true }).count()) === 0)
  await page.screenshot({ path: `${out}/standalone-empty.png` })

  // A first-time visitor can download the unpacked extension from the app itself.
  const extensionSetup = page.getByRole('button', { name: 'Get Instagram extension' })
  await extensionSetup.focus()
  await page.keyboard.press('Enter')
  const extensionDialog = page.getByRole('dialog', { name: 'Add videos' })
  const downloadLink = extensionDialog.getByRole('link', { name: 'Download extension (ZIP)' })
  const [download] = await Promise.all([page.waitForEvent('download'), downloadLink.click()])
  const files = unzipSync(readFileSync(await download.path()))
  const manifest = files['pratica-extension/manifest.json']
  check('landing page downloads an unpacked extension folder',
    download.suggestedFilename() === 'pratica-extension.zip' &&
    manifest && Buffer.from(manifest).equals(readFileSync(join(root, 'extension/manifest.json'))) &&
    'pratica-extension/icons/icon-192.png' in files &&
    'pratica-extension/background.js' in files)
  await page.screenshot({ path: `${out}/extension-setup-desktop.png` })
  await page.setViewportSize({ width: 390, height: 844 })
  check('extension setup fits a phone without sideways scroll', (await extensionDialog.evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth)) <= 0)
  await page.screenshot({ path: `${out}/extension-setup-phone.png` })
  await page.keyboard.press('Escape')
  await extensionDialog.waitFor({ state: 'hidden' })
  check('Escape returns focus to extension setup', await extensionSetup.evaluate((button) => document.activeElement === button))
  await page.setViewportSize({ width: 1280, height: 900 })

  // Import a local video through the file input.
  await page.locator('input[type="file"][accept="video/*"]').setInputFiles(sampleVideo)
  await page.waitForSelector('.lib-tile', { timeout: 15000 })
  check('picked local video appears on the wall', (await page.locator('.lib-tile').count()) === 1)
  const posterWidth = await page.evaluate(() => document.querySelector('.lib-tile img')?.naturalWidth ?? 0)
  check('browser extracted a poster frame', posterWidth > 0, `${posterWidth}px`)
  await page.screenshot({ path: `${out}/standalone-library.png` })

  // Play, mirror, change speed, and verify it survives reload.
  await page.locator('a[href^="#/clip/"]').first().click()
  await page.waitForFunction(() => document.querySelector('.pl-video')?.readyState >= 2, null, { timeout: 15000 })
  check('local clip plays from a blob URL', await page.evaluate(() => document.querySelector('.pl-video').src.startsWith('blob:')))
  const t0 = await page.evaluate(() => document.querySelector('.pl-video').currentTime)
  await page.waitForTimeout(1200)
  const t1 = await page.evaluate(() => document.querySelector('.pl-video').currentTime)
  check('playback advances', t1 > t0 + 0.4, `${t0.toFixed(2)} -> ${t1.toFixed(2)}`)

  await page.locator('.pl-video').focus().catch(() => {})
  await page.keyboard.press('KeyM')
  await page.waitForTimeout(700)
  await page.reload()
  await page.waitForFunction(() => document.querySelector('.pl-video')?.readyState >= 2, null, { timeout: 15000 })
  check('clip and mirror edit survive reload in IndexedDB + Cache Storage', (await page.locator('.pl-badge', { hasText: 'Mirrored' }).count()) === 1)
  await page.screenshot({ path: `${out}/standalone-player.png` })

  // Simulate the companion browser extension sending an Instagram clip over window.postMessage.
  await page.goto(base)
  await page.waitForSelector('.lib-grid')
  const videoBytes = [...readFileSync(sampleVideo)]
  const extReply = await page.evaluate(async (bytes) => {
    const waitReply = (type) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${type}`)), 15000)
        const onMsg = (ev) => {
          if (ev.source === window && ev.origin === window.location.origin && ev.data?.channel === 'pratica-extension' && ev.data?.from === 'page' && ev.data?.type === type) {
            clearTimeout(timer)
            window.removeEventListener('message', onMsg)
            resolve(ev.data)
          }
        }
        window.addEventListener('message', onMsg)
      })

    window.postMessage({ channel: 'pratica-extension', from: 'extension', type: 'hello', version: '0.1.0' }, window.location.origin)
    const ackPromise = waitReply('import-ack')
    const buf = new Uint8Array(bytes).buffer
    window.postMessage(
      {
        channel: 'pratica-extension',
        from: 'extension',
        type: 'import-clip',
        requestId: 'test-1',
        collectionName: 'Zouk',
        collectionUrl: 'https://www.instagram.com/u/saved/zouk/123/',
        clip: {
          id: 'ig-TESTREEL1',
          caption: 'Head movement drill',
          author: 'zoukdancer',
          permalink: 'https://www.instagram.com/p/TESTREEL1/',
          postedAt: '2026-01-01T00:00:00.000Z',
          mimeType: 'video/mp4',
          posterDataUrl: '',
        },
        videoBuffer: buf,
      },
      window.location.origin,
      [buf],
    )
    const ack = await ackPromise

    const existingPromise = waitReply('existing-result')
    window.postMessage(
      { channel: 'pratica-extension', from: 'extension', type: 'check-existing', requestId: 'check-1', ids: ['ig-TESTREEL1', 'ig-NEWONE'] },
      window.location.origin,
    )
    const existing = await existingPromise
    return { ack, existing }
  }, videoBytes)

  check('extension import-clip succeeded', extReply.ack.ok === true)
  check('extension check-existing deduplicates imported clip', JSON.stringify(extReply.existing.existingIds) === '["ig-TESTREEL1"]')
  await page.waitForFunction(() => document.querySelectorAll('.lib-tile').length === 2, null, { timeout: 10000 })
  check('Instagram collection chip appeared', await page.getByRole('button', { name: /Zouk/ }).isVisible())

  // Check Add videos dialog shows Extension connected and phone layout has zero sideways scroll.
  await page.getByRole('button', { name: 'Add videos' }).click()
  check('Add videos dialog detects extension', await page.getByText(/Extension connected/i).isVisible())
  await page.keyboard.press('Escape')

  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  check('phone standalone library has no sideways scroll', (await overflow()) <= 0)
  await page.screenshot({ path: `${out}/standalone-phone.png` })

  await context.close()
} catch (err) {
  check('run without crashing', false, err instanceof Error ? err.stack : String(err))
} finally {
  await browser?.close()
  staticServer.close()
  rmSync(scratch, { recursive: true, force: true })
}

console.log(failures.length ? `\n${failures.length} failed: ${failures.join(', ')}` : '\nall passed')
process.exit(failures.length ? 1 : 0)
