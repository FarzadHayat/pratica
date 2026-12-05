// End-to-end look at the real app. Usage: node tests/e2e-check.mjs <baseUrl> <outDir>
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const [base = 'http://localhost:4747', out = 'test-data/e2e'] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/chromium',
  args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
})
const failures = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${detail}`)
  if (!ok) failures.push(name)
}

for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['tablet', { width: 820, height: 1180 }], ['phone', { width: 360, height: 780 }]]) {
  const context = await browser.newContext({ viewport, permissions: ['camera'] })
  const page = await context.newPage()
  page.on('pageerror', (err) => check(`${name}: no page errors`, false, err.message))
  await page.goto(base)
  await page.waitForSelector('a[href^="#/clip/"]')
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${out}/${name}-library.png` })
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  check(`${name}: library has no sideways scroll`, (await overflow()) <= 0)

  await page.locator('a[href^="#/clip/"]').last().click()
  await page.waitForFunction(() => document.querySelector('.pl-video')?.readyState >= 2, null, { timeout: 15000 })
  await page.waitForTimeout(1500)
  check(`${name}: clip plays`, await page.evaluate(() => document.querySelector('.pl-video').currentTime > 0.3))
  check(`${name}: player has no sideways scroll`, (await overflow()) <= 0)
  await page.screenshot({ path: `${out}/${name}-player.png` })

  if (name === 'desktop') {
    // A second tab plays the phone remote.
    const remote = await context.newPage()
    await remote.setViewportSize({ width: 390, height: 844 })
    await remote.goto(`${base}/#/remote`)
    await remote.waitForTimeout(1500)
    await remote.screenshot({ path: `${out}/remote.png` })
    const before = await page.evaluate(() => document.querySelector('.pl-video').paused)
    await remote.getByRole('button', { name: /pause|play/i }).first().click()
    await page.waitForTimeout(600)
    const after = await page.evaluate(() => document.querySelector('.pl-video').paused)
    check('remote toggles play on the big screen', before !== after)
    await remote.getByRole('button', { name: /slower/i }).click()
    await page.waitForTimeout(600)
    check('remote slows the big screen', (await page.evaluate(() => document.querySelector('.pl-video').playbackRate)) === 0.95)
    await remote.waitForTimeout(600)
    await remote.screenshot({ path: `${out}/remote-after.png` })
    await remote.close()

    // Seeking in a real file: loop near the end and confirm it wraps.
    await page.evaluate(() => { const v = document.querySelector('.pl-video'); v.currentTime = 10 })
    await page.keyboard.press('BracketLeft')
    await page.evaluate(() => { const v = document.querySelector('.pl-video'); v.currentTime = 12 })
    await page.waitForTimeout(300)
    await page.keyboard.press('BracketRight')
    await page.evaluate(() => document.querySelector('.pl-video').play())
    let wraps = 0, last = 0, max = 0
    for (let i = 0; i < 120; i++) {
      const t = await page.evaluate(() => document.querySelector('.pl-video').currentTime)
      if (t < last - 1) wraps++
      last = t; max = Math.max(max, t)
      await page.waitForTimeout(50)
    }
    check('real clip loops', wraps >= 2 && max < 12.2, `wraps=${wraps} max=${max.toFixed(2)}`)
    await page.keyboard.press('KeyC')
    await page.waitForTimeout(900)
    await page.screenshot({ path: `${out}/desktop-player-camera.png` })
  }
  await context.close()
}
await browser.close()
console.log(failures.length ? `\n${failures.length} failed: ${failures.join(', ')}` : '\nall passed')
process.exit(failures.length ? 1 : 0)
