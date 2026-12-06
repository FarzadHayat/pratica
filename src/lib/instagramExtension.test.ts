import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, test, vi } from 'vitest'

const contentScript = readFileSync(new URL('../../extension/instagram.js', import.meta.url), 'utf8')

test.each([
  '/reels/DAAAAAAAAAA_AAAAAAAAAAAAAAAAAAAAAAAAAAA/',
  '/dancer.name/reel/DAAAAAAAAAA_AAAAAAAAAAAAAAAAAAAAAAAAAAA/',
  '/reel/DAAAAAAAAAA/',
  '/p/DAAAAAAAAAA/',
])('requests the original reel for %s', async (pathname) => {
  const mediaPath = '/api/v1/media/3458764513820540928/info/'
  const fetch = vi.fn(async (path: string) => path === mediaPath
    ? Response.json({ items: [{ code: 'DAAAAAAAAAA', video_versions: [{ url: 'https://example.test/video.mp4' }] }] })
    : new Response(null, { status: 400 }))

  const result = await new Promise((resolve) => {
    runInNewContext(contentScript, {
      URL,
      location: { href: `https://www.instagram.com${pathname}` },
      document: { cookie: '' },
      fetch,
      chrome: {
        runtime: {
          onMessage: {
            addListener(listener: (message: { type: string }, sender: object, sendResponse: typeof resolve) => void) {
              listener({ type: 'ig-list' }, {}, resolve)
            },
          },
        },
      },
    })
  })

  expect(fetch).toHaveBeenCalledExactlyOnceWith(mediaPath, expect.objectContaining({ credentials: 'include' }))
  expect(result).toMatchObject({ ok: true, clips: [{ id: 'ig-DAAAAAAAAAA' }] })
})
