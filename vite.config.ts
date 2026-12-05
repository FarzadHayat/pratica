import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const server = 'http://127.0.0.1:4747'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5747,
    host: true,
    allowedHosts: ['.ts.net'],
    proxy: { '/api': server, '/media': server },
  },
  test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
})
