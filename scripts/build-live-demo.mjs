#!/usr/bin/env node
// Build the static live demo and write its deployment files next to the bundle.
//
//   pnpm build:demo
//
// Output: apps/web/dist-demo/  — open with `pnpm preview:demo`.

import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const WEB = resolve(ROOT, 'apps/web')
const OUT = resolve(WEB, 'dist-demo')

function run(args) {
  const result = spawnSync('pnpm', args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run(['build:libs'])
run(['--filter', '@waxwing/web', 'exec', 'vite', 'build', '--config', 'vite.demo.config.ts'])

// Vite writes the HTML under the input path (`live-demo/index.html`). Flatten it so a
// static host can serve the directory as the site root.
const nested = resolve(OUT, 'live-demo/index.html')
const index = resolve(OUT, 'index.html')
try {
  const html = readFileSync(nested, 'utf8')
    .replaceAll('../assets/', './assets/')
    .replaceAll('../branding/', './branding/')
  writeFileSync(index, html)
} catch {
  // Already at the root.
}

const config = {
  server: {
    sessionUrl: null,
    allowCustomServer: false,
    auth: ['basic'],
  },
  branding: {
    productName: 'Waxwing Demo',
    logo: 'branding/logo-icon.svg',
    accentColor: null,
    accentPalettes: null,
    accentLocked: false,
    defaultTheme: 'auto',
    links: { imprint: null, support: null, privacy: null },
  },
  features: {
    sieveEditor: false,
    remoteContentDefault: 'block',
    imageProxyUrl: null,
    undoSendSeconds: 15,
  },
  offline: {
    cacheDays: 90,
    maxStorageMB: 64,
  },
}
writeFileSync(resolve(OUT, 'config.json'), `${JSON.stringify(config, null, 2)}\n`)

mkdirSync(resolve(OUT, 'branding'), { recursive: true })
cpSync(resolve(WEB, 'public/branding'), resolve(OUT, 'branding'), { recursive: true })

if (existsSync(resolve(OUT, 'sw.js'))) {
  console.error(
    '[build-live-demo] dist-demo/sw.js must not ship — the live demo registers no worker',
  )
  process.exit(1)
}

console.log(`[build-live-demo] wrote ${OUT}`)
