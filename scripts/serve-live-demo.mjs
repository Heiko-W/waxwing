#!/usr/bin/env node
// Serve the built live demo as a static site, with SPA fallback to index.html.
//
//   pnpm preview:demo
//
// Env: WAXWING_DEMO_PORT (default 4179)

import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../apps/web/dist-demo', import.meta.url)))
const PORT = Number(process.env.WAXWING_DEMO_PORT ?? '4179')

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
}

function send(res, file, status = 200) {
  const type = TYPES[extname(file)] ?? 'application/octet-stream'
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  createReadStream(file).pipe(res)
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
  let relative = decodeURIComponent(url.pathname)
  if (relative.endsWith('/')) relative += 'index.html'
  const file = resolve(join(ROOT, relative))
  if (!file.startsWith(ROOT)) {
    res.writeHead(403)
    res.end()
    return
  }
  if (existsSync(file) && statSync(file).isFile()) {
    send(res, file)
    return
  }
  // A missing asset must 404. Falling back to index.html would answer `sw.js` with HTML and
  // the browser would refuse it as a script — the same class of bug a real static host avoids
  // by simply not having the file.
  if (extname(relative) !== '') {
    res.writeHead(404)
    res.end('not found')
    return
  }
  const index = join(ROOT, 'index.html')
  if (existsSync(index)) {
    send(res, index)
    return
  }
  res.writeHead(404)
  res.end('demo is not built — run pnpm build:demo')
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[preview:demo] http://127.0.0.1:${PORT}/`)
})
