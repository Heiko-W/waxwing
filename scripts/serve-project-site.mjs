#!/usr/bin/env node
// Serve the project site the way GitHub Pages does: files as they are, directories as
// index.html, every other miss as 404.html with status 404. No SPA rewrite.
//
//   pnpm build:demo
//   node scripts/serve-project-site.mjs
//
// Env:
//   WAXWING_PAGES_PORT    default 4180
//   WAXWING_PAGES_PREFIX  default /waxwing   (GitHub project-pages path)

import {
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SITE = resolve(ROOT, 'docs/site')
const DEMO = resolve(ROOT, 'apps/web/dist-demo')
const STAGE = mkdtempSync(join(tmpdir(), 'waxwing-pages-'))
const PORT = Number(process.env.WAXWING_PAGES_PORT ?? '4180')
const PREFIX = (process.env.WAXWING_PAGES_PREFIX ?? '/waxwing').replace(/\/$/, '') || ''

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
}

function assemble() {
  if (!existsSync(join(DEMO, 'index.html'))) {
    console.error('[pages-site] apps/web/dist-demo is missing — run pnpm build:demo')
    process.exit(1)
  }
  mkdirSync(STAGE, { recursive: true })
  cpSync(SITE, STAGE, { recursive: true })
  mkdirSync(join(STAGE, 'demo'), { recursive: true })
  cpSync(DEMO, join(STAGE, 'demo'), { recursive: true })
}

function send(res, file, status = 200) {
  const type = TYPES[extname(file)] ?? 'application/octet-stream'
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  createReadStream(file).pipe(res)
}

function notFound(res) {
  send(res, join(STAGE, '404.html'), 404)
}

assemble()

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
  let pathname = decodeURIComponent(url.pathname)
  if (PREFIX) {
    if (pathname === PREFIX) {
      res.writeHead(302, { Location: `${PREFIX}/` })
      res.end()
      return
    }
    if (!pathname.startsWith(`${PREFIX}/`)) {
      notFound(res)
      return
    }
    pathname = pathname.slice(PREFIX.length)
  }
  if (pathname.endsWith('/')) pathname += 'index.html'
  const file = resolve(join(STAGE, pathname))
  if (!file.startsWith(STAGE)) {
    res.writeHead(403)
    res.end()
    return
  }
  if (existsSync(file) && statSync(file).isFile()) {
    send(res, file)
    return
  }
  if (existsSync(file) && statSync(file).isDirectory()) {
    const index = join(file, 'index.html')
    if (existsSync(index)) {
      send(res, index)
      return
    }
  }
  notFound(res)
})

function shutdown() {
  server.close()
  rmSync(STAGE, { recursive: true, force: true })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[pages-site] http://127.0.0.1:${PORT}${PREFIX}/`)
})
