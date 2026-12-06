// Drives the player in a real browser and checks the practice loop behaves.
// Usage: node tests/player-check.mjs [outDir]   (needs `pnpm exec vite --port 5799` running)
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const out = process.argv[2] ?? 'test-data/shots'
mkdirSync(out, { recursive: true })
const base = 'http://localhost:5799/tests/harness.html'
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/chromium',
  args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
})

const failures = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${detail}`)
  if (!ok) failures.push(name)
}

async function open(viewport) {
  const context = await browser.newContext({ viewport, permissions: ['camera'] })
  const page = await context.newPage()
  const patches = []
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    if (req.url().includes('/remote/events')) return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': hi\n\n' })
    if (req.method() === 'PATCH') patches.push(JSON.parse(req.postData() ?? '{}'))
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  page.on('pageerror', (err) => check('no page errors', false, err.message))
  page.on('console', (msg) => msg.type() === 'error' && !msg.text().includes('favicon') && console.log('console error:', msg.text()))
  await page.goto(base)
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  return { page, patches, context }
}

const time = (page) => page.evaluate(() => document.querySelector('.pl-video').currentTime)
const video = (page, fn) => page.evaluate(`(${fn})(document.querySelector('.pl-video'))`)

// Desktop: the whole flow.
{
  const { page, patches, context } = await open({ width: 1440, height: 900 })
  await page.waitForTimeout(600)
  check('plays on open', await video(page, (v) => !v.paused))

  await page.keyboard.press('Space')
  check('space pauses', await video(page, (v) => v.paused))

  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  check('speed down twice is 90%', (await video(page, (v) => v.playbackRate)) === 0.9)
  check('pitch preserved', await video(page, (v) => v.preservesPitch))
  await page.keyboard.press('Digit1')

  // Loop 3.0 to 5.0
  await video(page, (v) => { v.currentTime = 3 })
  await page.waitForTimeout(150)
  await page.keyboard.press('BracketLeft')
  await video(page, (v) => { v.currentTime = 5 })
  await page.waitForTimeout(150)
  await page.keyboard.press('BracketRight')
  await page.waitForTimeout(200)
  const afterEnd = await time(page)
  check('setting the end jumps back to the start', Math.abs(afterEnd - 3) < 0.15, `t=${afterEnd}`)

  await page.keyboard.press('Space')
  // Sample for 5 s: the playhead must stay inside the loop and wrap at least twice.
  let max = 0, min = 99, wraps = 0, last = 0
  for (let i = 0; i < 100; i++) {
    const t = await time(page)
    if (t < last - 1) wraps++
    last = t; max = Math.max(max, t); min = Math.min(min, t)
    await page.waitForTimeout(50)
  }
  check('loop wraps', wraps >= 2, `wraps=${wraps}`)
  check('loop stays in range', min >= 2.9 && max <= 5.12, `min=${min.toFixed(3)} max=${max.toFixed(3)}`)
  check('repeat counter shows', (await page.locator('.pl-badge-loop').count()) === 1)
  await page.screenshot({ path: `${out}/desktop-loop.png` })

  // Save as a section
  await page.keyboard.press('KeyS')
  await page.waitForTimeout(700)
  const saved = patches.find((p) => p.sections?.length === 1)
  check('section saved', !!saved, JSON.stringify(saved?.sections?.[0] ?? null))
  check('name field focused for renaming', await page.evaluate(() => document.activeElement?.classList.contains('sec-name')))
  await page.keyboard.type('Boneca entry')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  check('section renamed', patches.some((p) => p.sections?.[0]?.name === 'Boneca entry'))
  check('tape appears on timeline', (await page.locator('.tl-tape').count()) === 1)

  // Mirror
  await page.locator('.pl-touch').click({ position: { x: 20, y: 300 } })
  await page.keyboard.press('KeyM')
  check('mirror flips the picture', (await page.evaluate(() => getComputedStyle(document.querySelector('.pl-video')).transform)).startsWith('matrix(-1'))
  check('mirrored badge shows', (await page.getByText('Mirrored').count()) >= 1)
  await page.waitForTimeout(700)
  check('mirror remembered', patches.some((p) => p.prefs?.mirror === true))

  // Pause between repeats
  const loopSettings = page.getByTitle('Loop settings')
  await loopSettings.click()
  const pause = page.getByRole('group', { name: 'Pause between repeats' })
  await pause.getByRole('button', { name: 'Longer pause' }).click()
  await pause.getByText('2 s', { exact: true }).waitFor()
  await page.screenshot({ path: `${out}/desktop-loop-settings.png` })
  await loopSettings.click()
  await pause.waitFor({ state: 'hidden' })
  const countdown = page.getByRole('status').filter({ hasText: 'Next repeat in' })
  await video(page, (v) => { v.currentTime = 4.6; v.play() })
  await countdown.waitFor({ timeout: 3000 })
  check('countdown shows between repeats', true)
  check('paused during countdown', await video(page, (v) => v.paused))
  await page.screenshot({ path: `${out}/desktop-countdown.png` })
  await page.waitForTimeout(2400)
  check('resumes after countdown', await video(page, (v) => !v.paused))

  // Frame step
  await page.keyboard.press('Space')
  const t0 = await time(page)
  await page.keyboard.press('Period')
  await page.waitForTimeout(150)
  const t1 = await time(page)
  check('frame step is one frame', Math.abs(t1 - t0 - 1 / 30) < 0.01, `delta=${(t1 - t0).toFixed(4)}`)

  // Zoom with the wheel, reset with Z
  await page.mouse.move(600, 400)
  await page.mouse.wheel(0, -400)
  await page.waitForTimeout(100)
  check('wheel zooms', (await page.evaluate(() => document.querySelector('.pl-frame').dataset.zoomed)) === 'true')
  await page.screenshot({ path: `${out}/desktop-zoom.png` })
  await page.keyboard.press('KeyZ')

  // Camera beside, then floating
  await page.keyboard.press('KeyC')
  await page.waitForTimeout(800)
  check('camera beside shows a live picture', await page.evaluate(() => document.querySelector('.cam-video')?.videoWidth > 0))
  await page.screenshot({ path: `${out}/desktop-camera-side.png` })
  await page.keyboard.press('KeyC')
  await page.waitForTimeout(800)
  check('camera floating shows', (await page.locator('.cam-float').count()) === 1)
  await page.screenshot({ path: `${out}/desktop-camera-float.png` })
  await page.keyboard.press('KeyC')

  // Dragging the loop end handle
  const handle = page.locator('.tl-handle[data-edge="end"]')
  const box = await handle.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(700)
  const movedEnd = patches.findLast((p) => p.sections)?.sections[0].end
  check('dragging the end handle moves the saved section', movedEnd > 5.3, `end=${movedEnd}`)

  // Scrub by clicking the timeline
  const track = await page.locator('.tl-track').boundingBox()
  await page.mouse.click(track.x + track.width * 0.75, track.y + track.height / 2)
  await page.waitForTimeout(200)
  const scrubbed = await time(page)
  check('clicking the timeline seeks there', Math.abs(scrubbed - 15) < 0.4, `t=${scrubbed.toFixed(2)}`)

  // Arrow keys still work with focus left on the timeline by that click.
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(200)
  const arrowed = await time(page)
  check('arrow right seeks 2 s after touching the timeline', Math.abs(arrowed - scrubbed - 2) < 0.1, `t=${arrowed.toFixed(2)}`)
  await page.keyboard.press('ArrowDown')
  check('arrow down slows after touching the timeline', (await video(page, (v) => v.playbackRate)) === 0.95)
  await page.keyboard.press('Digit1')

  // Shortcuts stay live after picking a status with the mouse.
  await page.locator('.sec-item .sec-status-option', { hasText: 'Drilling' }).click()
  await page.waitForTimeout(100)
  check('status saved', patches.some((p) => p.sections?.[0]?.status === 'drilling'))
  await page.keyboard.press('Space')
  await page.waitForTimeout(150)
  check('space plays after picking a status', await video(page, (v) => !v.paused))
  await page.keyboard.press('KeyM')
  check('letter shortcuts work after picking a status', !(await page.evaluate(() => getComputedStyle(document.querySelector('.pl-video')).transform)).startsWith('matrix(-1'))
  await page.keyboard.press('Space')

  // Marking a new start past a saved section leaves that section alone.
  await video(page, (v) => { v.currentTime = 12 })
  await page.waitForTimeout(150)
  await page.keyboard.press('BracketLeft')
  await page.waitForTimeout(700)
  check('a start past the section offers to save a new one', await page.getByRole('button', { name: 'Save section' }).isVisible())
  const keptStart = patches.findLast((p) => p.sections)?.sections[0].start
  check('the saved section keeps its place', Math.abs(keptStart - 3) < 0.15, `start=${keptStart}`)

  // Seeking during the pause between repeats carries on playing.
  await page.locator('.tl-tape').click()
  await page.evaluate((t) => {
    const clip = document.querySelector('.pl-video')
    clip.currentTime = t
    return clip.play()
  }, movedEnd - 0.4)
  await countdown.waitFor({ timeout: 4000 })
  await page.keyboard.press('ArrowLeft')
  await page.waitForTimeout(300)
  check('seeking during the countdown clears it', (await countdown.count()) === 0)
  check('seeking during the countdown keeps playing', await video(page, (v) => !v.paused))
  await page.keyboard.press('Space')

  await page.keyboard.press('Slash')
  await page.waitForTimeout(200)
  await page.screenshot({ path: `${out}/desktop-shortcuts.png` })
  await context.close()
}

// Layout at phone and tablet sizes.
const sizes = [
  ['phone', { width: 360, height: 780 }],
  ['tablet', { width: 820, height: 1180 }],
  ['phone-landscape', { width: 780, height: 360 }],
]
for (const [name, viewport] of sizes) {
  const { page, context } = await open(viewport)
  await page.keyboard.press('Space')
  await video(page, (v) => { v.currentTime = 3 })
  await page.keyboard.press('BracketLeft')
  await video(page, (v) => { v.currentTime = 6 })
  await page.keyboard.press('BracketRight')
  await page.waitForTimeout(1300)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  check(`${name}: no sideways scroll`, overflow <= 0, `overflow=${overflow}`)
  const stage = await page.locator('.pl-stage').boundingBox()
  if (viewport.width > viewport.height) {
    check(`${name}: the picture keeps most of the height`, stage.height >= viewport.height * 0.7, `stage=${Math.round(stage.height)}px`)
  }
  await page.screenshot({ path: `${out}/${name}.png` })
  await page.keyboard.press('KeyS')
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${out}/${name}-sections.png` })
  // The sections sheet covers the controls here, so Escape puts it away.
  await page.keyboard.press('Escape')
  check(`${name}: escape closes the sections sheet`, (await page.locator('.sec').count()) === 0)
  check(`${name}: focus returns to the sections button`, await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Sections and notes'))
  await page.keyboard.press('KeyC')
  await page.waitForTimeout(700)
  await page.screenshot({ path: `${out}/${name}-camera.png` })
  await context.close()
}

await browser.close()
console.log(failures.length ? `\n${failures.length} failed: ${failures.join(', ')}` : '\nall passed')
process.exit(failures.length ? 1 : 0)
