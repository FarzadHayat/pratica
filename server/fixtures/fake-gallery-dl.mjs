#!/usr/bin/env node
// Stands in for gallery-dl in tests. It never touches the network.
// The file named by FAKE_GALLERY_DL describes the collection and how to misbehave:
// { posts: [{ shortcode, username, description, date, media: [{ num, video }] }], fail, sample, log, delay }
// `delay` is how many ms the download run waits before it starts writing files.
import { appendFileSync, copyFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
const control = JSON.parse(readFileSync(process.env.FAKE_GALLERY_DL, 'utf8'))
const listing = args.includes('--dump-json')
appendFileSync(control.log, `${JSON.stringify({ mode: listing ? 'list' : 'download', args })}\n`)

if (!args.includes('--config-ignore') || !args.includes('--config')) {
  console.error('fake gallery-dl: expected --config-ignore and --config')
  process.exit(64)
}
const config = JSON.parse(readFileSync(args[args.indexOf('--config') + 1], 'utf8'))
const base = config.extractor['base-directory']
const filter = config.extractor.instagram['file-filter'] ?? ''
const skipped = new Set([...filter.matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((s) => s !== '_'))
const UNAUTHORIZED = "'401 Unauthorized' for 'https://www.instagram.com/api/v1/feed/collection/17900000000000000/posts/'"
const RATE_LIMIT = "'429 Too Many Requests' for 'https://www.instagram.com/api/v1/feed/collection/17900000000000000/posts/'"

const fileMeta = (post, media) => ({
  category: 'instagram',
  subcategory: 'saved-collection',
  collection_id: '17900000000000000',
  collection_name: 'zouk',
  post_shortcode: post.shortcode,
  post_id: `3${post.shortcode.length}00000000000000`,
  post_date: post.date,
  date: post.date,
  username: post.username,
  fullname: post.username.toUpperCase(),
  description: post.description,
  media_id: `${post.shortcode}${media.num}`,
  num: media.num,
  // Reels are often labelled "image" here, which is why the server looks at video_url only.
  type: 'image',
  video_url: media.video ? `https://scontent.cdninstagram.com/v/${post.shortcode}_${media.num}.mp4` : null,
  display_url: `https://scontent.cdninstagram.com/v/${post.shortcode}_${media.num}.jpg`,
  width: 360,
  height: 640,
  extension: media.video ? 'mp4' : 'jpg',
})

if (listing) {
  const rows = []
  const posts = control.fail === 'partial' || control.fail === 'rate-limit' ? control.posts.slice(0, 1) : control.posts
  for (const post of posts) {
    rows.push([2, { post_shortcode: post.shortcode, username: post.username, description: post.description }])
    for (const media of post.media) {
      const meta = fileMeta(post, media)
      rows.push([3, meta.video_url ?? meta.display_url, meta])
    }
  }
  if (control.fail === 'login') {
    console.error('[instagram][error] HTTP redirect to login page (https://www.instagram.com/accounts/login/)')
    rows.length = 0
    rows.push([-1, { error: 'AbortExtraction', message: 'HTTP redirect to login page (https://www.instagram.com/accounts/login/)' }])
  }
  // Like the real program, a failed listing still prints what it has and exits 0.
  if (control.fail === 'unauthorized') {
    console.error(`[instagram][error] HttpError: ${UNAUTHORIZED}`)
    rows.length = 0
    rows.push([-1, { error: 'HttpError', message: UNAUTHORIZED }])
  }
  if (control.fail === 'rate-limit') rows.push([-1, { error: 'HttpError', message: RATE_LIMIT }])
  console.log(JSON.stringify(rows, null, 2))
  process.exit(control.fail === 'partial' ? 1 : 0)
}

if (control.delay) await new Promise((resolve) => setTimeout(resolve, control.delay))

let written = 0
for (const post of control.posts) {
  for (const media of post.media) {
    const stem = `${post.shortcode}_${media.num}`
    if (!media.video || skipped.has(stem)) continue
    const file = join(base, `${stem}.mp4`)
    if (existsSync(file)) {
      console.log(`# ${file}`)
      continue
    }
    if (control.fail === 'download-429' && written >= 1) {
      console.error(`[instagram][error] HttpError: ${RATE_LIMIT}`)
      process.exit(4)
    }
    copyFileSync(control.sample, file)
    written++
    console.log(file)
  }
}
