import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import react from '@vitejs/plugin-react'
import { zipSync } from 'fflate'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

const server = 'http://127.0.0.1:4747'

function extensionDownload(): Plugin {
  const fileName = 'pratica-extension.zip'
  const directory = join(import.meta.dirname, 'extension')
  const mtime = new Date(1980, 0, 1)
  const archive = () => {
    const files = readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(css|html|js|json|png|txt|woff2)$/.test(entry.name))
      .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
      .filter((file) => !file.split(/[\\/]/).some((part) => part.startsWith('.')))
      .sort()
    return zipSync(Object.fromEntries(files.map((file) => [
      `pratica-extension/${file.replaceAll('\\', '/')}`,
      readFileSync(join(directory, file)),
    ])), { mtime })
  }
  return {
    name: 'pratica-extension-download',
    configureServer({ config, middlewares }) {
      middlewares.use(`${config.base}${fileName}`, (_request, response) => {
        response.setHeader('Content-Type', 'application/zip')
        response.end(Buffer.from(archive()))
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName, source: archive() })
      this.emitFile({
        type: 'asset',
        fileName: 'OFL-fraunces.txt',
        source: readFileSync(join(directory, 'OFL-fraunces.txt')),
      })
    },
  }
}

/** Tells the service worker which built files make up the app, and names its cache after this build. */
function serviceWorkerAssets(): Plugin {
  let outDir = 'dist'
  let base = '/'
  let assets: string[] = []
  return {
    name: 'pratica-sw-assets',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir
      base = config.base.endsWith('/') ? config.base : `${config.base}/`
    },
    generateBundle(_options, bundle) {
      assets = Object.keys(bundle)
        .filter((file) => file.startsWith('assets/'))
        .map((file) => `${base}${file}`)
        .sort()
    },
    closeBundle() {
      const file = join(outDir, 'sw.js')
      const build = createHash('sha256').update(assets.join('\n')).digest('hex').slice(0, 12)
      const source = readFileSync(file, 'utf8')
        .replace("const BASE = '/'", `const BASE = ${JSON.stringify(base)}`)
        .replace("const BUILD = 'dev'", `const BUILD = ${JSON.stringify(build)}`)
        .replace('const ASSETS = []', `const ASSETS = ${JSON.stringify(assets)}`)
      writeFileSync(file, source)
    },
  }
}

export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react(), extensionDownload(), serviceWorkerAssets()],
  server: {
    port: 5747,
    // This computer only. Phones reach the dev page through "tailscale serve".
    host: '127.0.0.1',
    allowedHosts: ['.ts.net'],
    // Object form keeps the browser's Host header, which the server checks against Origin on every save.
    proxy: { '/api': { target: server }, '/media': { target: server } },
  },
  test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
})
