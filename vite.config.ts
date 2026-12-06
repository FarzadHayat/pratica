import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const server = 'http://127.0.0.1:4747'

export default defineConfig({
  plugins: [react()],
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
