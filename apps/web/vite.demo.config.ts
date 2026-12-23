import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Separate from vite.config.ts on purpose: the production build, its PWA worker and the
// size-limit budget must stay untouched. This config emits a second static tree that
// answers JMAP in the browser from a recording of the Stalwart fixture.

const APP_VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  .version as string

export default defineConfig({
  define: {
    __WAXWING_VERSION__: JSON.stringify(APP_VERSION),
    // Production-mode demo build: skip service-worker registration (no sw.js is emitted).
    'import.meta.env.VITE_WAXWING_LIVE_DEMO': JSON.stringify('1'),
  },
  base: './',
  plugins: [react()],
  publicDir: 'public',
  build: {
    target: 'es2022',
    outDir: 'dist-demo',
    emptyOutDir: true,
    rollupOptions: {
      input: resolve(import.meta.dirname, 'live-demo/index.html'),
    },
  },
})
